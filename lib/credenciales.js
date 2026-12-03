// Credenciales de esta instalación. Nada de esto se versiona: se genera en el primer arranque dentro de
// .secretos/ (contraseñas aleatorias por usuario con hash scrypt, secretos TOTP y secretos por cliente).
const fs = require('fs'); const path = require('path'); const crypto = require('crypto');
const { RAIZ } = require('./config');
const { boveda } = require('./secretos');
const BASE = require('../semillas/usuarios-base.json');

const DIR = path.join(RAIZ, '.secretos');
const ARCH = path.join(DIR, 'usuarios.json');
const CLAVES = path.join(DIR, 'claves-demo.json');
const LEEME = path.join(DIR, 'CREDENCIALES-DEMO.txt');
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const aleatorio = (n, alfabeto = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789') => Array.from(crypto.randomBytes(n), (b) => alfabeto[b % alfabeto.length]).join('');

const hashClave = (clave, sal) => crypto.scryptSync(String(clave), sal, 32, { N: 16384, r: 8, p: 1 }).toString('hex');
function verificarClave(u, clave) {
  const h = Buffer.from(hashClave(clave, u.sal), 'hex');
  return h.length === Buffer.from(u.hash, 'hex').length && crypto.timingSafeEqual(h, Buffer.from(u.hash, 'hex'));
}

function generar() {
  fs.mkdirSync(DIR, { recursive: true });
  const claves = {};
  const usuarios = BASE.map((b) => {
    const clave = `${aleatorio(4)}-${aleatorio(4)}-${aleatorio(4)}`; claves[b.usuario] = clave;
    const sal = crypto.randomBytes(16).toString('hex');
    return { ...b, sal, hash: hashClave(clave, sal), totp: b.mfa ? aleatorio(32, B32) : undefined };
  });
  fs.writeFileSync(ARCH, JSON.stringify(usuarios, null, 2), { mode: 0o600 });
  fs.writeFileSync(CLAVES, JSON.stringify(claves, null, 2), { mode: 0o600 });
  fs.writeFileSync(LEEME, ['CREDENCIALES DE DEMOSTRACIÓN DE ESTA INSTALACIÓN (no se versionan, no se comparten)', '',
    ...BASE.map((b) => `${b.usuario.padEnd(13)} ${claves[b.usuario]}   ${b.rol}${b.mfa ? ' + código MFA' : ''}`), '',
    'Para regenerarlas: borre la carpeta .secretos y vuelva a iniciar.'].join('\n'), { mode: 0o600 });
  return usuarios;
}
let cache;
const usuarios = () => (cache ||= fs.existsSync(ARCH) ? JSON.parse(fs.readFileSync(ARCH, 'utf8')) : generar());
const clavesDemo = () => { usuarios(); return JSON.parse(fs.readFileSync(CLAVES, 'utf8')); };
// Secreto propio de cada cliente OAuth (derivado de la bóveda): ningún servicio comparte credencial con otro
const secretoCliente = (clienteId) => crypto.createHmac('sha256', boveda().clienteServicios).update(`cliente:${clienteId}`).digest('base64url');

module.exports = { usuarios, clavesDemo, verificarClave, secretoCliente, LEEME };
