// PRC-CicloOrdenResultado: emite la orden (202 Accepted) y sigue su ciclo por eventos (Figura 7 del informe).
// Un resultado crítico sin revisar se escala al jefe de servicio cuando vence el plazo.
const { crearServicio } = require('../../lib/servicio');
const { TIEMPOS } = require('../../lib/config');

const s = crearServicio({ id: 'ciclo-orden-resultado', descripcion: 'Proceso de larga duración orden → resultado', consumidores: ['Médico', 'Motor BPM'] });
const A = s.almacen;
const exigir = (r, t) => { if (!r.ok) s.problema(r.status, r.body?.codigo || 'ERROR', r.body?.title || t, r.body?.detail); return r.body; };

s.ruta('POST', '/ordenes', { alcances: ['ordenes:write'], resumen: 'Emite una orden de laboratorio o imágenes (RF04, RF05)', rf: 'RF04',
  esquema: { type: 'object', required: ['pacienteId', 'tipo', 'examenes'] } }, async (ctx) => {
  const b = ctx.body;
  const p = exigir(await s.llamar('paciente-identidad', 'GET', `/pacientes/${b.pacienteId}`), 'Paciente inexistente');
  const o = exigir(await s.llamar('orden-clinica', 'POST', '/ordenes', { body: { ...b, medico: ctx.usuario?.sub || b.medico,
    paciente: { documento: p.numeroDocumento, nombres: p.nombres, apellidos: p.apellidos } } }), 'No se pudo registrar la orden');
  A.guardar('seguimiento', { id: o.id, atencionId: b.atencionId, pacienteId: b.pacienteId, paciente: `${p.nombres} ${p.apellidos}`,
    medico: o.medico, tipo: o.tipo, estado: 'REGISTRADA', creada: o.fecha });
  return { status: 202, body: { ordenId: o.id, estado: o.estado, mensaje: 'Orden aceptada: el resultado llegará como evento ResultadoValidado' } };
});

async function resultadoDisponible(ordenId, critico, tipo) {
  const seg = A.obtener('seguimiento', ordenId);
  if (!seg) throw new Error('orden aún no registrada en el seguimiento'); // el broker reintenta
  await s.llamar('orden-clinica', 'POST', `/ordenes/${ordenId}/estado`, { body: { estado: 'RESULTADO_DISPONIBLE' } });
  A.actualizar('seguimiento', ordenId, { estado: 'RESULTADO_DISPONIBLE', critico, resultadoEn: new Date().toISOString() });
  await s.llamar('notificacion', 'POST', '/notificaciones', { body: { destinatario: seg.medico, plantilla: 'RESULTADO_DISPONIBLE', canalPreferido: 'BANDEJA_MEDICO', datos: { ordenId, paciente: seg.paciente, critico, tipo } } });
  if (critico) setTimeout(async () => {
    const actual = A.obtener('seguimiento', ordenId);
    if (actual.estado === 'RESULTADO_DISPONIBLE') {
      A.actualizar('seguimiento', ordenId, { escalado: true });
      await s.llamar('notificacion', 'POST', '/notificaciones', { body: { destinatario: 'Jefe de servicio de medicina', plantilla: 'RESULTADO_CRITICO_ESCALADO', canalPreferido: 'SMS', datos: { ordenId, paciente: actual.paciente } } });
      s.log(`escalamiento: resultado crítico de la orden ${ordenId.slice(0, 8)} sin revisar`);
    }
  }, TIEMPOS.escalamientoCriticoSeg * 1000);
}
s.suscribir('ResultadoValidado', (d) => resultadoDisponible(d.ordenId, d.critico, 'LAB'));
s.suscribir('InformeImagenPublicado', (d) => resultadoDisponible(d.ordenId, false, 'IMG'));

s.ruta('POST', '/ordenes/:id/revision', { alcances: ['ordenes:write'], roles: ['medico'], resumen: 'El médico revisa el resultado' }, async (ctx) => {
  exigir(await s.llamar('orden-clinica', 'POST', `/ordenes/${ctx.params.id}/estado`, { body: { estado: 'REVISADA' } }), 'No se pudo marcar como revisada');
  return A.actualizar('seguimiento', ctx.params.id, { estado: 'REVISADA', revisadaEn: new Date().toISOString() });
});
s.ruta('GET', '/ordenes', { alcances: ['ordenes:read'], resumen: 'Bandeja de órdenes en seguimiento' }, (ctx) =>
  A.listar('seguimiento', (x) => (!ctx.query.medico || x.medico === ctx.query.medico) && (!ctx.query.atencionId || x.atencionId === ctx.query.atencionId)).sort((a, b) => b.creada.localeCompare(a.creada)).slice(0, 40));
s.ruta('GET', '/ordenes/:id', { alcances: ['ordenes:read'], resumen: 'Orden con sus resultados' }, async (ctx) => {
  const seg = A.obtener('seguimiento', ctx.params.id) || s.problema(404, 'ORDEN', 'Orden no seguida por este proceso');
  const ruta = seg.tipo === 'LAB' ? ['resultado', `/resultados?ordenId=${seg.id}`] : ['estudio-imagen', `/informes?ordenId=${seg.id}`];
  const r = await s.llamar(ruta[0], 'GET', ruta[1]);
  return { ...seg, resultados: r.ok ? r.body : [] };
});

module.exports = s;
