// PKI interna: una autoridad certificadora propia de esta instalación y un certificado por componente.
// Todo el tráfico entre componentes va por TLS 1.3 mutuo (mTLS): cada lado prueba su identidad con su certificado.
// Se genera en el primer arranque dentro de .secretos/pki (no se versiona). En producción: CA de la clínica o malla de servicios.
const fs = require('fs'); const path = require('path'); const { webcrypto } = require('crypto');
const { RAIZ, COMPONENTES } = require('./config');

const DIR = path.join(RAIZ, '.secretos', 'pki');
// Identidades que no son componentes: los scripts de pruebas y de operación (para llamar a un servicio interno a propósito)
const EXTRAS = ['pruebas', 'operador'];
const ALG = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' };

async function generar() {
  const x509 = require('@peculiar/x509');
  x509.cryptoProvider.set(webcrypto);
  const pem = async (k, tipo) => `-----BEGIN ${tipo}-----\n${Buffer.from(await webcrypto.subtle.exportKey('pkcs8', k)).toString('base64').match(/.{1,64}/g).join('\n')}\n-----END ${tipo}-----\n`;
  const desde = new Date(Date.now() - 60000), hasta = new Date(Date.now() + 365 * 86400000);
  fs.mkdirSync(DIR, { recursive: true });
  const caK = await webcrypto.subtle.generateKey(ALG, true, ['sign', 'verify']);
  const ca = await x509.X509CertificateGenerator.createSelfSigned({
    serialNumber: '01', name: 'CN=Estar Bien CA interna, O=Clinica Estar Bien', notBefore: desde, notAfter: hasta, keys: caK, signingAlgorithm: ALG,
    extensions: [new x509.BasicConstraintsExtension(true, 0, true), new x509.KeyUsagesExtension(x509.KeyUsageFlags.keyCertSign | x509.KeyUsageFlags.cRLSign, true)],
  });
  fs.writeFileSync(path.join(DIR, 'ca.crt'), ca.toString('pem'));
  let serie = 2;
  for (const id of [...Object.keys(COMPONENTES), ...EXTRAS]) {
    const k = await webcrypto.subtle.generateKey(ALG, true, ['sign', 'verify']);
    const c = await x509.X509CertificateGenerator.create({
      serialNumber: (serie++).toString(16).padStart(2, '0'), subject: `CN=${id}, O=Clinica Estar Bien`, issuer: ca.subject,
      notBefore: desde, notAfter: hasta, publicKey: k.publicKey, signingKey: caK.privateKey, signingAlgorithm: ALG,
      extensions: [new x509.BasicConstraintsExtension(false, undefined, true),
        new x509.KeyUsagesExtension(x509.KeyUsageFlags.digitalSignature, true),
        new x509.ExtendedKeyUsageExtension([x509.ExtendedKeyUsage.serverAuth, x509.ExtendedKeyUsage.clientAuth]),
        new x509.SubjectAlternativeNameExtension([{ type: 'dns', value: 'localhost' }, { type: 'ip', value: '127.0.0.1' }, { type: 'dns', value: id }])],
    });
    fs.writeFileSync(path.join(DIR, `${id}.crt`), c.toString('pem'));
    fs.writeFileSync(path.join(DIR, `${id}.key`), await pem(k.privateKey, 'PRIVATE KEY'), { mode: 0o600 });
  }
}
// Se llama una vez, antes de levantar los procesos
async function asegurarPKI() {
  const faltan = [...Object.keys(COMPONENTES), ...EXTRAS].some((id) => !fs.existsSync(path.join(DIR, `${id}.crt`)));
  if (faltan || !fs.existsSync(path.join(DIR, 'ca.crt'))) await generar();
}

const cache = {};
function material(id) {
  return (cache[id] ||= { ca: fs.readFileSync(path.join(DIR, 'ca.crt')), cert: fs.readFileSync(path.join(DIR, `${id}.crt`)), key: fs.readFileSync(path.join(DIR, `${id}.key`)) });
}
// Opciones de un servidor interno: solo TLS 1.3 y exige certificado de cliente firmado por la CA interna
const opcionesServidor = (id) => ({ ...material(id), requestCert: true, rejectUnauthorized: true, minVersion: 'TLSv1.3' });
// Identidad del que llama, tomada de su certificado (nunca de una cabecera que se pueda falsificar)
const identidadPar = (req) => req.socket.getPeerCertificate?.()?.subject?.CN || null;

// Cliente con identidad: un Agent de undici por componente; fetch(url, { dispatcher: agente('esb') })
const agentes = {};
function agente(id) {
  const { Agent } = require('undici');
  return (agentes[id] ||= new Agent({ connect: { ...material(id), minVersion: 'TLSv1.3', servername: 'localhost' }, keepAliveTimeout: 10000 }));
}
// Todo fetch del proceso sale con la identidad indicada (la de su grupo), salvo que la llamada pase la suya
function usarIdentidadPorDefecto(id) { require('undici').setGlobalDispatcher(agente(id)); }

module.exports = { asegurarPKI, opcionesServidor, identidadPar, agente, usarIdentidadPorDefecto, material, DIR };
