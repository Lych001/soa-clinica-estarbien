// ADP-Aseguradoras: enrutamiento por contenido (código IAFAS), transformación canónico ⇄ formato de cada
const { agente } = require('../../../lib/pki');
// aseguradora, WS-Security UsernameToken para las SOAP y circuit breaker por aseguradora.
const crypto = require('crypto');
const { url } = require('../../../lib/config');
const { boveda } = require('../../../lib/secretos');
const { xml } = require('../../../legados/comun');

const RUTAS = {
  'IAFAS-01': { canal: 'SOAP', cobertura: '/iafas01/soap', liquidacion: '/iafas01/soap' },
  'IAFAS-02': { canal: 'REST', cobertura: '/iafas02/api/v2/eligibility', liquidacion: '/iafas02/api/v2/claims' },
  'IAFAS-03': { canal: 'SOAP', cobertura: '/iafas03/soap', liquidacion: '/iafas03/soap' },
  'IAFAS-04': { canal: 'REST', cobertura: '/iafas04/v1/coberturas', liquidacion: '/iafas04/v1/liquidaciones' },
};

function wsse() {
  const { usuario, clave } = boveda().wsSecurity;
  const nonce = crypto.randomBytes(16), creado = new Date().toISOString();
  // nosemgrep: ajinabraham.njsscan.crypto.crypto_node.node_sha1 -- el estándar OASIS WS-Security UsernameToken PasswordDigest define SHA-1; en producción se reemplaza por firma X.509 (sección 9.1)
  const digest = crypto.createHash('sha1').update(Buffer.concat([nonce, Buffer.from(creado), Buffer.from(clave)])).digest('base64');
  return `<soap:Header><wsse:Security xmlns:wsse="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd" xmlns:wsu="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd"><wsse:UsernameToken><wsse:Username>${usuario}</wsse:Username><wsse:Password Type="#PasswordDigest">${digest}</wsse:Password><wsse:Nonce>${nonce.toString('base64')}</wsse:Nonce><wsu:Created>${creado}</wsu:Created></wsse:UsernameToken></wsse:Security></soap:Header>`;
}
const sobre = (cuerpo) => `<?xml version="1.0" encoding="UTF-8"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" xmlns:t="http://iafas.pe/cobertura/v1">${wsse()}<soap:Body>${cuerpo}</soap:Body></soap:Envelope>`;

module.exports = (s) => {
  async function invocar(iafas, tipo, mensaje) {
    const ruta = RUTAS[iafas];
    const cb = s.circuito(iafas);
    if (!cb.permite()) { s.traza('Circuit Breaker', `${iafas}: circuito ABIERTO, no se llama`, 'se responde PENDIENTE sin esperar'); s.problema(503, 'IAFAS_NO_DISPONIBLE', `${iafas} no disponible (circuito abierto)`); }
    let cuerpo, headers;
    if (ruta.canal === 'SOAP') {
      cuerpo = sobre(tipo === 'cobertura'
        ? `<t:ConsultarCoberturaRequest><t:TipoDocumento>DNI</t:TipoDocumento><t:NumeroDocumento>${mensaje.documento}</t:NumeroDocumento><t:CodigoPrestacion>${mensaje.prestacion}</t:CodigoPrestacion></t:ConsultarCoberturaRequest>`
        : `<t:LiquidacionRequest>${mensaje.items.map((i) => `<t:Item><t:Ref>${i.ref}</t:Ref><t:Autorizacion>${i.autorizacion || ''}</t:Autorizacion><t:Monto>${i.monto}</t:Monto></t:Item>`).join('')}</t:LiquidacionRequest>`);
      headers = { 'content-type': 'text/xml; charset=utf-8', soapaction: tipo === 'cobertura' ? 'ConsultarCobertura' : 'Liquidar' };
      s.traza('Message Translator', `canónico JSON → SOAP 1.1 (${iafas})`, 'con cabecera WS-Security UsernameToken PasswordDigest');
    } else {
      cuerpo = JSON.stringify(iafas === 'IAFAS-02'
        ? (tipo === 'cobertura' ? { docType: 'DNI', docNumber: mensaje.documento, serviceCode: mensaje.prestacion } : { items: mensaje.items })
        : (tipo === 'cobertura' ? { documento: mensaje.documento, prestacion: mensaje.prestacion } : { items: mensaje.items }));
      headers = { 'content-type': 'application/json', ...(iafas === 'IAFAS-02' ? { 'x-api-key': boveda().apiKeyIafas } : {}) };
      s.traza('Message Translator', `canónico JSON → JSON propio de ${iafas}`, cuerpo);
    }
    try {
      const r = await fetch(url('aseguradoras') + ruta[tipo], { dispatcher: agente('esb'), method: 'POST', headers, body: cuerpo, signal: AbortSignal.timeout(4000) });
      const texto = await r.text();
      if (!r.ok && ruta.canal === 'REST') throw new Error(`HTTP ${r.status}`);
      cb.exito();
      return { canal: ruta.canal, texto };
    } catch (e) {
      cb.fallo();
      s.traza('Circuit Breaker', `${iafas}: fallo ${cb.fallos} (${e.name === 'TimeoutError' ? 'timeout 4 s' : e.message})`, `estado ${cb.estado}`);
      s.problema(503, 'IAFAS_NO_DISPONIBLE', `${iafas} no respondió`, e.message);
    }
  }

  s.ruta('POST', '/esb/cobertura/v1/consultas', { alcances: ['esb:invoke'], resumen: 'Consulta de cobertura enrutada por IAFAS',
    esquema: { type: 'object', required: ['documento', 'iafas', 'prestacion'], properties: {
      documento: { type: 'string', pattern: '^[0-9]{8}$' }, iafas: { enum: Object.keys(RUTAS) },
      prestacion: { enum: ['CONSULTA', 'LABORATORIO', 'IMAGENES', 'FARMACIA'] } } } }, async (ctx) => {
    const m = ctx.body;
    s.traza('Validación', 'mensaje válido contra el esquema SolicitudCobertura');
    s.traza('Content-Based Router', `ruta elegida por iafas=${m.iafas}`, `${RUTAS[m.iafas].canal} ${RUTAS[m.iafas].cobertura}`);
    const r = await invocar(m.iafas, 'cobertura', m);
    let canonico;
    if (r.canal === 'SOAP') {
      const b = xml.parse(r.texto)?.Envelope?.Body;
      if (b?.Fault) { s.traza('Message Translator', 'SOAP Fault', b.Fault.faultstring); s.problema(502, 'IAFAS_RECHAZO', 'La aseguradora rechazó la consulta', b.Fault.faultstring); }
      const x = b.ConsultarCoberturaResponse;
      canonico = { estado: x.Estado, plan: x.Plan || null, porcentajeCobertura: Number(x.PorcentajeCobertura), copago: Number(x.Copago), numeroAutorizacion: x.NumeroAutorizacion || null };
    } else {
      const j = JSON.parse(r.texto);
      canonico = m.iafas === 'IAFAS-02'
        ? { estado: j.status, plan: j.planName || null, porcentajeCobertura: j.coveragePct / 100, copago: j.copay?.amount ?? 0, numeroAutorizacion: j.authCode }
        : { estado: j.resultado, plan: j.plan || null, porcentajeCobertura: j.porcentaje || 0, copago: j.copago || 0, numeroAutorizacion: j.codigoAutorizacion || null };
    }
    s.traza('Message Translator', `respuesta ${r.canal} → modelo canónico Cobertura`, JSON.stringify(canonico));
    return { ...canonico, iafas: m.iafas, canal: r.canal };
  });

  s.ruta('POST', '/esb/cobertura/v1/liquidaciones', { alcances: ['esb:invoke'], resumen: 'Envía una liquidación a la IAFAS',
    esquema: { type: 'object', required: ['iafas', 'items'], properties: { iafas: { enum: Object.keys(RUTAS) }, items: { type: 'array' } } } }, async (ctx) => {
    s.traza('Content-Based Router', `liquidación a ${ctx.body.iafas}`, `${ctx.body.items.length} ítems`);
    const r = await invocar(ctx.body.iafas, 'liquidacion', ctx.body);
    if (r.canal === 'SOAP') {
      const x = xml.parse(r.texto).Envelope.Body.LiquidacionResponse;
      const glosas = [].concat(x.Glosas?.Glosa || []).map((g) => ({ ref: g.Ref, motivo: g.Motivo }));
      return { aceptados: Number(x.Aceptados), glosas };
    }
    return JSON.parse(r.texto);
  });
};
