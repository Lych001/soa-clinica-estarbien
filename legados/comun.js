// Utilidades de los sistemas existentes simulados (no usan el marco SOA: así son los legados).
const https = require('https');
const { opcionesServidor, identidadPar } = require('../lib/pki');
const { XMLParser } = require('fast-xml-parser');
const { COMPONENTES, url, ESCUCHAR } = require('../lib/config');

const xml = new XMLParser({ ignoreAttributes: false, removeNSPrefix: true, parseTagValue: false }); // sin conversión: '09876543' no debe perder el cero

function servidorLegado(id, manejador) {
  const meta = COMPONENTES[id];
  const srv = https.createServer(opcionesServidor(id), async (req, res) => {
    let cuerpo = '';
    for await (const t of req) cuerpo += t;
    const responder = (status, body, tipo = 'application/json') => {
      res.writeHead(status, { 'content-type': tipo });
      res.end(typeof body === 'string' ? body : JSON.stringify(body));
    };
    try {
      if (req.url === '/salud') return responder(200, { estado: 'UP', sistema: meta.nombre });
      // Regla de la arquitectura hecha cumplir por mTLS: solo el ESB llega a los sistemas existentes
      // (excepción: el panel de control del simulador, que la consola usa por el gateway para provocar fallas en la demo)
      // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- expresión anclada y sin cuantificadores anidados: no hay retroceso exponencial
      const control = /^\/(admin\/|estado)/.test(req.url) && identidadPar(req) === 'gateway';
      if (identidadPar(req) !== 'esb' && !control) return responder(403, { error: 'COMPONENTE_NO_AUTORIZADO', detalle: `${identidadPar(req)} no es el ESB` });
      await manejador(req, cuerpo, responder, new URL(req.url, 'http://x'));
    } catch (e) { console.error(`[${id}]`, e); responder(500, { error: e.message }); }
  });
  return { iniciar: () => new Promise((ok) => srv.listen(meta.puerto, ESCUCHAR, () => { console.log(`[${id}] ${meta.nombre} en ${url(id)}`); ok(srv); })) };
}

const soapRespuesta = (ns, cuerpo) => `<?xml version="1.0" encoding="UTF-8"?>
<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" xmlns:t="${ns}"><soap:Body>${cuerpo}</soap:Body></soap:Envelope>`;
const soapFalla = (codigo, texto) => `<?xml version="1.0" encoding="UTF-8"?>
<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><soap:Fault><faultcode>soap:${codigo}</faultcode><faultstring>${texto}</faultstring></soap:Fault></soap:Body></soap:Envelope>`;

module.exports = { servidorLegado, xml, soapRespuesta, soapFalla };
