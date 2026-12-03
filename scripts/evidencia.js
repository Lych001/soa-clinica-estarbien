// Evidencia reproducible: corre TODO desde cero y deja un informe con los resultados (npm run evidencia, con la plataforma detenida).
// Es lo mismo que ejecuta GitHub Actions en cada cambio. Salida: docs/evidencia/EVIDENCIA.md y docs/evidencia/*.json
const { spawn, execSync } = require('child_process'); const fs = require('fs'); const path = require('path'); const os = require('os');
const { RAIZ, DATOS, url } = require('../lib/config');

const SAL = path.join(RAIZ, 'docs', 'evidencia');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));
const correr = (script, args = []) => new Promise((ok) => {
  console.log(`\n\x1b[1m▶ npm run ${script} ${args.join(' ')}\x1b[0m`);
  const h = spawn(npm, ['run', '-s', script, '--', ...args], { cwd: RAIZ, stdio: 'inherit', shell: process.platform === 'win32' });
  h.on('exit', (c) => ok(c));
});
const leer = (f) => { try { return JSON.parse(fs.readFileSync(path.join(DATOS, 'evidencia', f), 'utf8')); } catch { return null; } };

(async () => {
  const libre = await fetch(`${url('gateway')}/auth/modo`).then(() => false).catch(() => true);
  if (!libre) { console.log('La plataforma está corriendo: deténla (Ctrl+C) y vuelve a ejecutar npm run evidencia.'); process.exit(1); }
  fs.rmSync(DATOS, { recursive: true, force: true });
  const inicio = Date.now();
  const plataforma = spawn(process.execPath, [path.join(__dirname, 'iniciar.js')], { cwd: RAIZ, stdio: ['ignore', fs.openSync(path.join(RAIZ, 'evidencia.log'), 'w'), fs.openSync(path.join(RAIZ, 'evidencia.log'), 'a')], env: { ...process.env, SOA_RESPALDO_MIN: '0' } });
  for (let i = 0; i < 60; i++) { if (await fetch(`${url('gateway')}/auth/modo`).then((r) => r.ok).catch(() => false)) break; await esperar(1000); }
  await esperar(4000); // registro y suscripciones
  const codigos = {};
  codigos.pruebas = await correr('pruebas');
  codigos.carga = await correr('carga', ['--rps', '120', '--segundos', '30']);
  codigos.carga250 = await correr('carga', ['--rps', '250', '--segundos', '15', '--reservas', '5']);
  codigos.certificar = await correr('certificar');
  codigos.disponibilidad = await correr('disponibilidad', ['--segundos', '60', '--caos']);
  try { process.kill(plataforma.pid, 'SIGTERM'); } catch { /* */ }
  await esperar(3000);
  codigos.simulacro = await correr('simulacro');

  // ---- Informe ----
  const P = leer('pruebas.json'), C = leer('carga-120.json'), C2 = leer('carga-250.json'), K = leer('certificacion.json'), D = leer('disponibilidad.json'), S = leer('simulacro.json');
  let commit = 'sin git'; try { commit = execSync('git rev-parse --short HEAD', { cwd: RAIZ }).toString().trim(); } catch { /* */ }
  const equipo = `${os.cpus()[0]?.model?.trim() || 'CPU'} · ${os.cpus().length} núcleos · ${Math.round(os.totalmem() / 2 ** 30)} GB · ${os.platform()} · Node ${process.version}`;
  const si = (b) => (b ? '✅ Cumple' : '❌ No cumple');
  const fallasK = K?.resultados.filter((r) => !r.ok) || [];
  const md = `# Evidencia de ejecución del prototipo

Generada con \`npm run evidencia\` · commit \`${commit}\` · ${new Date().toLocaleString('es-PE', { timeZone: 'America/Lima' })} (hora de Lima)
Equipo: ${equipo}${process.env.GITHUB_ACTIONS ? ' · GitHub Actions' : ''}
Duración total: ${Math.round((Date.now() - inicio) / 1000)} s. Todo se ejecutó desde cero: datos, credenciales y certificados propios de esta corrida.

## Resumen frente a los requisitos

| Requisito | Meta | Resultado medido | Estado |
|---|---|---|---|
| Pruebas funcionales y de seguridad | todas | ${P?.superadas} de ${(P?.superadas ?? 0) + (P?.fallas ?? 0)} superadas | ${si(P && !P.fallas)} |
| RNF01 Rendimiento | p95 < 400 ms a 120 pet/s | p95 ${C?.rnf01.p95} ms · ${C?.rnf01.enviadas} consultas · ${C?.rnf01.errores} errores | ${si(C?.rnf01.cumple)} |
| RNF01 a 250 pet/s (holgura) | — | p95 ${C2?.rnf01.p95} ms · ${C2?.rnf01.errores} errores | — |
| RNF04 Seguridad en tránsito | TLS 1.3 | ${C?.rnf01.protocolos.join(', ')} en el borde; mTLS TLS 1.3 entre componentes | ${si(C?.rnf01.protocolos.length === 1 && C.rnf01.protocolos[0] === 'TLSv1.3')} |
| RNF05 Trazabilidad | 100 % con X-Correlation-ID | ${C?.rnf01.conCorrelationId} de ${C?.rnf01.enviadas} | ${si(C && C.rnf01.conCorrelationId === C.rnf01.enviadas)} |
| Reserva de extremo a extremo | en segundos | p95 ${C?.reserva.p95} ms (${C?.reserva.exitosas} reservas) | ${si(C && C.reserva.p95 < 2000)} |
| RNF02 Disponibilidad (ventana de ${D?.segundos} s con una falla inyectada) | 99,5 % mensual | ${D?.disponibilidadNegocio} % de la transacción · recuperación automática en ${D?.recuperacionSeg} s | se verifica en el piloto |
| RNF08 RTO | 2 h | ${S?.rtoSeg} s del desastre al servicio verificado | ${si(S && S.rtoSeg < 7200)} |
| RNF08 RPO | 15 min | respaldos cada ${S?.frecuenciaRespaldoMin} min; se perdió solo lo posterior al último respaldo (${S?.perdidas} de ${S?.citasPosterioresAlRespaldo}) | ${si(S?.restauracionIdentica)} |
| Contratos de proveedores (simuladores) | todos | ${(K?.resultados.length ?? 0) - fallasK.length} de ${K?.resultados.length} casos | ${fallasK.length ? `${fallasK.length} hallazgo(s)` : '✅'} |

## Pruebas automáticas

${(P?.pruebas || []).map((p) => `- ${p.ok ? '✅' : '❌'} **${p.grupo}** · ${p.nombre}${p.detalle ? ` — ${String(p.detalle).replace(/\n/g, ' ')}` : ''}`).join('\n')}

## Prueba de carga (lazo abierto, por HTTPS, cliente OAuth del portal)

| Ritmo | Consultas | p50 | p95 | p99 | Máximo | Errores |
|---|---|---|---|---|---|---|
${[C, C2].filter(Boolean).map((x) => `| ${x.rnf01.ritmoReal} pet/s | ${x.rnf01.enviadas} | ${x.rnf01.p50} ms | ${x.rnf01.p95} ms | ${x.rnf01.p99} ms | ${x.rnf01.max} ms | ${x.rnf01.errores} |`).join('\n')}

## Disponibilidad con falla inyectada

Se mató a la fuerza el proceso de los ${D?.fallaInyectada === 'servicios-entidad' ? '10 servicios de entidad' : D?.fallaInyectada}. El supervisor lo volvió a levantar solo.
Detección: ${D?.deteccionSeg} s · recuperación: ${D?.recuperacionSeg} s · segundos sin servicio: ${D?.segundosSinServicio} · disponibilidad de la ventana: ${D?.disponibilidadNegocio} %.

## Simulacro de desastre y restauración

Respaldo → más operaciones → caída con pérdida total de datos → restauración verificada con SHA-256 → arranque y verificación.
RTO ${S?.rtoSeg} s · ${S?.recuperadas} de ${S?.citasAntesDelRespaldo} citas anteriores al respaldo recuperadas · bitácora ${S?.bitacora} · restauración idéntica: ${S?.restauracionIdentica ? 'sí' : 'no'}.

## Certificación de contratos de proveedores

${(K?.resultados || []).map((r) => `- ${r.ok ? '✅' : '⚠️'} ${r.proveedor} · ${r.caso}${r.detalle ? ` — ${r.detalle}` : ''}`).join('\n')}

## Límites de esta evidencia

- Son mediciones en una sola máquina con datos ficticios y sistemas existentes simulados: no se extrapolan a producción.
- La disponibilidad mensual (RNF02), el autoescalado con tráfico real y las integraciones con los proveedores reales se verifican en el piloto (fase 2 del plan).
- Para repetirla: \`npm install\` y \`npm run evidencia\` (con la plataforma detenida).

Códigos de salida: ${Object.entries(codigos).map(([k, v]) => `${k}=${v}`).join(' · ')}
`;
  fs.mkdirSync(SAL, { recursive: true });
  fs.writeFileSync(path.join(SAL, 'EVIDENCIA.md'), md);
  for (const f of fs.readdirSync(path.join(DATOS, 'evidencia'))) fs.copyFileSync(path.join(DATOS, 'evidencia', f), path.join(SAL, f));
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
  console.log(`\nEvidencia escrita en ${path.relative(RAIZ, SAL)}/EVIDENCIA.md`);
  process.exit(Object.values(codigos).every((c) => c === 0) ? 0 : 1);
})();
