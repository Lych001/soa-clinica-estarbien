// ADP-HIS: el HIS (Oracle 11g) solo habla su SOAP de 2016 con campos en mayúsculas y fechas DD/MM/AAAA.
const { agente } = require('../../../lib/pki');
// El adaptador lo traduce al modelo canónico Paciente (alineado con FHIR Patient) y registra las atenciones
// en el HIS, que sigue siendo el sistema de registro durante la transición (patrón estrangulador).
const { url } = require('../../../lib/config');
const { xml } = require('../../../legados/comun');

const NS = 'http://his.estarbien.local/v2016';
const soap = (op) => `<?xml version="1.0"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" xmlns:h="${NS}"><soap:Body>${op}</soap:Body></soap:Envelope>`;
const capitalizar = (t) => String(t || '').toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());

module.exports = (s) => {
  s.ruta('GET', '/esb/his/v1/pacientes', { alcances: ['esb:invoke'], resumen: 'Busca un paciente en el HIS (modelo canónico)' }, async (ctx) => {
    const doc = String(ctx.query.documento || '');
    if (!/^[0-9]{8}$/.test(doc)) s.problema(400, 'DOCUMENTO_INVALIDO', 'Documento inválido');
    s.traza('Channel Adapter', 'ADP-HIS → SOAP BuscarPaciente (WSDL 2016)', `NRO_DOC=${doc}`);
    const r = await fetch(`${url('his')}/HISService/v2016`, { dispatcher: agente('esb'), method: 'POST', headers: { 'content-type': 'text/xml', soapaction: 'BuscarPaciente' },
      body: soap(`<h:BuscarPaciente><h:NRO_DOC>${doc}</h:NRO_DOC></h:BuscarPaciente>`), signal: AbortSignal.timeout(5000) });
    const b = xml.parse(await r.text()).Envelope.Body.BuscarPacienteResponse;
    if (b.ENCONTRADO !== 'S') { s.traza('Channel Adapter', 'HIS: paciente no existe'); return { status: 404, body: { encontrado: false } }; }
    const p = b.PACIENTE;
    const [d, m, a] = String(p.FEC_NAC).split('/');
    const canonico = { tipoDocumento: 'DNI', numeroDocumento: String(p.NRO_DOC), nombres: capitalizar(p.NOMBRES),
      apellidos: capitalizar(`${p.APE_PAT} ${p.APE_MAT}`), fechaNacimiento: `${a}-${m}-${d}`, sexo: p.SEXO === 'F' ? 'female' : 'male',
      telefono: String(p.TELEF || '') || null, correo: p.EMAIL || null, identificadoresLegados: { hisNroHc: p.NRO_HC } };
    s.traza('Message Translator', 'registro HIS (APE_PAT, FEC_NAC DD/MM/AAAA…) → Paciente canónico', JSON.stringify(canonico));
    return canonico;
  });

  // Cuando una atención se cierra, el HIS la registra (sigue siendo la fuente oficial durante la transición)
  s.suscribir('AtencionCerrada', async (d) => {
    s.traza('Channel Adapter', 'ADP-HIS → SOAP RegistrarAtencion', `atención ${d.atencionId}`);
    const r = await fetch(`${url('his')}/HISService/v2016`, { dispatcher: agente('esb'), method: 'POST', headers: { 'content-type': 'text/xml' },
      body: soap(`<h:RegistrarAtencion><h:NRO_HC>${d.hisNroHc || 'SIN-HC'}</h:NRO_HC><h:FECHA>${new Date().toLocaleDateString('es-PE')}</h:FECHA><h:ESPECIALIDAD>${d.especialidad || ''}</h:ESPECIALIDAD><h:CIE10>${d.diagnostico || ''}</h:CIE10></h:RegistrarAtencion>`) });
    if (!r.ok) throw new Error('HIS no registró la atención'); // el broker reintenta
  });
};
