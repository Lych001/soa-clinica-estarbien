// Farmacia (simula Visual Basic 6 + Access): sus "tablas" son archivos CSV con ; como separador.
// ADP-Farmacia del ESB las lee y escribe como lo haría por ODBC sobre una tabla de intercambio.
const fs = require('fs'); const path = require('path');
const { servidorLegado } = require('./comun');
const { CARPETAS } = require('../lib/config');

fs.mkdirSync(CARPETAS.farmacia, { recursive: true });
const STOCK = path.join(CARPETAS.farmacia, 'STOCK.csv');
const DISP = path.join(CARPETAS.farmacia, 'DISPENSACIONES.csv');
if (!fs.existsSync(STOCK)) {
  const filas = [
    ['MED-0001', 'PARACETAMOL 500 MG TAB'], ['MED-0002', 'IBUPROFENO 400 MG TAB'], ['MED-0003', 'AMOXICILINA 500 MG CAP'],
    ['MED-0004', 'METFORMINA 850 MG TAB'], ['MED-0005', 'LOSARTAN 50 MG TAB'], ['MED-0006', 'OMEPRAZOL 20 MG CAP'],
    ['MED-0007', 'ATORVASTATINA 20 MG TAB'], ['MED-0008', 'LORATADINA 10 MG TAB'],
  ];
  const sedes = { MORRO_SOLAR: 1, CAMINOS_DEL_INCA: 0.6, LOS_OLIVOS: 0.4 };
  const lineas = ['CODIGO;DESCRIPCION;SEDE;CANTIDAD'];
  for (const [c, d] of filas) for (const [sede, f] of Object.entries(sedes)) lineas.push(`${c};${d};${sede};${Math.round((c === 'MED-0008' ? 6 : 300) * f)}`);
  fs.writeFileSync(STOCK, lineas.join('\r\n'));
  fs.writeFileSync(DISP, 'NRO;FECHA;CODIGO;SEDE;CANTIDAD;RECETA;USUARIO\r\n');
}

module.exports = servidorLegado('farmacia', (req, cuerpo, responder, u) => {
  if (u.pathname === '/estado') {
    const stock = fs.readFileSync(STOCK, 'utf8').trim().split(/\r?\n/).slice(1).map((l) => l.split(';'));
    const disp = fs.readFileSync(DISP, 'utf8').trim().split(/\r?\n/).slice(1).filter(Boolean).map((l) => l.split(';'));
    return responder(200, { tablas: { STOCK: stock.length, DISPENSACIONES: disp.length }, ultimas: disp.slice(-10) });
  }
  responder(404, { error: 'no existe' });
});
