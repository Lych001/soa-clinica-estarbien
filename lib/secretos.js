// Bóveda local de secretos (en producción: HashiCorp Vault).
// Se genera una sola vez en .secretos/ y nunca se versiona.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { RAIZ } = require('./config');

const DIR = path.join(RAIZ, '.secretos');
const ARCH = path.join(DIR, 'boveda.json');

function generar() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const s = {
    iam: {
      kid: 'eb-' + crypto.randomBytes(4).toString('hex'),
      privada: privateKey.export({ type: 'pkcs8', format: 'pem' }),
      publica: publicKey.export({ type: 'spki', format: 'pem' }),
    },
    cifradoCampos: crypto.randomBytes(32).toString('base64'),   // AES-256-GCM
    indiceCiego: crypto.randomBytes(32).toString('base64'),     // HMAC para buscar sin descifrar
    clienteServicios: crypto.randomBytes(18).toString('base64url'),
    wsSecurity: { usuario: 'ESTARBIEN_ESB', clave: crypto.randomBytes(12).toString('base64url') },
    apiKeyIafas: crypto.randomBytes(16).toString('hex'),
  };
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(ARCH, JSON.stringify(s, null, 2), { mode: 0o600 });
  return s;
}

let cache;
function boveda() {
  if (cache) return cache;
  cache = fs.existsSync(ARCH) ? JSON.parse(fs.readFileSync(ARCH, 'utf8')) : generar();
  return cache;
}

// Cifrado a nivel de campo (AES-256-GCM)
function cifrar(texto) {
  const k = Buffer.from(boveda().cifradoCampos, 'base64');
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', k, iv, { authTagLength: 16 });
  const enc = Buffer.concat([c.update(String(texto), 'utf8'), c.final()]);
  return `v1:${iv.toString('base64')}:${c.getAuthTag().toString('base64')}:${enc.toString('base64')}`;
}
function descifrar(valor) {
  if (!valor || !String(valor).startsWith('v1:')) return valor;
  const [, iv, tag, enc] = valor.split(':');
  const k = Buffer.from(boveda().cifradoCampos, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', k, Buffer.from(iv, 'base64'), { authTagLength: 16 }); // exige la etiqueta completa de 128 bits
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(enc, 'base64')), d.final()]).toString('utf8');
}
// Índice ciego: permite buscar por documento sin guardarlo en claro
function indiceCiego(texto) {
  return crypto.createHmac('sha256', Buffer.from(boveda().indiceCiego, 'base64')).update(String(texto).trim().toUpperCase()).digest('hex');
}

module.exports = { boveda, cifrar, descifrar, indiceCiego };
