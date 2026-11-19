// PRC-ReservaCita: compone SVC-PacienteIdentidad → SVC-Cobertura → SVC-Agenda (Figura 6 del informe).
// No confirma una cita sin identidad resuelta; con Idempotency-Key, reintentar no duplica la cita.
const { crearServicio } = require('../../lib/servicio');

const s = crearServicio({ id: 'reserva-cita', descripcion: 'Reserva con identidad y cobertura validadas antes de atender', consumidores: ['Portal', 'App', 'Motor BPM'] });
const A = s.almacen;

async function paso(pasos, nombre, fn) {
  const t = Date.now();
  try { const r = await fn(); pasos.push({ paso: nombre, ms: Date.now() - t, ok: true }); return r; }
  catch (e) { pasos.push({ paso: nombre, ms: Date.now() - t, ok: false, error: e.titulo || e.message }); throw e; }
}
const exigir = (r, titulo) => { if (!r.ok) s.problema(r.status, r.body?.codigo || 'ERROR', r.body?.title || titulo, r.body?.detail); return r.body; };

async function identificarYCubrir({ documento, iafas, prestacion = 'CONSULTA' }, usuario, pasos) {
  if (usuario?.roles?.includes('paciente') && usuario.pacienteDoc !== documento) s.problema(403, 'OTRO_PACIENTE', 'Un paciente solo puede reservar para sí mismo');
  const paciente = await paso(pasos, 'SVC-PacienteIdentidad: identificar', async () => exigir(await s.llamar('paciente-identidad', 'GET', `/pacientes?documento=${documento}`), 'Paciente no identificado'));
  let cobertura = null;
  if (iafas) cobertura = await paso(pasos, `SVC-Cobertura: verificar con ${iafas}`, async () => exigir(await s.llamar('cobertura', 'POST', '/verificaciones', { body: { pacienteId: paciente.pacienteId, iafas, prestacion } }), 'Error de cobertura'));
  const vigente = !iafas || ['VIGENTE', 'PENDIENTE'].includes(cobertura.estado);
  return { paciente, cobertura, vigente };
}

s.ruta('POST', '/prevalidaciones', { alcances: ['reservas:write'], resumen: 'Identidad + cobertura antes de reservar',
  esquema: { type: 'object', required: ['documento'], properties: { documento: { type: 'string', pattern: '^[0-9]{8}$' } } } }, async (ctx) => {
  const pasos = [];
  const r = await identificarYCubrir(ctx.body, ctx.usuario, pasos);
  return { ...r, pasos };
});

s.ruta('POST', '/reservas', { alcances: ['reservas:write'], resumen: 'Reserva una cita (RF02, RF03)', rf: 'RF02',
  esquema: { type: 'object', required: ['documento', 'medicoId', 'inicio', 'version'], properties: {
    documento: { type: 'string', pattern: '^[0-9]{8}$' }, iafas: { type: ['string', 'null'] }, aceptaParticular: { type: 'boolean' } } } }, async (ctx) => {
  const clave = ctx.headers['idempotency-key'] || s.problema(400, 'FALTA_IDEMPOTENCY_KEY', 'Toda operación que crea recursos requiere Idempotency-Key');
  const previa = A.obtener('idempotencia', clave);
  if (previa) return { status: 200, body: { ...previa.respuesta, repetida: true } };
  const pasos = [];
  const b = ctx.body;
  const { paciente, cobertura, vigente } = await identificarYCubrir(b, ctx.usuario, pasos);
  if (!vigente && !b.aceptaParticular) s.problema(422, 'COBERTURA_NO_VIGENTE', `Cobertura ${cobertura.estado} con ${b.iafas}`, 'Ofrezca la atención particular antes de reservar');
  const modalidad = vigente && b.iafas ? 'CONVENIO' : 'PARTICULAR';
  const cita = await paso(pasos, 'SVC-Agenda: reservar con bloqueo optimista', async () => exigir(await s.llamar('agenda', 'POST', '/citas', { body: {
    pacienteId: paciente.pacienteId, medicoId: b.medicoId, inicio: b.inicio, version: b.version, modalidad, iafas: modalidad === 'CONVENIO' ? b.iafas : null,
    coberturaId: modalidad === 'CONVENIO' ? cobertura?.id : null } }), 'No se pudo reservar'));
  const copago = modalidad === 'CONVENIO' ? (cobertura?.copago ?? 0) : 80;
  s.publicar('CitaReservada', { citaId: cita.id, pacienteId: paciente.pacienteId, paciente: { nombre: `${paciente.nombres} ${paciente.apellidos}` },
    especialidad: cita.especialidad, sede: cita.sede, inicio: cita.inicio, modalidad, iafas: cita.iafas, coberturaEstado: cobertura?.estado || null, copago }, cita.id);
  pasos.push({ paso: 'Evento CitaReservada → SVC-Notificacion (asíncrono)', ms: 0, ok: true });
  const respuesta = { cita, paciente: { pacienteId: paciente.pacienteId, nombre: `${paciente.nombres} ${paciente.apellidos}`, resolucion: paciente.resolucion, posiblesDuplicados: paciente.posiblesDuplicados },
    cobertura, modalidad, copago, pasos };
  A.guardar('idempotencia', { id: clave, respuesta });
  return { status: 201, body: respuesta };
});

s.ruta('POST', '/reservas/:citaId/anulacion', { alcances: ['reservas:write'], resumen: 'Compensación: libera el horario' }, async (ctx) => {
  const r = await s.llamar('agenda', 'POST', `/citas/${ctx.params.citaId}/estado`, { body: { estado: 'ANULADA' } });
  return exigir(r, 'No se pudo anular');
});

module.exports = s;
