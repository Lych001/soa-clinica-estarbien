// SVC-Cobertura: verifica la cobertura ante la IAFAS a través del ESB. La respuesta vale 15 minutos (caché).
// Si la aseguradora no responde (circuito abierto), responde PENDIENTE para no detener la admisión.
// La regla "¿requiere autorización específica?" se evalúa con una tabla de decisión (DMN) editable por convenios.
const { crearServicio } = require('../../lib/servicio');
const { TIEMPOS } = require('../../lib/config');
const DMN = require('../../procesos/requiere-autorizacion.dmn.json');

const s = crearServicio({ id: 'cobertura', responsable: 'Líder de convenios + TI', sla: 'p95 < 2 s en línea; < 200 ms en caché',
  descripcion: 'Cobertura del asegurado (FHIR Coverage)', consumidores: ['PRC-ReservaCita', 'PRC-AdmisionPaciente', 'PRC-LiquidacionConvenio'] });
const A = s.almacen;

const CONVENIOS = [
  { iafas: 'IAFAS-01', nombre: 'Aseguradora Pacífico Salud (SOAP)' }, { iafas: 'IAFAS-02', nombre: 'Rímac Vida Plus (REST)' },
  { iafas: 'IAFAS-03', nombre: 'La Positiva EPS (SOAP)' }, { iafas: 'IAFAS-04', nombre: 'Mapfre Salud (REST)' },
];

// Evaluador de la tabla de decisión (política de acierto FIRST)
function decidir(entrada) {
  for (const regla of DMN.reglas) {
    if (Object.entries(regla.si).every(([k, v]) => v === '-' || v === entrada[k])) return { ...regla.entonces, regla: regla.id };
  }
  return { ...DMN.porDefecto, regla: 'por-defecto' };
}

s.ruta('GET', '/convenios', { alcances: ['cobertura:read'] }, () => CONVENIOS);
s.ruta('POST', '/verificaciones', { alcances: ['cobertura:read'], resumen: 'Verifica cobertura (RF03)', rf: 'RF03',
  esquema: { type: 'object', required: ['pacienteId', 'iafas', 'prestacion'], properties: {
    iafas: { enum: CONVENIOS.map((c) => c.iafas) }, prestacion: { enum: ['CONSULTA', 'LABORATORIO', 'IMAGENES', 'FARMACIA'] }, forzarEnLinea: { type: 'boolean' } } } }, async (ctx) => {
  const { pacienteId, iafas, prestacion, forzarEnLinea } = ctx.body;
  const limite = Date.now() - TIEMPOS.coberturaCacheMin * 60000;
  const cache = A.listar('verificaciones', (v) => v.pacienteId === pacienteId && v.iafas === iafas && v.prestacion === prestacion && v.estado !== 'PENDIENTE' && Date.parse(v.fecha) > limite)
    .sort((a, b) => b.fecha.localeCompare(a.fecha))[0];
  if (cache && !forzarEnLinea) return { ...cache, origen: 'CACHE' };
  const pac = await s.llamar('paciente-identidad', 'GET', `/pacientes/${pacienteId}`);
  if (!pac.ok) s.problema(422, 'PACIENTE', 'Paciente no válido');
  const r = await s.llamar('esb', 'POST', '/esb/cobertura/v1/consultas', { body: { documento: pac.body.numeroDocumento, iafas, prestacion } });
  let v;
  if (r.ok) {
    v = { id: A.id(), pacienteId, iafas, prestacion, estado: r.body.estado, plan: r.body.plan, porcentajeCobertura: r.body.porcentajeCobertura,
      copago: r.body.copago, numeroAutorizacion: r.body.numeroAutorizacion, canal: r.body.canal, fecha: new Date().toISOString(), origen: 'EN_LINEA' };
  } else if (r.status === 503) {
    v = { id: A.id(), pacienteId, iafas, prestacion, estado: 'PENDIENTE', copago: null, numeroAutorizacion: null, fecha: new Date().toISOString(), origen: 'PENDIENTE',
      nota: 'Aseguradora no disponible: autorización provisional; no se liquida hasta confirmar' };
  } else s.problema(502, 'IAFAS_ERROR', 'Error al consultar la aseguradora', JSON.stringify(r.body));
  v.decision = decidir({ iafas, prestacion });
  A.guardar('verificaciones', v);
  s.auditar('verificar', 'Coverage', { paciente: pacienteId });
  return v;
});
s.ruta('GET', '/verificaciones/:id', { alcances: ['cobertura:read'] }, (ctx) => A.obtener('verificaciones', ctx.params.id) || s.problema(404, 'NO_EXISTE', 'No existe'));
s.ruta('GET', '/autorizaciones', { alcances: ['cobertura:read'], resumen: 'Autorizaciones vigentes de un paciente' }, (ctx) =>
  A.listar('verificaciones', (v) => v.pacienteId === ctx.query.pacienteId && v.numeroAutorizacion));
s.ruta('GET', '/tabla-decision', { alcances: ['cobertura:read'], resumen: 'Tabla DMN vigente' }, () => DMN);

module.exports = s;
