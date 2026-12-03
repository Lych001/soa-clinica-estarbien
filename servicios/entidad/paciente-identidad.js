// SVC-PacienteIdentidad: índice maestro de pacientes (EMPI). Un pacienteId por persona.
// El número de documento se guarda cifrado (AES-256-GCM) y se busca por índice ciego (HMAC).
// Si el paciente no existe aquí, se consulta al HIS a través del ESB y se importa (patrón estrangulador).
const { crearServicio } = require('../../lib/servicio');
const { cifrar, descifrar, indiceCiego } = require('../../lib/secretos');

const s = crearServicio({ id: 'paciente-identidad', responsable: 'Arquitecto de integración', sla: 'p95 < 200 ms; 99,5 %',
  descripcion: 'Índice maestro de pacientes (FHIR Patient)', consumidores: ['PRC-ReservaCita', 'PRC-AdmisionPaciente', 'SVC-Cobertura', 'SVC-Notificacion', 'SVC-HistoriaClinica'] });
const A = s.almacen;

const norm = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z ]/g, '').replace(/\s+/g, ' ').trim();
const publico = (p, ver = true) => p && ({ pacienteId: p.id, resourceType: 'Patient', tipoDocumento: p.tipoDocumento,
  numeroDocumento: ver ? descifrar(p.documentoCifrado) : '****' + descifrar(p.documentoCifrado).slice(-4),
  nombres: p.nombres, apellidos: p.apellidos, fechaNacimiento: p.fechaNacimiento, sexo: p.sexo, telefono: p.telefono, correo: p.correo,
  origen: p.origen, estado: p.estado, fusionadoEn: p.fusionadoEn, identificadoresLegados: p.identificadoresLegados });

function crear(datos, origen) {
  return A.guardar('pacientes', { id: A.id(), tipoDocumento: datos.tipoDocumento || 'DNI', documentoCifrado: cifrar(datos.numeroDocumento),
    indice: indiceCiego(datos.numeroDocumento), nombres: datos.nombres, apellidos: datos.apellidos, fechaNacimiento: datos.fechaNacimiento,
    sexo: datos.sexo, telefono: datos.telefono || null, correo: datos.correo || null, identificadoresLegados: datos.identificadoresLegados || {},
    consentimientos: { notificaciones: true, canal: datos.telefono ? 'WHATSAPP' : 'CORREO', fecha: new Date().toISOString() }, origen, estado: 'ACTIVO' });
}

// Semilla: un duplicado real del portal de citas (DNI mal digitado), como los que hoy existen
if (!A.contar('pacientes')) {
  crear({ numeroDocumento: '45871263', nombres: 'Paciente Demo', apellidos: 'Prueba Uno', fechaNacimiento: '1988-03-12', sexo: 'female', telefono: '000000001' }, 'PORTAL_CITAS');
  crear({ numeroDocumento: '40112233', nombres: 'Paciente Demo', apellidos: 'Prueba Dos', fechaNacimiento: '1975-07-05', sexo: 'male', correo: 'paciente2@ejemplo.test', identificadoresLegados: { hisNroHc: 'HC-001455' } }, 'HIS');
}

s.ruta('GET', '/pacientes', { alcances: ['pacientes:read'], resumen: 'Busca por documento en el índice maestro (RF01)', rf: 'RF01' }, async (ctx) => {
  const doc = String(ctx.query.documento || '');
  if (!/^[0-9]{8}$/.test(doc)) s.problema(400, 'DOCUMENTO_INVALIDO', 'El documento debe tener 8 dígitos');
  let p = A.listar('pacientes', (x) => x.indice === indiceCiego(doc) && x.estado === 'ACTIVO')[0];
  let origen = 'EMPI';
  if (!p) {
    const r = await s.llamar('esb', 'GET', `/esb/his/v1/pacientes?documento=${doc}`);
    if (r.status === 404) s.problema(404, 'PACIENTE_NO_EXISTE', 'No existe en el índice maestro ni en el HIS', 'Registre al paciente');
    if (!r.ok) s.problema(502, 'HIS_NO_DISPONIBLE', 'No se pudo consultar el HIS', JSON.stringify(r.body));
    p = crear(r.body, 'HIS'); origen = 'IMPORTADO_DEL_HIS';
  }
  s.auditar('leer', 'Patient', { paciente: p.id });
  const posibles = A.listar('pacientes', (x) => x.id !== p.id && x.estado === 'ACTIVO' && x.fechaNacimiento === p.fechaNacimiento && norm(x.apellidos) === norm(p.apellidos));
  return { ...publico(p), resolucion: origen, posiblesDuplicados: posibles.length };
});
s.ruta('GET', '/pacientes/:id', { alcances: ['pacientes:read'], resumen: 'Obtiene un paciente' }, (ctx) => {
  let p = A.obtener('pacientes', ctx.params.id) || s.problema(404, 'PACIENTE_NO_EXISTE', 'Paciente no encontrado');
  if (p.estado === 'FUSIONADO') p = A.obtener('pacientes', p.fusionadoEn);
  s.auditar('leer', 'Patient', { paciente: p.id });
  return publico(p);
});
s.ruta('GET', '/pacientes/:id/consentimientos', { alcances: ['pacientes:read'], resumen: 'Consentimiento de notificaciones' }, (ctx) =>
  (A.obtener('pacientes', ctx.params.id) || s.problema(404, 'PACIENTE_NO_EXISTE', 'No existe')).consentimientos);
s.ruta('POST', '/pacientes', { alcances: ['pacientes:write'], resumen: 'Registra un paciente nuevo', rf: 'RF01',
  esquema: { type: 'object', required: ['numeroDocumento', 'nombres', 'apellidos', 'fechaNacimiento'], properties: {
    numeroDocumento: { type: 'string', pattern: '^[0-9]{8}$' }, fechaNacimiento: { type: 'string', pattern: '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' } } } }, (ctx) => {
  const existe = A.listar('pacientes', (x) => x.indice === indiceCiego(ctx.body.numeroDocumento))[0];
  if (existe) s.problema(409, 'PACIENTE_YA_EXISTE', 'Ya existe un paciente con ese documento', existe.id);
  const p = crear(ctx.body, 'ADMISION');
  return { status: 201, body: publico(p) };
});
s.ruta('GET', '/duplicados', { alcances: ['pacientes:read'], resumen: 'Candidatos a duplicado (mismos apellidos y fecha de nacimiento)' }, () => {
  const activos = A.listar('pacientes', (x) => x.estado === 'ACTIVO'); const pares = [];
  for (let i = 0; i < activos.length; i++) for (let j = i + 1; j < activos.length; j++) {
    const a = activos[i], b = activos[j];
    if (a.fechaNacimiento === b.fechaNacimiento && norm(a.apellidos) === norm(b.apellidos)) pares.push({ a: publico(a, false), b: publico(b, false), regla: 'apellidos + fecha de nacimiento' });
  }
  return pares;
});
s.ruta('POST', '/pacientes/:id/fusion', { alcances: ['pacientes:write'], resumen: 'Fusiona un duplicado en el registro sobreviviente',
  esquema: { type: 'object', required: ['sobrevivienteId'] } }, (ctx) => {
  const dup = A.obtener('pacientes', ctx.params.id), sob = A.obtener('pacientes', ctx.body.sobrevivienteId);
  if (!dup || !sob || dup.id === sob.id) s.problema(422, 'FUSION_INVALIDA', 'Pacientes inválidos para fusionar');
  A.actualizar('pacientes', dup.id, { estado: 'FUSIONADO', fusionadoEn: sob.id });
  A.actualizar('pacientes', sob.id, { identificadoresLegados: { ...dup.identificadoresLegados, ...sob.identificadoresLegados, otrosDocumentos: [descifrar(dup.documentoCifrado)] } });
  s.publicar('PacientesFusionados', { duplicadoId: dup.id, sobrevivienteId: sob.id }, sob.id);
  s.auditar('fusionar', 'Patient', { paciente: sob.id });
  return { fusionado: dup.id, en: sob.id };
});

module.exports = s;
