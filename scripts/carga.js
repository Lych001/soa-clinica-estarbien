// Prueba de carga del prototipo (npm run carga, con la plataforma levantada en otra terminal).
// Mide los requisitos no funcionales del informe contra el API Gateway, por HTTPS (TLS 1.3):
//   RNF01  consultas en menos de 400 ms (percentil 95) con 120 peticiones por segundo
//   RNF04  todo el tráfico cifrado con TLS 1.3 y autenticado con OAuth 2.0
//   RNF05  cada respuesta devuelve su X-Correlation-ID
//   Reserva de extremo a extremo (identidad → cobertura SOAP → agenda), que el informe exige "en segundos"
// Carga en lazo abierto: las peticiones salen a ritmo fijo aunque el sistema se demore (así no se esconde la cola).
// Opciones: --rps 120 --segundos 30 --reservas 30
const https = require('https'); const fs = require('fs'); const path = require('path'); const crypto = require('crypto');
const { RAIZ, DATOS } = require('../lib/config');
const { secretoCliente } = require('../lib/credenciales');
const PUERTO_TLS = Number(process.env.PUERTO_TLS || 8443);
const HOST_CARGA = process.env.CARGA_HOST || '127.0.0.1'; // en Kubernetes: el Service "gateway"

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? Number(process.argv[i + 1]) : d; };
const RPS = arg('rps', 120), SEG = arg('segundos', 30), RESERVAS = arg('reservas', 30);
const ca = fs.readFileSync(path.join(RAIZ, '.secretos', 'tls', 'gateway.crt'));
const agente = new https.Agent({ keepAlive: true, maxSockets: 128, ca, minVersion: 'TLSv1.3' });

function pedir(metodo, ruta, { token, body, headers = {} } = {}) {
  return new Promise((ok) => {
    const t0 = process.hrtime.bigint();
    const h = { ...headers }; if (token) h.authorization = `Bearer ${token}`;
    const datos = body === undefined ? null : JSON.stringify(body); if (datos) { h['content-type'] = 'application/json'; h['content-length'] = Buffer.byteLength(datos); }
    const req = https.request({ host: HOST_CARGA, servername: 'localhost', port: PUERTO_TLS, method: metodo, path: ruta, headers: h, agent: agente }, (res) => {
      const tls = res.socket?.getProtocol?.(); let t = ''; res.on('data', (c) => { t += c; });
      res.on('end', () => { let j; try { j = JSON.parse(t); } catch { j = t; }
        ok({ status: res.statusCode, body: j, ms: Number(process.hrtime.bigint() - t0) / 1e6, cid: res.headers['x-correlation-id'], tls }); });
    });
    req.on('error', (e) => ok({ status: 0, error: e.message, ms: Number(process.hrtime.bigint() - t0) / 1e6 }));
    if (datos) req.write(datos); req.end();
  });
}
const pct = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)] : NaN; };
const f = (x) => `${x.toFixed(1)} ms`;
const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));

(async () => {
  console.log(`\nPrueba de carga · Clínica Estar Bien · https://${HOST_CARGA}:${PUERTO_TLS}\n`);
  // 1) El portal de citas se autentica como cliente OAuth 2.0 (client_credentials) con su propia credencial
  const tk = await pedir('POST', '/auth/token', { body: { grant_type: 'client_credentials', client_id: 'portal-citas', client_secret: secretoCliente('portal-citas') } });
  if (tk.status !== 200) throw new Error(`No se obtuvo token del IAM: ${tk.status} ${JSON.stringify(tk.body)}`);
  const token = tk.body.access_token;
  console.log(`  Cliente OAuth "portal-citas" autenticado (protocolo ${tk.tls})`);

  // 2) RNF01: mezcla de consultas del portal a ritmo fijo
  const medicos = (await pedir('GET', '/api/v1/agenda/medicos', { token })).body;
  const esp = [...new Set(medicos.map((m) => m.especialidad))];
  const docs = ['45871236', '40112233', '72554411', '09876543', '46678899'];
  // nosemgrep: ajinabraham.njsscan.crypto.crypto_node.node_insecure_random_generator -- solo reparte la mezcla de consultas de la prueba de carga
  const consultas = [
    [70, () => `/api/v1/agenda/disponibilidad?especialidad=${esp[Math.floor(Math.random() * esp.length)]}&limite=10`],
    [20, () => '/api/v1/agenda/medicos'],
    [10, () => `/api/v1/paciente-identidad/pacientes?documento=${docs[Math.floor(Math.random() * docs.length)]}`],
  ];
  // nosemgrep: ajinabraham.njsscan.crypto.crypto_node.node_insecure_random_generator -- idem
  const elegir = () => { let r = Math.random() * 100; for (const [p, g] of consultas) { if ((r -= p) < 0) return g(); } return consultas[0][1](); };
  for (let i = 0; i < 40; i++) await pedir('GET', elegir(), { token }); // calentamiento
  console.log(`  RNF01: ${RPS} peticiones/s durante ${SEG} s (${RPS * SEG} consultas)…`);
  const res = []; const pendientes = []; const t0 = Date.now(); let enviadas = 0;
  while (enviadas < RPS * SEG) {
    const debidas = Math.min(RPS * SEG, Math.floor(((Date.now() - t0) / 1000) * RPS));
    for (; enviadas < debidas; enviadas++) pendientes.push(pedir('GET', elegir(), { token }).then((r) => res.push(r)));
    await esperar(5);
  }
  await Promise.all(pendientes);
  const dur = (Date.now() - t0) / 1000;
  const ok = res.filter((r) => r.status === 200); const lat = ok.map((r) => r.ms);
  const rnf01 = {
    objetivo: 'p95 < 400 ms a 120 peticiones/s', ritmoObjetivo: RPS, segundos: SEG, enviadas: res.length,
    ritmoReal: +(res.length / dur).toFixed(1), exitosas: ok.length, errores: res.length - ok.length,
    porEstado: res.reduce((a, r) => ({ ...a, [r.status]: (a[r.status] || 0) + 1 }), {}),
    p50: +pct(lat, 50).toFixed(1), p95: +pct(lat, 95).toFixed(1), p99: +pct(lat, 99).toFixed(1), max: +Math.max(...lat).toFixed(1),
    conCorrelationId: res.filter((r) => r.cid).length, protocolos: [...new Set(res.map((r) => r.tls).filter(Boolean))],
  };
  rnf01.cumple = rnf01.p95 < 400 && rnf01.errores === 0;

  // 3) Reserva de extremo a extremo con verificación de cobertura (SOAP + WS-Security hacia la IAFAS)
  console.log(`  Reserva de extremo a extremo: ${RESERVAS} reservas con cobertura IAFAS-01…`);
  // La agenda no acepta dos citas del mismo paciente el mismo día: cada reserva toma un horario de un día que ese paciente aún no usa
  const libres = (await pedir('GET', `/api/v1/agenda/disponibilidad?especialidad=MEDICINA_INTERNA&limite=500`, { token })).body;
  const dia = (iso) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/Lima' });
  const usados = new Set(); const rsv = []; let intentos = 0;
  for (let i = 0; rsv.filter((r) => r.status === 201).length < RESERVAS && intentos < RESERVAS * 4; i++, intentos++) {
    const doc = docs[i % docs.length];
    const h = libres.find((x) => !x.usado && !usados.has(`${doc}|${dia(x.inicio)}`));
    if (!h) continue; h.usado = true; usados.add(`${doc}|${dia(h.inicio)}`);
    const r = await pedir('POST', '/api/v1/reserva-cita/reservas', { token, headers: { 'idempotency-key': crypto.randomUUID() },
      body: { documento: doc, iafas: 'IAFAS-01', aceptaParticular: true, medicoId: h.medicoId, inicio: h.inicio, version: h.version } });
    if (r.status === 409 && r.body?.codigo === 'CITA_DUPLICADA') continue; // el paciente ya tenía cita ese día (de otra prueba): regla de negocio, no falla
    rsv.push(r);
  }
  const rok = rsv.filter((r) => r.status === 201);
  for (const r of rok) await pedir('POST', `/api/v1/reserva-cita/reservas/${r.body.cita.id}/anulacion`, { token, headers: { 'idempotency-key': crypto.randomUUID() }, body: {} }); // compensación: deja la agenda como estaba
  const rl = rok.map((r) => r.ms);
  const reserva = { reservas: rsv.length, exitosas: rok.length, errores: rsv.length - rok.length,
    p50: +pct(rl, 50).toFixed(1), p95: +pct(rl, 95).toFixed(1), max: +Math.max(...rl).toFixed(1),
    rechazos: rsv.filter((r) => r.status !== 201).map((r) => `${r.status} ${r.body?.codigo || ''}`),
    pasos: rok[0]?.body?.pasos?.map((p) => p.paso), anuladasAlTerminar: rok.length };

  // 4) Resumen
  const v = (b) => (b ? '\x1b[32mCUMPLE\x1b[0m' : '\x1b[31mNO CUMPLE\x1b[0m');
  console.log(`
  RNF01 rendimiento   ${v(rnf01.cumple)}  p50 ${f(rnf01.p50)} · p95 ${f(rnf01.p95)} · p99 ${f(rnf01.p99)} · máx ${f(rnf01.max)}
                      ${rnf01.enviadas} consultas a ${rnf01.ritmoReal} peticiones/s reales · errores ${rnf01.errores} · estados ${JSON.stringify(rnf01.porEstado)}
  RNF04 seguridad     ${v(rnf01.protocolos.length === 1 && rnf01.protocolos[0] === 'TLSv1.3')}  protocolo ${rnf01.protocolos.join(', ')} · token OAuth 2.0 de cliente con cuota de aplicación
  RNF05 trazabilidad  ${v(rnf01.conCorrelationId === rnf01.enviadas)}  ${rnf01.conCorrelationId}/${rnf01.enviadas} respuestas con X-Correlation-ID
  Reserva E2E         ${rok.length}/${rsv.length} confirmadas · p50 ${f(reserva.p50)} · p95 ${f(reserva.p95)} · máx ${f(reserva.max)} (identidad → cobertura SOAP → agenda; anuladas al terminar)${reserva.rechazos.length ? `\n                      rechazos: ${reserva.rechazos.join(', ')}` : ''}
`);
  const salida = { fecha: new Date().toISOString(), equipo: `${require('os').cpus()[0]?.model || 'CPU'} · ${require('os').cpus().length} núcleos · Node ${process.version}`, rnf01, reserva };
  fs.mkdirSync(path.join(DATOS, 'carga'), { recursive: true });
  const arch = path.join(DATOS, 'carga', `resultado-${salida.fecha.replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(arch, JSON.stringify(salida, null, 2));
  fs.mkdirSync(path.join(DATOS, 'evidencia'), { recursive: true }); fs.writeFileSync(path.join(DATOS, 'evidencia', `carga-${RPS}.json`), JSON.stringify(salida, null, 2));
  console.log(`  Resultado guardado en ${path.relative(RAIZ, arch)}\n`);
  agente.destroy();
  process.exit(rnf01.cumple ? 0 : 1);
})().catch((e) => { console.error(e.message); process.exit(2); });
