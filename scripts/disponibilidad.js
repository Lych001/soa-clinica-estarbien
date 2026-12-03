// Monitoreo sintético de disponibilidad (RNF02) con inyección de una falla (npm run disponibilidad, con la plataforma levantada).
// Cada segundo: sonda de salud de los 32 componentes por mTLS y una transacción de negocio completa por el gateway.
// Con --caos, a la tercera parte de la ventana se mata un proceso completo (10 servicios de entidad) y se mide
// cuánto tarda el supervisor en recuperarlo y cuánta disponibilidad se pierde.
// Opciones: --segundos 90 --caos [grupo]   (grupos: servicios-entidad, servicios-tarea-utilidad, legados)
const fs = require('fs'); const path = require('path');
const { COMPONENTES, url, DATOS } = require('../lib/config');
const { agente } = require('../lib/pki');
const { secretoCliente } = require('../lib/credenciales');

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i < 0 ? d : (process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : true); };
const SEG = Number(arg('segundos', 90)); const CAOS = arg('caos', false); const GRUPO = CAOS === true ? 'servicios-entidad' : CAOS;
const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));
const op = agente('operador');

async function sonda(id) {
  try {
    const r = id === 'gateway' ? await fetch(`${url('gateway')}/auth/modo`, { signal: AbortSignal.timeout(900) })
      : await fetch(`${url(id)}/salud`, { dispatcher: op, signal: AbortSignal.timeout(900) });
    return r.ok;
  } catch { return false; }
}
let token;
async function transaccion() { // lo que vive el paciente: el portal consulta horarios a través del gateway
  try {
    if (!token) token = (await (await fetch(`${url('gateway')}/auth/token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ grant_type: 'client_credentials', client_id: 'portal-citas', client_secret: secretoCliente('portal-citas') }) })).json()).access_token;
    const r = await fetch(`${url('gateway')}/api/v1/agenda/disponibilidad?especialidad=MEDICINA_INTERNA&limite=3`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(1500) });
    return r.ok;
  } catch { return false; }
}

(async () => {
  console.log(`\nMonitoreo sintético · ${SEG} s · ${CAOS ? `falla inyectada: se mata el proceso "${GRUPO}"` : 'sin fallas inyectadas'}\n`);
  const ids = Object.keys(COMPONENTES); const muestras = []; let tCaos = null, pidCaos = null, idxCaos = null;
  const t0 = Date.now();
  while (Date.now() - t0 < SEG * 1000) {
    const ti = Date.now();
    if (CAOS && !tCaos && ti - t0 > (SEG * 1000) / 3) {
      const pids = JSON.parse(fs.readFileSync(path.join(DATOS, 'pids.json'), 'utf8')); pidCaos = pids[GRUPO];
      try { process.kill(pidCaos, 'SIGKILL'); } catch (e) { console.log('no se pudo matar el proceso:', e.message); }
      tCaos = Date.now(); idxCaos = muestras.length; console.log(`  ${((tCaos - t0) / 1000).toFixed(0).padStart(3)} s  \x1b[31mFALLA INYECTADA\x1b[0m: proceso ${GRUPO} (PID ${pidCaos}) terminado a la fuerza`);
    }
    const [salud, negocio] = await Promise.all([Promise.all(ids.map(sonda)), transaccion()]);
    const caidos = ids.filter((_, i) => !salud[i]);
    const m = { t: ti - t0, negocio, caidos }; muestras.push(m);
    const prev = muestras[muestras.length - 2];
    if (!prev || prev.negocio !== negocio || prev.caidos.length !== caidos.length) {
      console.log(`  ${(m.t / 1000).toFixed(0).padStart(3)} s  transacción ${negocio ? '\x1b[32mOK\x1b[0m' : '\x1b[31mFALLA\x1b[0m'} · componentes caídos: ${caidos.length}${caidos.length ? ` (${caidos.slice(0, 4).join(', ')}${caidos.length > 4 ? '…' : ''})` : ''}`);
    }
    const paso = tCaos && Date.now() - tCaos < 10000 ? 250 : 1000; // tras la falla se mide cada 250 ms para precisar la recuperación
    await esperar(Math.max(0, paso - (Date.now() - ti)));
  }
  // Disponibilidad ponderada por tiempo (las muestras de 250 ms pesan un cuarto)
  const peso = (i) => ((muestras[i + 1]?.t ?? SEG * 1000) - muestras[i].t);
  const total = muestras.reduce((a, _, i) => a + peso(i), 0);
  const ok = muestras.filter((m) => m.negocio).length;
  const disp = (100 * muestras.reduce((a, m, i) => a + (m.negocio ? peso(i) : 0), 0)) / total;
  const compOk = (muestras.reduce((a, m, i) => a + (ids.length - m.caidos.length) * peso(i), 0) / (total * ids.length)) * 100;
  const res = { fecha: new Date().toISOString(), segundos: SEG, muestras: muestras.length, disponibilidadNegocio: +disp.toFixed(2), disponibilidadComponentes: +compOk.toFixed(2) };
  if (tCaos) {
    const tc = muestras[idxCaos].t;
    const tras = muestras.slice(idxCaos);
    const primeraFalla = tras.find((m) => !m.negocio || m.caidos.length);
    const recuperado = primeraFalla && tras.find((m) => m.t > primeraFalla.t && m.negocio && !m.caidos.length);
    Object.assign(res, { fallaInyectada: GRUPO, deteccionSeg: primeraFalla ? +((primeraFalla.t - tc) / 1000).toFixed(1) : 0,
      recuperacionSeg: recuperado ? +((recuperado.t - tc) / 1000).toFixed(1) : null, segundosSinServicio: +(muestras.reduce((a, m, i) => a + (m.negocio ? 0 : peso(i)), 0) / 1000).toFixed(2) });
  }
  // Lo que significa la cifra frente a la meta mensual del RNF02 (99,5 % = 3 h 36 min de caída permitida al mes)
  const minMes = 30 * 24 * 60, permitidos = minMes * 0.005;
  if (res.recuperacionSeg != null) res.caidasPorMesToleradas = Math.floor((permitidos * 60) / Math.max(0.1, res.recuperacionSeg));
  console.log(`
  Disponibilidad de la transacción de negocio: ${res.disponibilidadNegocio} % (${ok}/${muestras.length} sondas)
  Disponibilidad media de los 32 componentes:  ${res.disponibilidadComponentes} %${tCaos ? `
  Falla inyectada: detección en ${res.deteccionSeg} s · recuperación automática en ${res.recuperacionSeg ?? '—'} s · ${res.segundosSinServicio} s sin servicio
  Con una recuperación así, la meta de 99,5 % mensual (3 h 36 min de caída) tolera unas ${res.caidasPorMesToleradas} caídas como esta al mes` : ''}
  Ojo: es una ventana corta en una sola máquina. El RNF02 se verifica en el piloto con un mes de monitoreo real.
`);
  fs.mkdirSync(path.join(DATOS, 'evidencia'), { recursive: true });
  fs.writeFileSync(path.join(DATOS, 'evidencia', 'disponibilidad.json'), JSON.stringify(res, null, 2));
  process.exit(0);
})();
