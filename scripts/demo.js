// Recorre una atención completa por el API Gateway, como lo harían los usuarios, y muestra cada paso.
// Requiere la plataforma en ejecución (npm start en otra terminal).
const { login, api, hasta } = require('./api');
const c = (n, t) => `\x1b[${n}m${t}\x1b[0m`;
const paso = (t) => console.log(`\n${c(36, '▶')} ${c(1, t)}`);

(async () => {
  const doc = process.argv[2] || '45871236', iafas = process.argv[3] || 'IAFAS-01';
  console.log(c(1, '\nDemo: atención ambulatoria orquestada por PRC-AtencionAmbulatoria (BPMN)'));
  const T = { adm: await login('admision01'), med: await login('medico01'), far: await login('farmacia01'), admin: await login('admin01') };
  console.log(c(90, '  Sesiones iniciadas en el IAM: admisión, médico (con MFA), farmacia y TI'));

  paso('1. Admisión elige un horario y crea la instancia del proceso');
  const h = (await api(T.adm, 'GET', '/api/v1/agenda/disponibilidad?especialidad=MEDICINA_INTERNA&sede=MORRO_SOLAR&limite=1')).body[0];
  console.log(`  ${h.medico} · ${h.inicio.replace('T', ' ')} · ${h.sede}`);
  const ini = await api(T.adm, 'POST', '/api/v1/bpm/procesos/atencion-ambulatoria/instancias', { documento: doc, iafas, medicoId: h.medicoId, inicio: h.inicio, version: h.version });
  if (ini.status !== 202) throw new Error(JSON.stringify(ini.body));
  const id = ini.body.instanciaId;
  console.log(`  instancia ${id.slice(0, 8)} · X-Correlation-ID ${ini.body.correlationId}`);
  const tarea = (tk) => hasta(async () => (await api(tk, 'GET', '/api/v1/bpm/tareas')).body.find?.((t) => t.instanciaId === id), { que: 'tarea' });

  paso('2. El motor identifica al paciente, valida la cobertura vía ESB y reserva → tarea de check-in');
  const t1 = await tarea(T.adm);
  console.log(`  ${t1.contexto.paciente} · ${t1.contexto.modalidad} ${t1.contexto.iafas || ''} · cobertura ${t1.contexto.cobertura}`);
  await api(T.adm, 'POST', `/api/v1/bpm/tareas/${encodeURIComponent(t1.id)}/completar`, {});
  console.log('  Admisión registra la llegada (PRC-AdmisionPaciente deja la autorización emitida)');

  paso('3. El médico atiende: diagnóstico, laboratorio, imágenes y receta electrónica');
  const t2 = await tarea(T.med);
  await api(T.med, 'POST', `/api/v1/bpm/tareas/${encodeURIComponent(t2.id)}/completar`, { diagnostico: 'E11.9', laboratorio: ['718-7', '2345-7'], imagen: '36643-5', receta: [{ codigo: 'MED-0004', cantidad: 30, indicacion: '1 tab c/12 h' }] });
  console.log('  Compuerta paralela: orden al LIS/PACS por el ESB y receta a farmacia al mismo tiempo');

  paso('4. Farmacia dispensa con stock en línea (sin redigitar)');
  const t3 = await tarea(T.far);
  await api(T.far, 'POST', `/api/v1/bpm/tareas/${encodeURIComponent(t3.id)}/completar`, {});

  paso('5. El proceso espera el evento ResultadoValidado (el LIS tarda unos segundos)…');
  await api(T.admin, 'POST', '/plataforma/lis/admin/procesar', {}).catch(() => {});
  const fin = await hasta(async () => { const i = (await api(T.adm, 'GET', `/api/v1/bpm/instancias/${id}`)).body; return ['COMPLETADA', 'ERROR'].includes(i.estado) && i; }, { max: 90000, que: 'fin del proceso' });
  console.log(`  Estado: ${fin.estado === 'COMPLETADA' ? c(32, fin.estado) : c(31, fin.estado + ' ' + fin.error)}`);
  if (fin.datos.liquidacion) console.log(`  Liquidación: total S/ ${fin.datos.liquidacion.total} · IAFAS S/ ${fin.datos.liquidacion.montoIafas} · copago S/ ${fin.datos.liquidacion.copago} · glosas ${fin.datos.liquidacion.glosas}`);
  console.log(c(90, '  Recorrido del modelo BPMN:'));
  for (const x of fin.historial.filter((x) => x.evento !== 'inicio' || x.elemento.startsWith('ut_'))) console.log(c(90, `    ${x.en.slice(11, 19)}  ${x.nombre || x.elemento}  ${x.evento}`));

  paso('6. Indicadores BAM calculados desde los eventos');
  for (const i of (await api(T.admin, 'GET', '/api/v1/bam/indicadores')).body.indicadores) console.log(`  ${i.nombre.padEnd(56)} ${String(i.actual).padEnd(28)} línea base ${i.valor}`);
  const v = (await api(T.admin, 'GET', '/api/v1/auditoria/verificacion')).body;
  console.log(`\n  Bitácora de auditoría: ${v.registros} registros, cadena ${v.integra ? c(32, 'íntegra') : c(31, 'ROTA')}`);
  console.log(c(90, '\n  Abra la consola en http://127.0.0.1:8080 para ver lo mismo en pantalla.\n'));
})().catch((e) => { console.error(c(31, `\nLa demo falló: ${e.message}\n¿Está corriendo la plataforma? (npm start)`)); process.exit(1); });
