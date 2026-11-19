// SVC-Terminologia: catálogos versionados (LOINC, CIE-10, petitorio, tarifario). Nunca borra códigos.
const { crearServicio } = require('../../lib/servicio');
const CAT = require('../../semillas/catalogos.json');

const s = crearServicio({ id: 'terminologia', responsable: 'Comité de calidad + TI', descripcion: 'Catálogos clínicos y administrativos', consumidores: ['SVC-OrdenClinica', 'SVC-Receta', 'PRC-LiquidacionConvenio'] });

s.ruta('GET', '/catalogos/:catalogo', { alcances: [], resumen: 'Lista un catálogo' }, (ctx) => {
  const c = CAT[ctx.params.catalogo] || s.problema(404, 'CATALOGO', 'Catálogo inexistente');
  return { catalogo: ctx.params.catalogo, version: c.version, codigos: Object.entries(c.codigos).map(([codigo, v]) => ({ codigo, ...v })) };
});
s.ruta('POST', '/validaciones', { resumen: 'Valida códigos contra un catálogo',
  esquema: { type: 'object', required: ['catalogo', 'codigos'], properties: { codigos: { type: 'array', items: { type: 'string' } } } } }, (ctx) => {
  const c = CAT[ctx.body.catalogo] || s.problema(404, 'CATALOGO', 'Catálogo inexistente');
  const validos = ctx.body.codigos.filter((x) => c.codigos[x]).map((x) => ({ codigo: x, ...c.codigos[x] }));
  return { version: c.version, validos, invalidos: ctx.body.codigos.filter((x) => !c.codigos[x]) };
});

module.exports = s;
