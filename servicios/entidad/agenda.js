// SVC-Agenda: horarios por médico y sede, con bloqueo optimista (dos reservas sobre el mismo horario no
// pueden confirmarse: la segunda recibe 409) y control de citas duplicadas del mismo paciente.
const { crearServicio } = require('../../lib/servicio');

const s = crearServicio({ id: 'agenda', responsable: 'Jefe de admisión + TI', sla: 'p95 < 300 ms; 99,5 %', descripcion: 'Citas (FHIR Appointment)',
  consumidores: ['PRC-ReservaCita', 'PRC-AdmisionPaciente', 'SVC-HistoriaClinica'] });
const A = s.almacen;

const MEDICOS = [
  { id: 'MED-01', usuario: 'medico01', nombre: 'Dr. Carlos Paredes', especialidad: 'MEDICINA_INTERNA', sede: 'MORRO_SOLAR' },
  { id: 'MED-02', usuario: 'medico02', nombre: 'Dra. Lucía Vega', especialidad: 'DERMATOLOGIA', sede: 'LOS_OLIVOS' },
  { id: 'MED-03', usuario: 'medico03', nombre: 'Dr. Raúl Chávez', especialidad: 'CARDIOLOGIA', sede: 'CAMINOS_DEL_INCA' },
  { id: 'MED-04', usuario: 'medico04', nombre: 'Dra. Elena Ruiz', especialidad: 'MEDICINA_INTERNA', sede: 'LOS_OLIVOS' },
];
const iso = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

// Genera horarios de 20 minutos para los próximos 5 días hábiles (08:00–13:00)
function sembrarHorarios() {
  const hoy = new Date(); hoy.setSeconds(0, 0); const nuevos = [];
  for (let d = 0, n = 0; n < 5; d++) {
    const dia = new Date(hoy); dia.setDate(hoy.getDate() + d);
    if ([0, 6].includes(dia.getDay())) continue; n++;
    for (const m of MEDICOS) for (let min = 8 * 60; min < 13 * 60; min += 20) {
      const h = new Date(dia); h.setHours(Math.floor(min / 60), min % 60, 0, 0);
      if (h < hoy) continue;
      const inicio = iso(h);
      if (!A.obtener('horarios', `${m.id}|${inicio}`)) nuevos.push({ id: `${m.id}|${inicio}`, medicoId: m.id, inicio, estado: 'LIBRE' });
    }
  }
  if (nuevos.length) A.guardarVarios('horarios', nuevos);
}
sembrarHorarios();
setInterval(sembrarHorarios, 3600000);

s.ruta('GET', '/medicos', { alcances: ['agenda:read'], resumen: 'Médicos y especialidades' }, () => MEDICOS);
s.ruta('GET', '/disponibilidad', { alcances: ['agenda:read'], resumen: 'Horarios libres (con versión para el bloqueo optimista)', rf: 'RF02' }, (ctx) => {
  const meds = MEDICOS.filter((m) => (!ctx.query.especialidad || m.especialidad === ctx.query.especialidad) && (!ctx.query.sede || m.sede === ctx.query.sede) && (!ctx.query.medicoId || m.id === ctx.query.medicoId));
  const ahora = iso(new Date());
  return A.listar('horarios', (h) => h.estado === 'LIBRE' && h.inicio > ahora && meds.some((m) => m.id === h.medicoId) && (!ctx.query.fecha || h.inicio.startsWith(ctx.query.fecha)))
    .sort((a, b) => a.inicio.localeCompare(b.inicio)).slice(0, Number(ctx.query.limite || 12))
    .map((h) => ({ medicoId: h.medicoId, medico: MEDICOS.find((m) => m.id === h.medicoId).nombre, sede: MEDICOS.find((m) => m.id === h.medicoId).sede, inicio: h.inicio, version: h._version }));
});
s.ruta('POST', '/citas', { alcances: ['agenda:write'], resumen: 'Reserva un horario con bloqueo optimista', rf: 'RF02',
  esquema: { type: 'object', required: ['pacienteId', 'medicoId', 'inicio', 'version'], properties: { version: { type: 'integer' } } } }, (ctx) => {
  const { pacienteId, medicoId, inicio, version, modalidad, coberturaId, iafas } = ctx.body;
  const med = MEDICOS.find((m) => m.id === medicoId) || s.problema(404, 'MEDICO', 'Médico inexistente');
  const dup = A.listar('citas', (c) => c.pacienteId === pacienteId && c.especialidad === med.especialidad && c.inicio.slice(0, 10) === inicio.slice(0, 10) && ['RESERVADA', 'LLEGO'].includes(c.estado))[0];
  if (dup) s.problema(409, 'CITA_DUPLICADA', 'El paciente ya tiene una cita de esa especialidad ese día', dup.id);
  const h = A.obtener('horarios', `${medicoId}|${inicio}`) || s.problema(404, 'HORARIO', 'Horario inexistente');
  if (h.estado !== 'LIBRE') s.problema(409, 'HORARIO_OCUPADO', 'El horario ya fue tomado por otra reserva');
  A.guardar('horarios', { ...h, estado: 'OCUPADO' }, { versionEsperada: version }); // lanza 409 si otro llegó antes
  const cita = A.guardar('citas', { id: A.id(), pacienteId, medicoId, medico: med.nombre, medicoUsuario: med.usuario, especialidad: med.especialidad,
    sede: med.sede, inicio, estado: 'RESERVADA', modalidad: modalidad || 'CONVENIO', coberturaId: coberturaId || null, iafas: iafas || null, creada: new Date().toISOString() });
  return { status: 201, body: cita };
});
s.ruta('GET', '/citas/:id', { alcances: ['agenda:read'] }, (ctx) => A.obtener('citas', ctx.params.id) || s.problema(404, 'CITA', 'Cita inexistente'));
s.ruta('GET', '/citas', { alcances: ['agenda:read'], resumen: 'Citas por paciente, médico o fecha' }, (ctx) =>
  A.listar('citas', (c) => (!ctx.query.pacienteId || c.pacienteId === ctx.query.pacienteId) && (!ctx.query.medicoUsuario || c.medicoUsuario === ctx.query.medicoUsuario) && (!ctx.query.fecha || c.inicio.startsWith(ctx.query.fecha)))
    .sort((a, b) => a.inicio.localeCompare(b.inicio)));
s.ruta('POST', '/citas/:id/estado', { alcances: ['agenda:write'], resumen: 'Cambia el estado de la cita',
  esquema: { type: 'object', required: ['estado'], properties: { estado: { enum: ['LLEGO', 'ATENDIDA', 'ANULADA'] } } } }, (ctx) => {
  const c = A.obtener('citas', ctx.params.id) || s.problema(404, 'CITA', 'Cita inexistente');
  const transiciones = { RESERVADA: ['LLEGO', 'ANULADA'], LLEGO: ['ATENDIDA'], ATENDIDA: [], ANULADA: [] };
  if (!transiciones[c.estado].includes(ctx.body.estado)) s.problema(422, 'TRANSICION_INVALIDA', `No se puede pasar de ${c.estado} a ${ctx.body.estado}`);
  if (ctx.body.estado === 'ANULADA') { const h = A.obtener('horarios', `${c.medicoId}|${c.inicio}`); if (h) A.guardar('horarios', { ...h, estado: 'LIBRE' }); }
  return A.actualizar('citas', c.id, { estado: ctx.body.estado, [`${ctx.body.estado.toLowerCase()}En`]: new Date().toISOString(), ...(ctx.body.extra || {}) });
});
// Relación médico-paciente para la autorización por contexto (ABAC) de la historia clínica
s.ruta('GET', '/relaciones', { alcances: ['agenda:read'], resumen: '¿El médico atiende o atendió al paciente en los últimos 90 días?' }, (ctx) => {
  const limite = new Date(Date.now() - 90 * 86400000).toISOString();
  const citas = A.listar('citas', (c) => c.pacienteId === ctx.query.pacienteId && c.medicoUsuario === ctx.query.medicoUsuario && c.estado !== 'ANULADA' && c.inicio >= limite.slice(0, 16));
  return { relacion: citas.length > 0, citas: citas.length };
});

module.exports = s;
