// Broker de mensajería (cumple el rol de RabbitMQ): exchange clinico.eventos con publicación-suscripción,
// colas durables por suscriptor, entrega al menos una vez con reintentos y cola de mensajes fallidos (DLQ).
const { crearServicio } = require('../../lib/servicio');
const { llamar } = require('../../lib/cliente');

const s = crearServicio({ id: 'broker', descripcion: 'Exchange clinico.eventos (CloudEvents 1.0)' });
const A = s.almacen;
const MAX_INTENTOS = 6;

const coincide = (tipos, tipo) => tipos.includes('*') || tipos.includes(tipo);

s.ruta('POST', '/suscripciones', { alcances: ['eventos:publicar'], resumen: 'Declara la cola de un suscriptor' }, (ctx) => {
  const { servicio, url, tipos } = ctx.body;
  A.guardar('suscripciones', { id: servicio, servicio, url, tipos });
  s.log(`cola declarada: ${servicio} ← ${tipos.length} tipos de evento`);
  return { ok: true };
});
s.ruta('GET', '/suscripciones', { alcances: ['plataforma:admin'] }, () => A.listar('suscripciones'));

s.ruta('POST', '/publicar', { alcances: ['eventos:publicar'], resumen: 'Publica un CloudEvent en clinico.eventos',
  esquema: { type: 'object', required: ['specversion', 'id', 'type', 'source', 'data'] } }, (ctx) => {
  const ev = ctx.body;
  if (A.obtener('vistos', ev.id)) return { duplicado: true }; // el productor reintentó: no se duplica
  A.guardar('vistos', { id: ev.id });
  A.anexar('eventos', ev);
  const subs = A.listar('suscripciones', (x) => coincide(x.tipos, ev.type));
  for (const sub of subs) {
    A.guardar('entregas', { id: `${ev.id}:${sub.servicio}`, evento: ev, servicio: sub.servicio, url: sub.url,
      estado: 'PENDIENTE', intentos: 0, proximo: Date.now(), creado: Date.now() });
  }
  return { status: 202, body: { aceptado: true, suscriptores: subs.map((x) => x.servicio) } };
});

let ocupado = false;
async function entregar() {
  if (ocupado) return; ocupado = true;
  try {
    const pendientes = A.listar('entregas', (e) => e.estado === 'PENDIENTE' && e.proximo <= Date.now());
    await Promise.all(pendientes.map(async (e) => {
      let r = null, error;
      try { r = await llamar('broker', e.url, 'POST', '', { body: e.evento, headers: { 'x-correlation-id': e.evento.correlationid || e.evento.id }, timeoutMs: 10000 }); }
      catch (err) { error = err.message; }
      if (r && r.ok) return A.actualizar('entregas', e.id, { estado: 'ENTREGADO', intentos: e.intentos + 1, entregado: Date.now() });
      const intentos = e.intentos + 1;
      const motivo = error || `HTTP ${r?.status} ${JSON.stringify(r?.body)?.slice(0, 160)}`;
      if (intentos >= MAX_INTENTOS) { s.log(`DLQ ← ${e.evento.type} para ${e.servicio}: ${motivo}`); return A.actualizar('entregas', e.id, { estado: 'DLQ', intentos, motivo }); }
      A.actualizar('entregas', e.id, { intentos, motivo, proximo: Date.now() + 1000 * 2 ** (intentos - 1) }); // espera creciente
    }));
  } finally { ocupado = false; }
}
setInterval(entregar, 400);

s.ruta('GET', '/colas', { alcances: ['plataforma:admin'], resumen: 'Estado de las colas por suscriptor' }, () => {
  const res = {};
  for (const e of A.listar('entregas')) {
    const c = res[e.servicio] ||= { servicio: e.servicio, PENDIENTE: 0, ENTREGADO: 0, DLQ: 0 };
    c[e.estado]++;
  }
  return Object.values(res);
});
s.ruta('GET', '/dlq', { alcances: ['plataforma:admin'] }, () =>
  A.listar('entregas', (e) => e.estado === 'DLQ').map((e) => ({ id: e.id, tipo: e.evento.type, servicio: e.servicio, intentos: e.intentos, motivo: e.motivo })));
s.ruta('POST', '/dlq/:id/reintentar', { alcances: ['plataforma:admin'] }, (ctx) => {
  A.actualizar('entregas', ctx.params.id, { estado: 'PENDIENTE', intentos: 0, proximo: Date.now() });
  return { reencolado: true };
});
s.ruta('GET', '/eventos', { alcances: ['plataforma:admin'], resumen: 'Últimos eventos publicados' }, (ctx) =>
  A.leerAnexos('eventos').slice(-Number(ctx.query.ultimos || 40)).reverse()
    .map((e) => ({ id: e.id, tipo: e.type.replace('pe.estarbien.', ''), fuente: e.source, hora: e.time, sujeto: e.subject, correlationId: e.correlationid })));

module.exports = s;
