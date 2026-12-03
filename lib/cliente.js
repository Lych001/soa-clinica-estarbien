// Cliente HTTP entre componentes: token de servicio (OAuth 2.0 client credentials),
// propagación de X-Correlation-ID y del token del usuario, timeout y circuit breaker.
const { AsyncLocalStorage } = require('async_hooks');
const crypto = require('crypto');
const { url, COMPONENTES } = require('./config');
const { agente } = require('./pki');
const { secretoCliente } = require('./credenciales');

const contexto = new AsyncLocalStorage(); // { correlationId, tokenUsuario }

class CircuitBreaker {
  constructor(nombre, { umbral = 3, esperaMs = 20000 } = {}) {
    Object.assign(this, { nombre, umbral, esperaMs, estado: 'CERRADO', fallos: 0, abiertoEn: 0 });
  }
  permite() {
    if (this.estado === 'ABIERTO' && Date.now() - this.abiertoEn > this.esperaMs) this.estado = 'SEMIABIERTO';
    return this.estado !== 'ABIERTO';
  }
  exito() { this.fallos = 0; this.estado = 'CERRADO'; }
  fallo() {
    this.fallos++;
    if (this.estado === 'SEMIABIERTO' || this.fallos >= this.umbral) { this.estado = 'ABIERTO'; this.abiertoEn = Date.now(); }
  }
  info() { return { nombre: this.nombre, estado: this.estado, fallos: this.fallos }; }
}

let tokenCache = {}; // por cliente
async function tokenServicio(clienteId) {
  const c = tokenCache[clienteId];
  if (c && c.exp - 30 > Date.now() / 1000) return c.token;
  const r = await fetch(`${url('iam')}/token`, {
    dispatcher: COMPONENTES[clienteId] ? agente(clienteId) : undefined,
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ grant_type: 'client_credentials', client_id: clienteId, client_secret: secretoCliente(clienteId) }),
  });
  if (!r.ok) throw new Error(`iam_rechazo_cliente_${clienteId}_${r.status}`);
  const j = await r.json();
  tokenCache[clienteId] = { token: j.access_token, exp: Math.floor(Date.now() / 1000) + j.expires_in };
  return j.access_token;
}

// Llamada a otro componente. destino: id de config ('agenda') o URL absoluta.
async function llamar(clienteId, destino, metodo, ruta, { body, headers = {}, timeoutMs = 8000, sinToken = false, crudo = false } = {}) {
  const ctx = contexto.getStore() || {};
  const base = destino.startsWith('http') ? destino : url(destino);
  const h = { 'x-correlation-id': ctx.correlationId || crypto.randomUUID(), ...headers };
  if (!sinToken) h.authorization = `Bearer ${await tokenServicio(clienteId)}`;
  if (ctx.tokenUsuario && !h['x-usuario-token']) h['x-usuario-token'] = ctx.tokenUsuario;
  if (body !== undefined && !h['content-type']) h['content-type'] = 'application/json';
  const r = await fetch(base + ruta, {
    method: metodo, headers: h,
    body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
    signal: AbortSignal.timeout(timeoutMs),
    dispatcher: COMPONENTES[clienteId] ? agente(clienteId) : undefined, // sale con el certificado del que llama
  });
  const texto = await r.text();
  let datos = texto;
  if (!crudo) { try { datos = texto ? JSON.parse(texto) : null; } catch { /* texto plano */ } }
  return { status: r.status, ok: r.ok, body: datos, headers: r.headers };
}

module.exports = { contexto, CircuitBreaker, tokenServicio, llamar };
