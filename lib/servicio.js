// Marco común de los servicios: rutas con contrato, validación de esquema, seguridad (JWT + alcances
// + roles), errores RFC 9457, correlación, OpenAPI generado, registro en SVC-Registro y eventos con outbox.
const https = require('https');
const { opcionesServidor, identidadPar } = require('./pki');
const crypto = require('crypto');
const Ajv = require('ajv');
const { COMPONENTES, url, ESCUCHAR } = require('./config');
const { verificar } = require('./jwt');
const { contexto, llamar } = require('./cliente');
const { Almacen } = require('./almacen');

const ajv = new Ajv({ allErrors: true, strict: false });
const LIMITE_CUERPO = 512 * 1024;

class ErrorHttp extends Error {
  constructor(status, codigo, titulo, detalle) { super(titulo); Object.assign(this, { status, codigo, titulo, detalle }); }
}
const problema = (status, codigo, titulo, detalle) => { throw new ErrorHttp(status, codigo, titulo, detalle); };

// ---- Claves públicas del IAM (JWKS) ----
let claves = {}; let clavesEn = 0;
async function cargarClaves(forzar) {
  if (!forzar && Date.now() - clavesEn < 300000 && Object.keys(claves).length) return claves;
  const r = await fetch(`${url('iam')}/.well-known/jwks.json`);
  const j = await r.json();
  claves = Object.fromEntries(j.keys.map((k) => [k.kid, crypto.createPublicKey({ key: k, format: 'jwk' })]));
  clavesEn = Date.now();
  return claves;
}
async function validarToken(token) {
  try { return verificar(token, await cargarClaves(), { emisor: 'estarbien-iam' }); }
  catch (e) {
    if (e.message === 'kid_desconocido') return verificar(token, await cargarClaves(true), { emisor: 'estarbien-iam' });
    throw e;
  }
}

function compilarRuta(patron) {
  const nombres = [];
  const re = new RegExp('^' + patron.replace(/:([a-zA-Z]+)/g, (_, n) => { nombres.push(n); return '([^/]+)'; }) + '/?$');
  return { re, nombres };
}

function crearServicio({ id, version = '1.0.0', responsable = 'TI', sla = 'p95 < 400 ms; 99,5 %', descripcion = '', consumidores = [] }) {
  const meta = COMPONENTES[id];
  const rutas = [];
  const suscripciones = {};
  const almacen = new Almacen(id);
  const log = (...a) => console.log(`[${id}]`, ...a);

  const s = {
    id, meta, almacen, log, problema, ErrorHttp, version,
    ruta(metodo, patron, opciones, manejador) {
      if (typeof opciones === 'function') { manejador = opciones; opciones = {}; }
      rutas.push({ metodo, patron, ...compilarRuta(patron), opciones, manejador,
        validar: opciones.esquema ? ajv.compile(opciones.esquema) : null });
    },
    // Llamada a otro componente propagando correlación y usuario
    llamar: (destino, metodo, ruta, opts) => llamar(id, destino, metodo, ruta, opts),
    // ---- Eventos: patrón outbox ----
    publicar(tipo, data, sujeto) {
      const ctx = contexto.getStore() || {};
      const evento = {
        specversion: '1.0', id: crypto.randomUUID(), type: `pe.estarbien.${tipo}`, source: `/servicios/${id}`,
        time: new Date().toISOString(), subject: sujeto, datacontenttype: 'application/json',
        correlationid: ctx.correlationId, data,
      };
      almacen.guardar('outbox', { id: evento.id, evento, enviado: false });
      setImmediate(vaciarOutbox);
      return evento;
    },
    suscribir(tipos, manejador) { for (const t of [].concat(tipos)) (suscripciones[t === '*' ? '*' : `pe.estarbien.${t}`] ||= []).push(manejador); },
    auditar(accion, recurso, extra = {}) {
      const ctx = contexto.getStore() || {};
      s.publicar('AccesoRegistrado', { servicio: id, accion, recurso, usuario: ctx.usuario?.sub || 'sistema',
        rol: ctx.usuario?.roles?.[0] || 'servicio', ...extra });
    },
    iniciar,
  };

  let vaciando = false;
  async function vaciarOutbox() {
    if (vaciando) return; vaciando = true;
    try {
      for (const o of almacen.listar('outbox', (x) => !x.enviado).sort((a, b) => a.evento.time.localeCompare(b.evento.time))) {
        const r = await llamar(id, 'broker', 'POST', '/publicar', { body: o.evento }).catch(() => null);
        if (!r || !r.ok) break; // el broker no está: se reintenta en el próximo ciclo, nada se pierde
        almacen.actualizar('outbox', o.id, { enviado: true });
      }
    } finally { vaciando = false; }
  }

  // ---- Rutas automáticas ----
  s.ruta('GET', '/salud', { publico: true, resumen: 'Estado del servicio' }, () => ({ estado: 'UP', servicio: meta.nombre, version }));
  s.ruta('GET', '/openapi.json', { publico: true, resumen: 'Contrato OpenAPI 3.1 generado' }, () => openapi());
  s.ruta('POST', '/eventos', { alcances: ['eventos:entregar'], resumen: 'Entrega de eventos desde el broker' }, async (ctx) => {
    const ev = ctx.body;
    if (almacen.obtener('procesados', ev.id)) return { status: 200, body: { duplicado: true } }; // consumidor idempotente
    const manejadores = [...(suscripciones[ev.type] || []), ...(suscripciones['*'] || [])];
    await contexto.run({ ...contexto.getStore(), correlationId: ev.correlationid || ctx.correlationId }, async () => { for (const h of manejadores) await h(ev.data, ev); });
    almacen.guardar('procesados', { id: ev.id, tipo: ev.type, en: new Date().toISOString() });
    return { procesado: true };
  });

  function openapi() {
    const paths = {};
    for (const r of rutas) {
      const p = r.patron.replace(/:([a-zA-Z]+)/g, '{$1}');
      paths[p] = paths[p] || {};
      paths[p][r.metodo.toLowerCase()] = {
        summary: r.opciones.resumen || '', 'x-rf': r.opciones.rf, 'x-roles': r.opciones.roles,
        security: r.opciones.publico ? [] : [{ oauth2: r.opciones.alcances || [] }],
        parameters: [...r.nombres.map((n) => ({ name: n, in: 'path', required: true, schema: { type: 'string' } })),
          { name: 'X-Correlation-ID', in: 'header', schema: { type: 'string', format: 'uuid' } }],
        requestBody: r.opciones.esquema ? { required: true, content: { 'application/json': { schema: r.opciones.esquema } } } : undefined,
        responses: { 200: { description: 'OK' }, 400: { description: 'problem+json' }, 401: { description: 'problem+json' }, 403: { description: 'problem+json' } },
      };
    }
    return { openapi: '3.1.0', info: { title: meta.nombre, version, description: descripcion },
      servers: [{ url: `/api/v1/${id}` }],
      components: { securitySchemes: { oauth2: { type: 'oauth2', flows: { clientCredentials: { tokenUrl: '/auth/token', scopes: {} } } } } }, paths };
  }

  async function manejar(req, res) {
    const inicio = Date.now();
    const correlationId = req.headers['x-correlation-id'] || crypto.randomUUID();
    const responder = (status, body, headers = {}) => {
      const esTexto = typeof body === 'string' || Buffer.isBuffer(body);
      res.writeHead(status, { 'x-correlation-id': correlationId,
        'content-type': headers['content-type'] || (status >= 400 ? 'application/problem+json' : 'application/json'), ...headers });
      res.end(body === undefined ? '' : esTexto ? body : JSON.stringify(body));
      if (!req.url.startsWith('/salud')) log(`${req.method} ${req.url} → ${status} (${Date.now() - inicio} ms) cid=${correlationId.slice(0, 8)}`);
    };
    try {
      // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- las rutas son ^...$ con segmentos ([^/]+), sin cuantificadores anidados
      const u = new URL(req.url, 'http://x');
      const ruta = rutas.find((r) => r.metodo === req.method && r.re.test(u.pathname));
      if (!ruta) problema(404, 'RUTA_NO_EXISTE', 'Recurso no encontrado', `${req.method} ${u.pathname}`);
      const params = Object.fromEntries(ruta.nombres.map((n, i) => [n, decodeURIComponent(u.pathname.match(ruta.re)[i + 1])]));
      // Cuerpo con límite de tamaño
      let raw = '';
      for await (const trozo of req) { raw += trozo; if (raw.length > LIMITE_CUERPO) problema(413, 'CUERPO_GRANDE', 'Mensaje demasiado grande'); }
      let body = raw;
      if (raw && (req.headers['content-type'] || '').includes('json')) { try { body = JSON.parse(raw); } catch { problema(400, 'JSON_INVALIDO', 'El cuerpo no es JSON válido'); } }
      // Seguridad: autenticación y autorización por alcance y rol
      let usuario = null, tokenUsuario = null, cliente = null;
      if (!ruta.opciones.publico) {
        const auth = req.headers.authorization || '';
        if (!auth.startsWith('Bearer ')) problema(401, 'SIN_TOKEN', 'Se requiere token Bearer');
        try { cliente = await validarToken(auth.slice(7)); } catch (e) { problema(401, 'TOKEN_INVALIDO', 'Token inválido', e.message); }
        // Token ligado al certificado: un token de servicio solo vale si lo presenta el mismo componente que prueba su identidad por mTLS
        // (el gateway es la excepción: reenvía los tokens de las aplicaciones externas que ya validó en el borde)
        const par = identidadPar(req);
        if (cliente.tipo === 'servicio' && par !== 'gateway' && cliente.sub !== `svc:${par}`) problema(401, 'TOKEN_NO_LIGADO', 'El token de servicio no corresponde al certificado del que llama', `token de ${cliente.sub}, certificado de ${par}`);
        const alcances = (cliente.scope || '').split(' ');
        const faltan = (ruta.opciones.alcances || []).filter((a) => !alcances.includes(a));
        if (faltan.length) problema(403, 'ALCANCE_INSUFICIENTE', 'El token no tiene el alcance requerido', faltan.join(' '));
        // Usuario final: el token de la llamada (si es de usuario) o el propagado por el servicio llamador
        if (cliente.tipo === 'usuario') { usuario = cliente; tokenUsuario = auth.slice(7); }
        else if (req.headers['x-usuario-token']) {
          try { usuario = await validarToken(req.headers['x-usuario-token']); tokenUsuario = req.headers['x-usuario-token']; } catch { /* se ignora un token propagado inválido */ }
        }
        if (ruta.opciones.roles && cliente.tipo === 'usuario' && !ruta.opciones.roles.some((r) => usuario.roles.includes(r))) {
          problema(403, 'ROL_NO_AUTORIZADO', 'El rol no puede invocar esta operación', `Requiere: ${ruta.opciones.roles.join(', ')}`);
        }
      }
      if (ruta.validar && !ruta.validar(body)) {
        problema(400, 'ESQUEMA_INVALIDO', 'El mensaje no cumple el contrato', ajv.errorsText(ruta.validar.errors, { separator: '; ' }));
      }
      const ctx = { params, query: Object.fromEntries(u.searchParams), body, raw, headers: req.headers, usuario, cliente, correlationId, problema };
      const resultado = await contexto.run({ correlationId, tokenUsuario, usuario }, () => ruta.manejador(ctx));
      if (resultado && resultado.status && 'body' in resultado) return responder(resultado.status, resultado.body, resultado.headers);
      return responder(200, resultado ?? {});
    } catch (e) {
      const status = e.status || 500;
      if (status === 500) log('ERROR', e.stack || e.message); else if (status > 500) log(`aviso ${status}: ${e.titulo || e.message}`);
      responder(status, { type: `/errores/${(e.codigo || 'interno').toLowerCase()}`, title: e.titulo || e.message,
        status, detail: e.detalle, codigo: e.codigo || 'ERROR_INTERNO', correlationId });
    }
  }

  async function registrarse() {
    if (['registro', 'iam', 'broker'].includes(id)) return;
    const ficha = { id, nombre: meta.nombre, capa: meta.capa, version, responsable, sla, descripcion, consumidores,
      url: url(id), contrato: `/api/v1/registro/servicios/${id}/contrato`, eventosSuscritos: Object.keys(suscripciones) };
    for (let i = 0; i < 40; i++) {
      const r = await llamar(id, 'registro', 'POST', '/servicios', { body: ficha }).catch(() => null);
      if (r && r.ok) return;
      await new Promise((ok) => setTimeout(ok, 1500));
    }
    log('no se pudo registrar en SVC-Registro');
  }
  async function suscribirseBroker() {
    if (!Object.keys(suscripciones).length) return;
    for (let i = 0; i < 40; i++) {
      const r = await llamar(id, 'broker', 'POST', '/suscripciones', { body: { servicio: id, url: `${url(id)}/eventos`, tipos: Object.keys(suscripciones) } }).catch(() => null);
      if (r && r.ok) return;
      await new Promise((ok) => setTimeout(ok, 1500));
    }
  }

  function iniciar() {
    return new Promise((ok) => {
      const srv = https.createServer(opcionesServidor(id), manejar); // mTLS: solo componentes con certificado de la CA interna
      srv.listen(meta.puerto, ESCUCHAR, () => {
        log(`${meta.nombre} escuchando en ${url(id)}`);
        setTimeout(() => { registrarse(); suscribirseBroker(); }, 800);
        setInterval(vaciarOutbox, 1500);
        ok(srv);
      });
    });
  }
  return s;
}

module.exports = { crearServicio, problema, ErrorHttp, validarToken };
