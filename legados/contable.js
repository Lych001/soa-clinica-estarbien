// Sistema contable de terceros (simulado): importa comprobantes desde archivos CSV en /entrada,
// los "emite ante SUNAT" (simulado, sin conexión real) y deja la respuesta en /salida.
const fs = require('fs'); const path = require('path');
const { servidorLegado } = require('./comun');
const { CARPETAS, DATOS } = require('../lib/config');

for (const c of [CARPETAS.contableEntrada, CARPETAS.contableSalida]) fs.mkdirSync(c, { recursive: true });
const ARCH = path.join(DATOS, 'legados', 'contable', 'registro.json');
const reg = fs.existsSync(ARCH) ? JSON.parse(fs.readFileSync(ARCH, 'utf8')) : { F001: 0, B001: 0, comprobantes: [] };

setInterval(() => {
  for (const f of fs.readdirSync(CARPETAS.contableEntrada).filter((x) => x.endsWith('.csv'))) {
    const [cab, ...items] = fs.readFileSync(path.join(CARPETAS.contableEntrada, f), 'utf8').trim().split(/\r?\n/);
    const [tipo, doc, razon, ref] = cab.split(';');
    const serie = tipo === '01' ? 'F001' : 'B001';
    const ya = reg.comprobantes.find((c) => c.ref === ref); // el contable también evita duplicados por referencia
    const numero = ya ? ya.serieNumero : `${serie}-${String(++reg[serie]).padStart(6, '0')}`;
    const total = items.reduce((s, l) => s + Number(l.split(';')[3]), 0);
    if (!ya) reg.comprobantes.push({ ref, serieNumero: numero, doc, razon, total: +total.toFixed(2), fecha: new Date().toISOString() });
    fs.writeFileSync(ARCH, JSON.stringify(reg, null, 1));
    fs.writeFileSync(path.join(CARPETAS.contableSalida, `RESP_${ref}.csv`), `${ref};${numero};ACEPTADO;${new Date().toISOString()};${total.toFixed(2)}`);
    fs.unlinkSync(path.join(CARPETAS.contableEntrada, f));
    console.log(`[contable] comprobante ${numero} emitido (ref ${ref})`);
  }
}, 2000);

module.exports = servidorLegado('contable', (req, cuerpo, responder, u) => {
  if (u.pathname === '/estado') return responder(200, { emitidos: reg.comprobantes.length, ultimos: reg.comprobantes.slice(-8) });
  responder(404, { error: 'no existe' });
});
