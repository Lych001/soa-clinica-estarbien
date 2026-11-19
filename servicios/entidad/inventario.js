// SVC-Inventario: stock por sede tomado de la Farmacia (vía ADP-Farmacia) y reservas que expiran en 24 h.
const { crearServicio } = require('../../lib/servicio');

const s = crearServicio({ id: 'inventario', descripcion: 'Stock por sede y reservas', consumidores: ['PRC-DispensacionReceta'] });
const A = s.almacen;
const reservado = (codigo, sede) => A.listar('reservas', (r) => r.estado === 'ACTIVA' && r.sede === sede && Date.parse(r.expira) > Date.now())
  .reduce((n, r) => n + (r.items.find((i) => i.codigo === codigo)?.cantidad || 0), 0);

async function stock(sede) {
  const r = await s.llamar('esb', 'GET', `/esb/farmacia/v1/stock?sede=${sede}`);
  if (!r.ok) s.problema(502, 'FARMACIA_NO_DISPONIBLE', 'No se pudo leer el stock');
  return r.body.map((x) => ({ ...x, reservado: reservado(x.codigo, sede), disponible: x.cantidad - reservado(x.codigo, sede) }));
}

s.ruta('GET', '/stock', { alcances: ['inventario:read'], resumen: 'Stock disponible por sede' }, (ctx) => stock(ctx.query.sede || 'MORRO_SOLAR'));
s.ruta('POST', '/reservas', { alcances: ['inventario:write'], resumen: 'Reserva stock por 24 horas',
  esquema: { type: 'object', required: ['recetaId', 'sede', 'items'] } }, async (ctx) => {
  const { recetaId, sede, items } = ctx.body;
  const ya = A.listar('reservas', (r) => r.recetaId === recetaId && r.estado !== 'EXPIRADA')[0];
  if (ya) return ya;
  const st = await stock(sede);
  const faltan = items.filter((i) => (st.find((x) => x.codigo === i.codigo)?.disponible || 0) < i.cantidad);
  if (faltan.length) s.problema(409, 'SIN_STOCK', 'Stock insuficiente en la sede', faltan.map((f) => `${f.codigo} (pide ${f.cantidad}, hay ${st.find((x) => x.codigo === f.codigo)?.disponible || 0})`).join('; '));
  return { status: 201, body: A.guardar('reservas', { id: A.id(), recetaId, sede, items, estado: 'ACTIVA', expira: new Date(Date.now() + 86400000).toISOString() }) };
});
s.ruta('POST', '/reservas/:id/consumo', { alcances: ['inventario:write'], resumen: 'Descuenta el stock en la Farmacia' }, async (ctx) => {
  const r = A.obtener('reservas', ctx.params.id) || s.problema(404, 'RESERVA', 'Reserva inexistente');
  if (r.estado === 'CONSUMIDA') return r;
  const e = await s.llamar('esb', 'POST', '/esb/farmacia/v1/dispensaciones', { body: { receta: r.recetaId, sede: r.sede, items: r.items, usuario: ctx.usuario?.sub } });
  if (!e.ok) s.problema(e.status, e.body?.codigo || 'FARMACIA', 'La Farmacia rechazó el descuento', e.body?.title);
  return A.actualizar('reservas', r.id, { estado: 'CONSUMIDA', consumida: new Date().toISOString() });
});

module.exports = s;
