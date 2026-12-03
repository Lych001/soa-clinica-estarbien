// Mapa de componentes: cada uno escucha en su propio puerto y solo se comunica por HTTP o eventos.
const path = require('path');

const RAIZ = path.resolve(__dirname, '..');
const HOST = process.env.HOST_SOA || '127.0.0.1';
// En Kubernetes (SOA_DNS=si) cada componente se alcanza por el nombre de su Service; localmente, todos en 127.0.0.1
const DNS = process.env.SOA_DNS === 'si';
const ESCUCHAR = process.env.SOA_ESCUCHAR || '127.0.0.1';

const COMPONENTES = {
  // ---- Plataforma ----
  'gateway':                 { puerto: 8080, capa: 'exposicion',  nombre: 'API Gateway' },
  'iam':                     { puerto: 8081, capa: 'seguridad',   nombre: 'Identidad (IAM, rol de Keycloak)' },
  'broker':                  { puerto: 8082, capa: 'integracion', nombre: 'Broker de mensajería (rol de RabbitMQ)' },
  'esb':                     { puerto: 8083, capa: 'integracion', nombre: 'ESB (rol de WSO2 Micro Integrator)' },
  'bpm':                     { puerto: 8084, capa: 'procesos',    nombre: 'Motor BPM (BPMN 2.0 ejecutable)' },
  'bam':                     { puerto: 8085, capa: 'procesos',    nombre: 'BAM (monitoreo del negocio)' },
  // ---- Servicios de tarea ----
  'reserva-cita':            { puerto: 9001, capa: 'tarea',   nombre: 'PRC-ReservaCita' },
  'admision-paciente':       { puerto: 9002, capa: 'tarea',   nombre: 'PRC-AdmisionPaciente' },
  'ciclo-orden-resultado':   { puerto: 9003, capa: 'tarea',   nombre: 'PRC-CicloOrdenResultado' },
  'dispensacion-receta':     { puerto: 9004, capa: 'tarea',   nombre: 'PRC-DispensacionReceta' },
  'liquidacion-convenio':    { puerto: 9005, capa: 'tarea',   nombre: 'PRC-LiquidacionConvenio' },
  // ---- Servicios de entidad ----
  'paciente-identidad':      { puerto: 9101, capa: 'entidad', nombre: 'SVC-PacienteIdentidad' },
  'agenda':                  { puerto: 9102, capa: 'entidad', nombre: 'SVC-Agenda' },
  'cobertura':               { puerto: 9103, capa: 'entidad', nombre: 'SVC-Cobertura' },
  'orden-clinica':           { puerto: 9104, capa: 'entidad', nombre: 'SVC-OrdenClinica' },
  'resultado':               { puerto: 9105, capa: 'entidad', nombre: 'SVC-Resultado' },
  'estudio-imagen':          { puerto: 9106, capa: 'entidad', nombre: 'SVC-EstudioImagen' },
  'historia-clinica':        { puerto: 9107, capa: 'entidad', nombre: 'SVC-HistoriaClinica' },
  'receta':                  { puerto: 9108, capa: 'entidad', nombre: 'SVC-Receta' },
  'inventario':              { puerto: 9109, capa: 'entidad', nombre: 'SVC-Inventario' },
  'facturacion':             { puerto: 9110, capa: 'entidad', nombre: 'SVC-Facturacion' },
  // ---- Servicios de utilidad ----
  'notificacion':            { puerto: 9201, capa: 'utilidad', nombre: 'SVC-Notificacion' },
  'auditoria':               { puerto: 9202, capa: 'utilidad', nombre: 'SVC-Auditoria' },
  'terminologia':            { puerto: 9203, capa: 'utilidad', nombre: 'SVC-Terminologia' },
  'documento':               { puerto: 9204, capa: 'utilidad', nombre: 'SVC-Documento' },
  'registro':                { puerto: 9205, capa: 'utilidad', nombre: 'SVC-Registro' },
  // ---- Sistemas existentes (simulados) ----
  'his':                     { puerto: 7001, capa: 'legado', nombre: 'HIS Central (Oracle 11g, WSDL 2016)' },
  'lis':                     { puerto: 7002, capa: 'legado', nombre: 'LIS Laboratorio (archivos planos)' },
  'farmacia':                { puerto: 7003, capa: 'legado', nombre: 'Farmacia (VB6 + Access)' },
  'pacs':                    { puerto: 7004, capa: 'legado', nombre: 'PACS de imágenes (HL7 v2)' },
  'contable':                { puerto: 7005, capa: 'legado', nombre: 'Facturación (sistema contable de terceros)' },
  'aseguradoras':            { puerto: 7006, capa: 'externo', nombre: 'Aseguradoras IAFAS-01..04' },
};

// El gateway es el borde (HTTP 8080 para la consola local y HTTPS 8443); todo lo interno va por TLS 1.3 mutuo
const url = (id) => `${id === 'gateway' ? 'http' : 'https'}://${DNS ? id : HOST}:${COMPONENTES[id].puerto}`;

const DATOS = path.join(RAIZ, 'datos');
const CARPETAS = {
  lisEntrada: path.join(DATOS, 'legados', 'lis', 'entrada'),
  lisSalida: path.join(DATOS, 'legados', 'lis', 'salida'),
  lisProcesados: path.join(DATOS, 'legados', 'lis', 'procesados'),
  farmacia: path.join(DATOS, 'legados', 'farmacia'),
  contableEntrada: path.join(DATOS, 'legados', 'contable', 'entrada'),
  contableSalida: path.join(DATOS, 'legados', 'contable', 'salida'),
};

// Tiempos del prototipo (acelerados para la demo)
const TIEMPOS = {
  lisProcesoSeg: Number(process.env.LIS_SEG || 12),       // lo que tarda el LIS en validar una muestra
  pacsInformeSeg: Number(process.env.PACS_SEG || 15),     // lo que tarda el radiólogo en informar
  coberturaCacheMin: 15,                                   // validez de la respuesta de cobertura
  escalamientoCriticoSeg: Number(process.env.ESCALA_SEG || 60), // en producción: 30 min
  tokenMin: 10,
};

module.exports = { RAIZ, HOST, ESCUCHAR, COMPONENTES, url, DATOS, CARPETAS, TIEMPOS };
