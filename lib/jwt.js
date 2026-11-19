// JWT RS256 firmado por el IAM y verificado con su JWKS (sin dependencias externas).
const crypto = require('crypto');

const b64 = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');

function firmar(payload, { privada, kid }) {
  const header = { alg: 'RS256', typ: 'JWT', kid };
  const datos = `${b64(header)}.${b64(payload)}`;
  const firma = crypto.sign('RSA-SHA256', Buffer.from(datos), privada).toString('base64url');
  return `${datos}.${firma}`;
}

function decodificar(token) {
  const [h, p, f] = String(token || '').split('.');
  if (!h || !p || !f) throw new Error('token_mal_formado');
  return { header: JSON.parse(Buffer.from(h, 'base64url')), payload: JSON.parse(Buffer.from(p, 'base64url')), datos: `${h}.${p}`, firma: f };
}

// claves: { kid: KeyObject }
function verificar(token, claves, { emisor } = {}) {
  const t = decodificar(token);
  if (t.header.alg !== 'RS256') throw new Error('algoritmo_no_permitido');
  const clave = claves[t.header.kid];
  if (!clave) throw new Error('kid_desconocido');
  const ok = crypto.verify('RSA-SHA256', Buffer.from(t.datos), clave, Buffer.from(t.firma, 'base64url'));
  if (!ok) throw new Error('firma_invalida');
  const ahora = Math.floor(Date.now() / 1000);
  if (t.payload.exp && t.payload.exp < ahora) throw new Error('token_vencido');
  if (emisor && t.payload.iss !== emisor) throw new Error('emisor_invalido');
  return t.payload;
}

function jwkDesdePem(pem, kid) {
  const jwk = crypto.createPublicKey(pem).export({ format: 'jwk' });
  return { ...jwk, kid, use: 'sig', alg: 'RS256' };
}

module.exports = { firmar, verificar, decodificar, jwkDesdePem };
