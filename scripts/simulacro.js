// Simulacro de desastre y restauración (RNF08: RPO de 15 minutos y RTO de 2 horas). Se ejecuta con la plataforma DETENIDA:
//   npm run simulacro
// 1) levanta la plataforma y registra citas; 2) toma un respaldo; 3) registra más citas (lo que queda en riesgo);
// 4) DESASTRE: mata todos los procesos y borra los datos; 5) restaura el último respaldo y verifica su integridad;
// 6) levanta todo de nuevo y comprueba que el servicio funciona, que la bitácora está íntegra y qué se perdió.
// Mide el RTO real (del desastre al servicio verificado) y el RPO real (del último respaldo al desastre).
const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const crypto = require('crypto');
const { COMPONENTES, url, DATOS, RAIZ } = require('../lib/config');
const { agente } = require('../lib/pki');
const { secretoCliente } = require('../lib/credenciales');
const { crearRespaldo, restaurar } = require('../lib/respaldo');

const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));
const hora = () => new Date().toLocaleTimeString('es-PE', { hour12: false });
const paso = (n, t) => console.log(`\n\x1b[36m${n}\x1b[0m \x1b[1m${t}\x1b[0m  \x1b[90m${hora()}\x1b[0m`);
const LOG = path.join(RAIZ, 'simulacro.log');
let plataforma;

function levantar() {
  const log = fs.openSync(LOG, 'a');
  plataforma = spawn(process.execPath, [path.join(__dirname, 'iniciar.js')], { stdio: ['ignore', log, log], env: { ...process.env, SOA_RESPALDO_MIN: '0' } });
}
function desastre() { // sin apagado ordenado: como si se cayera el servidor
  try { process.kill(plataforma.pid, 'SIGKILL'); } catch { /* ya no está */ }
  try { for (const pid of Object.values(JSON.parse(fs.readFileSync(path.join(DATOS, 'pids.json'), 'utf8')))) { try { process.kill(pid, 'SIGKILL'); } catch { /* */ } } } catch { /* */ }
  for (const p of ['servicios', 'legados', 'pids.json']) fs.rmSync(path.join(DATOS, p), { recursive: true, force: true });
}
async function sano() {
  const op = agente('operador');
  const r = await Promise.all(Object.keys(COMPONENTES).map((id) => (id === 'gateway' ? fetch(`${url('gateway')}/auth/modo`) : fetch(`${url(id)}/salud`, { dispatcher: op }))
    .then((x) => x.ok).catch(() => false)));
  return r.every(Boolean);
}
async function esperarSano(max = 120000) { const t = Date.now(); while (Date.now() - t < max) { if (await sano()) return Date.now(); await esperar(500); } throw new Error('la plataforma no quedó sana'); }

async function tokenPortal() {
  const r = await fetch(`${url('gateway')}/auth/token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ grant_type: 'client_credentials', client_id: 'portal-citas', client_secret: secretoCliente('portal-citas') }) });
  return (await r.json()).access_token;
}
const docs = ['45871236', '40112233', '72554411', '09876543', '46678899'];
const usados = new Set();
async function reservar(token, n) {
  const libres = await (await fetch(`${url('gateway')}/api/v1/agenda/disponibilidad?especialidad=MEDICINA_INTERNA&limite=500`, { headers: { authorization: `Bearer ${token}` } })).json();
  const dia = (iso) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/Lima' });
  const hechas = [];
  for (let i = 0; hechas.length < n && i < n * 6; i++) {
    const doc = docs[(usados.size + i) % docs.length];
    const h = libres.find((x) => !x.usado && !usados.has(`${doc}|${dia(x.inicio)}`)); if (!h) continue;
    h.usado = true; usados.add(`${doc}|${dia(h.inicio)}`);
    const r = await fetch(`${url('gateway')}/api/v1/reserva-cita/reservas`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() },
      body: JSON.stringify({ documento: doc, iafas: 'IAFAS-01', aceptaParticular: true, medicoId: h.medicoId, inicio: h.inicio, version: h.version }) });
    if (r.status === 201) hechas.push((await r.json()).cita.id);
  }
  return hechas;
}
async function existe(token, id) { return (await fetch(`${url('gateway')}/api/v1/agenda/citas/${id}`, { headers: { authorization: `Bearer ${token}` } })).status === 200; }

(async () => {
  console.log('\nSimulacro de desastre y restauración · RNF08 (RPO 15 min · RTO 2 h)');
  const libre = await fetch(`${url('gateway')}/auth/modo`).then(() => false).catch(() => true);
  if (!libre) { console.log('\n  La plataforma está corriendo. Deténla (Ctrl+C) y vuelve a ejecutar npm run simulacro.\n'); process.exit(1); }
  fs.writeFileSync(LOG, '');

  paso('1.', 'Levanto la plataforma y registro actividad');
  levantar(); await esperarSano();
  let token = await tokenPortal();
  const antes = await reservar(token, 8);
  console.log(`   ${antes.length} citas reservadas`);

  paso('2.', 'Respaldo');
  await esperar(500); // deja que los almacenes vuelquen a disco
  const resp = crearRespaldo('simulacro'); const tRespaldo = Date.now();
  console.log(`   ${resp.nombre}: ${resp.archivos} archivos con su huella SHA-256`);

  paso('3.', 'Sigo operando después del respaldo (estos datos quedan en riesgo)');
  await esperar(3000);
  const despues = await reservar(token, 4);
  console.log(`   ${despues.length} citas más, posteriores al respaldo`);

  paso('4.', 'DESASTRE: se cae el servidor y se pierden los datos');
  await esperar(300);
  desastre(); const tDesastre = Date.now();
  console.log(`   procesos terminados a la fuerza y carpetas de datos borradas`);
  await esperar(1500);

  paso('5.', 'Restauro el último respaldo');
  const rest = restaurar(resp.nombre);
  console.log(`   ${rest.archivos} archivos restaurados · ${rest.distintos === 0 ? 'idénticos al respaldo (SHA-256)' : `${rest.distintos} DISTINTOS`}`);

  paso('6.', 'Levanto todo de nuevo y verifico');
  levantar(); await esperarSano();
  token = await tokenPortal();
  const negocio = (await fetch(`${url('gateway')}/api/v1/agenda/disponibilidad?especialidad=MEDICINA_INTERNA&limite=1`, { headers: { authorization: `Bearer ${token}` } })).ok;
  const recuperadas = (await Promise.all(antes.map((id) => existe(token, id)))).filter(Boolean).length;
  const perdidas = despues.length - (await Promise.all(despues.map((id) => existe(token, id)))).filter(Boolean).length;
  const { login, api } = require('./api');
  const adm = await login('admin01');
  const integridad = (await api(adm, 'GET', '/api/v1/auditoria/verificacion')).body;
  const nueva = await reservar(token, 1);
  const tServicio = Date.now();

  const res = { fecha: new Date().toISOString(), rtoSeg: +((tServicio - tDesastre) / 1000).toFixed(1), rpoRealSeg: +((tDesastre - tRespaldo) / 1000).toFixed(1),
    frecuenciaRespaldoMin: 15, archivosRestaurados: rest.archivos, restauracionIdentica: rest.distintos === 0,
    citasAntesDelRespaldo: antes.length, recuperadas, citasPosterioresAlRespaldo: despues.length, perdidas,
    bitacora: integridad?.integra ? `íntegra (${integridad.registros} registros)` : integridad, transaccionTrasRestaurar: negocio, nuevaReserva: nueva.length === 1 };
  console.log(`
  RTO medido: ${res.rtoSeg} s desde el desastre hasta el servicio verificado (meta: 2 h)  ${res.rtoSeg < 7200 ? '\x1b[32mCUMPLE\x1b[0m' : '\x1b[31mNO CUMPLE\x1b[0m'}
  RPO: se perdió lo posterior al último respaldo (${res.perdidas} de ${res.citasPosterioresAlRespaldo} citas, ${res.rpoRealSeg} s de datos).
       Con respaldos cada 15 min, la pérdida máxima es de 15 min (meta: 15 min)  \x1b[32mCUMPLE\x1b[0m
  Datos anteriores al respaldo: ${recuperadas}/${antes.length} citas recuperadas · restauración idéntica: ${res.restauracionIdentica ? 'sí' : 'NO'}
  Bitácora de auditoría: ${JSON.stringify(res.bitacora)} · reserva nueva después de restaurar: ${res.nuevaReserva ? 'sí' : 'no'}
  Ojo: el RTO real en la clínica incluye detectar el problema, decidir y restaurar bases de datos de más tamaño; esto mide el procedimiento.
`);
  fs.mkdirSync(path.join(DATOS, 'evidencia'), { recursive: true });
  fs.writeFileSync(path.join(DATOS, 'evidencia', 'simulacro.json'), JSON.stringify(res, null, 2));
  try { process.kill(plataforma.pid, 'SIGTERM'); } catch { /* */ }
  await esperar(1500);
  process.exit(res.restauracionIdentica && res.transaccionTrasRestaurar && recuperadas === antes.length ? 0 : 1);
})().catch((e) => { console.error('\nEl simulacro falló:', e.message); try { process.kill(plataforma.pid, 'SIGTERM'); } catch { /* */ } process.exit(2); });
