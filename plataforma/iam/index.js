// IAM (cumple el rol de Keycloak): OAuth 2.0 (password + client_credentials), JWT RS256 de 10 min,
// JWKS público, MFA por TOTP (RFC 6238) para roles clínicos y bloqueo por intentos fallidos.
const crypto = require('crypto');
const { crearServicio, problema } = require('../../lib/servicio');
const { firmar, jwkDesdePem } = require('../../lib/jwt');
const { boveda } = require('../../lib/secretos');
const { TIEMPOS, COMPONENTES } = require('../../lib/config');
const { usuarios, verificarClave, secretoCliente } = require('../../lib/credenciales');
const USUARIOS = usuarios();
const DEMO = process.env.SOA_DEMO !== 'no';

const s = crearServicio({ id: 'iam', descripcion: 'Proveedor de identidad: OpenID Connect / OAuth 2.0' });
const B = boveda();

// ---- Alcances por rol (RBAC) ----
const ALCANCES_ROL = {
  paciente: 'reservas:write agenda:read historia:read-propia',
  admision: 'reservas:write admision:write agenda:read agenda:write pacientes:read pacientes:write cobertura:read tareas:read tareas:write procesos:write',
  medico: 'agenda:read pacientes:read historia:read ordenes:read ordenes:write resultados:read imagenes:read recetas:write terminologia:read tareas:read tareas:write',
  tecnologo: 'ordenes:read resultados:read tareas:read plataforma:lis',
  farmacia: 'recetas:read dispensacion:write inventario:read tareas:read tareas:write',
  convenios: 'liquidacion:write facturacion:read cobertura:read bam:read tareas:read',
  admin: 'plataforma:admin auditoria:read registro:read bam:read pacientes:read pacientes:write procesos:write tareas:read tareas:write plataforma:lis cobertura:read facturacion:read agenda:read ordenes:read inventario:read terminologia:read',
};
// ---- Alcances por cliente de servicio (mínimo privilegio entre servicios) ----
const BASE = 'eventos:publicar eventos:entregar registro:write';
const ALCANCES_CLIENTE = {
  'reserva-cita': 'pacientes:read pacientes:write cobertura:read agenda:read agenda:write notificaciones:send',
  'admision-paciente': 'agenda:read agenda:write cobertura:read pacientes:read',
  'ciclo-orden-resultado': 'ordenes:read ordenes:write resultados:read imagenes:read notificaciones:send pacientes:read',
  'dispensacion-receta': 'recetas:read recetas:write inventario:read inventario:write',
  'liquidacion-convenio': 'facturacion:write facturacion:read cobertura:read esb:invoke',
  'paciente-identidad': 'esb:invoke', 'cobertura': 'esb:invoke pacientes:read', 'inventario': 'esb:invoke', 'facturacion': 'esb:invoke',
  'agenda': '', 'orden-clinica': 'terminologia:read', 'receta': 'terminologia:read', 'resultado': 'documentos:write',
  'historia-clinica': 'agenda:read pacientes:read', 'notificacion': 'pacientes:read', 'estudio-imagen': '',
  'auditoria': '', 'terminologia': '', 'documento': '', 'registro': '',
  'esb': 'resultados:write imagenes:write notificaciones:send',
  'bpm': 'reservas:write admision:write ordenes:write ordenes:read recetas:write dispensacion:write liquidacion:write agenda:read agenda:write cobertura:read pacientes:read',
  'bam': '', 'broker': 'eventos:entregar', 'gateway': 'registro:read',
  // Canal externo: el portal de citas es un consumidor con credencial propia y cuota de aplicación
  'portal-citas': 'agenda:read reservas:write pacientes:read pacientes:write cobertura:read',
  'lis': '', 'pacs': 'esb:invoke', 'contable': '', 'his': '', 'farmacia': '', 'aseguradoras': '',
};

const intentos = {}; // bloqueo por fuerza bruta

// ---- TOTP RFC 6238 ----
function base32(s) { const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = ''; for (const c of s.replace(/=+$/, '')) bits += A.indexOf(c).toString(2).padStart(5, '0'); return Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2))); }
function totp(secreto, t = Date.now()) {
  const contador = Buffer.alloc(8); contador.writeBigUInt64BE(BigInt(Math.floor(t / 30000)));
  const h = crypto.createHmac('sha1', base32(secreto)).update(contador).digest();
  const o = h[h.length - 1] & 0xf;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
const otpValido = (secreto, codigo) => [0, -30000, 30000].some((d) => totp(secreto, Date.now() + d) === String(codigo));

function emitir(payload) {
  const ahora = Math.floor(Date.now() / 1000), exp = ahora + TIEMPOS.tokenMin * 60;
  const token = firmar({ iss: 'estarbien-iam', iat: ahora, exp, jti: crypto.randomUUID(), ...payload }, { privada: B.iam.privada, kid: B.iam.kid });
  return { access_token: token, token_type: 'Bearer', expires_in: exp - ahora, scope: payload.scope };
}

s.ruta('GET', '/.well-known/jwks.json', { publico: true, resumen: 'Claves públicas para verificar tokens' }, () => ({ keys: [jwkDesdePem(B.iam.publica, B.iam.kid)] }));

s.ruta('POST', '/token', { publico: true, resumen: 'Emite tokens OAuth 2.0',
  esquema: { type: 'object', required: ['grant_type'], properties: { grant_type: { enum: ['password', 'client_credentials'] } } } }, (ctx) => {
  const b = ctx.body;
  if (b.grant_type === 'client_credentials') {
    if (!(b.client_id in ALCANCES_CLIENTE) || b.client_secret !== secretoCliente(b.client_id)) problema(401, 'CLIENTE_INVALIDO', 'Credenciales de cliente inválidas');
    return emitir({ sub: `svc:${b.client_id}`, tipo: 'servicio', roles: ['servicio'], scope: `${BASE} ${ALCANCES_CLIENTE[b.client_id]}`.trim() });
  }
  const u = USUARIOS.find((x) => x.usuario === b.username);
  const k = b.username || '-';
  if ((intentos[k]?.n || 0) >= 5 && Date.now() - intentos[k].t < 300000) problema(429, 'CUENTA_BLOQUEADA', 'Demasiados intentos fallidos; espere 5 minutos');
  if (!u || !verificarClave(u, b.password || '')) { intentos[k] = { n: (intentos[k]?.n || 0) + 1, t: Date.now() }; problema(401, 'CREDENCIALES', 'Usuario o contraseña incorrectos'); }
  if (u.mfa) {
    if (!b.otp) problema(401, 'MFA_REQUERIDO', 'Este rol requiere segundo factor (código TOTP)');
    if (!otpValido(u.totp, b.otp)) { intentos[k] = { n: (intentos[k]?.n || 0) + 1, t: Date.now() }; problema(401, 'MFA_INVALIDO', 'Código de segundo factor incorrecto'); }
  }
  delete intentos[k];
  return emitir({ sub: u.usuario, tipo: 'usuario', nombre: u.nombre, roles: [u.rol], sede: u.sede, pacienteDoc: u.documento,
    scope: ALCANCES_ROL[u.rol], amr: u.mfa ? ['pwd', 'otp'] : ['pwd'] });
});

// Pantalla de inicio de la consola: usuarios de demostración (sin datos sensibles)
s.ruta('GET', '/usuarios', { publico: true, resumen: 'Usuarios de demostración (sin secretos)' }, () =>
  USUARIOS.map(({ usuario, nombre, rol, sede, mfa }) => ({ usuario, nombre, rol, sede, mfa })));
s.ruta('GET', '/modo', { publico: true, resumen: 'Modo de la instalación' }, () => ({ demo: DEMO }));

// SOLO DEMOSTRACIÓN: simula la app autenticadora del celular del usuario
s.ruta('GET', '/demo/otp/:usuario', { publico: true, resumen: 'Código TOTP actual (solo demo)' }, (ctx) => {
  if (!DEMO) problema(404, 'MODO_PRODUCCION', 'Endpoint de demostración deshabilitado');
  const u = USUARIOS.find((x) => x.usuario === ctx.params.usuario);
  if (!u || !u.mfa) problema(404, 'SIN_MFA', 'El usuario no usa segundo factor');
  return { codigo: totp(u.totp), aviso: 'Simula la app autenticadora del celular; deshabilitar en producción (SOA_DEMO=no)' };
});

s.ruta('GET', '/clientes', { publico: true, resumen: 'Clientes de servicio registrados y sus alcances' }, () =>
  Object.entries(ALCANCES_CLIENTE).filter(([c]) => COMPONENTES[c]).map(([c, a]) => ({ cliente: c, alcances: `${BASE} ${a}`.trim() })));

module.exports = s;
