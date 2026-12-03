// Pruebas automáticas de la arquitectura (contra la plataforma en ejecución: npm start en otra terminal).
// Cada prueba corresponde a un requerimiento o decisión del informe.
const crypto = require('crypto');
const { login, api, esperar, hasta } = require('./api');
const { url } = require('../lib/config');

let ok = 0, fallos = 0; const registro = []; let grupo = '';
async function prueba(nombre, fn) {
  try { const d = await fn(); ok++; registro.push({ grupo, nombre, ok: true, detalle: d || '' }); console.log(`  \x1b[32m✔\x1b[0m ${nombre}${d ? `  \x1b[90m${d}\x1b[0m` : ''}`); }
  catch (e) { fallos++; registro.push({ grupo, nombre, ok: false, detalle: e.message }); console.log(`  \x1b[31m✘ ${nombre}\x1b[0m  ${e.message}`); }
}
const debe = (cond, msg) => { if (!cond) throw new Error(msg); };
const admin = (t, m, r, b) => api(t, m, `/plataforma${r}`, b);

(async () => {
  console.log('\nPruebas del prototipo SOA · Clínica Estar Bien\n');
  const T = {};
  for (const u of ['admision01', 'medico01', 'medico02', 'farmacia01', 'convenios01', 'admin01', 'paciente01']) T[u] = await login(u);
  // Las pruebas se pueden repetir sin reiniciar: usan el primer día que todavía no tiene citas activas
  // (si no, un segundo intento chocaría con la regla de una cita por paciente y especialidad al día)
  const libres = (await api(T.admin01, 'GET', '/api/v1/agenda/disponibilidad?especialidad=MEDICINA_INTERNA&limite=5000')).body;
  let DIA = null;
  for (const d of [...new Set(libres.map((h) => h.inicio.slice(0, 10)))]) {
    const citas = (await api(T.admin01, 'GET', `/api/v1/agenda/citas?fecha=${d}`)).body;
    if (!citas.some((c) => ['RESERVADA', 'LLEGO', 'ATENDIDA'].includes(c.estado)) && libres.filter((h) => h.inicio.startsWith(d)).length >= 12) { DIA = d; break; }
  }
  if (!DIA) throw new Error('No quedan días libres en la agenda de prueba: ejecute npm run reiniciar');
  const slots = async (n = 3, esp = 'MEDICINA_INTERNA') => (await api(T.admision01, 'GET', `/api/v1/agenda/disponibilidad?especialidad=${esp}&limite=${n}&fecha=${DIA}`)).body;

  console.log('Seguridad (sección 9)'); grupo = 'Seguridad (sección 9)'.trim();
  await prueba('Sin token → 401', async () => { const r = await api(null, 'GET', '/api/v1/agenda/medicos'); debe(r.status === 401, r.status); });
  await prueba('MFA obligatorio para roles clínicos', async () => {
    const r = await fetch(`${url('gateway')}/auth/token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ grant_type: 'password', username: 'medico01', password: require('../lib/credenciales').clavesDemo().medico01 }) });
    const j = await r.json(); debe(r.status === 401 && j.codigo === 'MFA_REQUERIDO', j.codigo); return j.title;
  });
  await prueba('Bloqueo tras 5 intentos fallidos → 429', async () => {
    let r; for (let i = 0; i < 6; i++) r = await fetch(`${url('gateway')}/auth/token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ grant_type: 'password', username: 'atacante', password: 'x' + i }) });
    debe(r.status === 429, r.status);
  });
  await prueba('Alcance insuficiente (médico → bitácora de auditoría) → 403', async () => { const r = await api(T.medico01, 'GET', '/api/v1/auditoria/registros'); debe(r.status === 403 && r.body.codigo === 'ALCANCE_INSUFICIENTE', r.status); });
  await prueba('Rol no autorizado (farmacia inicia una atención) → 403', async () => { const r = await api(T.farmacia01, 'POST', '/api/v1/bpm/procesos/atencion-ambulatoria/instancias', { documento: '45871236', medicoId: 'MED-01', inicio: 'x', version: 1 }); debe(r.status === 403, r.status); });
  await prueba('Mensaje fuera de contrato → 400 (validación de esquema)', async () => { const r = await api(T.admin01, 'POST', '/api/v1/cobertura/verificaciones', { pacienteId: 'x', iafas: 'IAFAS-99', prestacion: 'MAGIA' }); debe(r.status === 400 && r.body.codigo === 'ESQUEMA_INVALIDO', r.status); });
  await prueba('Versión inexistente → 404 en el gateway', async () => { const r = await api(T.admin01, 'GET', '/api/v2/agenda/medicos'); debe(r.status === 404, r.status); });
  await prueba('La entrega de eventos no se expone afuera → 403', async () => { const r = await api(T.admin01, 'POST', '/api/v1/resultado/eventos', {}); debe(r.status === 403, r.status); });
  await prueba('Un paciente no puede reservar para otra persona → 403', async () => { const h = (await slots(1))[0]; const r = await api(T.paciente01, 'POST', '/api/v1/reserva-cita/reservas', { documento: '72554411', medicoId: h.medicoId, inicio: h.inicio, version: h.version }); debe(r.status === 403, r.status); });
  await prueba('TLS: el gateway rechaza TLS 1.2 y acepta solo TLS 1.3 (RNF04)', async () => {
    const tls = require('tls'); const ca = require('fs').readFileSync(require('path').join(__dirname, '..', '.secretos', 'tls', 'gateway.crt'));
    const conectar = (v) => new Promise((ok) => { const c = tls.connect({ host: '127.0.0.1', port: 8443, ca, servername: 'localhost', minVersion: v, maxVersion: v }, () => { ok(c.getProtocol()); c.end(); }); c.on('error', () => ok('rechazado')); });
    const [v12, v13] = [await conectar('TLSv1.2'), await conectar('TLSv1.3')];
    debe(v12 === 'rechazado' && v13 === 'TLSv1.3', `${v12} / ${v13}`); return 'TLS 1.2 rechazado · TLS 1.3 aceptado';
  });
  await prueba('HTTPS: el gateway envía HSTS y cabeceras de seguridad', async () => {
    const r = await new Promise((ok) => require('https').get({ host: '127.0.0.1', port: 8443, path: '/', ca: require('fs').readFileSync(require('path').join(__dirname, '..', '.secretos', 'tls', 'gateway.crt')), servername: 'localhost' }, (x) => { x.resume(); ok(x.headers); }));
    debe(r['strict-transport-security'] && r['x-frame-options'] === 'DENY' && r['content-security-policy'], JSON.stringify(r)); return r['strict-transport-security'];
  });
  await prueba('Sin credenciales compartidas: cada usuario tiene contraseña propia y aleatoria', async () => {
    const c = require('../lib/credenciales').clavesDemo(); const v = Object.values(c);
    debe(new Set(v).size === v.length && v.every((x) => x.length >= 14), 'claves repetidas o cortas');
    const r = await fetch(`${url('gateway')}/auth/token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ grant_type: 'password', username: 'farmacia01', password: c.admision01 }) });
    debe(r.status === 401, r.status); return `${v.length} usuarios, la clave de uno no abre la cuenta de otro`;
  });
  await prueba('Cada cliente OAuth tiene su secreto: el del portal no sirve para suplantar al ESB', async () => {
    const { secretoCliente } = require('../lib/credenciales');
    const r = await fetch(`${url('gateway')}/auth/token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ grant_type: 'client_credentials', client_id: 'esb', client_secret: secretoCliente('portal-citas') }) });
    debe(r.status === 401, r.status);
  });
  await prueba('mTLS: un servicio interno rechaza la conexión sin certificado de cliente', async () => {
    const { material } = require('../lib/pki'); const tls = require('tls');
    const r = await new Promise((ok) => { const c = tls.connect({ host: '127.0.0.1', port: 9102, ca: material('pruebas').ca, servername: 'localhost' }, () => { c.write('GET /salud HTTP/1.1\r\nHost: x\r\n\r\n'); }); c.on('data', (d) => { ok(String(d).slice(0, 12)); c.destroy(); }); c.on('error', (e) => ok(`rechazado (${e.code || e.message})`)); c.on('close', () => ok('rechazado (cerrada)')); });
    debe(r.startsWith('rechazado'), r); return r;
  });
  await prueba('mTLS: solo el ESB llega a los sistemas existentes (otro certificado → 403)', async () => {
    const r = await fetch(`${url('his')}/HISService/v2016`, { dispatcher: require('../lib/pki').agente('pruebas'), method: 'POST', headers: { 'content-type': 'text/xml' }, body: '<x/>' });
    debe(r.status === 403, r.status); return (await r.json()).detalle;
  });
  await prueba('Token ligado al certificado: el token de un servicio no sirve desde otro componente', async () => {
    const { agente } = require('../lib/pki'); const { secretoCliente } = require('../lib/credenciales');
    const t = await (await fetch(`${url('iam')}/token`, { dispatcher: agente('pruebas'), method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ grant_type: 'client_credentials', client_id: 'reserva-cita', client_secret: secretoCliente('reserva-cita') }) })).json();
    const r = await fetch(`${url('agenda')}/medicos`, { dispatcher: agente('pruebas'), headers: { authorization: `Bearer ${t.access_token}` } });
    const j = await r.json(); debe(r.status === 401 && j.codigo === 'TOKEN_NO_LIGADO', `${r.status} ${j.codigo}`); return j.detail;
  });
  await prueba('WS-Security: la aseguradora rechaza un UsernameToken inválido', async () => {
    const env = `<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Header><wsse:Security xmlns:wsse="x"><wsse:UsernameToken><wsse:Username>ESTARBIEN_ESB</wsse:Username><wsse:Password>falso</wsse:Password><wsse:Nonce>AAAA</wsse:Nonce><wsu:Created xmlns:wsu="y">${new Date().toISOString()}</wsu:Created></wsse:UsernameToken></wsse:Security></soap:Header><soap:Body><ConsultarCoberturaRequest><NumeroDocumento>45871236</NumeroDocumento></ConsultarCoberturaRequest></soap:Body></soap:Envelope>`;
    const r = await fetch(`${url('aseguradoras')}/iafas01/soap`, { dispatcher: require('../lib/pki').agente('esb'), method: 'POST', headers: { 'content-type': 'text/xml' }, body: env }); const t = await r.text();
    debe(t.includes('FailedAuthentication'), t.slice(0, 80));
  });

  console.log('\nReserva, agenda y cobertura (RF01–RF03)'); grupo = '\nReserva, agenda y cobertura (RF01–RF03)'.trim();
  const [h1, h2] = await slots(2);
  let citaIdem;
  await prueba('Idempotency-Key: reintentar no duplica la cita', async () => {
    const k = crypto.randomUUID(); const b = { documento: '40112233', iafas: 'IAFAS-01', medicoId: h1.medicoId, inicio: h1.inicio, version: h1.version };
    const r1 = await api(T.admision01, 'POST', '/api/v1/reserva-cita/reservas', b, { 'idempotency-key': k });
    const r2 = await api(T.admision01, 'POST', '/api/v1/reserva-cita/reservas', b, { 'idempotency-key': k });
    debe(r1.status === 201 && r2.body.repetida && r1.body.cita.id === r2.body.cita.id, `${r1.status}/${r2.status}`); citaIdem = r1.body.cita; return `misma cita ${r1.body.cita.id.slice(0, 8)}`;
  });
  await prueba('Bloqueo optimista: dos reservas simultáneas del mismo horario → una 201 y una 409', async () => {
    const [a, b] = await Promise.all(['72554411', '09876543'].map((d) => api(T.admision01, 'POST', '/api/v1/reserva-cita/reservas', { documento: d, medicoId: h2.medicoId, inicio: h2.inicio, version: h2.version, aceptaParticular: true })));
    const st = [a.status, b.status].sort(); debe(st[0] === 201 && st[1] === 409, st.join('/')); return [a, b].find((x) => x.status === 409).body.codigo;
  });
  await prueba('Cita duplicada del mismo paciente el mismo día → 409', async () => {
    const otro = (await slots(12)).find((x) => x.inicio.slice(0, 10) === citaIdem.inicio.slice(0, 10) && x.inicio !== citaIdem.inicio);
    const r = await api(T.admision01, 'POST', '/api/v1/reserva-cita/reservas', { documento: '40112233', iafas: 'IAFAS-01', medicoId: otro.medicoId, inicio: otro.inicio, version: otro.version });
    debe(r.status === 409 && r.body.codigo === 'CITA_DUPLICADA', `${r.status} ${r.body.codigo}`);
  });
  await prueba('Cobertura NO vigente (IAFAS-04) → 422 antes de reservar', async () => { const h = (await slots(4))[3]; const r = await api(T.admision01, 'POST', '/api/v1/reserva-cita/reservas', { documento: '46678899', iafas: 'IAFAS-04', medicoId: h.medicoId, inicio: h.inicio, version: h.version }); debe(r.status === 422 && r.body.codigo === 'COBERTURA_NO_VIGENTE', r.status); });
  await prueba('Caché de cobertura de 15 minutos', async () => {
    const pid = citaIdem.pacienteId; const b = { pacienteId: pid, iafas: 'IAFAS-01', prestacion: 'CONSULTA' };
    const r = await api(T.admin01, 'POST', '/api/v1/cobertura/verificaciones', b); debe(r.body.origen === 'CACHE', r.body.origen); return `origen ${r.body.origen}`;
  });
  await prueba('Paciente que no está en el EMPI se importa del HIS (estrangulador)', async () => { const r = await api(T.admin01, 'GET', '/api/v1/paciente-identidad/pacientes?documento=09876543'); debe(r.status === 200 && ['IMPORTADO_DEL_HIS', 'EMPI'].includes(r.body.resolucion), r.status); return r.body.resolucion; });

  console.log('\nESB, resiliencia y eventos (sección 7)'); grupo = '\nESB, resiliencia y eventos (sección 7)'.trim();
  await prueba('Circuit breaker: con IAFAS-03 caída, tras 3 fallos responde PENDIENTE sin esperar', async () => {
    const pid = (await api(T.admin01, 'GET', '/api/v1/paciente-identidad/pacientes?documento=09876543')).body.pacienteId;
    await admin(T.admin01, 'POST', '/aseguradoras/admin/estado', { iafas: 'IAFAS-03', estado: 'CAIDA' });
    for (let i = 0; i < 3; i++) await api(T.admin01, 'POST', '/api/v1/cobertura/verificaciones', { pacienteId: pid, iafas: 'IAFAS-03', prestacion: 'LABORATORIO', forzarEnLinea: true });
    const t = Date.now(); const r = await api(T.admin01, 'POST', '/api/v1/cobertura/verificaciones', { pacienteId: pid, iafas: 'IAFAS-03', prestacion: 'LABORATORIO', forzarEnLinea: true });
    const ms = Date.now() - t; const c = (await admin(T.admin01, 'GET', '/esb/esb/circuitos')).body.find((x) => x.nombre === 'IAFAS-03');
    await admin(T.admin01, 'POST', '/aseguradoras/admin/estado', { iafas: 'IAFAS-03', estado: 'OK' });
    debe(r.body.estado === 'PENDIENTE' && c.estado === 'ABIERTO' && ms < 500, `${r.body.estado} ${c.estado} ${ms} ms`); return `PENDIENTE en ${ms} ms, circuito ${c.estado}`;
  });
  await prueba('Archivo del LIS con formato cambiado → cola de errores y alerta (no falla en silencio)', async () => {
    const antes = (await admin(T.admin01, 'GET', '/esb/esb/errores')).body.length;
    await admin(T.admin01, 'POST', '/lis/admin/formato', { formato: 'V2' });
    const pid = citaIdem.pacienteId;
    await api(T.medico01, 'POST', '/api/v1/ciclo-orden-resultado/ordenes', { pacienteId: pid, tipo: 'LAB', examenes: ['2160-0'] });
    await esperar(1500); await admin(T.admin01, 'POST', '/lis/admin/procesar', {});
    await hasta(async () => (await admin(T.admin01, 'GET', '/esb/esb/errores')).body.length > antes, { max: 20000, que: 'error de integración' });
    await admin(T.admin01, 'POST', '/lis/admin/formato', { formato: 'V1' });
    const alerta = await hasta(async () => (await api(T.admin01, 'GET', '/api/v1/notificacion/notificaciones')).body.find((n) => n.plantilla === 'ALERTA_INTEGRACION'), { max: 10000, que: 'alerta' });
    return alerta.mensaje.slice(0, 90);
  });
  await prueba('Orden de laboratorio: 202 y resultado por evento ResultadoValidado', async () => {
    const r = await api(T.medico01, 'POST', '/api/v1/ciclo-orden-resultado/ordenes', { pacienteId: citaIdem.pacienteId, tipo: 'LAB', examenes: ['718-7', '2093-3'] });
    debe(r.status === 202, r.status); await esperar(1500); await admin(T.admin01, 'POST', '/lis/admin/procesar', {});
    const o = await hasta(async () => { const x = (await api(T.medico01, 'GET', `/api/v1/ciclo-orden-resultado/ordenes/${r.body.ordenId}`)).body; return x.resultados?.length === 2 && x; }, { max: 30000, que: 'resultado' });
    return o.resultados.map((x) => `${x.descripcion}=${x.valor}`).join(', ');
  });
  await prueba('Sin stock suficiente → 409 al dispensar', async () => {
    const rec = await api(T.medico01, 'POST', '/api/v1/dispensacion-receta/recetas', { pacienteId: citaIdem.pacienteId, sede: 'MORRO_SOLAR', items: [{ codigo: 'MED-0008', cantidad: 99 }] });
    const r = await api(T.farmacia01, 'POST', '/api/v1/dispensacion-receta/dispensaciones', { recetaId: rec.body.id }); debe(r.status === 409 && r.body.codigo === 'SIN_STOCK', `${r.status} ${r.body.codigo}`); return r.body.detail;
  });
  await prueba('Liquidación sin autorización previa → glosa de la aseguradora', async () => {
    const r = await api(T.convenios01, 'POST', '/api/v1/liquidacion-convenio/liquidaciones', { atencionId: crypto.randomUUID(), modalidad: 'CONVENIO', iafas: 'IAFAS-02', autorizacion: null, porcentajeCobertura: 0.9, prestaciones: [{ tipo: 'CONSULTA', monto: 80 }] });
    debe(r.status === 201 && r.body.glosas.length === 1, `${r.status} glosas=${r.body.glosas?.length}`); return `S/ ${r.body.montoGlosado} glosado`;
  });

  console.log('\nHistoria clínica y auditoría (RF06, RF10)'); grupo = '\nHistoria clínica y auditoría (RF06, RF10)'.trim();
  await prueba('ABAC: médico sin relación asistencial → 403', async () => { const r = await api(T.medico02, 'GET', `/api/v1/historia-clinica/resumenes/${citaIdem.pacienteId}`); debe(r.status === 403 && r.body.codigo === 'SIN_RELACION_ASISTENCIAL', r.status); });
  await prueba('Acceso de emergencia con justificación → 200, auditado como EMERGENCIA', async () => {
    const r = await api(T.medico02, 'GET', `/api/v1/historia-clinica/resumenes/${citaIdem.pacienteId}`, undefined, { 'x-acceso-emergencia': 'Paciente inconsciente en sala, requiere antecedentes' });
    debe(r.status === 200, r.status);
    await hasta(async () => (await api(T.admin01, 'GET', '/api/v1/auditoria/registros')).body.some((x) => x.tipo === 'AccesoEmergencia'), { max: 10000, que: 'registro de emergencia' });
  });
  await prueba('Bitácora encadenada por hash: íntegra', async () => { const r = await api(T.admin01, 'GET', '/api/v1/auditoria/verificacion'); debe(r.body.integra, r.body.mensaje); return `${r.body.registros} registros`; });
  await prueba('Contrato OpenAPI 3.1 publicado en el registro', async () => { const r = await api(T.admin01, 'GET', '/api/v1/registro/servicios/cobertura/contrato'); debe(r.body.openapi === '3.1.0' && r.body.paths['/verificaciones'], 'sin contrato'); return `${Object.keys(r.body.paths).length} rutas`; });

  console.log(`\n${ok} pruebas superadas, ${fallos} con fallas\n`);
  const fsx = require('fs'); const px = require('path'); const { DATOS } = require('../lib/config');
  fsx.mkdirSync(px.join(DATOS, 'evidencia'), { recursive: true });
  fsx.writeFileSync(px.join(DATOS, 'evidencia', 'pruebas.json'), JSON.stringify({ fecha: new Date().toISOString(), superadas: ok, fallas: fallos, pruebas: registro }, null, 2));
  process.exit(fallos ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
