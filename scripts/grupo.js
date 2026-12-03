// Arranca un grupo de componentes en este proceso. Uso: node scripts/grupo.js <id> <id> ...
const path = require('path');
const { MODULOS } = require('../lib/modulos');
require('../lib/pki').usarIdentidadPorDefecto(process.argv[2]); // fetch sin identidad explícita sale con la del primer componente del grupo
(async () => {
  for (const id of process.argv.slice(2)) await require(path.join(__dirname, '..', MODULOS[id])).iniciar();
})().catch((e) => { console.error(e); process.exit(1); });
