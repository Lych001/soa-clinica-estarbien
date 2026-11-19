// PRC-AdmisionPaciente: registra la llegada. Revalida la cobertura si la consulta tiene más de 15 minutos
// y deja la autorización registrada antes de atender (punto de dolor 2).
const { crearServicio } = require('../../lib/servicio');
const { TIEMPOS } = require('../../lib/config');

const s = crearServicio({ id: 'admision-paciente', descripcion: 'Check-in con autorización emitida', consumidores: ['Admisión', 'Motor BPM'] });
const exigir = (r, t) => { if (!r.ok) s.problema(r.status, r.body?.codigo || 'ERROR', r.body?.title || t, r.body?.detail); return r.body; };

s.ruta('POST', '/admisiones', { alcances: ['admision:write'], resumen: 'Registra la llegada del paciente',
  esquema: { type: 'object', required: ['citaId'] } }, async (ctx) => {
  const cita = exigir(await s.llamar('agenda', 'GET', `/citas/${ctx.body.citaId}`), 'Cita inexistente');
  if (cita.estado !== 'RESERVADA') s.problema(422, 'CITA_NO_RESERVADA', `La cita está ${cita.estado}`);
  let cobertura = null, revalidada = false;
  if (cita.modalidad === 'CONVENIO') {
    cobertura = exigir(await s.llamar('cobertura', 'GET', `/verificaciones/${cita.coberturaId}`), 'Cobertura no encontrada');
    const antigua = Date.now() - Date.parse(cobertura.fecha) > TIEMPOS.coberturaCacheMin * 60000;
    if (antigua || cobertura.estado === 'PENDIENTE') {
      cobertura = exigir(await s.llamar('cobertura', 'POST', '/verificaciones', { body: { pacienteId: cita.pacienteId, iafas: cita.iafas, prestacion: 'CONSULTA', forzarEnLinea: true } }), 'Error de cobertura');
      revalidada = true;
    }
  }
  const turno = (await s.llamar('agenda', 'GET', `/citas?fecha=${cita.inicio.slice(0, 10)}`)).body.filter((c) => c.estado === 'LLEGO' && c.sede === cita.sede).length + 1;
  exigir(await s.llamar('agenda', 'POST', `/citas/${cita.id}/estado`, { body: { estado: 'LLEGO' } }), 'No se pudo registrar la llegada');
  const datos = { atencionId: cita.id, citaId: cita.id, pacienteId: cita.pacienteId, sede: cita.sede, especialidad: cita.especialidad, medicoUsuario: cita.medicoUsuario,
    modalidad: cita.modalidad, iafas: cita.iafas, coberturaEstado: cobertura?.estado || null, autorizacion: cobertura?.numeroAutorizacion || null,
    porcentajeCobertura: cobertura?.porcentajeCobertura ?? 0, copago: cobertura?.copago ?? null, turno: `${cita.sede.slice(0, 2)}-${String(turno).padStart(3, '0')}` };
  s.publicar('PacienteAdmitido', datos, cita.id);
  return { ...datos, coberturaRevalidada: revalidada };
});

module.exports = s;
