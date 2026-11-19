// SVC-Receta: receta electrónica validada contra el petitorio (RF07). Una receta se dispensa una sola vez.
const { crearServicio } = require('../../lib/servicio');

const s = crearServicio({ id: 'receta', descripcion: 'Recetas (FHIR MedicationRequest)', consumidores: ['PRC-DispensacionReceta', 'SVC-HistoriaClinica'] });
const A = s.almacen;

s.ruta('POST', '/recetas', { alcances: ['recetas:write'], resumen: 'Emite una receta electrónica (RF07)', rf: 'RF07',
  esquema: { type: 'object', required: ['pacienteId', 'items'], properties: { items: { type: 'array', minItems: 1, items: { type: 'object', required: ['codigo', 'cantidad'] } } } } }, async (ctx) => {
  const b = ctx.body;
  const v = await s.llamar('terminologia', 'POST', '/validaciones', { body: { catalogo: 'petitorio', codigos: b.items.map((i) => i.codigo) } });
  if (v.body.invalidos.length) s.problema(422, 'FUERA_DE_PETITORIO', 'Medicamentos fuera del petitorio', v.body.invalidos.join(', '));
  const items = b.items.map((i) => ({ ...i, descripcion: v.body.validos.find((x) => x.codigo === i.codigo).descripcion, precio: v.body.validos.find((x) => x.codigo === i.codigo).precio }));
  const r = A.guardar('recetas', { id: A.id(), resourceType: 'MedicationRequest', pacienteId: b.pacienteId, atencionId: b.atencionId || null, sede: b.sede || 'MORRO_SOLAR',
    medico: ctx.usuario?.sub || b.medico, items, estado: 'VIGENTE', emitida: new Date().toISOString(), vence: new Date(Date.now() + 7 * 86400000).toISOString() });
  s.publicar('RecetaEmitida', { recetaId: r.id, pacienteId: r.pacienteId, atencionId: r.atencionId, sede: r.sede, items }, r.id);
  return { status: 201, body: r };
});
s.ruta('GET', '/recetas/:id', { alcances: ['recetas:read'] }, (ctx) => A.obtener('recetas', ctx.params.id) || s.problema(404, 'RECETA', 'Receta inexistente'));
s.ruta('GET', '/recetas', { alcances: ['recetas:read'] }, (ctx) =>
  A.listar('recetas', (r) => (!ctx.query.pacienteId || r.pacienteId === ctx.query.pacienteId) && (!ctx.query.estado || r.estado === ctx.query.estado)).sort((a, b) => b.emitida.localeCompare(a.emitida)));
s.ruta('POST', '/recetas/:id/dispensada', { alcances: ['recetas:write'], resumen: 'Marca la receta como dispensada (una sola vez)' }, (ctx) => {
  const r = A.obtener('recetas', ctx.params.id) || s.problema(404, 'RECETA', 'Receta inexistente');
  if (r.estado === 'DISPENSADA') s.problema(409, 'YA_DISPENSADA', 'La receta ya fue dispensada');
  if (Date.parse(r.vence) < Date.now()) s.problema(422, 'RECETA_VENCIDA', 'La receta venció');
  return A.guardar('recetas', { ...r, estado: 'DISPENSADA', dispensada: new Date().toISOString() }, { versionEsperada: r._version });
});

module.exports = s;
