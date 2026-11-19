// SVC-Facturacion: un comprobante por atención y destinatario (idempotente). Lo emite el sistema contable
// a través del ESB; el estado se actualiza cuando llega el evento ComprobanteEmitido.
const { crearServicio } = require('../../lib/servicio');

const s = crearServicio({ id: 'facturacion', descripcion: 'Comprobantes electrónicos (FHIR Invoice)', consumidores: ['PRC-LiquidacionConvenio'] });
const A = s.almacen;

s.ruta('POST', '/comprobantes', { alcances: ['facturacion:write'], resumen: 'Emite un comprobante (RF08)', rf: 'RF08',
  esquema: { type: 'object', required: ['atencionId', 'tipo', 'cliente', 'items'], properties: { tipo: { enum: ['FACTURA', 'BOLETA'] } } } }, async (ctx) => {
  const b = ctx.body;
  const id = `${b.atencionId}-${b.tipo}`; // clave de idempotencia: atención + tipo
  const ya = A.obtener('comprobantes', id);
  if (ya) return { status: 200, body: { ...ya, idempotente: true } };
  const subtotal = +b.items.reduce((n, i) => n + i.cantidad * i.valorUnitario, 0).toFixed(2);
  const c = A.guardar('comprobantes', { id, atencionId: b.atencionId, tipo: b.tipo, cliente: b.cliente, items: b.items, subtotal, igv: +(subtotal * 0.18).toFixed(2),
    total: +(subtotal * 1.18).toFixed(2), estado: 'PENDIENTE', creado: new Date().toISOString() });
  const r = await s.llamar('esb', 'POST', '/esb/facturacion/v1/comprobantes', { body: { ref: id, tipo: b.tipo, cliente: b.cliente, items: b.items } });
  if (!r.ok) s.problema(502, 'CONTABLE_NO_DISPONIBLE', 'No se pudo enviar al sistema contable');
  return { status: 202, body: c };
});
s.suscribir('ComprobanteEmitido', (d) => {
  const c = A.obtener('comprobantes', d.ref); if (!c) return;
  A.actualizar('comprobantes', c.id, { estado: 'EMITIDO', serieNumero: d.serieNumero, estadoSunat: d.estado, emitido: d.fecha });
});
s.ruta('GET', '/comprobantes', { alcances: ['facturacion:read'] }, (ctx) =>
  A.listar('comprobantes', (c) => !ctx.query.atencionId || c.atencionId === ctx.query.atencionId).sort((a, b) => b.creado.localeCompare(a.creado)).slice(0, 50));

module.exports = s;
