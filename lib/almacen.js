// Almacén propio de cada servicio (autonomía: ningún servicio lee los datos de otro).
// En producción: un esquema de PostgreSQL por servicio. Aquí: archivos JSON por colección.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DATOS } = require('./config');

const abiertos = new Set();
process.on('exit', () => abiertos.forEach((a) => a.volcar())); // nada queda sin escribir al detener
for (const sen of ['SIGINT', 'SIGTERM']) process.on(sen, () => process.exit(0));

class Almacen {
  constructor(servicio) {
    this.dir = path.join(DATOS, 'servicios', servicio);
    fs.mkdirSync(this.dir, { recursive: true });
    this.cache = {};
    abiertos.add(this);
  }
  _arch(col) { return path.join(this.dir, `${col}.json`); }
  _leer(col) {
    if (!this.cache[col]) {
      const a = this._arch(col);
      this.cache[col] = fs.existsSync(a) ? JSON.parse(fs.readFileSync(a, 'utf8')) : {};
    }
    return this.cache[col];
  }
  // Escritura diferida: varias modificaciones en 25 ms se agrupan en una sola escritura atómica a disco,
  // para que una colección grande (p. ej. las entregas del broker) no bloquee el proceso en cada evento.
  _guardar(col) {
    (this.sucias ||= new Set()).add(col);
    if (!this.timer) { this.timer = setTimeout(() => this.volcar(), 25); this.timer.unref?.(); }
  }
  volcar() {
    clearTimeout(this.timer); this.timer = null;
    for (const col of this.sucias || []) {
      const a = this._arch(col), tmp = a + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.cache[col]));
      fs.renameSync(tmp, a); // escritura atómica
    }
    this.sucias?.clear();
  }
  id() { return crypto.randomUUID(); }
  obtener(col, id) { const d = this._leer(col)[id]; return d ? structuredClone(d) : null; }
  listar(col, filtro = () => true) { return Object.values(this._leer(col)).filter(filtro).map((d) => structuredClone(d)); }
  contar(col) { return Object.keys(this._leer(col)).length; }
  // Inserta o reemplaza. Si se pasa versionEsperada, aplica bloqueo optimista.
  guardar(col, doc, { versionEsperada } = {}) {
    const datos = this._leer(col);
    const actual = datos[doc.id];
    if (versionEsperada !== undefined && (actual?._version ?? 0) !== versionEsperada) {
      const e = new Error('conflicto_de_version'); e.status = 409; e.codigo = 'VERSION_CONFLICTO'; throw e;
    }
    const nuevo = { ...doc, _version: (actual?._version ?? 0) + 1, _actualizado: new Date().toISOString() };
    if (!nuevo.id) nuevo.id = this.id();
    datos[nuevo.id] = nuevo;
    this._guardar(col);
    return structuredClone(nuevo);
  }
  // Inserción en lote (una sola escritura a disco), para semillas
  guardarVarios(col, docs) {
    const datos = this._leer(col);
    for (const d of docs) datos[d.id] = { ...d, _version: 1, _actualizado: new Date().toISOString() };
    this._guardar(col);
  }
  actualizar(col, id, cambios, opts) {
    const actual = this.obtener(col, id);
    if (!actual) { const e = new Error('no_encontrado'); e.status = 404; throw e; }
    return this.guardar(col, { ...actual, ...cambios, id }, opts);
  }
  eliminar(col, id) { delete this._leer(col)[id]; this._guardar(col); }
  // Lista de solo inserción (para bitácoras)
  anexar(col, registro) {
    const a = path.join(this.dir, `${col}.jsonl`);
    fs.appendFileSync(a, JSON.stringify(registro) + '\n');
  }
  leerAnexos(col) {
    const a = path.join(this.dir, `${col}.jsonl`);
    if (!fs.existsSync(a)) return [];
    return fs.readFileSync(a, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  }
  rutaAnexos(col) { return path.join(this.dir, `${col}.jsonl`); }
}

module.exports = { Almacen };
