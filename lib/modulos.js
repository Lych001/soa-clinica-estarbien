// Dónde vive cada componente y en qué proceso del sistema operativo corre.
const MODULOS = {
  iam: 'plataforma/iam', broker: 'plataforma/broker', gateway: 'plataforma/gateway', esb: 'plataforma/esb', bpm: 'plataforma/bpm', bam: 'plataforma/bam',
  'reserva-cita': 'servicios/tarea/reserva-cita', 'admision-paciente': 'servicios/tarea/admision-paciente', 'ciclo-orden-resultado': 'servicios/tarea/ciclo-orden-resultado',
  'dispensacion-receta': 'servicios/tarea/dispensacion-receta', 'liquidacion-convenio': 'servicios/tarea/liquidacion-convenio',
  'paciente-identidad': 'servicios/entidad/paciente-identidad', agenda: 'servicios/entidad/agenda', cobertura: 'servicios/entidad/cobertura',
  'orden-clinica': 'servicios/entidad/orden-clinica', resultado: 'servicios/entidad/resultado', 'estudio-imagen': 'servicios/entidad/estudio-imagen',
  'historia-clinica': 'servicios/entidad/historia-clinica', receta: 'servicios/entidad/receta', inventario: 'servicios/entidad/inventario', facturacion: 'servicios/entidad/facturacion',
  notificacion: 'servicios/utilidad/notificacion', auditoria: 'servicios/utilidad/auditoria', terminologia: 'servicios/utilidad/terminologia',
  documento: 'servicios/utilidad/documento', registro: 'servicios/utilidad/registro',
  his: 'legados/his', lis: 'legados/lis', farmacia: 'legados/farmacia', pacs: 'legados/pacs', contable: 'legados/contable', aseguradoras: 'legados/aseguradoras',
};
// Cada grupo es un proceso separado; dentro, cada componente escucha en su propio puerto y solo
// se comunica con los demás por HTTP o por eventos (nunca por memoria compartida).
const GRUPOS = {
  plataforma: ['iam', 'registro', 'broker', 'esb', 'bpm', 'bam', 'gateway'],
  'servicios-entidad': ['paciente-identidad', 'agenda', 'cobertura', 'orden-clinica', 'resultado', 'estudio-imagen', 'historia-clinica', 'receta', 'inventario', 'facturacion'],
  'servicios-tarea-utilidad': ['reserva-cita', 'admision-paciente', 'ciclo-orden-resultado', 'dispensacion-receta', 'liquidacion-convenio', 'notificacion', 'auditoria', 'terminologia', 'documento'],
  legados: ['his', 'lis', 'farmacia', 'pacs', 'contable', 'aseguradoras'],
};
module.exports = { MODULOS, GRUPOS };
