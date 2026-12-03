// Levanta toda la plataforma: 4 procesos, 32 componentes, cada uno en su puerto.
if (process.argv.includes('--produccion')) process.env.SOA_DEMO = 'no'; // sin endpoints de demostración (OTP simulado, alteración de bitácora)
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const { crearRespaldo } = require('../lib/respaldo');
const { GRUPOS } = require('../lib/modulos');
const { url, DATOS } = require('../lib/config');
require('../lib/secretos').boveda(); // genera la bóveda local en el primer arranque
const { usuarios, LEEME } = require('../lib/credenciales'); usuarios(); // y las credenciales propias de esta instalación
const DEMO = process.env.SOA_DEMO !== 'no';

const COLORES = { plataforma: 35, 'servicios-entidad': 36, 'servicios-tarea-utilidad': 33, legados: 90 };
const hijos = {};
const orden = ['legados', 'plataforma', 'servicios-entidad', 'servicios-tarea-utilidad'];
const PIDS = path.join(DATOS, 'pids.json');
let saliendo = false;
const fallosRapidos = {};
// Supervisor (lo que en producción hace Kubernetes con restartPolicy y las sondas de vida):
// si un proceso muere sin que se haya pedido detener la plataforma, se vuelve a levantar.
function lanzar(g) {
  const h = spawn(process.execPath, [path.join(__dirname, 'grupo.js'), ...GRUPOS[g]], { stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
  const pref = `\x1b[${COLORES[g]}m${g.padEnd(24)}\x1b[0m`;
  for (const flujo of [h.stdout, h.stderr]) flujo.on('data', (d) => String(d).trimEnd().split('\n').forEach((l) => console.log(`${pref} ${l}`)));
  const inicio = Date.now();
  h.on('exit', (c, senal) => {
    console.log(`${pref} terminó (${senal || `código ${c}`})`);
    if (saliendo) return;
    // Si muere apenas arranca varias veces seguidas, reiniciarlo no sirve (p. ej., un puerto ocupado): se detiene y avisa
    fallosRapidos[g] = Date.now() - inicio < 10000 ? (fallosRapidos[g] || 0) + 1 : 0;
    if (fallosRapidos[g] >= 3) { console.log(`${pref} \x1b[31msupervisor: el proceso falla al arrancar; no se reinicia más. Revise el error de arriba.\x1b[0m`); return; }
    console.log(`${pref} \x1b[33msupervisor: reiniciando el proceso\x1b[0m`); setTimeout(() => lanzar(g), 500);
  });
  hijos[g] = h;
  fs.mkdirSync(DATOS, { recursive: true });
  fs.writeFileSync(PIDS, JSON.stringify(Object.fromEntries(Object.entries(hijos).map(([k, v]) => [k, v.pid])), null, 1));
}
function arrancar() { orden.forEach((g, i) => setTimeout(() => lanzar(g), i * 400)); }

// Respaldos programados (RNF08: RPO de 15 minutos). SOA_RESPALDO_MIN cambia la frecuencia; 0 los apaga.
const CADA_MIN = Number(process.env.SOA_RESPALDO_MIN ?? 15);
function programarRespaldos() {
  if (!CADA_MIN) return;
  setInterval(() => {
    try { const r = crearRespaldo(); console.log(`\x1b[32mrespaldo                \x1b[0m ${r.nombre}: ${r.archivos} archivos (cada ${CADA_MIN} min)`); }
    catch (e) { console.log(`respaldo                 ERROR ${e.message}`); }
  }, CADA_MIN * 60000).unref();
}

function banner() {
  console.log(`\n\x1b[1m  Clínica Estar Bien · Prototipo SOA listo\x1b[0m
  Consola:        ${url('gateway')}
  API Gateway:    ${url('gateway')}/api/v1/<servicio>/...
  HTTPS (TLS 1.3): https://127.0.0.1:8443
  Interno:        mTLS (TLS 1.3 mutuo) con la CA de .secretos/pki
  Modo:           ${DEMO ? 'DEMOSTRACIÓN (SOA_DEMO=no para modo producción)' : 'PRODUCCIÓN (sin endpoints de demostración)'}
  Respaldos:      ${CADA_MIN ? `cada ${CADA_MIN} min en la carpeta respaldos/ (RPO)` : 'apagados'}
  Credenciales:   ${LEEME}
                  (aleatorias y propias de esta instalación; no se versionan)
  Detener: Ctrl+C\n`);
}
// PKI interna (CA + un certificado por componente) antes de levantar nada: todo lo interno va por mTLS
// Si ya hay una plataforma corriendo (otra terminal), no se levanta una segunda: los puertos chocarían
const sonda = require('net').connect({ host: '127.0.0.1', port: 8080 });
sonda.on('connect', () => { sonda.destroy(); console.error('\n  Ya hay una plataforma corriendo (el puerto 8080 está ocupado). Úsala, o deténla con Ctrl+C en su terminal antes de iniciar otra.\n'); process.exit(1); });
sonda.on('error', () => require('../lib/pki').asegurarPKI().then(() => { arrancar(); programarRespaldos(); setTimeout(banner, 4500); }));

const salir = () => { saliendo = true; Object.values(hijos).forEach((h) => h.kill()); fs.rmSync(PIDS, { force: true }); process.exit(0); };
process.on('SIGINT', salir); process.on('SIGTERM', salir);
