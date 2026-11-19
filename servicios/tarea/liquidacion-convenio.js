// PRC-LiquidacionConvenio: emite los comprobantes y envía la liquidación a la IAFAS a través del ESB.
// Solo se liquida con autorización previa registrada; lo que no la tiene vuelve como glosa (punto de dolor 6).
const { crearServicio } = require('../../lib/servicio');
const CAT = require('../../semillas/catalogos.json');

const s = crearServicio({ id: 'liquidacion-convenio', descripcion: 'Comprobantes y liquidación al convenio', consumidores: ['Convenios', 'Motor BPM'] });
const A = s.almacen;
const exigir = (r, t) => { if (!r.ok) s.problema(r.status, r.body?.codigo || 'ERROR', r.body?.title || t, r.body?.detail); return r.body; };
const RUC_IAFAS = { 'IAFAS-01': ['20100035392', 'PACIFICO SALUD EPS'], 'IAFAS-02': ['20414955020', 'RIMAC EPS'], 'IAFAS-03': ['20100210909', 'LA POSITIVA EPS'], 'IAFAS-04': ['20517182673', 'MAPFRE SALUD EPS'] };

s.ruta('POST', '/liquidaciones', { alcances: ['liquidacion:write'], resumen: 'Liquida una atención (RF08)', rf: 'RF08',
  esquema: { type: 'object', required: ['atencionId', 'modalidad', 'prestaciones'], properties: { prestaciones: { type: 'array', minItems: 1 } } } }, async (ctx) => {
  const b = ctx.body;
  const ya = A.obtener('liquidaciones', b.atencionId);
  if (ya) return { ...ya, idempotente: true };
  const total = +b.prestaciones.reduce((n, p) => n + p.monto, 0).toFixed(2);
  let glosas = [], montoIafas = 0, copago = total, comprobantes = [];
  if (b.modalidad === 'CONVENIO') {
    const pct = b.porcentajeCobertura ?? 0.8;
    montoIafas = +(total * pct).toFixed(2); copago = +(total - montoIafas).toFixed(2);
    const items = b.prestaciones.map((p, i) => ({ ref: `${b.atencionId.slice(0, 8)}-${i + 1}`, autorizacion: p.autorizacion ?? b.autorizacion, monto: +(p.monto * pct).toFixed(2) }));
    const r = exigir(await s.llamar('esb', 'POST', '/esb/cobertura/v1/liquidaciones', { body: { iafas: b.iafas, items } }), 'La IAFAS no recibió la liquidación');
    glosas = r.glosas.map((g) => ({ ...g, monto: items.find((i) => i.ref === g.ref)?.monto || 0 }));
    const [ruc, razon] = RUC_IAFAS[b.iafas];
    comprobantes.push(exigir(await s.llamar('facturacion', 'POST', '/comprobantes', { body: { atencionId: b.atencionId, tipo: 'FACTURA', cliente: { documento: ruc, razonSocial: razon },
      items: [{ descripcion: `Prestaciones ambulatorias – autorización ${b.autorizacion || 's/n'}`, cantidad: 1, valorUnitario: +(montoIafas / 1.18).toFixed(2) }] } }), 'Factura no emitida'));
  }
  if (copago > 0) comprobantes.push(exigir(await s.llamar('facturacion', 'POST', '/comprobantes', { body: { atencionId: b.atencionId, tipo: 'BOLETA',
    cliente: { documento: b.documentoPaciente || '00000000', razonSocial: b.nombrePaciente || 'PACIENTE' },
    items: [{ descripcion: b.modalidad === 'CONVENIO' ? 'Copago de la atención' : 'Atención particular', cantidad: 1, valorUnitario: +(copago / 1.18).toFixed(2) }] } }), 'Boleta no emitida'));
  const liq = A.guardar('liquidaciones', { id: b.atencionId, atencionId: b.atencionId, iafas: b.iafas || null, modalidad: b.modalidad, total, montoIafas, copago,
    glosas, montoGlosado: +glosas.reduce((n, g) => n + g.monto, 0).toFixed(2), comprobantes: comprobantes.map((c) => c.id), fecha: new Date().toISOString() });
  s.publicar('LiquidacionRegistrada', { atencionId: b.atencionId, iafas: b.iafas, modalidad: b.modalidad, montoLiquidado: montoIafas, montoGlosado: liq.montoGlosado, glosas: glosas.length }, b.atencionId);
  return { status: 201, body: liq };
});
s.ruta('GET', '/liquidaciones', { alcances: ['facturacion:read'] }, () => A.listar('liquidaciones').sort((a, b) => b.fecha.localeCompare(a.fecha)));
s.ruta('GET', '/tarifario', { alcances: [] }, () => CAT.prestaciones);

module.exports = s;
