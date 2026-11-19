// SVC-Registro: catálogo de servicios (descubrimiento). Cada servicio se registra al arrancar con su versión,
// responsable, nivel de servicio y contrato; el registro sirve el contrato OpenAPI vigente.
const { crearServicio } = require('../../lib/servicio');
const { COMPONENTES } = require('../../lib/config');

const s = crearServicio({ id: 'registro', descripcion: 'Catálogo de servicios y contratos' });
const A = s.almacen;

s.ruta('POST', '/servicios', { alcances: ['registro:write'], resumen: 'Registra o actualiza la ficha de un servicio' }, (ctx) => {
  const f = ctx.body;
  A.guardar('servicios', { ...f, id: f.id, estado: 'ACTIVO', registrado: new Date().toISOString() });
  return { ok: true };
});
s.ruta('GET', '/servicios', { publico: true, resumen: 'Lista los servicios activos' }, async () => {
  const lista = A.listar('servicios', (x) => x.estado === 'ACTIVO');
  return Promise.all(lista.map(async (x) => {
    const r = await fetch(`${x.url}/salud`, { signal: AbortSignal.timeout(1500) }).catch(() => null);
    return { ...x, salud: r?.ok ? 'UP' : 'DOWN' };
  })).then((l) => l.sort((a, b) => (COMPONENTES[a.id]?.puerto || 0) - (COMPONENTES[b.id]?.puerto || 0)));
});
s.ruta('GET', '/servicios/:id/contrato', { publico: true, resumen: 'Contrato OpenAPI vigente de un servicio' }, async (ctx) => {
  const x = A.obtener('servicios', ctx.params.id) || s.problema(404, 'NO_REGISTRADO', 'Servicio no registrado');
  const r = await fetch(`${x.url}/openapi.json`);
  return r.json();
});

module.exports = s;
