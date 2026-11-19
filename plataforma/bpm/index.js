// Motor BPM (cumple el rol de Flowable): ejecuta procesos/atencion-ambulatoria.bpmn con bpmn-engine.
// El modelo BPMN es lo que corre: las tareas de servicio invocan servicios de tarea, las de usuario aparecen
// en la bandeja del rol y el evento intermedio espera ResultadoValidado. El estado se guarda en cada espera.
const fs = require('fs'); const path = require('path');
const { EventEmitter } = require('events');
const { Engine } = require('bpmn-engine');
const { crearServicio } = require('../../lib/servicio');
const { contexto } = require('../../lib/cliente');
const { RAIZ } = require('../../lib/config');
const CAT = require('../../semillas/catalogos.json');

const s = crearServicio({ id: 'bpm', descripcion: 'Motor de procesos BPMN 2.0: PRC-AtencionAmbulatoria', consumidores: ['Admisión', 'Médico', 'Farmacia', 'Portal'] });
const A = s.almacen;
const XML = fs.readFileSync(path.join(RAIZ, 'procesos', 'atencion-ambulatoria.bpmn'), 'utf8');
const NOMBRES = Object.fromEntries([...XML.matchAll(/<(\w+) id="(\w+)" name="([^"]+)"/g)].map((m) => [m[2], { tipo: m[1], nombre: m[3] }]));
const ROL_TAREA = { ut_particular: 'admision', ut_checkin: 'admision', ut_consulta: 'medico', ut_dispensar: 'farmacia' };
const ejecuciones = {}; // instanciaId -> execution en memoria

const inst = (id) => A.obtener('instancias', id);
const registrar = (id, entrada) => { const i = inst(id); i.historial.push({ ...entrada, en: new Date().toISOString() }); A.guardar('instancias', i); };
const exigir = (r, t) => { if (!r.ok) { const e = new Error(`${t}: ${r.body?.title || r.status} ${r.body?.detail || ''}`); e.status = r.status; throw e; } return r.body; };

// ---- Implementación de las tareas de servicio ----
function servicio(nombre, fn) {
  return (ctxEjec, cb) => {
    const env = ctxEjec.environment; const id = env.variables.instanciaId; const i = inst(id);
    contexto.run({ correlationId: i.correlationId }, async () => {
      for (let intento = 1; intento <= 3; intento++) {
        try {
          const salida = await fn(i.datos, env.output, i);
          if (salida) { const x = inst(id); Object.assign(x.datos, salida); A.guardar('instancias', x); }
          registrar(id, { elemento: nombre, nombre: NOMBRES[nombre]?.nombre, evento: 'servicio completado' });
          return cb(null, salida || {});
        } catch (e) {
          if (intento === 3 || (e.status && e.status < 500)) {
            registrar(id, { elemento: nombre, evento: 'error', detalle: e.message });
            const x = inst(id); x.estado = 'ERROR'; x.error = e.message; A.guardar('instancias', x);
            return; // la instancia queda detenida en ERROR para revisión (no se pierde)
          }
          await new Promise((ok) => setTimeout(ok, 1500 * intento));
        }
      }
    });
  };
}

const SERVICIOS = {
  prevalidar: servicio('st_prevalidar', async (d, out) => {
    const r = exigir(await s.llamar('reserva-cita', 'POST', '/prevalidaciones', { body: { documento: d.documento, iafas: d.iafas || undefined } }), 'Prevalidación');
    out.vigente = r.vigente; out.noVigente = !r.vigente;
    return { pacienteId: r.paciente.pacienteId, paciente: `${r.paciente.nombres} ${r.paciente.apellidos}`, hisNroHc: r.paciente.identificadoresLegados?.hisNroHc || null, cobertura: r.cobertura, vigente: r.vigente };
  }),
  reservar: servicio('st_reservar', async (d) => {
    const r = exigir(await s.llamar('reserva-cita', 'POST', '/reservas', { headers: { 'idempotency-key': `bpm-${d.instanciaId}` },
      body: { documento: d.documento, medicoId: d.medicoId, inicio: d.inicio, version: d.version, iafas: d.iafas || null, aceptaParticular: !!d.aceptaParticular } }), 'Reserva');
    return { citaId: r.cita.id, modalidad: r.modalidad, copago: r.copago, medicoUsuario: r.cita.medicoUsuario, especialidad: r.cita.especialidad, sede: r.cita.sede };
  }),
  admitir: servicio('st_admitir', async (d) => {
    const r = exigir(await s.llamar('admision-paciente', 'POST', '/admisiones', { body: { citaId: d.citaId } }), 'Admisión');
    return { autorizacion: r.autorizacion, turno: r.turno, porcentajeCobertura: r.porcentajeCobertura, coberturaEstado: r.coberturaEstado };
  }),
  ordenes: servicio('st_ordenes', async (d, out) => {
    const ordenes = [];
    if (d.consulta.laboratorio?.length) ordenes.push(exigir(await s.llamar('ciclo-orden-resultado', 'POST', '/ordenes', { body: { atencionId: d.citaId, pacienteId: d.pacienteId, tipo: 'LAB', examenes: d.consulta.laboratorio, prioridad: d.consulta.prioridad || 'RUTINA', sede: d.sede, medico: d.medicoUsuario } }), 'Orden LAB'));
    if (d.consulta.imagen) ordenes.push(exigir(await s.llamar('ciclo-orden-resultado', 'POST', '/ordenes', { body: { atencionId: d.citaId, pacienteId: d.pacienteId, tipo: 'IMG', examenes: [d.consulta.imagen], sede: d.sede, medico: d.medicoUsuario } }), 'Orden IMG'));
    out.hayLaboratorio = !!d.consulta.laboratorio?.length;
    return { ordenLab: d.consulta.laboratorio?.length ? ordenes[0].ordenId : null, ordenImg: d.consulta.imagen ? ordenes.at(-1).ordenId : null };
  }),
  receta: servicio('st_receta', async (d) => {
    const r = exigir(await s.llamar('dispensacion-receta', 'POST', '/recetas', { body: { pacienteId: d.pacienteId, atencionId: d.citaId, sede: d.sede, medico: d.medicoUsuario, items: d.consulta.receta } }), 'Receta');
    return { recetaId: r.id };
  }),
  dispensar: servicio('st_dispensar', async (d) => {
    const r = exigir(await s.llamar('dispensacion-receta', 'POST', '/dispensaciones', { body: { recetaId: d.recetaId } }), 'Dispensación');
    return { montoFarmacia: r.monto };
  }),
  liquidar: servicio('st_liquidar', async (d) => {
    const P = CAT.prestaciones.codigos;
    const prestaciones = [{ tipo: 'CONSULTA', monto: P.CONSULTA.precio }, ...(d.consulta.laboratorio || []).map(() => ({ tipo: 'LABORATORIO', monto: P.LABORATORIO.precio })),
      ...(d.consulta.imagen ? [{ tipo: 'IMAGENES', monto: P.IMAGENES.precio }] : []), ...(d.montoFarmacia ? [{ tipo: 'FARMACIA', monto: d.montoFarmacia }] : [])];
    const r = exigir(await s.llamar('liquidacion-convenio', 'POST', '/liquidaciones', { body: { atencionId: d.citaId, modalidad: d.modalidad, iafas: d.iafas,
      autorizacion: d.autorizacion, porcentajeCobertura: d.porcentajeCobertura, documentoPaciente: d.documento, nombrePaciente: d.paciente, prestaciones } }), 'Liquidación');
    return { liquidacion: { total: r.total, montoIafas: r.montoIafas, copago: r.copago, glosas: r.glosas.length } };
  }),
  cerrar: servicio('st_cerrar', async (d, out, i) => {
    await s.llamar('agenda', 'POST', `/citas/${d.citaId}/estado`, { body: { estado: 'ATENDIDA' } });
    s.publicar('AtencionCerrada', { atencionId: d.citaId, pacienteId: d.pacienteId, hisNroHc: d.hisNroHc, sede: d.sede, especialidad: d.especialidad, medico: d.medicoUsuario,
      diagnostico: d.consulta?.diagnostico, modalidad: d.modalidad, duracionSeg: Math.round((Date.now() - Date.parse(i.creada)) / 1000) }, d.citaId);
    return { cerrada: new Date().toISOString() };
  }),
};

// ---- Ciclo de vida de las instancias ----
function oyente(id) {
  const l = new EventEmitter();
  l.on('activity.start', (api) => { if (NOMBRES[api.id] && !api.id.startsWith('gw_merge')) registrar(id, { elemento: api.id, nombre: NOMBRES[api.id].nombre, evento: 'inicio' }); });
  l.on('wait', async (api) => {
    (ejecuciones[id] ||= {}).env = api.environment;
    if (ROL_TAREA[api.id]) {
      const tid = `${id}:${api.id}`;
      const i = inst(id);
      if (!A.obtener('tareas', tid) || A.obtener('tareas', tid).estado !== 'PENDIENTE') {
        A.guardar('tareas', { id: tid, instanciaId: id, elemento: api.id, nombre: NOMBRES[api.id].nombre, rol: ROL_TAREA[api.id],
          asignado: api.id === 'ut_consulta' ? i.datos.medicoUsuario : null, estado: 'PENDIENTE', creada: new Date().toISOString(),
          contexto: { paciente: i.datos.paciente, documento: i.datos.documento, citaId: i.datos.citaId, pacienteId: i.datos.pacienteId, cobertura: i.datos.cobertura?.estado || null,
            iafas: i.datos.iafas, turno: i.datos.turno, especialidad: i.datos.especialidad, sede: i.datos.sede, recetaId: i.datos.recetaId, modalidad: i.datos.modalidad } });
      }
    }
    if (api.id === 'ice_resultado') {
      registrar(id, { elemento: api.id, nombre: 'Esperando evento ResultadoValidado', evento: 'espera' });
      const i = inst(id);
      if (i.resultadoRecibido) setImmediate(() => senal(id, 'ice_resultado', {}));
    }
    await guardarEstado(id);
  });
  return l;
}
async function guardarEstado(id) {
  const e = ejecuciones[id]; if (!e?.motor) return;
  const estado = await e.motor.getState();
  const i = inst(id); i.estadoMotor = estado; A.guardar('instancias', i);
}
function alTerminar(id, motor) {
  motor.once('end', () => {
    const i = inst(id);
    const cancelada = i.historial.some((h) => h.elemento === 'fin_cancelada');
    i.estado = cancelada ? 'CANCELADA' : 'COMPLETADA'; i.terminada = new Date().toISOString(); delete i.estadoMotor;
    A.guardar('instancias', i); delete ejecuciones[id];
    s.log(`instancia ${id.slice(0, 8)} ${i.estado}`);
  });
}
function senal(id, elemento, salida = {}) {
  const e = ejecuciones[id]?.ejecucion ? ejecuciones[id] : s.problema(409, 'INSTANCIA_NO_ACTIVA', 'La instancia no está en ejecución');
  const p = e.ejecucion.getPostponed().find((x) => x.id === elemento) || s.problema(409, 'NO_ESPERA', `La instancia no espera ${elemento}`);
  p.signal(salida);
}

s.ruta('POST', '/procesos/atencion-ambulatoria/instancias', { roles: ['admision', 'paciente', 'admin'], resumen: 'Inicia una atención ambulatoria (RF11)', rf: 'RF11',
  esquema: { type: 'object', required: ['documento', 'medicoId', 'inicio', 'version'], properties: { documento: { type: 'string', pattern: '^[0-9]{8}$' } } } }, async (ctx) => {
  if (ctx.usuario?.roles.includes('paciente') && ctx.usuario.pacienteDoc !== ctx.body.documento) s.problema(403, 'OTRO_PACIENTE', 'Solo puede iniciar su propia atención');
  const id = A.id();
  A.guardar('instancias', { id, proceso: 'PRC-AtencionAmbulatoria', estado: 'ACTIVA', correlationId: ctx.correlationId, creada: new Date().toISOString(),
    iniciadaPor: ctx.usuario?.sub, datos: { ...ctx.body, instanciaId: id }, historial: [] });
  const motor = new Engine({ name: `atencion-${id}`, source: XML });
  alTerminar(id, motor);
  const ejecucion = await motor.execute({ listener: oyente(id), variables: { instanciaId: id }, services: SERVICIOS });
  ejecuciones[id] = { ...(ejecuciones[id] || {}), motor, ejecucion };
  return { status: 202, body: { instanciaId: id, correlationId: ctx.correlationId } };
});

s.ruta('GET', '/instancias', { alcances: ['tareas:read'], resumen: 'Instancias del proceso' }, () =>
  A.listar('instancias').sort((a, b) => b.creada.localeCompare(a.creada)).slice(0, 30)
    .map(({ estadoMotor, historial, ...i }) => ({ ...i, pasos: historial.length, ultimo: historial.at(-1) })));
s.ruta('GET', '/instancias/:id', { alcances: ['tareas:read'] }, (ctx) => {
  const { estadoMotor, ...i } = inst(ctx.params.id) || s.problema(404, 'NO_EXISTE', 'Instancia inexistente');
  return { ...i, tareas: A.listar('tareas', (t) => t.instanciaId === i.id), esperando: ejecuciones[i.id]?.ejecucion.getPostponed().map((p) => p.id) || [] };
});
s.ruta('GET', '/tareas', { alcances: ['tareas:read'], resumen: 'Bandeja de tareas del usuario' }, (ctx) => {
  const u = ctx.usuario || {};
  return A.listar('tareas', (t) => t.estado === (ctx.query.estado || 'PENDIENTE') && (u.roles?.includes('admin') || (u.roles?.includes(t.rol) && (!t.asignado || t.asignado === u.sub))))
    .sort((a, b) => a.creada.localeCompare(b.creada));
});
s.ruta('POST', '/tareas/:id/completar', { alcances: ['tareas:write'], resumen: 'Completa una tarea de usuario' }, (ctx) => {
  const t = A.obtener('tareas', ctx.params.id) || s.problema(404, 'TAREA', 'Tarea inexistente');
  const u = ctx.usuario || s.problema(403, 'SOLO_USUARIOS', 'Requiere usuario');
  if (t.estado !== 'PENDIENTE') s.problema(409, 'TAREA_CERRADA', 'La tarea ya fue completada');
  if (!u.roles.includes(t.rol) && !u.roles.includes('admin')) s.problema(403, 'ROL', `Esta tarea es del rol ${t.rol}`);
  if (t.asignado && t.asignado !== u.sub) s.problema(403, 'NO_ASIGNADA', `La tarea está asignada a ${t.asignado}`);
  const i = inst(t.instanciaId); const d = ctx.body || {};
  const out = ejecuciones[t.instanciaId]?.env?.output || {};
  if (t.elemento === 'ut_particular') { i.datos.aceptaParticular = !!d.acepta; out.aceptaParticular = !!d.acepta; }
  if (t.elemento === 'ut_consulta') {
    const c = { diagnostico: d.diagnostico || null, laboratorio: d.laboratorio || [], imagen: d.imagen || null, prioridad: d.prioridad || 'RUTINA', receta: d.receta || [] };
    i.datos.consulta = c;
    out.hayOrdenes = !!(c.laboratorio.length || c.imagen); out.hayReceta = c.receta.length > 0;
  }
  A.guardar('instancias', i);
  A.actualizar('tareas', t.id, { estado: 'COMPLETADA', completadaPor: u.sub, completada: new Date().toISOString(), datos: d });
  registrar(t.instanciaId, { elemento: t.elemento, nombre: t.nombre, evento: `completada por ${u.sub}` });
  contexto.run({ correlationId: i.correlationId }, () => senal(t.instanciaId, t.elemento, d));
  return { completada: true };
});
s.ruta('GET', '/definicion', { publico: true, resumen: 'Modelo BPMN 2.0 en ejecución' }, () => ({ status: 200, body: XML, headers: { 'content-type': 'application/xml' } }));

// Correlación del evento intermedio: el resultado de laboratorio de la orden de esta atención
s.suscribir('ResultadoValidado', (d) => {
  const i = A.listar('instancias', (x) => x.estado === 'ACTIVA' && x.datos.ordenLab === d.ordenId)[0];
  if (!i) return;
  const x = inst(i.id); x.resultadoRecibido = true; A.guardar('instancias', x);
  if (ejecuciones[i.id]?.ejecucion.getPostponed().some((p) => p.id === 'ice_resultado')) { registrar(i.id, { elemento: 'ice_resultado', evento: 'evento correlacionado por ordenId' }); senal(i.id, 'ice_resultado', d); }
});

// Recuperación tras un reinicio: las instancias activas continúan donde quedaron
setTimeout(async () => {
  for (const i of A.listar('instancias', (x) => x.estado === 'ACTIVA' && x.estadoMotor)) {
    try {
      const motor = new Engine({ services: SERVICIOS }).recover(i.estadoMotor);
      alTerminar(i.id, motor);
      const ejecucion = await motor.resume({ listener: oyente(i.id) });
      ejecuciones[i.id] = { ...(ejecuciones[i.id] || {}), motor, ejecucion };
      s.log(`instancia ${i.id.slice(0, 8)} recuperada`);
    } catch (e) { s.log('no se pudo recuperar', i.id, e.message); }
  }
}, 1500);

module.exports = s;
