// ADP-LIS: el LIS solo entiende archivos planos. Salida: OrdenRegistrada → archivo en la carpeta de entrada del LIS.
// Entrada: el adaptador vigila la carpeta de salida, valida estructura y versión del formato, transforma cada
// línea OBX en un recurso Observation (FHIR R4) y publica ResultadoValidado. Un archivo inválido ya no falla
// en silencio (incidente de marzo): va a la cola de errores y se alerta a TI.
const fs = require('fs'); const path = require('path');
const { CARPETAS } = require('../../../lib/config');
const { contexto } = require('../../../lib/cliente');

const CUARENTENA = path.join(CARPETAS.lisSalida, '..', 'cuarentena');

// Contrato del archivo de resultados del LIS (formato V1). Lo usa el adaptador y el kit de certificación de proveedores.
function validarYTransformar(texto) {
  const lineas = texto.trim().split(/\r?\n/).map((l) => l.split('|'));
  const [cab] = lineas;
  if (cab[0] !== 'LIS' || cab[2] !== 'RESULTADO') throw new Error('cabecera desconocida');
  if (cab[1] !== 'V1') throw new Error(`versión de formato no soportada: ${cab[1]} (se esperaba V1)`);
  const res = lineas.find((l) => l[0] === 'RES');
  if (!res || !res[1]) throw new Error('falta el segmento RES con el id de orden');
  const obs = lineas.filter((l) => l[0] === 'OBX').map((l, i) => {
    if (l.length !== 7) throw new Error(`OBX ${i + 1}: se esperaban 7 columnas y llegaron ${l.length}`);
    const valor = Number(l[3]);
    if (Number.isNaN(valor)) throw new Error(`OBX ${i + 1}: el valor "${l[3]}" no es numérico`);
    return { resourceType: 'Observation', status: 'final', code: { coding: [{ system: 'http://loinc.org', code: l[1], display: l[2] }] },
      valueQuantity: { value: valor, unit: l[4] }, referenceRange: l[5], interpretacion: l[6] };
  });
  if (!obs.length) throw new Error('el archivo no trae observaciones');
  return { ordenId: res[1], validadoEn: res[2], validadoPor: res[3], observaciones: obs, critico: obs.some((o) => o.interpretacion === 'HH' || o.interpretacion === 'LL') };
}

module.exports = (s) => {
  for (const c of [CARPETAS.lisEntrada, CARPETAS.lisSalida, CUARENTENA]) fs.mkdirSync(c, { recursive: true });

  s.suscribir('OrdenRegistrada', async (o) => {
    if (o.tipo !== 'LAB') return;
    const lineas = ['LIS|V1|ORDEN', `ORD|${o.ordenId}|${o.paciente.documento}|${o.paciente.apellidos} ${o.paciente.nombres}|${o.fecha}|${o.prioridad}`,
      ...o.examenes.map((e) => `EXA|${e.codigo}|${e.descripcion}`)];
    s.traza('Message Translator', 'OrdenRegistrada (canónico) → archivo plano del LIS', lineas.join(' ⏎ '));
    // Si la carpeta compartida no está disponible, el error hace que el broker reintente (entrega garantizada)
    fs.writeFileSync(path.join(CARPETAS.lisEntrada, `ORD_${o.ordenId}.txt`), lineas.join('\r\n'));
    s.almacen.guardar('correlaciones', { id: o.ordenId, correlationId: contexto.getStore()?.correlationId }); // trazabilidad de extremo a extremo
    s.traza('File Channel Adapter', `orden ${o.ordenId.slice(0, 8)} escrita en la carpeta del LIS`);
  });

  async function procesarArchivo(nombre, desde = CARPETAS.lisSalida) {
    const ruta = path.join(desde, nombre);
    const texto = fs.readFileSync(ruta, 'utf8');
    const ordenId = nombre.replace(/^RES_/, '').replace(/\.txt$/, '');
    const cid = s.almacen.obtener('correlaciones', ordenId)?.correlationId || 'lis-' + ordenId.slice(0, 8);
    return contexto.run({ correlationId: cid }, async () => {
      s.traza('File Channel Adapter', `archivo recibido del LIS: ${nombre}`);
      try {
        const r = validarYTransformar(texto);
        s.traza('Validación', `estructura y versión V1 correctas (${r.observaciones.length} observaciones)`);
        s.traza('Message Translator', 'líneas OBX → recursos Observation (FHIR R4)', r.observaciones.map((o) => `${o.code.coding[0].display}=${o.valueQuantity.value}`).join(', '));
        s.publicar('ResultadoValidado', r, r.ordenId);
        s.traza('Publish-Subscribe', 'evento ResultadoValidado publicado en clinico.eventos', `orden ${r.ordenId.slice(0, 8)}${r.critico ? ' — VALOR CRÍTICO' : ''}`);
        fs.unlinkSync(ruta);
        return { ok: true, detalle: 'publicado' };
      } catch (e) {
        fs.renameSync(ruta, path.join(CUARENTENA, nombre));
        if (desde === CARPETAS.lisSalida) s.errorIntegracion('ADP-LIS', e.message, texto, { tipo: 'lis', archivo: nombre });
        return { ok: false, detalle: e.message };
      }
    });
  }

  setInterval(() => {
    for (const f of fs.readdirSync(CARPETAS.lisSalida).filter((x) => x.startsWith('RES_'))) procesarArchivo(f);
  }, 1500);

  // Reproceso desde la cola de errores (p. ej., después de que el proveedor corrige el formato)
  s.reprocesadores = s.reprocesadores || {};
  s.reprocesadores.lis = (e) => procesarArchivo(e.reprocesar.archivo, CUARENTENA);
};
module.exports.validarYTransformar = validarYTransformar;
