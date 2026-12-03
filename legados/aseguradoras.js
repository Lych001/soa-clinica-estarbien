// Cuatro aseguradoras (IAFAS) con servicios distintos, como en la realidad:
//  IAFAS-01: SOAP 1.1 con WS-Security (UsernameToken PasswordDigest)
//  IAFAS-02: REST con API key y campos en inglés
//  IAFAS-03: SOAP como la 01, pero se puede poner CAIDA o LENTA para probar el circuit breaker
//  IAFAS-04: REST v1
const crypto = require('crypto');
const { servidorLegado, xml, soapRespuesta, soapFalla } = require('./comun');
const { boveda } = require('../lib/secretos');

const AFILIADOS = {
  'IAFAS-01': { '45871236': { plan: 'PLAN SALUD TOTAL', cobertura: 0.8, copago: 20, vigente: true }, '40112233': { plan: 'PLAN BÁSICO', cobertura: 0.7, copago: 35, vigente: true } },
  'IAFAS-02': { '72554411': { plan: 'GOLD', cobertura: 0.9, copago: 15, vigente: true } },
  'IAFAS-03': { '09876543': { plan: 'PLAN EMPRESARIAL', cobertura: 0.85, copago: 25, vigente: true } },
  'IAFAS-04': { '46678899': { plan: 'PLAN ESENCIAL', cobertura: 0.6, copago: 40, vigente: false } },
};
const estado = { 'IAFAS-01': 'OK', 'IAFAS-02': 'OK', 'IAFAS-03': 'OK', 'IAFAS-04': 'OK' };
const autorizaciones = {};
const NS = 'http://iafas.pe/cobertura/v1';

function verificarWsse(env) {
  const t = env?.Header?.Security?.UsernameToken;
  if (!t) return false;
  const { usuario, clave } = boveda().wsSecurity;
  const pass = typeof t.Password === 'object' ? t.Password['#text'] : t.Password;
  // nosemgrep: ajinabraham.njsscan.crypto.crypto_node.node_sha1 -- el estándar OASIS WS-Security UsernameToken PasswordDigest define SHA-1; en producción se reemplaza por firma X.509 (sección 9.1)
  const digest = crypto.createHash('sha1').update(Buffer.concat([Buffer.from(t.Nonce?.['#text'] || t.Nonce, 'base64'), Buffer.from(t.Created), Buffer.from(clave)])).digest('base64');
  const fresco = Math.abs(Date.now() - Date.parse(t.Created)) < 300000;
  return t.Username === usuario && pass === digest && fresco;
}
function consultar(iafas, doc, prestacion) {
  const a = AFILIADOS[iafas][doc];
  if (!a) return { estado: 'NO_AFILIADO' };
  if (!a.vigente) return { estado: 'NO_VIGENTE', plan: a.plan };
  const aut = `${iafas.slice(-2)}-${Date.now().toString(36).toUpperCase()}`;
  autorizaciones[aut] = { doc, prestacion };
  return { estado: 'VIGENTE', plan: a.plan, cobertura: a.cobertura, copago: a.copago, autorizacion: aut };
}

module.exports = servidorLegado('aseguradoras', async (req, cuerpo, responder, u) => {
  const m = u.pathname.match(/^\/(iafas0[1-4])\/(.+)$/);
  if (u.pathname === '/admin/estado') {
    if (req.method === 'POST') { const b = JSON.parse(cuerpo); estado[b.iafas] = b.estado; }
    return responder(200, estado);
  }
  if (!m) return responder(404, { error: 'no existe' });
  const iafas = m[1].toUpperCase().replace('IAFAS', 'IAFAS-');
  if (estado[iafas] === 'CAIDA') { req.socket.destroy(); return; }
  if (estado[iafas] === 'LENTA') await new Promise((ok) => setTimeout(ok, 9000));
  // ---- SOAP (01 y 03) ----
  if (m[2] === 'soap') {
    const env = xml.parse(cuerpo)?.Envelope;
    if (!verificarWsse(env)) return responder(500, soapFalla('Client', 'wsse:FailedAuthentication'), 'text/xml');
    const q = env.Body.ConsultarCoberturaRequest;
    if (q) {
      const r = consultar(iafas, String(q.NumeroDocumento), q.CodigoPrestacion);
      return responder(200, soapRespuesta(NS, `<t:ConsultarCoberturaResponse><t:Estado>${r.estado}</t:Estado><t:Plan>${r.plan || ''}</t:Plan><t:PorcentajeCobertura>${r.cobertura || 0}</t:PorcentajeCobertura><t:Copago>${r.copago || 0}</t:Copago><t:NumeroAutorizacion>${r.autorizacion || ''}</t:NumeroAutorizacion></t:ConsultarCoberturaResponse>`), 'text/xml');
    }
    const l = env.Body.LiquidacionRequest;
    if (l) {
      const items = [].concat(l.Item || []);
      const glosas = items.filter((i) => !autorizaciones[i.Autorizacion]);
      return responder(200, soapRespuesta(NS, `<t:LiquidacionResponse><t:Aceptados>${items.length - glosas.length}</t:Aceptados><t:Glosas>${glosas.map((g) => `<t:Glosa><t:Ref>${g.Ref}</t:Ref><t:Motivo>SIN AUTORIZACION PREVIA</t:Motivo></t:Glosa>`).join('')}</t:Glosas></t:LiquidacionResponse>`), 'text/xml');
    }
    return responder(500, soapFalla('Client', 'Operación desconocida'), 'text/xml');
  }
  // ---- REST (02 y 04) ----
  const b = cuerpo ? JSON.parse(cuerpo) : {};
  if (iafas === 'IAFAS-02' && req.headers['x-api-key'] !== boveda().apiKeyIafas) return responder(401, { error: 'invalid api key' });
  if (m[2] === 'api/v2/eligibility' || m[2] === 'v1/coberturas') {
    const doc = b.docNumber || b.documento;
    const r = consultar(iafas, String(doc), b.serviceCode || b.prestacion);
    if (iafas === 'IAFAS-02') return responder(200, { eligible: r.estado === 'VIGENTE', status: r.estado, planName: r.plan, coveragePct: (r.cobertura || 0) * 100, copay: { amount: r.copago || 0, currency: 'PEN' }, authCode: r.autorizacion || null });
    return responder(200, { resultado: r.estado, plan: r.plan, porcentaje: r.cobertura, copago: r.copago, codigoAutorizacion: r.autorizacion });
  }
  if (m[2] === 'api/v2/claims' || m[2] === 'v1/liquidaciones') {
    const items = b.items || [];
    const glosas = items.filter((i) => !autorizaciones[i.autorizacion]).map((i) => ({ ref: i.ref, motivo: 'SIN AUTORIZACION PREVIA' }));
    return responder(200, { aceptados: items.length - glosas.length, glosas });
  }
  responder(404, { error: 'no existe' });
});
