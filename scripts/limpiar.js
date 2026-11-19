// Borra los datos generados (no la bóveda de secretos) para empezar una demo desde cero.
const fs = require('fs');
const { DATOS } = require('../lib/config');
fs.rmSync(DATOS, { recursive: true, force: true });
console.log('Datos de la demo eliminados:', DATOS);
