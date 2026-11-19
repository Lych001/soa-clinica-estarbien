// SVC-Notificacion: envía avisos por correo, SMS o WhatsApp según el consentimiento registrado del paciente.
// Sin lógica de negocio. En el prototipo los envíos quedan en una bandeja visible en la consola.
const { crearServicio } = require('../../lib/servicio');

const s = crearServicio({ id: 'notificacion', descripcion: 'Avisos multicanal respetando el consentimiento', consumidores: ['PRC-ReservaCita', 'PRC-CicloOrdenResultado', 'ESB'] });
const A = s.almacen;

async function enviar({ destinatario, pacienteId, plantilla, datos, canalPreferido }) {
  let canal = canalPreferido || 'INTERNO';
  if (pacienteId) {
    const r = await s.llamar('paciente-identidad', 'GET', `/pacientes/${pacienteId}/consentimientos`).catch(() => null);
    const c = r?.ok ? r.body : null;
    if (c && !c.notificaciones) return A.guardar('envios', { destinatario, plantilla, canal: '—', estado: 'NO_ENVIADO_SIN_CONSENTIMIENTO', fecha: new Date().toISOString() });
    canal = c?.canal || 'CORREO';
  }
  const textos = {
    CITA_RESERVADA: `Su cita de ${datos?.especialidad} quedó reservada para el ${datos?.inicio?.replace('T', ' ').slice(0, 16)} en ${datos?.sede}. Copago: S/ ${datos?.copago ?? 0}.`,
    RESULTADO_DISPONIBLE: `Hay un resultado nuevo de ${datos?.paciente} (orden ${String(datos?.ordenId).slice(0, 8)}).${datos?.critico ? ' VALOR CRÍTICO: revisar de inmediato.' : ''}`,
    RESULTADO_CRITICO_ESCALADO: `ESCALAMIENTO: resultado crítico de ${datos?.paciente} sin revisar por el médico tratante.`,
    ALERTA_INTEGRACION: `Alerta de integración en ${datos?.adaptador}: ${datos?.motivo}`,
  };
  return A.guardar('envios', { destinatario, plantilla, canal, mensaje: textos[plantilla] || plantilla, estado: 'ENVIADO', fecha: new Date().toISOString() });
}

s.ruta('POST', '/notificaciones', { alcances: ['notificaciones:send'], resumen: 'Envía una notificación',
  esquema: { type: 'object', required: ['destinatario', 'plantilla'] } }, async (ctx) => ({ status: 202, body: await enviar(ctx.body) }));

s.ruta('GET', '/notificaciones', { resumen: 'Bandeja de envíos (demo)' }, (ctx) =>
  A.listar('envios', (e) => !ctx.query.destinatario || e.destinatario === ctx.query.destinatario).sort((a, b) => b.fecha.localeCompare(a.fecha)).slice(0, 60));

// Reacciones a eventos (coreografía)
s.suscribir('CitaReservada', (d) => enviar({ destinatario: d.paciente.nombre, pacienteId: d.pacienteId, plantilla: 'CITA_RESERVADA', datos: d }));
s.suscribir('AlertaIntegracion', (d) => enviar({ destinatario: 'Mesa de ayuda TI', canalPreferido: 'CORREO', plantilla: 'ALERTA_INTEGRACION', datos: d }));

module.exports = s;
