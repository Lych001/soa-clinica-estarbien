// ADP-PACS: OrdenRegistrada (imágenes) → HL7 v2 ORM^O01 hacia el PACS; el informe vuelve como HL7 v2 ORU^R01
const { agente } = require('../../../lib/pki');
// y se publica como InformeImagenPublicado (DiagnosticReport canónico).
const { url } = require('../../../lib/config');
const { contexto } = require('../../../lib/cliente');

module.exports = (s) => {
  let control = 1000;
  s.suscribir('OrdenRegistrada', async (o) => {
    if (o.tipo !== 'IMG') return;
    const fecha = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const e = o.examenes[0];
    const orm = [
      `MSH|^~\\&|ESB|ESTARBIEN|PACS|ESTARBIEN|${fecha}||ORM^O01|C${++control}|P|2.5`,
      `PID|1||${o.paciente.documento}^^^DNI||${o.paciente.apellidos}^${o.paciente.nombres}`,
      `ORC|NW|${o.ordenId}`,
      `OBR|1|${o.ordenId}||${e.codigo}^${e.descripcion}^LN|||${fecha}`,
    ].join('\r');
    s.traza('Message Translator', 'OrdenRegistrada → HL7 v2 ORM^O01', orm.replace(/\r/g, ' ⏎ '));
    const r = await fetch(`${url('pacs')}/hl7`, { dispatcher: agente('esb'), method: 'POST', headers: { 'content-type': 'x-application/hl7-v2+er7' }, body: orm });
    const ack = await r.text();
    if (!ack.includes('MSA|AA')) throw new Error(`PACS no aceptó la orden: ${ack}`); // el broker reintenta
    s.traza('Channel Adapter', 'PACS respondió ACK AA (orden aceptada)');
    s.almacen.guardar('correlaciones', { id: o.ordenId, correlationId: contexto.getStore()?.correlationId });
  });

  s.ruta('POST', '/esb/pacs/hl7', { alcances: ['esb:invoke'], resumen: 'Entrada HL7 v2 ORU^R01 desde el PACS' }, (ctx) => {
    const msg = String(ctx.raw || ctx.body);
    const seg = (t) => msg.split(/\r|\n/).find((l) => l.startsWith(t + '|'))?.split('|') || [];
    const msh = seg('MSH');
    if (!msh[8]?.startsWith('ORU')) { s.errorIntegracion('ADP-PACS', 'mensaje HL7 no es ORU^R01', msg); return { status: 400, body: `MSA|AE|${msh[9]}`, headers: { 'content-type': 'text/plain' } }; }
    const obr = seg('OBR'), obx = seg('OBX'), zds = seg('ZDS');
    const [codigo, estudio] = (obr[4] || '').split('^');
    const informe = { ordenId: obr[2], resourceType: 'DiagnosticReport', codigo, estudio, conclusion: obx[5], visor: zds[1], emitido: new Date().toISOString() };
    const cid = s.almacen.obtener('correlaciones', informe.ordenId)?.correlationId || ctx.correlationId;
    contexto.run({ ...contexto.getStore(), correlationId: cid }, () => {
      s.traza('Message Translator', 'HL7 v2 ORU^R01 → DiagnosticReport canónico', `${estudio}: ${String(obx[5]).slice(0, 80)}`);
      s.publicar('InformeImagenPublicado', informe, informe.ordenId);
    });
    return { status: 200, body: `MSH|^~\\&|ESB||PACS||||ACK|${msh[9]}A|P|2.5\rMSA|AA|${msh[9]}`, headers: { 'content-type': 'text/plain' } };
  });
};
