// SVC-EstudioImagen: informes radiológicos y enlace temporal al visor del PACS (RF13).
const crypto = require('crypto');
const { crearServicio } = require('../../lib/servicio');

const s = crearServicio({ id: 'estudio-imagen', descripcion: 'Informes de imágenes (FHIR DiagnosticReport / ImagingStudy)', consumidores: ['SVC-HistoriaClinica', 'Médico'] });
const A = s.almacen;

s.suscribir('InformeImagenPublicado', (d) => { A.guardar('informes', { id: A.id(), ...d }); });

s.ruta('GET', '/informes', { alcances: ['imagenes:read'], resumen: 'Informes de una orden', rf: 'RF13' }, (ctx) =>
  A.listar('informes', (x) => x.ordenId === ctx.query.ordenId).map(({ visor, ...r }) => r));
s.ruta('GET', '/informes/:id/enlace', { alcances: ['imagenes:read'], resumen: 'Enlace temporal al visor (10 min, auditado)' }, (ctx) => {
  const i = A.obtener('informes', ctx.params.id) || s.problema(404, 'NO_EXISTE', 'Informe inexistente');
  s.auditar('ver-imagen', 'ImagingStudy', { orden: i.ordenId });
  const exp = Date.now() + 600000;
  return { enlace: `${i.visor}?exp=${exp}&t=${crypto.randomBytes(8).toString('hex')}`, expira: new Date(exp).toISOString() };
});

module.exports = s;
