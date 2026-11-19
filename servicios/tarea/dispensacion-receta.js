// PRC-DispensacionReceta: receta electrónica → reserva de stock → descuento en Farmacia → receta dispensada.
// No dispensa sin stock confirmado ni receta vigente (punto de dolor 5: cero redigitación).
const { crearServicio } = require('../../lib/servicio');

const s = crearServicio({ id: 'dispensacion-receta', descripcion: 'Dispensación con stock en línea', consumidores: ['Farmacia', 'Motor BPM'] });
const exigir = (r, t) => { if (!r.ok) s.problema(r.status, r.body?.codigo || 'ERROR', r.body?.title || t, r.body?.detail); return r.body; };

s.ruta('POST', '/recetas', { alcances: ['recetas:write'], resumen: 'Emite la receta electrónica (en nombre del médico)' }, async (ctx) =>
  ({ status: 201, body: exigir(await s.llamar('receta', 'POST', '/recetas', { body: ctx.body }), 'No se pudo emitir la receta') }));

s.ruta('POST', '/dispensaciones', { alcances: ['dispensacion:write'], roles: ['farmacia'], resumen: 'Dispensa una receta (RF07)', rf: 'RF07',
  esquema: { type: 'object', required: ['recetaId'] } }, async (ctx) => {
  const receta = exigir(await s.llamar('receta', 'GET', `/recetas/${ctx.body.recetaId}`), 'Receta inexistente');
  if (receta.estado !== 'VIGENTE') s.problema(409, 'RECETA_NO_VIGENTE', `La receta está ${receta.estado}`);
  const items = receta.items.map((i) => ({ codigo: i.codigo, cantidad: i.cantidad }));
  const reserva = exigir(await s.llamar('inventario', 'POST', '/reservas', { body: { recetaId: receta.id, sede: receta.sede, items } }), 'Sin stock');
  exigir(await s.llamar('inventario', 'POST', `/reservas/${reserva.id}/consumo`), 'No se pudo descontar el stock');
  exigir(await s.llamar('receta', 'POST', `/recetas/${receta.id}/dispensada`), 'No se pudo cerrar la receta');
  const monto = +receta.items.reduce((n, i) => n + i.cantidad * (i.precio || 0), 0).toFixed(2);
  s.publicar('RecetaDispensada', { recetaId: receta.id, pacienteId: receta.pacienteId, atencionId: receta.atencionId, sede: receta.sede, items: receta.items, monto }, receta.id);
  return { recetaId: receta.id, estado: 'DISPENSADA', reservaId: reserva.id, items: receta.items.map((i) => `${i.descripcion} x${i.cantidad}`), monto };
});

module.exports = s;
