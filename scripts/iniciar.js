// Levanta toda la plataforma: 4 procesos, 32 componentes, cada uno en su puerto.
const { spawn } = require('child_process');
const path = require('path');
const { GRUPOS } = require('../lib/modulos');
const { url } = require('../lib/config');
require('../lib/secretos').boveda(); // genera la bóveda local en el primer arranque

const COLORES = { plataforma: 35, 'servicios-entidad': 36, 'servicios-tarea-utilidad': 33, legados: 90 };
const hijos = [];
const orden = ['legados', 'plataforma', 'servicios-entidad', 'servicios-tarea-utilidad'];
orden.forEach((g, i) => setTimeout(() => {
  const h = spawn(process.execPath, [path.join(__dirname, 'grupo.js'), ...GRUPOS[g]], { stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
  const pref = `\x1b[${COLORES[g]}m${g.padEnd(24)}\x1b[0m`;
  for (const flujo of [h.stdout, h.stderr]) flujo.on('data', (d) => String(d).trimEnd().split('\n').forEach((l) => console.log(`${pref} ${l}`)));
  h.on('exit', (c) => console.log(`${pref} terminó (código ${c})`));
  hijos.push(h);
}, i * 400));

setTimeout(() => {
  console.log(`\n\x1b[1m  Clínica Estar Bien · Prototipo SOA listo\x1b[0m
  Consola:        ${url('gateway')}
  API Gateway:    ${url('gateway')}/api/v1/<servicio>/...
  Contraseña de todos los usuarios de demo: Estarbien2026 (los roles clínicos piden además el código MFA)
  Detener: Ctrl+C\n`);
}, 4500);

const salir = () => { hijos.forEach((h) => h.kill()); process.exit(0); };
process.on('SIGINT', salir); process.on('SIGTERM', salir);
