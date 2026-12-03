// LIS de laboratorio (simula el producto del proveedor): solo lee y escribe archivos planos en una carpeta compartida.
// Toma las órdenes de /entrada, "procesa" la muestra y deja el resultado en /salida.
// /admin/formato V2 reproduce el incidente de marzo: el proveedor cambia el orden de las columnas.
const fs = require('fs'); const path = require('path');
const { servidorLegado } = require('./comun');
const { CARPETAS, TIEMPOS } = require('../lib/config');

for (const c of [CARPETAS.lisEntrada, CARPETAS.lisSalida, CARPETAS.lisProcesados]) fs.mkdirSync(c, { recursive: true });
let formato = 'V1';
const enProceso = {}; // archivo -> momento de lista

const ANALITOS = {
  '718-7':   { nombre: 'Hemoglobina', unidad: 'g/dL', rango: '12.0-16.0', min: 11, max: 16.5 },
  '2345-7':  { nombre: 'Glucosa en ayunas', unidad: 'mg/dL', rango: '70-100', min: 72, max: 118 },
  '2160-0':  { nombre: 'Creatinina', unidad: 'mg/dL', rango: '0.6-1.2', min: 0.6, max: 1.3 },
  '2093-3':  { nombre: 'Colesterol total', unidad: 'mg/dL', rango: '<200', min: 150, max: 240 },
  '6690-2':  { nombre: 'Leucocitos', unidad: '10*3/uL', rango: '4.5-11.0', min: 4.2, max: 11.8 },
  '3016-3':  { nombre: 'TSH', unidad: 'mUI/L', rango: '0.4-4.0', min: 0.5, max: 4.5 },
  '5811-5':  { nombre: 'Densidad urinaria', unidad: '', rango: '1.005-1.030', min: 1.01, max: 1.03 },
};

function procesar(archivo) {
  const texto = fs.readFileSync(path.join(CARPETAS.lisEntrada, archivo), 'utf8');
  const lineas = texto.trim().split(/\r?\n/).map((l) => l.split('|'));
  const ord = lineas.find((l) => l[0] === 'ORD');
  const urgente = ord?.[5] === 'URGENTE';
  const obx = lineas.filter((l) => l[0] === 'EXA').map(([, codigo]) => {
    const a = ANALITOS[codigo] || { nombre: codigo, unidad: '', rango: '', min: 1, max: 2 };
    // nosemgrep: ajinabraham.njsscan.crypto.crypto_node.node_insecure_random_generator -- valores de laboratorio simulados, no es un uso de seguridad
    let valor = +(a.min + Math.random() * (a.max - a.min)).toFixed(a.max < 5 ? 2 : 1);
    if (urgente && codigo === '2345-7') valor = 412; // valor crítico para demostrar el escalamiento
    const [lo, hi] = a.rango.includes('-') ? a.rango.split('-').map(Number) : [null, Number(a.rango.replace('<', ''))];
    const flag = codigo === '2345-7' && valor > 400 ? 'HH' : (hi && valor > hi ? 'H' : (lo && valor < lo ? 'L' : 'N'));
    return formato === 'V1'
      ? `OBX|${codigo}|${a.nombre}|${valor}|${a.unidad}|${a.rango}|${flag}`
      : `OBX|${codigo}|${a.unidad}|${a.nombre}|${valor}|${flag}|${a.rango}`; // V2: columnas reordenadas
  });
  const salida = [`LIS|${formato}|RESULTADO`, `RES|${ord[1]}|${new Date().toISOString()}|TM. J. SALAS`, ...obx].join('\n');
  fs.writeFileSync(path.join(CARPETAS.lisSalida, archivo.replace('ORD_', 'RES_')), salida);
  fs.renameSync(path.join(CARPETAS.lisEntrada, archivo), path.join(CARPETAS.lisProcesados, archivo));
  console.log(`[lis] resultado listo para ${ord[1]} (formato ${formato})`);
}

setInterval(() => {
  for (const f of fs.readdirSync(CARPETAS.lisEntrada).filter((x) => x.startsWith('ORD_'))) {
    if (!enProceso[f]) { enProceso[f] = Date.now() + TIEMPOS.lisProcesoSeg * 1000; console.log(`[lis] orden recibida ${f}`); }
    if (Date.now() >= enProceso[f]) { delete enProceso[f]; procesar(f); }
  }
}, 1000);

module.exports = servidorLegado('lis', (req, cuerpo, responder, u) => {
  if (u.pathname === '/estado') return responder(200, { formato, enProceso: Object.keys(enProceso), segundosPorMuestra: TIEMPOS.lisProcesoSeg });
  if (u.pathname === '/admin/formato' && req.method === 'POST') { formato = JSON.parse(cuerpo).formato === 'V2' ? 'V2' : 'V1'; return responder(200, { formato }); }
  if (u.pathname === '/admin/procesar' && req.method === 'POST') { for (const k of Object.keys(enProceso)) enProceso[k] = 0; return responder(200, { ok: true }); }
  responder(404, { error: 'no existe' });
});
