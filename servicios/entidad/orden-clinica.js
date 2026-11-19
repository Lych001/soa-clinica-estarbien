// SVC-OrdenClinica: órdenes de laboratorio e imágenes con códigos LOINC validados (RF04).
// Estados: REGISTRADA → EN_PROCESO → RESULTADO_DISPONIBLE → REVISADA → CERRADA. Publica OrdenRegistrada.
const { crearServicio } = require('../../lib/servicio');

const s = crearServicio({ id: 'orden-clinica', responsable: 'Líder de laboratorio + TI', descripcion: 'Órdenes clínicas (FHIR ServiceRequest)', consumidores: ['PRC-CicloOrdenResultado'] });
const A = s.almacen;
const TRANSICIONES = { REGISTRADA: ['EN_PROCESO', 'RESULTADO_DISPONIBLE', 'ANULADA'], EN_PROCESO: ['RESULTADO_DISPONIBLE', 'ANULADA'], RESULTADO_DISPONIBLE: ['REVISADA'], REVISADA: ['CERRADA'], CERRADA: [], ANULADA: [] };

s.ruta('POST', '/ordenes', { alcances: ['ordenes:write'], resumen: 'Registra una orden (RF04)', rf: 'RF04',
  esquema: { type: 'object', required: ['pacienteId', 'tipo', 'examenes', 'paciente'], properties: {
    tipo: { enum: ['LAB', 'IMG'] }, examenes: { type: 'array', minItems: 1, items: { type: 'string' } }, prioridad: { enum: ['RUTINA', 'URGENTE'] } } } }, async (ctx) => {
  const b = ctx.body;
  const v = await s.llamar('terminologia', 'POST', '/validaciones', { body: { catalogo: 'loinc', codigos: b.examenes } });
  if (v.body.invalidos.length) s.problema(422, 'CODIGO_INVALIDO', 'Códigos LOINC inexistentes', v.body.invalidos.join(', '));
  const malTipo = v.body.validos.filter((x) => x.tipo !== b.tipo);
  if (malTipo.length) s.problema(422, 'TIPO_INCOHERENTE', `Estos códigos no son de tipo ${b.tipo}`, malTipo.map((x) => x.codigo).join(', '));
  const o = A.guardar('ordenes', { id: A.id(), resourceType: 'ServiceRequest', pacienteId: b.pacienteId, atencionId: b.atencionId || null, tipo: b.tipo,
    examenes: v.body.validos.map((x) => ({ codigo: x.codigo, descripcion: x.descripcion })), prioridad: b.prioridad || 'RUTINA',
    medico: ctx.usuario?.sub || b.medico || null, sede: b.sede || 'MORRO_SOLAR', estado: 'REGISTRADA', fecha: new Date().toISOString(), historial: [{ estado: 'REGISTRADA', en: new Date().toISOString() }] });
  s.publicar('OrdenRegistrada', { ordenId: o.id, tipo: o.tipo, atencionId: o.atencionId, pacienteId: o.pacienteId, paciente: b.paciente,
    examenes: o.examenes, prioridad: o.prioridad, sede: o.sede, medico: o.medico, fecha: o.fecha }, o.id);
  return { status: 201, body: o };
});
s.ruta('GET', '/ordenes/:id', { alcances: ['ordenes:read'] }, (ctx) => A.obtener('ordenes', ctx.params.id) || s.problema(404, 'ORDEN', 'Orden inexistente'));
s.ruta('GET', '/ordenes', { alcances: ['ordenes:read'] }, (ctx) =>
  A.listar('ordenes', (o) => (!ctx.query.pacienteId || o.pacienteId === ctx.query.pacienteId) && (!ctx.query.atencionId || o.atencionId === ctx.query.atencionId) && (!ctx.query.estado || o.estado === ctx.query.estado))
    .sort((a, b) => b.fecha.localeCompare(a.fecha)).slice(0, 50));
s.ruta('POST', '/ordenes/:id/estado', { alcances: ['ordenes:write'], esquema: { type: 'object', required: ['estado'] } }, (ctx) => {
  const o = A.obtener('ordenes', ctx.params.id) || s.problema(404, 'ORDEN', 'Orden inexistente');
  if (o.estado === ctx.body.estado) return o;
  if (!TRANSICIONES[o.estado].includes(ctx.body.estado)) s.problema(422, 'TRANSICION_INVALIDA', `No se puede pasar de ${o.estado} a ${ctx.body.estado}`);
  return A.actualizar('ordenes', o.id, { estado: ctx.body.estado, historial: [...o.historial, { estado: ctx.body.estado, en: new Date().toISOString() }] });
});

module.exports = s;
