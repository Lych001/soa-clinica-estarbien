// Levanta toda la plataforma: 4 procesos, 32 componentes, cada uno en su puerto.
if (process.argv.includes('--produccion')) process.env.SOA_DEMO = 'no'; // sin endpoints de demostración (OTP simulado, alteración de bitácora)
const { spawn } = require('child_process');
const path = require('path');
const { GRUPOS } = require('../lib/modulos');
const { url } = require('../lib/config');
require('../lib/secretos').boveda(); // genera la bóveda local en el primer arranque
const { usuarios, LEEME } = require('../lib/credenciales'); usuarios(); // y las credenciales propias de esta instalación
const DEMO = process.env.SOA_DEMO !== 'no';

const COLORES = { plataforma: 35, 'servicios-entidad': 36, 'servicios-tarea-utilidad': 33, legados: 90 };
const hijos = [];
const orden = ['legados', 'plataforma', 'servicios-entidad', 'servicios-tarea-utilidad'];
function arrancar() {
orden.forEach((g, i) => setTimeout(() => {
  const h = spawn(process.execPath, [path.join(__dirname, 'grupo.js'), ...GRUPOS[g]], { stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
  const pref = `\x1b[${COLORES[g]}m${g.padEnd(24)}\x1b[0m`;
  for (const flujo of [h.stdout, h.stderr]) flujo.on('data', (d) => String(d).trimEnd().split('\n').forEach((l) => console.log(`${pref} ${l}`)));
  h.on('exit', (c) => console.log(`${pref} terminó (código ${c})`));
  hijos.push(h);
}, i * 400));
}

function banner() {
  console.log(`\n\x1b[1m  Clínica Estar Bien · Prototipo SOA listo\x1b[0m
  Consola:        ${url('gateway')}
  API Gateway:    ${url('gateway')}/api/v1/<servicio>/...
  HTTPS (TLS 1.3): https://127.0.0.1:8443
  Interno:        mTLS (TLS 1.3 mutuo) con la CA de .secretos/pki
  Modo:           ${DEMO ? 'DEMOSTRACIÓN (SOA_DEMO=no para modo producción)' : 'PRODUCCIÓN (sin endpoints de demostración)'}
  Credenciales:   ${LEEME}
                  (aleatorias y propias de esta instalación; no se versionan)
  Detener: Ctrl+C\n`);
}
// PKI interna (CA + un certificado por componente) antes de levantar nada: todo lo interno va por mTLS
require('../lib/pki').asegurarPKI().then(() => { arrancar(); setTimeout(banner, 4500); });

const salir = () => { hijos.forEach((h) => h.kill()); process.exit(0); };
process.on('SIGINT', salir); process.on('SIGTERM', salir);
