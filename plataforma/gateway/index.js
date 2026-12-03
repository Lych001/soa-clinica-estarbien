// API Gateway (cumple el rol de WSO2 API Manager): único punto de entrada para los consumidores.
// Valida el JWT, aplica cuotas por usuario (token bucket), enruta por versión (/api/v1), agrega X-Correlation-ID
// y sirve la consola web. Los servicios internos, el ESB y los sistemas existentes no se exponen directamente.
const http = require('http');
const https = require('https');
const { agente } = require('../../lib/pki');
const fs = require('fs'); const path = require('path');
const crypto = require('crypto');
const { COMPONENTES, url, RAIZ, ESCUCHAR } = require('../../lib/config');
const { validarToken } = require('../../lib/servicio');

const PUBLICABLES = Object.entries(COMPONENTES).filter(([, c]) => ['tarea', 'entidad', 'utilidad', 'procesos'].includes(c.capa)).map(([id]) => id);
const WEB = path.join(RAIZ, 'web');
const ARCHIVOS_WEB = new Set(fs.readdirSync(WEB)); // lista blanca fija al arrancar
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const cubetas = {}; const log = [];

// Cuotas (token bucket): usuario final 20 peticiones/s con ráfagas de 60; aplicación cliente (p. ej. el portal) 300/s con ráfagas de 600
function cuota(clave, aplicacion) {
  const tasa = aplicacion ? 300 : 20, rafaga = aplicacion ? 600 : 60;
  const ahora = Date.now(); const c = cubetas[clave] ||= { fichas: rafaga, t: ahora };
  c.fichas = Math.min(rafaga, c.fichas + ((ahora - c.t) / 1000) * tasa); c.t = ahora;
  if (c.fichas < 1) return false; c.fichas -= 1; return true;
}

async function reenviar(req, res, destino, cid, cuerpo) {
  const h = { 'x-correlation-id': cid };
  for (const k of ['authorization', 'content-type', 'idempotency-key', 'x-acceso-emergencia']) if (req.headers[k]) h[k] = req.headers[k];
  const r = await fetch(destino, { dispatcher: agente('gateway'), method: req.method, headers: h, body: ['GET', 'HEAD'].includes(req.method) ? undefined : cuerpo, signal: AbortSignal.timeout(30000) });
  const buf = Buffer.from(await r.arrayBuffer());
  res.writeHead(r.status, { 'content-type': r.headers.get('content-type') || 'application/json', 'x-correlation-id': cid });
  res.end(buf);
  return r.status;
}

const problema = (res, status, codigo, titulo, cid) => {
  res.writeHead(status, { 'content-type': 'application/problem+json', 'x-correlation-id': cid });
  res.end(JSON.stringify({ type: `/errores/${codigo.toLowerCase()}`, title: titulo, status, codigo, correlationId: cid }));
  return status;
};

async function manejador(req, res) {
  const inicio = Date.now(); const cid = req.headers['x-correlation-id'] || crypto.randomUUID();
  const u = new URL(req.url, 'http://x'); let status = 200; let usuario = '-';
  if (req.socket.encrypted) res.setHeader('strict-transport-security', 'max-age=31536000');
  res.setHeader('x-content-type-options', 'nosniff'); res.setHeader('x-frame-options', 'DENY'); res.setHeader('referrer-policy', 'no-referrer');
  try {
    let cuerpo = ''; for await (const t of req) { cuerpo += t; if (cuerpo.length > 512 * 1024) { status = problema(res, 413, 'CUERPO_GRANDE', 'Mensaje demasiado grande', cid); return; } }
    // ---- Consola web ----
    if (req.method === 'GET' && (u.pathname === '/' || u.pathname.startsWith('/web/'))) {
      // Solo archivos de la carpeta web/ y solo de una lista conocida: nada que venga en la URL arma una ruta del disco
      const nombre = u.pathname === '/' ? 'index.html' : u.pathname.slice(5);
      const f = ARCHIVOS_WEB.has(nombre) ? path.join(WEB, nombre) : null;
      if (!f) { status = problema(res, 404, 'NO_EXISTE', 'Archivo no encontrado', cid); return; }
      res.writeHead(200, { 'content-type': TIPOS[path.extname(f)] || 'application/octet-stream', 'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:" });
      res.end(fs.readFileSync(f)); return;
    }
    // ---- Autenticación (hacia el IAM) ----
    if (u.pathname === '/auth/token' && req.method === 'POST') { status = await reenviar(req, res, `${url('iam')}/token`, cid, cuerpo); return; }
    if (u.pathname === '/auth/modo') { status = await reenviar(req, res, `${url('iam')}/modo`, cid); return; }
    if (u.pathname === '/auth/usuarios') { status = await reenviar(req, res, `${url('iam')}/usuarios`, cid); return; }
    const otp = u.pathname.match(/^\/auth\/otp\/([\w.-]+)$/);
    if (otp) { status = await reenviar(req, res, `${url('iam')}/demo/otp/${otp[1]}`, cid); return; }
    if (u.pathname === '/procesos/atencion-ambulatoria.bpmn') { status = await reenviar(req, res, `${url('bpm')}/definicion`, cid); return; }

    const m = u.pathname.match(/^\/api\/(v\d+)\/([\w-]+)(\/.*)?$/);
    const p = u.pathname.match(/^\/plataforma\/([\w-]+)(\/.*)?$/);
    if (!m && !p) { status = problema(res, 404, 'RUTA_NO_EXISTE', 'Ruta no publicada en el gateway', cid); return; }
    if (m && m[1] !== 'v1') { status = problema(res, 404, 'VERSION_NO_SOPORTADA', `La versión ${m[1]} no existe; use /api/v1`, cid); return; }
    const resto = (m ? m[3] : p[2]) || '/';
    // Enlace temporal firmado de SVC-Documento: público, la firma es la credencial
    const esDocumento = m && m[2] === 'documento' && req.method === 'GET' && /^\/documentos\/[\w-]+$/.test(resto);
    let token = null;
    if (!esDocumento) {
      const auth = req.headers.authorization || '';
      if (!auth.startsWith('Bearer ')) { status = problema(res, 401, 'SIN_TOKEN', 'Inicie sesión: se requiere token Bearer', cid); return; }
      try { token = await validarToken(auth.slice(7)); usuario = token.sub; } catch (e) { status = problema(res, 401, 'TOKEN_INVALIDO', `Token inválido: ${e.message}`, cid); return; }
      if (!cuota(token.sub, token.tipo === 'servicio')) { status = problema(res, 429, 'CUOTA_EXCEDIDA', 'Demasiadas peticiones; intente en un momento', cid); return; }
    }
    if (m) {
      if (!PUBLICABLES.includes(m[2])) { status = problema(res, 404, 'SERVICIO_NO_PUBLICADO', `El servicio ${m[2]} no está publicado en el gateway`, cid); return; }
      if (resto.startsWith('/eventos')) { status = problema(res, 403, 'RUTA_INTERNA', 'La entrega de eventos es interna', cid); return; }
      status = await reenviar(req, res, url(m[2]) + resto + u.search, cid, cuerpo); return;
    }
    // ---- Administración de la plataforma ----
    const alcances = (token.scope || '').split(' ');
    if (p[1] === 'gateway') { if (!alcances.includes('plataforma:admin')) { status = problema(res, 403, 'ALCANCE', 'Requiere plataforma:admin', cid); return; } res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(log.slice(-150).reverse())); return; }
    if (['esb', 'broker', 'iam'].includes(p[1])) { status = await reenviar(req, res, url(p[1]) + resto + u.search, cid, cuerpo); return; }
    if (COMPONENTES[p[1]]?.capa === 'legado' || p[1] === 'aseguradoras') {
      const permitido = alcances.includes('plataforma:admin') || (p[1] === 'lis' && alcances.includes('plataforma:lis'));
      if (!permitido) { status = problema(res, 403, 'ALCANCE', 'Solo administración de TI', cid); return; }
      status = await reenviar(req, res, url(p[1]) + resto + u.search, cid, cuerpo); return;
    }
    status = problema(res, 404, 'NO_EXISTE', 'Componente desconocido', cid);
  } catch (e) {
    status = problema(res, e.name === 'TimeoutError' ? 504 : 502, 'SERVICIO_NO_DISPONIBLE', `El servicio no respondió: ${e.message}`, cid);
  } finally {
    if (!u.pathname.startsWith('/web/') && u.pathname !== '/') {
      log.push({ hora: new Date().toISOString(), metodo: req.method, ruta: u.pathname, status, ms: Date.now() - inicio, usuario, cid }); if (log.length > 500) log.shift();
    }
  }
}

// TLS en el borde: certificado autofirmado generado en el primer arranque (en producción, uno emitido por una CA).
async function certificado() {
  const dir = path.join(RAIZ, '.secretos', 'tls');
  const k = path.join(dir, 'gateway.key'), c = path.join(dir, 'gateway.crt');
  if (!fs.existsSync(c)) {
    const r = await require('selfsigned').generate([{ name: 'commonName', value: 'localhost' }], { days: 365, keySize: 2048,
      extensions: [{ name: 'subjectAltName', altNames: [{ type: 2, value: 'localhost' }, { type: 7, ip: '127.0.0.1' }] }] });
    fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(k, r.private, { mode: 0o600 }); fs.writeFileSync(c, r.cert);
  }
  return { key: fs.readFileSync(k), cert: fs.readFileSync(c) };
}
const PUERTO_TLS = Number(process.env.PUERTO_TLS || 8443);
async function iniciar() {
  const plano = http.createServer(manejador);
  await new Promise((ok) => plano.listen(COMPONENTES.gateway.puerto, ESCUCHAR, ok));
  const seguro = https.createServer({ ...(await certificado()), minVersion: 'TLSv1.3' }, manejador); // solo TLS 1.3
  await new Promise((ok) => seguro.listen(PUERTO_TLS, ESCUCHAR, ok));
  console.log(`[gateway] API Gateway y consola en ${url('gateway')} y https://127.0.0.1:${PUERTO_TLS} (TLS 1.3)`);
  return plano;
}
module.exports = { meta: COMPONENTES.gateway, iniciar, PUERTO_TLS, certificado };
