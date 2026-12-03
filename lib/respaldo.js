// Respaldo y restauración de los datos de todos los componentes (RNF08: RPO 15 min, RTO 2 h).
// Cada respaldo es una copia completa de datos/servicios y datos/legados con un manifiesto SHA-256 por archivo,
// así la restauración comprueba que lo que vuelve es exactamente lo que se respaldó.
// En producción: copias de PostgreSQL (WAL continuo) y del almacenamiento de objetos, fuera de la sede.
const fs = require('fs'); const path = require('path'); const crypto = require('crypto');
const { RAIZ, DATOS } = require('./config');

const RESPALDOS = path.join(RAIZ, 'respaldos');
const PARTES = ['servicios', 'legados'];
const CONSERVAR = 12;

function archivos(dir, base = dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return archivos(p, base);
    return e.name.endsWith('.tmp') ? [] : [path.relative(base, p).split(path.sep).join('/')];
  });
}
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

function crearRespaldo(motivo = 'programado') {
  const fecha = new Date();
  const nombre = fecha.toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');
  const destino = path.join(RESPALDOS, nombre);
  fs.mkdirSync(destino, { recursive: true });
  const manifiesto = { fecha: fecha.toISOString(), motivo, archivos: {} };
  for (const parte of PARTES) {
    for (const rel of archivos(path.join(DATOS, parte))) {
      const origen = path.join(DATOS, parte, rel); const dst = path.join(destino, parte, rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      try { fs.copyFileSync(origen, dst); manifiesto.archivos[`${parte}/${rel}`] = sha(dst); } catch { /* archivo que desapareció durante la copia */ }
    }
  }
  fs.writeFileSync(path.join(destino, 'manifiesto.json'), JSON.stringify(manifiesto, null, 1));
  // Retención: los últimos 12 respaldos (3 horas con la frecuencia de 15 minutos)
  const todos = listar(); for (const viejo of todos.slice(CONSERVAR)) fs.rmSync(path.join(RESPALDOS, viejo.nombre), { recursive: true, force: true });
  return { nombre, dir: destino, fecha: manifiesto.fecha, archivos: Object.keys(manifiesto.archivos).length };
}

function listar() {
  if (!fs.existsSync(RESPALDOS)) return [];
  return fs.readdirSync(RESPALDOS).filter((n) => fs.existsSync(path.join(RESPALDOS, n, 'manifiesto.json')))
    .map((nombre) => ({ nombre, ...JSON.parse(fs.readFileSync(path.join(RESPALDOS, nombre, 'manifiesto.json'), 'utf8')) }))
    .sort((a, b) => b.fecha.localeCompare(a.fecha));
}

// Restaura con la plataforma detenida: verifica el manifiesto, borra los datos actuales y copia el respaldo
function restaurar(nombre = listar()[0]?.nombre) {
  if (!nombre) throw new Error('No hay respaldos');
  const origen = path.join(RESPALDOS, nombre);
  const m = JSON.parse(fs.readFileSync(path.join(origen, 'manifiesto.json'), 'utf8'));
  for (const [rel, h] of Object.entries(m.archivos)) if (sha(path.join(origen, rel)) !== h) throw new Error(`Respaldo corrupto: ${rel}`);
  for (const parte of PARTES) fs.rmSync(path.join(DATOS, parte), { recursive: true, force: true });
  for (const rel of Object.keys(m.archivos)) { const dst = path.join(DATOS, rel); fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.copyFileSync(path.join(origen, rel), dst); }
  // Comprobación después de copiar: los datos restaurados son idénticos al respaldo
  const distintos = Object.entries(m.archivos).filter(([rel, h]) => sha(path.join(DATOS, rel)) !== h).length;
  return { nombre, fecha: m.fecha, archivos: Object.keys(m.archivos).length, distintos };
}

module.exports = { crearRespaldo, listar, restaurar, RESPALDOS };
