// ADP-Facturacion: el sistema contable solo importa archivos CSV. Entrega garantizada: el comprobante se deja
// en la carpeta de importación y la respuesta (serie-número y estado SUNAT simulado) se publica como evento.
const fs = require('fs'); const path = require('path');
const { CARPETAS } = require('../../../lib/config');
const { contexto } = require('../../../lib/cliente');

module.exports = (s) => {
  for (const c of [CARPETAS.contableEntrada, CARPETAS.contableSalida]) fs.mkdirSync(c, { recursive: true });

  s.ruta('POST', '/esb/facturacion/v1/comprobantes', { alcances: ['esb:invoke'], resumen: 'Envía un comprobante al sistema contable',
    esquema: { type: 'object', required: ['ref', 'tipo', 'cliente', 'items'] } }, (ctx) => {
    const c = ctx.body;
    const resp = path.join(CARPETAS.contableSalida, `RESP_${c.ref}.csv`);
    if (fs.existsSync(resp)) { s.traza('Idempotent Receiver', `comprobante ${c.ref.slice(0, 8)} ya emitido; no se reenvía`); return { status: 200, body: { yaEmitido: true } }; }
    const lineas = [`${c.tipo === 'FACTURA' ? '01' : '03'};${c.cliente.documento};${c.cliente.razonSocial};${c.ref}`,
      ...c.items.map((i) => `${i.descripcion};${i.cantidad};${i.valorUnitario.toFixed(2)};${(i.cantidad * i.valorUnitario * 1.18).toFixed(2)}`)];
    fs.writeFileSync(path.join(CARPETAS.contableEntrada, `COMP_${c.ref}.csv`), lineas.join('\r\n'));
    s.traza('Message Translator', 'Comprobante canónico → archivo CSV de importación del contable', lineas[0]);
    s.almacen.guardar('comprobantes', { id: c.ref, correlationId: ctx.correlationId, enviado: new Date().toISOString() });
    return { status: 202, body: { aceptado: true, ref: c.ref } };
  });

  setInterval(() => {
    for (const f of fs.readdirSync(CARPETAS.contableSalida).filter((x) => x.startsWith('RESP_'))) {
      const ruta = path.join(CARPETAS.contableSalida, f);
      const [ref, serieNumero, estado, fecha, total] = fs.readFileSync(ruta, 'utf8').trim().split(';');
      const reg = s.almacen.obtener('comprobantes', ref);
      if (!reg || reg.respondido) continue;
      contexto.run({ correlationId: reg.correlationId }, () => {
        s.traza('File Channel Adapter', `respuesta del contable: ${serieNumero} ${estado}`);
        s.publicar('ComprobanteEmitido', { ref, serieNumero, estado, fecha, total: Number(total) }, ref);
        s.almacen.actualizar('comprobantes', ref, { respondido: true, serieNumero });
      });
    }
  }, 1500);
};
