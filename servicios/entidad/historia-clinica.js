// SVC-HistoriaClinica: resumen clínico consolidado de las tres sedes (RF06). No llama a otros servicios de
// entidad para armarlo: se alimenta de eventos y mantiene su propia vista (autonomía).
// Acceso con autorización por contexto (ABAC): el médico solo ve pacientes con atención activa o reciente;
// el paciente solo su propia historia; el acceso de emergencia exige justificación y genera alerta.
const { crearServicio } = require('../../lib/servicio');

const s = crearServicio({ id: 'historia-clinica', descripcion: 'Resumen clínico consolidado (FHIR Bundle)', consumidores: ['Médico', 'Portal del paciente'] });
const A = s.almacen;

function episodio(pacienteId, tipo, datos, fecha) {
  const h = A.obtener('historias', pacienteId) || { id: pacienteId, episodios: [] };
  h.episodios.push({ tipo, fecha: fecha || new Date().toISOString(), ...datos });
  A.guardar('historias', h);
}
s.suscribir('OrdenRegistrada', (d) => A.guardar('mapaOrdenes', { id: d.ordenId, pacienteId: d.pacienteId, sede: d.sede }));
s.suscribir('ResultadoValidado', (d) => {
  const m = A.obtener('mapaOrdenes', d.ordenId); if (!m) throw new Error('orden aún no conocida'); // el broker reintenta
  episodio(m.pacienteId, 'RESULTADO_LAB', { ordenId: d.ordenId, sede: m.sede, critico: d.critico,
    resumen: d.observaciones.map((o) => `${o.code.coding[0].display}: ${o.valueQuantity.value} ${o.valueQuantity.unit} (${o.interpretacion})`) }, d.validadoEn);
});
s.suscribir('InformeImagenPublicado', (d) => {
  const m = A.obtener('mapaOrdenes', d.ordenId); if (!m) throw new Error('orden aún no conocida');
  episodio(m.pacienteId, 'INFORME_IMAGEN', { ordenId: d.ordenId, sede: m.sede, resumen: [`${d.estudio}: ${d.conclusion}`] });
});
s.suscribir('RecetaEmitida', (d) => episodio(d.pacienteId, 'RECETA', { recetaId: d.recetaId, sede: d.sede, resumen: d.items.map((i) => `${i.descripcion} x${i.cantidad} — ${i.indicacion || ''}`) }));
s.suscribir('AtencionCerrada', (d) => episodio(d.pacienteId, 'CONSULTA', { atencionId: d.atencionId, sede: d.sede, medico: d.medico, resumen: [`${d.especialidad}: ${d.diagnostico || 'sin diagnóstico registrado'}`] }));

s.ruta('GET', '/resumenes/:pacienteId', { alcances: [], roles: ['medico', 'paciente'], resumen: 'Resumen clínico con ABAC (RF06)', rf: 'RF06' }, async (ctx) => {
  const u = ctx.usuario || s.problema(403, 'SOLO_USUARIOS', 'Requiere un usuario final');
  const pid = ctx.params.pacienteId;
  const scopes = (u.scope || '').split(' ');
  if (u.roles.includes('paciente')) {
    const p = await s.llamar('paciente-identidad', 'GET', `/pacientes/${pid}`);
    if (!scopes.includes('historia:read-propia') || p.body?.numeroDocumento !== u.pacienteDoc) s.problema(403, 'NO_ES_SU_HISTORIA', 'Un paciente solo puede ver su propia historia');
  } else if (u.roles.includes('medico')) {
    const rel = await s.llamar('agenda', 'GET', `/relaciones?pacienteId=${pid}&medicoUsuario=${u.sub}`);
    if (!rel.body.relacion) {
      const just = ctx.headers['x-acceso-emergencia'];
      if (!just || just.length < 15) s.problema(403, 'SIN_RELACION_ASISTENCIAL', 'El médico no tiene atención activa o reciente con este paciente',
        'Para un acceso de emergencia envíe la cabecera X-Acceso-Emergencia con una justificación de al menos 15 caracteres');
      s.publicar('AccesoEmergencia', { servicio: s.id, accion: 'leer-emergencia', recurso: 'Bundle', paciente: pid, usuario: u.sub, rol: 'medico', justificacion: just });
      s.publicar('AlertaIntegracion', { adaptador: 'SVC-HistoriaClinica', motivo: `Acceso de emergencia de ${u.sub} a la historia ${pid.slice(0, 8)}: "${just}"` });
    }
  }
  s.auditar('leer', 'Bundle', { paciente: pid });
  const h = A.obtener('historias', pid) || { episodios: [] };
  return { resourceType: 'Bundle', pacienteId: pid, sedes: [...new Set(h.episodios.map((e) => e.sede).filter(Boolean))], episodios: h.episodios.sort((a, b) => b.fecha.localeCompare(a.fecha)) };
});

module.exports = s;
