// Cliente mínimo del API Gateway para los scripts de demostración y pruebas.
const crypto = require('crypto');
const { url } = require('../lib/config');
const BASE = process.env.GATEWAY || url('gateway');
const { clavesDemo } = require('../lib/credenciales');

async function login(usuario) {
  const body = { grant_type: 'password', username: usuario, password: clavesDemo()[usuario] };
  const r0 = await fetch(`${BASE}/auth/otp/${usuario}`); if (r0.ok) body.otp = (await r0.json()).codigo;
  const r = await fetch(`${BASE}/auth/token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json(); if (!r.ok) throw new Error(`login ${usuario}: ${j.title}`);
  return j.access_token;
}
async function api(token, metodo, ruta, body, headers = {}) {
  const h = { ...headers }; if (token) h.authorization = `Bearer ${token}`;
  if (body !== undefined) h['content-type'] = 'application/json';
  if (metodo === 'POST' && !h['idempotency-key']) h['idempotency-key'] = crypto.randomUUID();
  const r = await fetch(BASE + ruta, { method: metodo, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  return { status: r.status, body: j, cid: r.headers.get('x-correlation-id') };
}
const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));
async function hasta(fn, { cada = 1000, max = 60000, que = 'condición' } = {}) {
  const t = Date.now();
  while (Date.now() - t < max) { const v = await fn(); if (v) return v; await esperar(cada); }
  throw new Error(`tiempo agotado esperando ${que}`);
}
module.exports = { login, api, esperar, hasta, BASE };
