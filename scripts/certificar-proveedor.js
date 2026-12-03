// Kit de certificación de proveedores: comprueba que la interfaz de una aseguradora o del LIS cumple el contrato que
// espera el ESB, ANTES de conectarla a producción. Hoy corre contra los simuladores; con --url corre contra el
// ambiente de pruebas (sandbox) real del proveedor, que es la validación que el piloto debe hacer con cada uno.
//   npm run certificar                                  todas las IAFAS simuladas + archivos de ejemplo del LIS
//   npm run certificar -- --iafas IAFAS-01 --url https://sandbox.iafas.pe/cobertura --doc 12345678
//   npm run certificar -- --lis ruta/al/archivo.txt     un archivo real de resultados del proveedor del LIS
// Credenciales del sandbox real por variables de entorno: IAFAS_USUARIO, IAFAS_CLAVE, IAFAS_API_KEY.
const crypto = require('crypto'); const fs = require('fs'); const path = require('path');
const { url, DATOS } = require('../lib/config');
const { boveda } = require('../lib/secretos');
const { xml } = require('../legados/comun');
const { validarYTransformar } = require('../plataforma/esb/adaptadores/lis');

const arg = (n) => { const i = process.argv.indexOf(`--${n}`); return i < 0 ? null : process.argv[i + 1]; };
const CATALOGO = { // cómo habla cada IAFAS y un afiliado de prueba de su sandbox
  'IAFAS-01': { canal: 'SOAP', ruta: '/iafas01/soap', doc: '45871236', espera: 'VIGENTE' },
  'IAFAS-02': { canal: 'REST2', ruta: '/iafas02/api/v2/eligibility', liq: '/iafas02/api/v2/claims', doc: '72554411', espera: 'VIGENTE' },
  'IAFAS-03': { canal: 'SOAP', ruta: '/iafas03/soap', doc: '09876543', espera: 'VIGENTE' },
  'IAFAS-04': { canal: 'REST4', ruta: '/iafas04/v1/coberturas', liq: '/iafas04/v1/liquidaciones', doc: '46678899', espera: 'NO_VIGENTE' },
};
const resultados = [];
const caso = (proveedor, nombre, ok, detalle = '') => { resultados.push({ proveedor, caso: nombre, ok, detalle }); console.log(`  ${ok ? '\x1b[32mPASA \x1b[0m' : '\x1b[31mFALLA\x1b[0m'} ${nombre}${detalle ? `  \x1b[90m${detalle}\x1b[0m` : ''}`); };

function wsse({ clave, creado = new Date().toISOString() } = {}) {
  const usuario = process.env.IAFAS_USUARIO || boveda().wsSecurity.usuario; clave ||= process.env.IAFAS_CLAVE || boveda().wsSecurity.clave;
  const nonce = crypto.randomBytes(16);
  // nosemgrep: ajinabraham.njsscan.crypto.crypto_node.node_sha1 -- el estándar OASIS WS-Security UsernameToken PasswordDigest define SHA-1; en producción se reemplaza por firma X.509 (sección 9.1)
  const digest = crypto.createHash('sha1').update(Buffer.concat([nonce, Buffer.from(creado), Buffer.from(clave)])).digest('base64');
  return `<soap:Header><wsse:Security xmlns:wsse="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd" xmlns:wsu="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd"><wsse:UsernameToken><wsse:Username>${usuario}</wsse:Username><wsse:Password Type="#PasswordDigest">${digest}</wsse:Password><wsse:Nonce>${nonce.toString('base64')}</wsse:Nonce><wsu:Created>${creado}</wsu:Created></wsse:UsernameToken></wsse:Security></soap:Header>`;
}
const sobre = (cuerpo, o) => `<?xml version="1.0" encoding="UTF-8"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" xmlns:t="http://iafas.pe/cobertura/v1">${wsse(o)}<soap:Body>${cuerpo}</soap:Body></soap:Envelope>`;

async function certificarIafas(id, base) {
  const c = CATALOGO[id]; const doc = arg('doc') || c.doc;
  console.log(`\n\x1b[1m${id}\x1b[0m (${c.canal.startsWith('SOAP') ? 'SOAP 1.1 + WS-Security' : 'REST'}) · ${base}`);
  const dispatcher = base.startsWith(url('aseguradoras')) ? require('../lib/pki').agente('esb') : undefined; // al simulador se llega por mTLS como el ESB
  const llamar = async (ruta, cuerpo, headers) => { const t = Date.now(); const r = await fetch(base + ruta, { dispatcher, method: 'POST', headers, body: cuerpo, signal: AbortSignal.timeout(4000) }); return { status: r.status, texto: await r.text(), ms: Date.now() - t }; };
  const tiempos = [];
  if (c.canal === 'SOAP') {
    const consulta = (d, o) => llamar(c.ruta, sobre(`<t:ConsultarCoberturaRequest><t:TipoDocumento>DNI</t:TipoDocumento><t:NumeroDocumento>${d}</t:NumeroDocumento><t:CodigoPrestacion>CONSULTA</t:CodigoPrestacion></t:ConsultarCoberturaRequest>`, o), { 'content-type': 'text/xml; charset=utf-8', soapaction: 'ConsultarCobertura' });
    const r1 = await consulta(doc); tiempos.push(r1.ms);
    const b = xml.parse(r1.texto)?.Envelope?.Body?.ConsultarCoberturaResponse || {};
    caso(id, 'Afiliado de prueba: respuesta con todos los campos del contrato', ['Estado', 'Plan', 'PorcentajeCobertura', 'Copago', 'NumeroAutorizacion'].every((k) => k in b) && b.Estado === c.espera,
      `Estado=${b.Estado} Plan=${b.Plan} Cobertura=${b.PorcentajeCobertura}`);
    caso(id, 'Tipos: porcentaje entre 0 y 1 y copago numérico', Number(b.PorcentajeCobertura) >= 0 && Number(b.PorcentajeCobertura) <= 1 && !Number.isNaN(Number(b.Copago)));
    const r2 = await consulta('11111111'); tiempos.push(r2.ms);
    caso(id, 'Documento no afiliado → Estado NO_AFILIADO (no un error)', xml.parse(r2.texto)?.Envelope?.Body?.ConsultarCoberturaResponse?.Estado === 'NO_AFILIADO');
    const r3 = await consulta(doc, { clave: 'clave-equivocada' });
    caso(id, 'WS-Security con clave equivocada → SOAP Fault FailedAuthentication', r3.texto.includes('FailedAuthentication'));
    const r4 = await consulta(doc, { creado: new Date(Date.now() - 3600000).toISOString() });
    caso(id, 'Mensaje con marca de tiempo vencida (repetición) → rechazado', r4.texto.includes('Fault'));
    const aut = b.NumeroAutorizacion;
    const liq = await llamar(c.ruta, sobre(`<t:LiquidacionRequest><t:Item><t:Ref>A1</t:Ref><t:Autorizacion>${aut}</t:Autorizacion><t:Monto>80</t:Monto></t:Item><t:Item><t:Ref>A2</t:Ref><t:Autorizacion></t:Autorizacion><t:Monto>80</t:Monto></t:Item></t:LiquidacionRequest>`), { 'content-type': 'text/xml; charset=utf-8', soapaction: 'Liquidar' });
    const l = xml.parse(liq.texto)?.Envelope?.Body?.LiquidacionResponse || {};
    caso(id, 'Liquidación: con autorización se acepta y sin autorización se glosa', c.espera !== 'VIGENTE' || (String(l.Aceptados) === '1' && JSON.stringify(l.Glosas || '').includes('A2')), `aceptados=${l.Aceptados}`);
  } else {
    const dos = c.canal === 'REST2';
    const headers = { 'content-type': 'application/json', ...(dos ? { 'x-api-key': process.env.IAFAS_API_KEY || boveda().apiKeyIafas } : {}) };
    const cuerpo = (d) => JSON.stringify(dos ? { docType: 'DNI', docNumber: d, serviceCode: 'CONSULTA' } : { documento: d, prestacion: 'CONSULTA' });
    const r1 = await llamar(c.ruta, cuerpo(doc), headers); tiempos.push(r1.ms);
    const j = JSON.parse(r1.texto || '{}');
    // Con cobertura vigente el contrato exige todos los campos; si no está vigente, basta el estado y el plan
    const campos = c.espera === 'VIGENTE' ? (dos ? ['eligible', 'status', 'planName', 'coveragePct', 'copay', 'authCode'] : ['resultado', 'plan', 'porcentaje', 'copago', 'codigoAutorizacion']) : (dos ? ['status', 'planName'] : ['resultado', 'plan']);
    caso(id, 'Afiliado de prueba: respuesta con todos los campos del contrato', r1.status === 200 && campos.every((k) => k in j) && (j.status || j.resultado) === c.espera, `${j.status || j.resultado} ${j.planName || j.plan}`);
    const r2 = await llamar(c.ruta, cuerpo('11111111'), headers); tiempos.push(r2.ms);
    caso(id, 'Documento no afiliado → NO_AFILIADO (no un error)', (JSON.parse(r2.texto).status || JSON.parse(r2.texto).resultado) === 'NO_AFILIADO');
    if (dos) {
      const r3 = await llamar(c.ruta, cuerpo(doc), { ...headers, 'x-api-key': 'equivocada' });
      caso(id, 'API key equivocada → 401', r3.status === 401, `HTTP ${r3.status}`);
    } else {
      const r3 = await llamar(c.ruta, cuerpo(doc), { 'content-type': 'application/json' });
      caso(id, 'Sin credencial → debe rechazar', r3.status === 401 || r3.status === 403, r3.status === 200 ? 'HALLAZGO: la API responde sin ninguna credencial; exigir API key o mTLS antes de producción' : `HTTP ${r3.status}`);
    }
  }
  caso(id, 'Tiempo de respuesta dentro del timeout del ESB (4 s)', Math.max(...tiempos) < 4000, `máximo ${Math.max(...tiempos)} ms`);
}

function certificarLis(nombre, texto, debeAceptar = true) {
  console.log(`\n\x1b[1mLIS\x1b[0m · archivo ${nombre}`);
  try { const r = validarYTransformar(texto); caso('LIS', 'El archivo cumple el formato V1 y se convierte a Observation FHIR', debeAceptar, `${r.observaciones.length} observaciones de la orden ${r.ordenId}`); }
  catch (e) { caso('LIS', debeAceptar ? 'El archivo cumple el formato V1' : 'Un archivo con el formato cambiado se rechaza con un motivo claro (no en silencio)', !debeAceptar, e.message); }
}

(async () => {
  console.log('\nKit de certificación de proveedores · contrato que espera el ESB');
  const soloLis = arg('lis'); const soloIafas = arg('iafas');
  if (soloLis) certificarLis(path.basename(soloLis), fs.readFileSync(soloLis, 'utf8'));
  else if (soloIafas) await certificarIafas(soloIafas, arg('url') || url('aseguradoras'));
  else {
    for (const id of Object.keys(CATALOGO)) await certificarIafas(id, url('aseguradoras'));
    certificarLis('ejemplo-V1.txt', 'LIS|V1|RESULTADO\nRES|ORD-PRUEBA|2026-12-03T10:00:00Z|TM. J. SALAS\nOBX|718-7|Hemoglobina|13.4|g/dL|12-16|N\nOBX|2345-7|Glucosa|92|mg/dL|70-110|N');
    certificarLis('ejemplo-V2.txt (incidente de marzo)', 'LIS|V2|RESULTADO\nRES|ORD-PRUEBA|2026-12-03T10:00:00Z|TM. J. SALAS\nOBX|718-7|g/dL|Hemoglobina|13.4|N|12-16', false);
  }
  const fallas = resultados.filter((r) => !r.ok);
  console.log(`\n  ${resultados.length - fallas.length} de ${resultados.length} casos cumplen el contrato${fallas.length ? ` · ${fallas.length} hallazgo(s) para resolver con el proveedor antes de producción` : ''}\n`);
  fs.mkdirSync(path.join(DATOS, 'evidencia'), { recursive: true });
  fs.writeFileSync(path.join(DATOS, 'evidencia', 'certificacion.json'), JSON.stringify({ fecha: new Date().toISOString(), resultados }, null, 2));
  process.exit(0);
})().catch((e) => { console.error(e.message); process.exit(2); });
