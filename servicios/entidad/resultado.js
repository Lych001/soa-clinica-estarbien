// SVC-Resultado: resultados validados ligados a su orden (RF05). Un resultado validado no se edita:
// una corrección crea una nueva versión. Se alimenta del evento ResultadoValidado (no consulta al LIS).
const { crearServicio } = require('../../lib/servicio');

const s = crearServicio({ id: 'resultado', descripcion: 'Resultados de laboratorio (FHIR Observation)', consumidores: ['PRC-CicloOrdenResultado', 'SVC-HistoriaClinica'] });
const A = s.almacen;

s.suscribir('ResultadoValidado', (d) => {
  for (const o of d.observaciones) {
    const codigo = o.code.coding[0].code;
    const previas = A.listar('observaciones', (x) => x.ordenId === d.ordenId && x.codigo === codigo);
    A.guardar('observaciones', { id: A.id(), ordenId: d.ordenId, codigo, descripcion: o.code.coding[0].display, valor: o.valueQuantity.value,
      unidad: o.valueQuantity.unit, rango: o.referenceRange, interpretacion: o.interpretacion, validadoEn: d.validadoEn, validadoPor: d.validadoPor,
      version: previas.length + 1, reemplazaA: previas.at(-1)?.id || null, recurso: o });
  }
});

s.ruta('GET', '/resultados', { alcances: ['resultados:read'], resumen: 'Resultados vigentes de una orden', rf: 'RF05' }, (ctx) => {
  const todas = A.listar('observaciones', (x) => x.ordenId === ctx.query.ordenId);
  const vigentes = todas.filter((x) => !todas.some((y) => y.reemplazaA === x.id));
  s.auditar('leer', 'Observation', { orden: ctx.query.ordenId });
  return vigentes.map(({ recurso, ...r }) => r);
});
s.ruta('POST', '/resultados/:ordenId/documento', { alcances: ['resultados:read'], resumen: 'PDF del informe de resultados' }, async (ctx) => {
  const obs = A.listar('observaciones', (x) => x.ordenId === ctx.params.ordenId);
  if (!obs.length) s.problema(404, 'SIN_RESULTADOS', 'La orden aún no tiene resultados');
  const r = await s.llamar('documento', 'POST', '/documentos', { body: { plantilla: 'RESULTADO', datos: {
    cabecera: { Orden: ctx.params.ordenId, 'Validado por': obs[0].validadoPor, Fecha: obs[0].validadoEn },
    filas: [['Analito', 'Resultado', 'Unidad', 'Rango', 'Flag'], ...obs.map((o) => [o.descripcion, o.valor, o.unidad, o.rango, o.interpretacion])] } } });
  return r.body;
});

module.exports = s;
