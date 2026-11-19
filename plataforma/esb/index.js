// ESB (cumple el rol de WSO2 Micro Integrator). Media, pero no decide: valida, enruta, transforma,
// hace de puente entre protocolos y garantiza la entrega. Ninguna regla de negocio vive aquí.
const { crearServicio, problema } = require('../../lib/servicio');
const { CircuitBreaker } = require('../../lib/cliente');
const { contexto } = require('../../lib/cliente');

const s = crearServicio({ id: 'esb', descripcion: 'Bus de servicios empresarial: mediación y adaptadores' });

// ---- Trazas de mediación (lo que la consola muestra paso a paso) ----
const trazas = [];
s.traza = (patron, paso, detalle = '') => {
  const cid = contexto.getStore()?.correlationId || '-';
  const t = { hora: new Date().toISOString(), cid, patron, paso, detalle: String(detalle).slice(0, 300) };
  trazas.push(t); if (trazas.length > 600) trazas.shift();
  s.log(`[${patron}] ${paso} ${t.detalle}`);
};
s.circuitos = {};
s.circuito = (nombre) => (s.circuitos[nombre] ||= new CircuitBreaker(nombre, { umbral: 3, esperaMs: 20000 }));

// Cola de errores de integración (Dead Letter Channel) + alerta a TI
s.errorIntegracion = (adaptador, motivo, carga, reprocesar) => {
  const e = s.almacen.guardar('errores', { adaptador, motivo, carga: String(carga).slice(0, 4000), reprocesar, estado: 'EN_COLA', fecha: new Date().toISOString() });
  s.traza('Dead Letter Channel', `mensaje a la cola de errores (${adaptador})`, motivo);
  s.publicar('AlertaIntegracion', { adaptador, motivo, errorId: e.id }, adaptador);
  return e;
};

require('./adaptadores/aseguradoras')(s);
require('./adaptadores/his')(s);
require('./adaptadores/lis')(s);
require('./adaptadores/pacs')(s);
require('./adaptadores/farmacia')(s);
require('./adaptadores/facturacion')(s);

// ---- Administración ----
s.ruta('GET', '/esb/trazas', { alcances: ['plataforma:admin'], resumen: 'Trazas de mediación' }, (ctx) =>
  trazas.filter((t) => !ctx.query.cid || t.cid.startsWith(ctx.query.cid)).slice(-Number(ctx.query.ultimos || 120)).reverse());
s.ruta('GET', '/esb/circuitos', { alcances: ['plataforma:admin'] }, () => Object.values(s.circuitos).map((c) => c.info()));
s.ruta('GET', '/esb/errores', { alcances: ['plataforma:admin'], resumen: 'Cola de errores de integración' }, () =>
  s.almacen.listar('errores').sort((a, b) => b.fecha.localeCompare(a.fecha)).map(({ carga, ...r }) => ({ ...r, muestra: carga.slice(0, 220) })));
s.ruta('POST', '/esb/errores/:id/reprocesar', { alcances: ['plataforma:admin'] }, async (ctx) => {
  const e = s.almacen.obtener('errores', ctx.params.id) || problema(404, 'NO_EXISTE', 'Error no encontrado');
  const fn = s.reprocesadores?.[e.reprocesar?.tipo];
  if (!fn) problema(422, 'NO_REPROCESABLE', 'Este error no se puede reprocesar automáticamente');
  const r = await fn(e);
  s.almacen.actualizar('errores', e.id, { estado: r.ok ? 'REPROCESADO' : 'EN_COLA', ultimoIntento: r.detalle });
  return r;
});
s.ruta('GET', '/esb/adaptadores', { alcances: ['plataforma:admin'] }, () => [
  { id: 'ADP-HIS', sistema: 'HIS Central', protocolo: 'SOAP 1.1 (WSDL 2016)', patrones: 'Channel Adapter, Message Translator' },
  { id: 'ADP-LIS', sistema: 'LIS Laboratorio', protocolo: 'Archivos planos', patrones: 'File Channel Adapter, Validación, Publish-Subscribe, Dead Letter Channel' },
  { id: 'ADP-Farmacia', sistema: 'Farmacia VB6/Access', protocolo: 'Tabla de intercambio (CSV vía ODBC)', patrones: 'Channel Adapter, Idempotent Receiver' },
  { id: 'ADP-PACS', sistema: 'PACS', protocolo: 'HL7 v2 (ORM/ORU)', patrones: 'Channel Adapter, Message Translator' },
  { id: 'ADP-Facturacion', sistema: 'Contable de terceros', protocolo: 'Importación CSV', patrones: 'Guaranteed Delivery, Idempotent Receiver' },
  { id: 'ADP-Aseguradoras', sistema: 'IAFAS-01..04', protocolo: 'SOAP + WS-Security / REST', patrones: 'Content-Based Router, Message Translator, Circuit Breaker' },
]);

module.exports = s;
