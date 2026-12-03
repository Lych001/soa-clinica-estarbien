// Borra los datos generados (no la bóveda de secretos) para empezar una demo desde cero.
// Se niega si la plataforma está corriendo: borrar los datos debajo de procesos vivos deja todo inconsistente.
const fs = require('fs');
const net = require('net');
const { DATOS, COMPONENTES } = require('../lib/config');
const s = net.connect({ host: '127.0.0.1', port: COMPONENTES.gateway.puerto });
s.on('connect', () => {
  s.destroy();
  console.error('\n  La plataforma sigue corriendo en otra terminal. Deténla con Ctrl+C y vuelve a ejecutar este comando.\n');
  process.exit(1);
});
s.on('error', () => {
  fs.rmSync(DATOS, { recursive: true, force: true });
  console.log('Datos de la demo eliminados:', DATOS);
});
