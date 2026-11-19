// PACS del fabricante (simulado): recibe órdenes HL7 v2 ORM^O01 y, cuando el radiólogo informa,
// envía el resultado como HL7 v2 ORU^R01 al ESB (supuesto S02 del informe).
const { servidorLegado } = require('./comun');
const { llamar } = require('../lib/cliente');
const { TIEMPOS } = require('../lib/config');

const pendientes = [];
const CONCLUSIONES = {
  '36643-5': 'Campos pulmonares sin infiltrados. Silueta cardiaca de tamaño normal. Sin derrame pleural.',
  '24558-9': 'Hígado de tamaño y ecogenicidad normales. Vesícula sin litiasis. Riñones sin alteraciones.',
  '30746-2': 'Columna lumbar con rectificación de la lordosis. Sin fracturas ni listesis.',
};
const seg = (msg, tipo) => msg.split(/\r|\n/).find((l) => l.startsWith(tipo + '|'))?.split('|') || [];

setInterval(async () => {
  for (const p of pendientes.filter((x) => !x.enviado && Date.now() >= x.listo)) {
    const fecha = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const oru = [
      `MSH|^~\\&|PACS|ESTARBIEN|ESB|ESTARBIEN|${fecha}||ORU^R01|${p.control}R|P|2.5`,
      `PID|1||${p.dni}^^^DNI||${p.paciente}`,
      `OBR|1|${p.ordenId}||${p.codigo}^${p.estudio}^LN|||${fecha}`,
      `OBX|1|TX|${p.codigo}^${p.estudio}^LN||${CONCLUSIONES[p.codigo] || 'Estudio sin hallazgos patológicos.'}||||||F`,
      `ZDS|https://pacs.estarbien.local/visor/${p.ordenId}`,
    ].join('\r');
    const r = await llamar('pacs', 'esb', 'POST', '/esb/pacs/hl7', { body: oru, headers: { 'content-type': 'x-application/hl7-v2+er7' } }).catch((e) => ({ ok: false, body: e.message }));
    if (r.ok) { p.enviado = true; console.log(`[pacs] informe enviado para ${p.ordenId}`); }
  }
}, 2000);

module.exports = servidorLegado('pacs', (req, cuerpo, responder, u) => {
  if (u.pathname === '/hl7' && req.method === 'POST') {
    const msh = seg(cuerpo, 'MSH'), pid = seg(cuerpo, 'PID'), orc = seg(cuerpo, 'ORC'), obr = seg(cuerpo, 'OBR');
    if (!msh[8]?.startsWith('ORM')) return responder(400, `MSH|^~\\&|PACS||ESB||||ACK|${msh[9]}|P|2.5\rMSA|AE|${msh[9]}|Tipo no soportado`, 'text/plain');
    const [codigo, estudio] = (obr[4] || '').split('^');
    pendientes.push({ control: msh[9], ordenId: orc[2], dni: (pid[3] || '').split('^')[0], paciente: pid[5], codigo, estudio, listo: Date.now() + TIEMPOS.pacsInformeSeg * 1000 });
    console.log(`[pacs] ORM recibido: ${estudio} para orden ${orc[2]}`);
    return responder(200, `MSH|^~\\&|PACS||ESB||||ACK|${msh[9]}A|P|2.5\rMSA|AA|${msh[9]}`, 'text/plain');
  }
  if (u.pathname === '/estado') return responder(200, { pendientes: pendientes.filter((x) => !x.enviado).length, informados: pendientes.filter((x) => x.enviado).length });
  responder(404, { error: 'no existe' });
});
