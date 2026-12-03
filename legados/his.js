// HIS Central (simula Oracle 11g + Forms con su servicio SOAP de 2016). Formato propio, nombres en mayúsculas,
// fechas DD/MM/AAAA. Sigue siendo el sistema de registro de atenciones (patrón estrangulador).
const fs = require('fs'); const path = require('path');
const { servidorLegado, xml, soapRespuesta, soapFalla } = require('./comun');
const { DATOS } = require('../lib/config');

const NS = 'http://his.estarbien.local/v2016';
const ARCH = path.join(DATOS, 'legados', 'his', 'tablas.json');
fs.mkdirSync(path.dirname(ARCH), { recursive: true });
// Datos de prueba deliberadamente ficticios ("Paciente Demo Prueba Uno"…): ningún nombre, teléfono ni correo es de una persona real
const tablas = fs.existsSync(ARCH) ? JSON.parse(fs.readFileSync(ARCH, 'utf8')) : {
  PACIENTE: [
    { NRO_HC: 'HC-000812', TIPO_DOC: '1', NRO_DOC: '45871236', APE_PAT: 'PRUEBA', APE_MAT: 'UNO', NOMBRES: 'PACIENTE DEMO', FEC_NAC: '12/03/1988', SEXO: 'F', TELEF: '000000001', EMAIL: 'paciente1@ejemplo.test', SEDE: '01' },
    { NRO_HC: 'HC-001455', TIPO_DOC: '1', NRO_DOC: '40112233', APE_PAT: 'PRUEBA', APE_MAT: 'DOS', NOMBRES: 'PACIENTE DEMO', FEC_NAC: '05/07/1975', SEXO: 'M', TELEF: '000000002', EMAIL: 'paciente2@ejemplo.test', SEDE: '02' },
    { NRO_HC: 'HC-002031', TIPO_DOC: '1', NRO_DOC: '72554411', APE_PAT: 'PRUEBA', APE_MAT: 'TRES', NOMBRES: 'PACIENTE DEMO', FEC_NAC: '23/11/1995', SEXO: 'F', TELEF: '000000003', EMAIL: 'paciente3@ejemplo.test', SEDE: '03' },
    { NRO_HC: 'HC-000377', TIPO_DOC: '1', NRO_DOC: '09876543', APE_PAT: 'PRUEBA', APE_MAT: 'CUATRO', NOMBRES: 'PACIENTE DEMO', FEC_NAC: '30/01/1962', SEXO: 'M', TELEF: '000000004', EMAIL: 'paciente4@ejemplo.test', SEDE: '01' },
    { NRO_HC: 'HC-002290', TIPO_DOC: '1', NRO_DOC: '46678899', APE_PAT: 'PRUEBA', APE_MAT: 'CINCO', NOMBRES: 'PACIENTE DEMO', FEC_NAC: '14/09/1990', SEXO: 'F', TELEF: '000000005', EMAIL: 'paciente5@ejemplo.test', SEDE: '02' },
  ],
  ATENCION: [],
};
const guardar = () => fs.writeFileSync(ARCH, JSON.stringify(tablas, null, 1));

const WSDL = `<?xml version="1.0" encoding="UTF-8"?>
<wsdl:definitions name="HISService" targetNamespace="${NS}" xmlns:tns="${NS}" xmlns:xs="http://www.w3.org/2001/XMLSchema"
  xmlns:soap="http://schemas.xmlsoap.org/wsdl/soap/" xmlns:wsdl="http://schemas.xmlsoap.org/wsdl/">
  <wsdl:types><xs:schema targetNamespace="${NS}">
    <xs:element name="BuscarPaciente"><xs:complexType><xs:sequence><xs:element name="NRO_DOC" type="xs:string"/></xs:sequence></xs:complexType></xs:element>
    <xs:element name="RegistrarAtencion"><xs:complexType><xs:sequence><xs:element name="NRO_HC" type="xs:string"/><xs:element name="FECHA" type="xs:string"/><xs:element name="ESPECIALIDAD" type="xs:string"/><xs:element name="CIE10" type="xs:string"/></xs:sequence></xs:complexType></xs:element>
  </xs:schema></wsdl:types>
  <wsdl:portType name="HISPort"><wsdl:operation name="BuscarPaciente"/><wsdl:operation name="RegistrarAtencion"/></wsdl:portType>
  <wsdl:service name="HISService"><wsdl:port name="HISPort" binding="tns:HISBinding"><soap:address location="http://127.0.0.1:7001/HISService/v2016"/></wsdl:port></wsdl:service>
</wsdl:definitions>`;

module.exports = servidorLegado('his', (req, cuerpo, responder, u) => {
  if (u.pathname !== '/HISService/v2016') return responder(404, 'not found', 'text/plain');
  if (req.method === 'GET') return responder(200, WSDL, 'text/xml');
  const env = xml.parse(cuerpo)?.Envelope?.Body || {};
  if (env.BuscarPaciente) {
    const p = tablas.PACIENTE.find((x) => x.NRO_DOC === String(env.BuscarPaciente.NRO_DOC));
    const filas = p ? Object.entries(p).map(([k, v]) => `<t:${k}>${v}</t:${k}>`).join('') : '';
    return responder(200, soapRespuesta(NS, `<t:BuscarPacienteResponse><t:ENCONTRADO>${p ? 'S' : 'N'}</t:ENCONTRADO>${p ? `<t:PACIENTE>${filas}</t:PACIENTE>` : ''}</t:BuscarPacienteResponse>`), 'text/xml');
  }
  if (env.RegistrarAtencion) {
    const a = env.RegistrarAtencion; const nro = `AT-${String(tablas.ATENCION.length + 1).padStart(6, '0')}`;
    tablas.ATENCION.push({ NRO_AT: nro, ...a }); guardar();
    return responder(200, soapRespuesta(NS, `<t:RegistrarAtencionResponse><t:NRO_AT>${nro}</t:NRO_AT></t:RegistrarAtencionResponse>`), 'text/xml');
  }
  return responder(500, soapFalla('Client', 'Operación no soportada'), 'text/xml');
});
