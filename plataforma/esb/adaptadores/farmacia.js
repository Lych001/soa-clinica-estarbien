// ADP-Farmacia: el sistema VB6 guarda su stock en tablas Access (aquí CSV con ;). El adaptador las lee y
// escribe como lo haría por ODBC, y expone el modelo canónico. Receptor idempotente: una receta no descuenta dos veces.
const fs = require('fs'); const path = require('path');
const { CARPETAS } = require('../../../lib/config');

const STOCK = path.join(CARPETAS.farmacia, 'STOCK.csv');
const DISP = path.join(CARPETAS.farmacia, 'DISPENSACIONES.csv');
const leer = () => fs.readFileSync(STOCK, 'utf8').trim().split(/\r?\n/).slice(1).map((l) => { const [codigo, descripcion, sede, cantidad] = l.split(';'); return { codigo, descripcion, sede, cantidad: Number(cantidad) }; });

module.exports = (s) => {
  s.ruta('GET', '/esb/farmacia/v1/stock', { alcances: ['esb:invoke'], resumen: 'Stock de la farmacia (tabla STOCK de Access)' }, (ctx) => {
    s.traza('Channel Adapter', 'ADP-Farmacia lee la tabla STOCK (ODBC/CSV)', ctx.query.sede || 'todas las sedes');
    return leer().filter((r) => !ctx.query.sede || r.sede === ctx.query.sede);
  });
  s.ruta('POST', '/esb/farmacia/v1/dispensaciones', { alcances: ['esb:invoke'], resumen: 'Registra la dispensación en la tabla de intercambio',
    esquema: { type: 'object', required: ['receta', 'sede', 'items'], properties: { items: { type: 'array', minItems: 1 } } } }, (ctx) => {
    const { receta, sede, items, usuario } = ctx.body;
    const previas = fs.readFileSync(DISP, 'utf8');
    if (previas.includes(`;${receta};`)) { s.traza('Idempotent Receiver', `receta ${receta.slice(0, 8)} ya registrada en Farmacia: no se descuenta otra vez`); return { duplicado: true }; }
    const stock = leer();
    for (const it of items) {
      const fila = stock.find((r) => r.codigo === it.codigo && r.sede === sede);
      if (!fila || fila.cantidad < it.cantidad) s.problema(409, 'SIN_STOCK', `Stock insuficiente de ${it.codigo} en ${sede}`);
      fila.cantidad -= it.cantidad;
    }
    fs.writeFileSync(STOCK, ['CODIGO;DESCRIPCION;SEDE;CANTIDAD', ...stock.map((r) => `${r.codigo};${r.descripcion};${r.sede};${r.cantidad}`)].join('\r\n'));
    const n = previas.trim().split(/\r?\n/).length;
    fs.appendFileSync(DISP, items.map((it, i) => `${n + i};${new Date().toISOString()};${it.codigo};${sede};${it.cantidad};${receta};${usuario || '-'}`).join('\r\n') + '\r\n');
    s.traza('Channel Adapter', `dispensación escrita en Farmacia (tablas STOCK y DISPENSACIONES)`, items.map((i) => `${i.codigo} x${i.cantidad}`).join(', '));
    return { registrado: true };
  });
};
