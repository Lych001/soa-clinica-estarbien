// Genera todos los secretos de una instalación sin levantar la plataforma (lo usa el despliegue en Kubernetes):
// bóveda, credenciales por usuario, PKI interna con un certificado por componente y certificado TLS del gateway.
(async () => {
  require('../lib/secretos').boveda();
  require('../lib/credenciales').usuarios();
  await require('../lib/pki').asegurarPKI();
  await require('../plataforma/gateway').certificado();
  console.log('Secretos listos en .secretos/ (no se versionan)');
})();
