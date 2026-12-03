// Consola web del prototipo. Todo pasa por el API Gateway con el token del usuario (nada se llama directo).
'use strict';
const $ = (s, r = document) => r.querySelector(s);
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hora = (t) => (t ? new Date(t).toLocaleTimeString('es-PE', { hour12: false }) : '');
const jwt = (t) => JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))));
const S = { token: null, claims: null, vista: 'arquitectura', timer: null, cache: {} };

function toast(msg, tipo = '') { const d = document.createElement('div'); d.className = tipo; d.textContent = msg; $('#toast').append(d); setTimeout(() => d.remove(), 5200); }
async function api(metodo, ruta, body, headers = {}) {
  const h = { ...headers }; if (S.token) h.authorization = `Bearer ${S.token}`;
  if (body !== undefined) h['content-type'] = 'application/json';
  if (metodo === 'POST' && !h['idempotency-key']) h['idempotency-key'] = crypto.randomUUID();
  const r = await fetch(ruta, { method: metodo, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  if (r.status === 401 && S.token && /TOKEN/.test(j?.codigo || '')) { toast('La sesión venció (token de 10 min). Ingrese de nuevo.', 'mal'); salir(); }
  return { ok: r.ok, status: r.status, body: j, cid: r.headers.get('x-correlation-id') };
}
async function exigir(p, contexto = '') { const r = await p; if (!r.ok) { toast(`${contexto} ${r.status} ${r.body?.title || ''}${r.body?.detail ? ' — ' + r.body.detail : ''}`, 'mal'); throw new Error(r.body?.title); } return r.body; }
const tiene = (...roles) => roles.some((r) => S.claims?.roles?.includes(r));
const alcance = (a) => (S.claims?.scope || '').split(' ').includes(a);
const chipEstado = (e) => `<span class="chip ${/COMPLETADA|ENTREGADO|EMITIDO|VIGENTE|UP|ACEPTADO|CERRADO|DISPENSADA|REVISADA|ENVIADO|true/.test(e) ? 'ok' : /ERROR|DLQ|ABIERTO|NO_|DOWN|CANCELADA|false|EN_COLA/.test(e) ? 'mal' : /PENDIENTE|SEMI|ACTIVA|RESULTADO_DISPONIBLE|REGISTRADA|LLEGO/.test(e) ? 'warn' : 'info'}">${esc(e)}</span>`;

// ---------------- Inicio de sesión ----------------
async function cargarLogin() {
  $('#login').classList.remove('oculto'); $('#app').classList.add('oculto');
  const us = (await api('GET', '/auth/usuarios')).body;
  $('#l-usuario').innerHTML = us.map((u) => `<option value="${esc(u.usuario)}" data-mfa="${u.mfa}">${esc(u.nombre)} — ${esc(u.rol)}${u.mfa ? ' · MFA' : ''}</option>`).join('');
  const modo = (await api('GET', '/auth/modo')).body;
  $('#l-otp-btn').classList.toggle('oculto', !modo.demo);
  $('#l-modo').innerHTML = modo.demo
    ? 'Modo demostración: cada usuario tiene una contraseña aleatoria propia, generada en esta instalación (archivo <code>.secretos/CREDENCIALES-DEMO.txt</code>, fuera del repositorio).'
    : 'Modo producción: sin endpoints de demostración; el código MFA sale de la app autenticadora del usuario.';
  const mfa = () => $('#l-usuario').selectedOptions[0]?.dataset.mfa === 'true';
  const ver = () => $('#l-otp-caja').classList.toggle('oculto', !mfa());
  $('#l-usuario').onchange = ver; ver();
  $('#l-otp-btn').onclick = async () => { const r = await api('GET', `/auth/otp/${$('#l-usuario').value}`); if (r.ok) { $('#l-otp').value = r.body.codigo; toast('Código TOTP de la app autenticadora (simulada). Cambia cada 30 s.'); } };
  $('#l-entrar').onclick = async () => {
    $('#l-error').textContent = '';
    const r = await api('POST', '/auth/token', { grant_type: 'password', username: $('#l-usuario').value, password: $('#l-clave').value, otp: mfa() ? $('#l-otp').value : undefined });
    if (!r.ok) { $('#l-error').textContent = `${r.body.title}`; return; }
    S.token = r.body.access_token; sessionStorage.setItem('tk', S.token); iniciarApp();
  };
}
function salir() { S.token = null; S.claims = null; sessionStorage.removeItem('tk'); clearInterval(S.timer); cargarLogin(); }
$('#salir').onclick = salir;

// ---------------- Navegación ----------------
const VISTAS = [
  ['General', null],
  ['arquitectura', 'Arquitectura en vivo', () => true],
  ['Atención', null],
  ['atencion', 'Proceso de atención (BPM)', () => tiene('admision', 'paciente', 'admin')],
  ['tareas', 'Mi bandeja de tareas', () => tiene('admision', 'medico', 'farmacia', 'admin')],
  ['ordenes', 'Órdenes y resultados', () => tiene('medico', 'tecnologo', 'admin')],
  ['historia', 'Historia clínica', () => tiene('medico')],
  ['empi', 'Índice maestro (EMPI)', () => tiene('admision', 'admin')],
  ['farmacia', 'Stock de farmacia', () => tiene('farmacia', 'admin')],
  ['convenios', 'Convenios y facturación', () => tiene('convenios', 'admin')],
  ['Integración', null],
  ['esb', 'Monitor del ESB', () => tiene('admin', 'tecnologo')],
  ['eventos', 'Broker de eventos', () => tiene('admin')],
  ['bam', 'BAM: indicadores', () => tiene('convenios', 'admin')],
  ['Seguridad y gobierno', null],
  ['seguridad', 'Seguridad y auditoría', () => true],
  ['registro', 'Registro de servicios', () => tiene('admin')],
  ['notificaciones', 'Notificaciones enviadas', () => tiene('admin', 'medico', 'admision')],
];
function iniciarApp() {
  S.claims = jwt(S.token);
  $('#login').classList.add('oculto'); $('#app').classList.remove('oculto');
  $('#u-nombre').textContent = S.claims.nombre; $('#u-rol').textContent = `${S.claims.roles.join(', ')} · ${S.claims.sede}`;
  let html = '', grupo = '';
  for (const [id, nombre, ver] of VISTAS) {
    if (!nombre) { grupo = `<div class="grupo">${id}</div>`; continue; }
    if (ver()) { html += grupo + `<a href="#" data-vista="${id}">${nombre}</a>`; grupo = ''; }
  }
  $('#menu').innerHTML = html;
  ir(tiene('medico', 'farmacia') ? 'tareas' : tiene('convenios') ? 'convenios' : 'arquitectura');
}
document.addEventListener('click', (e) => {
  const v = e.target.closest('[data-vista]'); if (v) { e.preventDefault(); ir(v.dataset.vista); return; }
  const a = e.target.closest('[data-accion]'); if (a) { e.preventDefault(); ACCIONES[a.dataset.accion](a).catch?.(() => {}); }
});
function ir(vista) {
  S.vista = vista; clearInterval(S.timer);
  document.querySelectorAll('#menu a').forEach((a) => a.classList.toggle('activo', a.dataset.vista === vista));
  const v = VISTAS.find((x) => x[0] === vista); $('#titulo').textContent = v[1]; $('#subtitulo').textContent = '';
  $('#vista').innerHTML = '<p class="muted">Cargando…</p>';
  const r = RENDER[vista]; const pintar = () => r().catch((e) => console.error(e));
  pintar(); if (r.refresco) S.timer = setInterval(() => { if (!document.querySelector('#vista :focus')) pintar(); }, r.refresco);
}
const refrescar = () => RENDER[S.vista]();

// ---------------- Vistas ----------------
const CAPAS = [['exposicion', 'Exposición', '#2c3e50'], ['procesos', 'Procesos (BPM)', '#7a4b9c'], ['tarea', 'Servicios de tarea', '#b03a2e'], ['entidad', 'Servicios de entidad', '#1f6f8b'],
  ['utilidad', 'Servicios de utilidad', '#23804a'], ['integracion', 'Integración (ESB)', '#a86b00'], ['seguridad', 'Seguridad', '#6b4fa3'], ['legado', 'Sistemas existentes', '#6b7280'], ['externo', 'Externos', '#6b7280']];
const RENDER = {};
RENDER.arquitectura = async () => {
  const reg = (await api('GET', '/api/v1/registro/servicios')).body || [];
  const fijos = [{ id: 'gateway', nombre: 'API Gateway', capa: 'exposicion', salud: 'UP', version: '1.0.0' }, { id: 'iam', nombre: 'IAM (rol de Keycloak)', capa: 'seguridad', salud: 'UP' },
    { id: 'broker', nombre: 'Broker (rol de RabbitMQ)', capa: 'integracion', salud: 'UP' }, { id: 'registro', nombre: 'SVC-Registro', capa: 'utilidad', salud: 'UP' }];
  let legados = [];
  if (alcance('plataforma:admin')) legados = await Promise.all(['his', 'lis', 'farmacia', 'pacs', 'contable', 'aseguradoras'].map(async (id) => ({ id, nombre: { his: 'HIS Oracle 11g', lis: 'LIS (archivos)', farmacia: 'Farmacia VB6/Access', pacs: 'PACS (HL7 v2)', contable: 'Contable de terceros', aseguradoras: 'IAFAS 01–04' }[id], capa: id === 'aseguradoras' ? 'externo' : 'legado', salud: (await api('GET', `/plataforma/${id}/salud`)).ok ? 'UP' : 'DOWN' })));
  const todos = [...fijos, ...reg.map((r) => ({ ...r, capa: r.capa })), ...legados];
  const arriba = todos.filter((x) => x.salud === 'UP').length;
  $('#subtitulo').textContent = `${arriba} de ${todos.length} componentes en línea · cada uno en su propio puerto`;
  $('#vista').innerHTML = `<div class="tarjeta">${CAPAS.map(([c, n, col]) => { const xs = todos.filter((x) => x.capa === c); if (!xs.length) return '';
    return `<div class="capa" style="background:${col}12;border:1.5px solid ${col}55"><b class="nombre" style="color:${col}">${n}</b><div class="comps">${xs.map((x) =>
      `<span class="comp" style="border-color:${col}" title="${esc(x.responsable || '')} ${esc(x.sla || '')}"><span class="punto ${x.salud === 'UP' ? 'up' : 'down'}"></span>${esc(x.nombre)}</span>`).join('')}</div></div>`; }).join('')}
    <p class="muted">Los consumidores solo conocen el API Gateway. Las dependencias bajan de capa; la información de otro dominio llega por eventos; solo el ESB toca los sistemas existentes.${alcance('plataforma:admin') ? '' : ' (Los sistemas existentes solo los ve el rol de TI.)'}</p></div>`;
};
RENDER.arquitectura.refresco = 8000;

RENDER.atencion = async () => {
  const [inst, conv] = await Promise.all([api('GET', '/api/v1/bpm/instancias'), api('GET', '/api/v1/cobertura/convenios')]);
  if (!$('#f-inicio')) {
    $('#vista').innerHTML = `<div class="grid g2"><div class="tarjeta" id="f-inicio"><h2>Iniciar una atención ambulatoria</h2>
      <p class="muted">Crea una instancia del proceso BPMN <b>PRC-AtencionAmbulatoria</b>. El motor identifica al paciente, valida la cobertura en línea (ESB → aseguradora) y reserva la cita.</p>
      <div class="grid g2"><label>DNI del paciente<input id="a-doc" value="${esc(S.claims.pacienteDoc || '45871236')}"></label>
      <label>Convenio<select id="a-iafas"><option value="">Particular (sin seguro)</option>${(conv.body || []).map((c) => `<option value="${c.iafas}">${esc(c.iafas)} · ${esc(c.nombre)}</option>`).join('')}</select></label></div>
      <div class="grid g2"><label>Especialidad<select id="a-esp"><option>MEDICINA_INTERNA</option><option>DERMATOLOGIA</option><option>CARDIOLOGIA</option></select></label>
      <label>Horario<select id="a-slot"></select></label></div>
      <div class="fila"><button data-accion="iniciarAtencion">Iniciar atención</button><button class="sec" data-accion="cargarSlots">Actualizar horarios</button></div>
      <p class="muted">Pacientes de prueba: 45871236 (IAFAS-01 vigente) · 72554411 (IAFAS-02) · 09876543 (IAFAS-03) · 46678899 (IAFAS-04, NO vigente) · 40112233 (IAFAS-01).</p></div>
      <div class="tarjeta"><h2>Detalle de la instancia</h2><div id="a-detalle"><p class="muted">Seleccione una instancia.</p></div></div></div>
      <div class="tarjeta"><h2>Instancias del proceso</h2><div id="a-lista"></div></div>`;
    $('#a-esp').onchange = () => ACCIONES.cargarSlots(); ACCIONES.cargarSlots();
  }
  $('#a-lista').innerHTML = `<table><tr><th>Inicio</th><th>Paciente</th><th>Estado</th><th>Último paso</th><th></th></tr>${(inst.body || []).map((i) =>
    `<tr><td>${hora(i.creada)}</td><td>${esc(i.datos.paciente || i.datos.documento)}</td><td>${chipEstado(i.estado)}</td><td class="muted">${esc(i.ultimo?.nombre || i.ultimo?.elemento || '')} ${esc(i.ultimo?.evento || '')}</td>
    <td><button class="mini sec" data-accion="verInstancia" data-id="${i.id}">Ver</button></td></tr>`).join('')}</table>`;
  if (S.instancia) ACCIONES.verInstancia({ dataset: { id: S.instancia } });
};
RENDER.atencion.refresco = 3000;

const NOMBRE_EL = { st_prevalidar: 'Identificar y validar cobertura', gw_cobertura: '¿Cobertura vigente?', ut_particular: 'Ofrecer particular', st_reservar: 'Reservar y notificar', ut_checkin: 'Check-in',
  st_admitir: 'Admitir', ut_consulta: 'Consulta', gw_split: '∥ paralelo', st_ordenes: 'Órdenes → LIS/PACS', ice_resultado: '✉ ResultadoValidado', st_receta: 'Receta', ut_dispensar: 'Dispensar', st_dispensar: 'Descontar stock', st_liquidar: 'Liquidar', st_cerrar: 'Cerrar', fin_ok: 'Fin', fin_cancelada: 'Cancelada' };
const ACCIONES = {
  async cargarSlots() {
    const r = await api('GET', `/api/v1/agenda/disponibilidad?especialidad=${$('#a-esp').value}&limite=10`);
    $('#a-slot').innerHTML = (r.body || []).map((h) => `<option value='${esc(JSON.stringify(h))}'>${h.inicio.replace('T', ' ')} · ${esc(h.medico)} · ${h.sede}</option>`).join('');
  },
  async iniciarAtencion() {
    const h = JSON.parse($('#a-slot').value || '{}');
    const r = await exigir(api('POST', '/api/v1/bpm/procesos/atencion-ambulatoria/instancias', { documento: $('#a-doc').value.trim(), iafas: $('#a-iafas').value || null, medicoId: h.medicoId, inicio: h.inicio, version: h.version }), 'No se inició:');
    S.instancia = r.instanciaId; toast(`Instancia creada · X-Correlation-ID ${r.correlationId.slice(0, 8)}`, 'ok'); refrescar(); ACCIONES.cargarSlots();
  },
  async verInstancia(el) {
    S.instancia = el.dataset.id;
    const i = (await api('GET', `/api/v1/bpm/instancias/${el.dataset.id}`)).body;
    if (!i || !$('#a-detalle')) return;
    const recorrido = [...new Set(i.historial.filter((h) => NOMBRE_EL[h.elemento]).map((h) => h.elemento))];
    $('#a-detalle').innerHTML = `<p>${chipEstado(i.estado)} <b>${esc(i.datos.paciente || '')}</b> · ${esc(i.datos.modalidad || '')} ${i.datos.turno ? '· turno ' + esc(i.datos.turno) : ''}
      ${i.esperando?.length ? `<br><span class="muted">Esperando: ${i.esperando.map((e) => NOMBRE_EL[e] || e).join(', ')}</span>` : ''}</p>
      <div class="flujo">${recorrido.map((e) => `<span class="chip ${i.esperando?.includes(e) ? 'warn' : e.startsWith('ut_') ? 'mor' : e.startsWith('gw') ? 'info' : 'ok'}">${NOMBRE_EL[e]}</span>`).join(' → ')}</div>
      ${i.error ? `<p class="error">${esc(i.error)}</p>` : ''}
      ${i.datos.liquidacion ? `<p class="muted">Liquidación: total S/ ${i.datos.liquidacion.total} · IAFAS S/ ${i.datos.liquidacion.montoIafas} · copago S/ ${i.datos.liquidacion.copago} · glosas ${i.datos.liquidacion.glosas}</p>` : ''}
      <h3>Bitácora del motor</h3><ul class="pasos">${i.historial.slice(-14).reverse().map((h) => `<li class="${h.evento === 'error' ? 'err' : ''}">${esc(h.nombre || h.elemento)} <small>${esc(h.evento)} · ${hora(h.en)} ${esc(h.detalle || '')}</small></li>`).join('')}</ul>
      <p class="muted">X-Correlation-ID: <code>${esc(i.correlationId)}</code> — búsquelo en el monitor del ESB.</p>`;
  },
  async completarTarea(el) {
    const t = S.cache.tareas.find((x) => x.id === el.dataset.id); let datos = {};
    if (t.elemento === 'ut_particular') datos = { acepta: el.dataset.valor === 'si' };
    if (t.elemento === 'ut_consulta') {
      const f = el.closest('.tarea');
      datos = { diagnostico: f.querySelector('.c-dx').value, prioridad: f.querySelector('.c-urg').checked ? 'URGENTE' : 'RUTINA',
        laboratorio: [...f.querySelectorAll('.c-lab:checked')].map((x) => x.value), imagen: f.querySelector('.c-img').value || null,
        receta: [...f.querySelectorAll('.c-med')].filter((x) => x.value).map((x) => ({ codigo: x.value, cantidad: Number(x.closest('.fila').querySelector('.c-cant').value || 1), indicacion: x.closest('.fila').querySelector('.c-ind').value })) };
    }
    await exigir(api('POST', `/api/v1/bpm/tareas/${encodeURIComponent(t.id)}/completar`, datos), 'No se completó:');
    toast(`Tarea "${t.nombre}" completada: el motor continúa el proceso`, 'ok'); refrescar();
  },
  async revisarOrden(el) { await exigir(api('POST', `/api/v1/ciclo-orden-resultado/ordenes/${el.dataset.id}/revision`, {}), ''); toast('Resultado revisado', 'ok'); refrescar(); },
  async pdfOrden(el) { const r = await exigir(api('POST', `/api/v1/resultado/resultados/${el.dataset.id}/documento`, {}), 'PDF:'); window.open(r.url, '_blank'); },
  async verOrden(el) {
    const o = await exigir(api('GET', `/api/v1/ciclo-orden-resultado/ordenes/${el.dataset.id}`), '');
    $('#o-detalle').innerHTML = `<h3>${o.tipo === 'LAB' ? 'Laboratorio' : 'Imágenes'} · ${esc(o.paciente)}</h3>${o.tipo === 'LAB'
      ? `<table><tr><th>Analito</th><th>Valor</th><th>Rango</th><th></th></tr>${o.resultados.map((r) => `<tr><td>${esc(r.descripcion)} <small class="muted">LOINC ${r.codigo}</small></td><td><b>${r.valor}</b> ${esc(r.unidad)}</td><td>${esc(r.rango)}</td><td>${r.interpretacion === 'N' ? '<span class="chip ok">normal</span>' : r.interpretacion === 'HH' || r.interpretacion === 'LL' ? '<span class="chip mal">CRÍTICO</span>' : `<span class="chip warn">${r.interpretacion === 'H' ? 'alto' : 'bajo'}</span>`}</td></tr>`).join('')}</table>`
      : o.resultados.map((r) => `<p><b>${esc(r.estudio)}</b><br>${esc(r.conclusion)}</p>`).join('') || '<p class="muted">Sin informe todavía.</p>'}`;
  },
  async verHistoria(el) {
    const pid = el?.dataset?.id || $('#h-pid').value.trim(); const just = $('#h-just').value.trim();
    const r = await api('GET', `/api/v1/historia-clinica/resumenes/${pid}`, undefined, just ? { 'x-acceso-emergencia': just } : {});
    $('#h-res').innerHTML = r.ok ? `<p>${r.body.episodios.length} episodios · sedes: ${r.body.sedes.join(', ') || '—'} ${just ? '<span class="chip warn">acceso de emergencia registrado</span>' : ''}</p>
      <ul class="pasos">${r.body.episodios.map((e) => `<li><b>${esc(e.tipo)}</b> <small>${new Date(e.fecha).toLocaleString('es-PE')} · ${esc(e.sede || '')}</small><br>${e.resumen.map(esc).join('<br>')}</li>`).join('')}</ul>`
      : `<p class="error">${r.status} ${esc(r.body.title)}</p><p class="muted">${esc(r.body.detail || '')}</p>`;
  },
  async fusionar(el) { await exigir(api('POST', `/api/v1/paciente-identidad/pacientes/${el.dataset.dup}/fusion`, { sobrevivienteId: el.dataset.sob }), ''); toast('Registros fusionados en el índice maestro', 'ok'); refrescar(); },
  async estadoIafas(el) { await api('POST', '/plataforma/aseguradoras/admin/estado', { iafas: el.dataset.iafas, estado: el.dataset.estado }); toast(`${el.dataset.iafas} ahora está ${el.dataset.estado}`); refrescar(); },
  async formatoLis(el) { await api('POST', '/plataforma/lis/admin/formato', { formato: el.dataset.f }); toast(`El LIS ahora escribe en formato ${el.dataset.f}${el.dataset.f === 'V2' ? ' (incidente de marzo)' : ''}`, el.dataset.f === 'V2' ? 'mal' : 'ok'); refrescar(); },
  async procesarLis() { await api('POST', '/plataforma/lis/admin/procesar', {}); toast('El LIS valida ahora las muestras pendientes'); },
  async reprocesar(el) { const r = await api('POST', `/plataforma/esb/esb/errores/${el.dataset.id}/reprocesar`, {}); toast(r.ok ? `Reproceso: ${r.body.detalle}` : r.body.title, r.body?.ok ? 'ok' : 'mal'); refrescar(); },
  async reintentarDlq(el) { await api('POST', `/plataforma/broker/dlq/${encodeURIComponent(el.dataset.id)}/reintentar`, {}); toast('Mensaje reencolado'); refrescar(); },
  async verificarCadena() { const r = await exigir(api('GET', '/api/v1/auditoria/verificacion'), ''); $('#s-cadena').innerHTML = r.integra ? `<span class="chip ok">Cadena íntegra · ${r.registros} registros</span>` : `<span class="chip mal">${esc(r.mensaje)}</span>`; },
  async alterarBitacora() { const r = await exigir(api('POST', '/api/v1/auditoria/demo/alterar', {}), ''); toast(`Registro ${r.alterado} alterado en disco (simulación de un ataque)`, 'mal'); ACCIONES.verificarCadena(); },
  async probar(el) {
    const pruebas = {
      sinToken: () => fetch('/api/v1/agenda/medicos').then(async (r) => ({ status: r.status, body: await r.json() })),
      alcance: () => api('GET', '/api/v1/auditoria/registros'),
      version: () => api('GET', '/api/v2/agenda/medicos'),
      interno: () => api('POST', '/api/v1/resultado/eventos', {}),
      esquema: () => api('POST', '/api/v1/cobertura/verificaciones', { pacienteId: 'x', iafas: 'IAFAS-99', prestacion: 'MAGIA' }),
    };
    const r = await pruebas[el.dataset.p]();
    $('#s-prueba').innerHTML = `<pre>${esc(JSON.stringify({ status: r.status, ...r.body }, null, 2))}</pre>`;
  },
  async glosaDemo() {
    const r = await exigir(api('POST', '/api/v1/liquidacion-convenio/liquidaciones', { atencionId: crypto.randomUUID(), modalidad: 'CONVENIO', iafas: 'IAFAS-01', autorizacion: null, porcentajeCobertura: 0.8,
      documentoPaciente: '45871236', nombrePaciente: 'PACIENTE AS-IS', prestaciones: [{ tipo: 'CONSULTA', monto: 80 }, { tipo: 'LABORATORIO', monto: 50 }] }), '');
    toast(`Liquidación sin autorización previa: ${r.glosas.length} glosas por S/ ${r.montoGlosado}`, 'mal'); refrescar();
  },
  async contrato(el) { const r = await api('GET', `/api/v1/registro/servicios/${el.dataset.id}/contrato`); $('#r-contrato').innerHTML = `<pre>${esc(JSON.stringify(r.body, null, 2))}</pre>`; },
};

RENDER.tareas = async () => {
  const [t, lab, med] = await Promise.all([api('GET', '/api/v1/bpm/tareas'), tiene('medico', 'admin') ? api('GET', '/api/v1/terminologia/catalogos/loinc') : null, tiene('medico', 'admin') ? api('GET', '/api/v1/terminologia/catalogos/petitorio') : null]);
  const lista = t.body || []; const ids = lista.map((x) => x.id).join();
  if (S.cache.tareasIds === ids && $('#vista .tarea, #vista .vacia')) return;
  S.cache.tareas = lista; S.cache.tareasIds = ids;
  const LOINC = lab?.body?.codigos || [], PET = med?.body?.codigos || [];
  const ctx = (c) => `<p class="muted">${esc(c.paciente)} · DNI ${esc(c.documento)} · ${esc(c.especialidad || '')} · ${esc(c.sede || '')} · ${c.modalidad ? esc(c.modalidad) : ''} ${c.iafas ? esc(c.iafas) : ''} ${c.cobertura ? chipEstado(c.cobertura) : ''} ${c.turno ? '· turno ' + esc(c.turno) : ''}</p>`;
  $('#subtitulo').textContent = 'Tareas de usuario que el motor BPM asignó a su rol';
  $('#vista').innerHTML = lista.length ? lista.map((x) => `<div class="tarea"><b>${esc(x.nombre)}</b> <span class="chip mor">${esc(x.rol)}</span> <small class="muted">desde ${hora(x.creada)}</small>${ctx(x.contexto)}
    ${x.elemento === 'ut_particular' ? `<p>La cobertura no está vigente. ¿El paciente acepta atenderse como particular (S/ 80)?</p><div class="fila"><button data-accion="completarTarea" data-id="${esc(x.id)}" data-valor="si">Acepta particular</button><button class="sec" data-accion="completarTarea" data-id="${esc(x.id)}" data-valor="no">No acepta (cancelar)</button></div>` : ''}
    ${x.elemento === 'ut_checkin' ? `<p class="muted">Al registrar la llegada, PRC-AdmisionPaciente revalida la cobertura si tiene más de 15 minutos y deja la autorización emitida.</p><button data-accion="completarTarea" data-id="${esc(x.id)}">Registrar llegada</button>` : ''}
    ${x.elemento === 'ut_dispensar' ? `<p class="muted">Receta electrónica ${esc(String(x.contexto.recetaId || '').slice(0, 8))}: no hay nada que redigitar. Al dispensar se reserva y descuenta el stock en la Farmacia (vía ESB).</p><button data-accion="completarTarea" data-id="${esc(x.id)}">Dispensar</button>` : ''}
    ${x.elemento === 'ut_consulta' ? `<div class="grid g2"><div><label>Diagnóstico (CIE-10)<select class="c-dx"><option value="E11.9">E11.9 Diabetes mellitus tipo 2</option><option value="I10">I10 Hipertensión esencial</option><option value="Z00.0">Z00.0 Examen médico general</option><option value="J06.9">J06.9 Infección respiratoria aguda</option><option value="M54.5">M54.5 Lumbago</option></select></label>
      <label>Laboratorio (LOINC)</label>${LOINC.filter((c) => c.tipo === 'LAB').map((c) => `<label class="check"><input type="checkbox" class="c-lab" value="${c.codigo}" ${['718-7', '2345-7'].includes(c.codigo) ? 'checked' : ''}>${esc(c.descripcion)} <small class="muted">${c.codigo}</small></label>`).join('')}
      <label class="check"><input type="checkbox" class="c-urg"> Prioridad URGENTE (el LIS devolverá una glucosa crítica)</label></div>
      <div><label>Imágenes<select class="c-img"><option value="">— ninguna —</option>${LOINC.filter((c) => c.tipo === 'IMG').map((c) => `<option value="${c.codigo}">${esc(c.descripcion)}</option>`).join('')}</select></label>
      <label>Receta electrónica (petitorio)</label>${[0, 1].map((n) => `<div class="fila" style="margin-bottom:6px"><select class="c-med"><option value="">—</option>${PET.map((p) => `<option value="${p.codigo}" ${n === 0 && p.codigo === 'MED-0004' ? 'selected' : ''}>${esc(p.descripcion)}</option>`).join('')}</select><input class="c-cant" type="number" value="${n === 0 ? 30 : 10}" style="max-width:70px"><input class="c-ind" placeholder="Indicación" value="${n === 0 ? '1 tab c/12 h' : ''}"></div>`).join('')}</div></div>
      <button data-accion="completarTarea" data-id="${esc(x.id)}">Terminar consulta</button>` : ''}</div>`).join('')
    : '<div class="tarjeta vacia"><p class="muted">No hay tareas pendientes para su rol. Las tareas aparecen cuando el motor BPM llega a una tarea de usuario.</p></div>';
};
RENDER.tareas.refresco = 2500;

RENDER.ordenes = async () => {
  const r = await api('GET', `/api/v1/ciclo-orden-resultado/ordenes${tiene('medico') ? `?medico=${S.claims.sub}` : ''}`);
  if (!$('#o-lista')) $('#vista').innerHTML = `<div class="grid g2"><div class="tarjeta"><h2>Órdenes en seguimiento (PRC-CicloOrdenResultado)</h2><div id="o-lista"></div></div><div class="tarjeta"><h2>Resultado</h2><div id="o-detalle"><p class="muted">Seleccione una orden.</p></div></div></div>`;
  $('#o-lista').innerHTML = `<table><tr><th>Hora</th><th>Paciente</th><th>Tipo</th><th>Estado</th><th></th></tr>${(r.body || []).map((o) => `<tr><td>${hora(o.creada)}</td><td>${esc(o.paciente)}</td><td>${o.tipo}</td>
    <td>${chipEstado(o.estado)} ${o.critico ? '<span class="chip mal">CRÍTICO</span>' : ''} ${o.escalado ? '<span class="chip mal">ESCALADO</span>' : ''}</td>
    <td class="fila"><button class="mini sec" data-accion="verOrden" data-id="${o.id}">Ver</button>${o.estado === 'RESULTADO_DISPONIBLE' && tiene('medico') ? `<button class="mini" data-accion="revisarOrden" data-id="${o.id}">Revisado</button>` : ''}${o.tipo === 'LAB' && o.estado !== 'REGISTRADA' ? `<button class="mini sec" data-accion="pdfOrden" data-id="${o.id}">PDF</button>` : ''}</td></tr>`).join('')}</table>
    <p class="muted">La orden se acepta con 202 y el resultado llega como evento. Un valor crítico no revisado se escala al jefe de servicio (60 s en la demo; 30 min en producción).</p>`;
};
RENDER.ordenes.refresco = 3000;

RENDER.historia = async () => {
  const c = tiene('medico') ? (await api('GET', `/api/v1/agenda/citas?medicoUsuario=${S.claims.sub}`)).body || [] : [];
  $('#vista').innerHTML = `<div class="grid g2"><div class="tarjeta"><h2>Consultar resumen clínico (ABAC)</h2>
    <label>pacienteId<input id="h-pid" placeholder="UUID del índice maestro" value="${esc(c[0]?.pacienteId || '')}"></label>
    <label>Justificación de acceso de emergencia (opcional)<input id="h-just" placeholder="Solo si no hay relación asistencial: queda auditado y alerta"></label>
    <button data-accion="verHistoria">Consultar</button>
    <h3>Mis pacientes (relación asistencial)</h3>${c.length ? `<table>${c.map((x) => `<tr><td>${x.inicio.replace('T', ' ')}</td><td>${chipEstado(x.estado)}</td><td><button class="mini sec" data-accion="verHistoria" data-id="${x.pacienteId}">Ver historia</button></td></tr>`).join('')}</table>` : '<p class="muted">Sin citas asignadas.</p>'}
    <p class="muted">Pruebe con medico02: sin relación con el paciente recibe 403; con justificación entra, pero queda registrado y se alerta a TI.</p></div>
    <div class="tarjeta"><h2>Resumen consolidado (3 sedes)</h2><div id="h-res"><p class="muted">—</p></div></div></div>`;
};

RENDER.empi = async () => {
  const d = (await api('GET', '/api/v1/paciente-identidad/duplicados')).body || [];
  $('#vista').innerHTML = `<div class="tarjeta"><h2>Candidatos a duplicado en el índice maestro de pacientes</h2>
    ${d.length ? `<table><tr><th>Registro A</th><th>Registro B</th><th>Regla</th><th></th></tr>${d.map((p) => `<tr><td>${esc(p.a.nombres)} ${esc(p.a.apellidos)}<br><small class="muted">doc ${esc(p.a.numeroDocumento)} · ${esc(p.a.origen)}</small></td>
      <td>${esc(p.b.nombres)} ${esc(p.b.apellidos)}<br><small class="muted">doc ${esc(p.b.numeroDocumento)} · ${esc(p.b.origen)}</small></td><td class="muted">${esc(p.regla)}</td>
      <td><button class="mini" data-accion="fusionar" data-dup="${p.a.origen === 'HIS' ? p.b.pacienteId : p.a.pacienteId}" data-sob="${p.a.origen === 'HIS' ? p.a.pacienteId : p.b.pacienteId}">Fusionar en el de HIS</button></td></tr>`).join('')}</table>`
      : '<p class="muted">Sin candidatos. Inicie una atención con el DNI 45871236: al importarse del HIS aparecerá su duplicado del portal (DNI mal digitado).</p>'}
    <p class="muted">El documento se guarda cifrado (AES-256-GCM) y se busca por índice ciego (HMAC); aquí se muestra enmascarado.</p></div>`;
};

RENDER.farmacia = async () => {
  const sedes = ['MORRO_SOLAR', 'CAMINOS_DEL_INCA', 'LOS_OLIVOS'];
  const r = await Promise.all(sedes.map((x) => api('GET', `/api/v1/inventario/stock?sede=${x}`)));
  $('#vista').innerHTML = `<div class="grid g3">${sedes.map((s, i) => `<div class="tarjeta"><h2>${s.replace(/_/g, ' ')}</h2><table><tr><th>Medicamento</th><th>Stock</th><th>Reserv.</th></tr>${(r[i].body || []).map((x) => `<tr><td>${esc(x.descripcion)}</td><td><b>${x.disponible}</b></td><td>${x.reservado}</td></tr>`).join('')}</table></div>`).join('')}</div>
    <p class="muted">El stock se lee de las tablas Access de la Farmacia a través de ADP-Farmacia (ESB). Loratadina tiene poco stock: sirve para probar el 409 SIN_STOCK.</p>`;
};
RENDER.farmacia.refresco = 5000;

RENDER.convenios = async () => {
  const [l, c] = await Promise.all([api('GET', '/api/v1/liquidacion-convenio/liquidaciones'), api('GET', '/api/v1/facturacion/comprobantes')]);
  $('#vista').innerHTML = `<div class="grid g2"><div class="tarjeta"><h2>Liquidaciones a las aseguradoras</h2><table><tr><th>Fecha</th><th>IAFAS</th><th>Total</th><th>IAFAS / copago</th><th>Glosas</th></tr>${(l.body || []).map((x) => `<tr><td>${hora(x.fecha)}</td><td>${esc(x.iafas || 'PARTICULAR')}</td><td>S/ ${x.total}</td><td>S/ ${x.montoIafas} / S/ ${x.copago}</td><td>${x.glosas.length ? `<span class="chip mal">${x.glosas.length} · S/ ${x.montoGlosado}</span>` : '<span class="chip ok">0</span>'}</td></tr>`).join('')}</table>
    <p><button class="peligro" data-accion="glosaDemo">Simular el AS-IS: liquidar sin autorización previa</button></p><p class="muted">Sin autorización, la aseguradora devuelve glosa. En el TO-BE la autorización se obtiene antes de atender.</p></div>
    <div class="tarjeta"><h2>Comprobantes (sistema contable vía ESB)</h2><table><tr><th>Tipo</th><th>Cliente</th><th>Total</th><th>Serie-número</th><th>Estado</th></tr>${(c.body || []).map((x) => `<tr><td>${x.tipo}</td><td>${esc(x.cliente.razonSocial)}</td><td>S/ ${x.total}</td><td>${esc(x.serieNumero || '—')}</td><td>${chipEstado(x.estado)}</td></tr>`).join('')}</table>
    <p class="muted">Idempotente por atención y tipo: reintentar no emite dos comprobantes.</p></div></div>`;
};
RENDER.convenios.refresco = 4000;

RENDER.esb = async () => {
  const admin = alcance('plataforma:admin');
  const [tr, ci, er, as, lis] = await Promise.all([admin ? api('GET', '/plataforma/esb/esb/trazas?ultimos=80') : null, admin ? api('GET', '/plataforma/esb/esb/circuitos') : null,
    admin ? api('GET', '/plataforma/esb/esb/errores') : null, admin ? api('GET', '/plataforma/aseguradoras/admin/estado') : null, api('GET', '/plataforma/lis/estado')]);
  $('#vista').innerHTML = `<div class="grid g3" style="grid-template-columns:1fr 1.6fr 1fr">
    <div class="tarjeta"><h2>LIS (archivos planos)</h2><p>Formato actual: ${chipEstado(lis.body?.formato === 'V1' ? 'V1 (esperado)' : 'V2 (columnas cambiadas)')}</p><p class="muted">En proceso: ${lis.body?.enProceso?.length ?? '—'} · ${lis.body?.segundosPorMuestra} s por muestra</p>
      <div class="fila" style="flex-wrap:wrap">${admin ? `<button class="sec" data-accion="formatoLis" data-f="V1">Formato V1</button><button class="peligro" data-accion="formatoLis" data-f="V2">Incidente: V2</button>` : ''}<button class="sec" data-accion="procesarLis">Validar ya</button></div></div>
    ${admin ? `<div class="tarjeta"><h2>Aseguradoras y circuit breakers</h2><table>${Object.entries(as.body || {}).map(([k, v]) => { const c = (ci.body || []).find((x) => x.nombre === k);
      return `<tr><td><b>${k}</b></td><td>${chipEstado(v)}</td><td>${c ? chipEstado(c.estado) : '<span class="chip">CERRADO</span>'}</td><td class="fila">${['OK', 'CAIDA', 'LENTA'].map((e) => `<button class="mini ${e === 'OK' ? 'sec' : 'peligro'}" data-accion="estadoIafas" data-iafas="${k}" data-estado="${e}">${e}</button>`).join('')}</td></tr>`; }).join('')}</table>
      <p class="muted">Tras 3 fallos el circuito se abre: SVC-Cobertura responde PENDIENTE sin esperar y la admisión sigue.</p></div>
    <div class="tarjeta"><h2>Cola de errores de integración</h2>${(er.body || []).length ? `<table>${er.body.map((e) => `<tr><td>${esc(e.adaptador)}<br><small class="muted">${hora(e.fecha)}</small></td><td><small>${esc(e.motivo)}</small></td><td>${chipEstado(e.estado)}${e.reprocesar && e.estado === 'EN_COLA' ? ` <button class="mini" data-accion="reprocesar" data-id="${e.id}">Reprocesar</button>` : ''}</td></tr>`).join('')}</table>` : '<p class="muted">Vacía.</p>'}</div>` : ''}
    </div>
    ${admin ? `<div class="tarjeta"><h2>Trazas de mediación (patrones de integración)</h2>${(tr.body || []).map((t) => `<div class="traza">${hora(t.hora)} <span class="chip info">${esc(t.cid.slice(0, 8))}</span> <b>[${esc(t.patron)}]</b> ${esc(t.paso)} <span class="muted">${esc(t.detalle)}</span></div>`).join('') || '<p class="muted">Sin tráfico aún.</p>'}</div>` : ''}`;
};
RENDER.esb.refresco = 3000;

RENDER.eventos = async () => {
  const [ev, co, dl] = await Promise.all([api('GET', '/plataforma/broker/eventos?ultimos=40'), api('GET', '/plataforma/broker/colas'), api('GET', '/plataforma/broker/dlq')]);
  $('#vista').innerHTML = `<div class="grid g2"><div class="tarjeta"><h2>Últimos eventos (exchange clinico.eventos)</h2><table><tr><th>Hora</th><th>Evento</th><th>Productor</th><th>Correlación</th></tr>${(ev.body || []).map((e) => `<tr><td>${hora(e.hora)}</td><td><b>${esc(e.tipo)}</b></td><td class="muted">${esc(e.fuente.replace('/servicios/', ''))}</td><td><span class="chip info">${esc((e.correlationId || '').slice(0, 8))}</span></td></tr>`).join('')}</table></div>
    <div><div class="tarjeta"><h2>Colas por suscriptor</h2><table><tr><th>Suscriptor</th><th>Pendientes</th><th>Entregados</th><th>DLQ</th></tr>${(co.body || []).map((c) => `<tr><td>${esc(c.servicio)}</td><td>${c.PENDIENTE}</td><td>${c.ENTREGADO}</td><td>${c.DLQ ? `<span class="chip mal">${c.DLQ}</span>` : 0}</td></tr>`).join('')}</table>
      <p class="muted">Entrega al menos una vez con espera creciente; los consumidores son idempotentes. Los productores usan outbox: si el broker cae, nada se pierde.</p></div>
    <div class="tarjeta"><h2>Mensajes fallidos (DLQ)</h2>${(dl.body || []).map((d) => `<div class="traza">${esc(d.tipo)} → ${esc(d.servicio)} <span class="muted">${esc(d.motivo)}</span> <button class="mini" data-accion="reintentarDlq" data-id="${esc(d.id)}">Reintentar</button></div>`).join('') || '<p class="muted">Vacía.</p>'}</div></div></div>`;
};
RENDER.eventos.refresco = 3000;

RENDER.bam = async () => {
  const r = (await api('GET', '/api/v1/bam/indicadores')).body;
  $('#vista').innerHTML = `<div class="grid g3">${r.indicadores.map((i) => `<div class="tarjeta kpi"><small>${esc(i.nombre)}</small><div class="v">${esc(i.actual)}</div><small>Línea base <span class="b">${esc(i.valor)}</span> · meta ${esc(i.meta)} · n=${i.n}</small></div>`).join('')}</div>
    <div class="tarjeta"><h2>Eventos procesados por tipo</h2><table>${r.eventos.map((e) => `<tr><td>${esc(e.id)}</td><td><b>${e.n}</b></td><td class="muted">último ${hora(e.ultimo)}</td></tr>`).join('')}</table>
    <p class="muted">Los indicadores se calculan con los eventos del proceso (coreografía), sin consultar las bases de los servicios.</p></div>`;
};
RENDER.bam.refresco = 4000;

RENDER.seguridad = async () => {
  const c = S.claims;
  $('#vista').innerHTML = `<div class="grid g2"><div class="tarjeta"><h2>Mi token (JWT RS256 emitido por el IAM)</h2><pre>${esc(JSON.stringify({ ...c, iat: new Date(c.iat * 1000).toLocaleTimeString(), exp: new Date(c.exp * 1000).toLocaleTimeString() }, null, 2))}</pre>
    <p class="muted">Los servicios lo verifican con la clave pública del IAM (JWKS). Entre servicios se usa OAuth 2.0 client credentials y el token del usuario viaja aparte para la autorización por contexto.</p></div>
    <div class="tarjeta"><h2>Pruebas de control de acceso</h2><div class="fila" style="flex-wrap:wrap">
      <button class="sec" data-accion="probar" data-p="sinToken">Sin token → 401</button><button class="sec" data-accion="probar" data-p="alcance">Alcance insuficiente → 403</button>
      <button class="sec" data-accion="probar" data-p="esquema">Mensaje fuera de contrato → 400</button><button class="sec" data-accion="probar" data-p="version">Versión inexistente → 404</button><button class="sec" data-accion="probar" data-p="interno">Ruta interna → 403</button></div>
      <div id="s-prueba" style="margin-top:10px"></div></div></div>
    ${alcance('auditoria:read') ? `<div class="tarjeta"><h2>Bitácora de accesos (solo inserción, encadenada por hash)</h2><div class="fila"><button data-accion="verificarCadena">Verificar integridad</button><button class="peligro" data-accion="alterarBitacora">Simular alteración</button><span id="s-cadena"></span></div>
      <div id="s-bitacora"></div></div>` : ''}`;
  if (alcance('auditoria:read')) {
    const b = (await api('GET', '/api/v1/auditoria/registros?ultimos=25')).body || [];
    $('#s-bitacora').innerHTML = `<table><tr><th>#</th><th>Hora</th><th>Usuario</th><th>Acción</th><th>Recurso</th><th>Hash</th></tr>${b.map((r) => `<tr><td>${r.seq}</td><td>${hora(r.fecha)}</td><td>${esc(r.usuario)} <small class="muted">${esc(r.rol)}</small></td><td>${r.tipo === 'AccesoEmergencia' ? '<span class="chip mal">EMERGENCIA</span> ' : ''}${esc(r.accion)} <small class="muted">${esc(r.servicio)}</small></td><td>${esc(r.recurso)}</td><td><code>${esc(r.hash.slice(0, 12))}…</code></td></tr>`).join('')}</table>`;
  }
};

RENDER.registro = async () => {
  const r = (await api('GET', '/api/v1/registro/servicios')).body || [];
  $('#vista').innerHTML = `<div class="grid g2"><div class="tarjeta"><h2>Catálogo de servicios (SVC-Registro)</h2><table><tr><th>Servicio</th><th>Capa</th><th>Versión</th><th>Responsable / SLA</th><th></th></tr>${r.map((x) => `<tr><td><b>${esc(x.nombre)}</b><br><small class="muted">${esc(x.descripcion)}</small></td><td>${esc(x.capa)}</td><td>${esc(x.version)} ${chipEstado(x.salud)}</td><td><small>${esc(x.responsable)}<br>${esc(x.sla)}</small></td><td><button class="mini sec" data-accion="contrato" data-id="${x.id}">OpenAPI</button></td></tr>`).join('')}</table></div>
    <div class="tarjeta"><h2>Contrato vigente</h2><div id="r-contrato"><p class="muted">Seleccione un servicio. El contrato OpenAPI 3.1 se genera a partir de las rutas, esquemas y alcances que el servicio realmente aplica.</p></div></div></div>`;
};

RENDER.notificaciones = async () => {
  const r = (await api('GET', '/api/v1/notificacion/notificaciones')).body || [];
  $('#vista').innerHTML = `<div class="tarjeta"><table><tr><th>Hora</th><th>Destinatario</th><th>Canal</th><th>Mensaje</th><th>Estado</th></tr>${r.map((n) => `<tr><td>${hora(n.fecha)}</td><td>${esc(n.destinatario)}</td><td>${esc(n.canal)}</td><td>${esc(n.mensaje || n.plantilla)}</td><td>${chipEstado(n.estado)}</td></tr>`).join('')}</table>
    <p class="muted">SVC-Notificacion respeta el consentimiento registrado del paciente antes de cada envío.</p></div>`;
};
RENDER.notificaciones.refresco = 4000;

// ---------------- Arranque ----------------
S.token = sessionStorage.getItem('tk');
if (S.token) { try { const c = jwt(S.token); if (c.exp * 1000 > Date.now()) iniciarApp(); else salir(); } catch { salir(); } } else cargarLogin();
