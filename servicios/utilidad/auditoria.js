// SVC-Auditoria: bitácora de accesos a datos clínicos. Solo inserción; cada registro incluye el hash del anterior,
// de modo que cualquier alteración posterior se detecta al verificar la cadena (Ley N.° 29733).
const crypto = require('crypto');
const fs = require('fs');
const { crearServicio } = require('../../lib/servicio');

const s = crearServicio({ id: 'auditoria', responsable: 'Oficial de datos personales', sla: 'ingesta asíncrona; retención 10 años', descripcion: 'Bitácora inmutable encadenada por hash' });
const A = s.almacen;
const hashDe = (r) => crypto.createHash('sha256').update(JSON.stringify({ ...r, hash: undefined })).digest('hex');

let ultimo = A.leerAnexos('bitacora').at(-1)?.hash || '0'.repeat(64);
let secuencia = A.leerAnexos('bitacora').length;

s.suscribir(['AccesoRegistrado', 'AccesoEmergencia'], (d, ev) => {
  const r = { seq: ++secuencia, fecha: ev.time, tipo: ev.type.replace('pe.estarbien.', ''), usuario: d.usuario, rol: d.rol,
    servicio: d.servicio, accion: d.accion, recurso: d.recurso, paciente: d.paciente || null, justificacion: d.justificacion || null,
    correlationId: ev.correlationid, hashAnterior: ultimo };
  r.hash = hashDe(r);
  A.anexar('bitacora', r);
  ultimo = r.hash;
});

s.ruta('GET', '/registros', { alcances: ['auditoria:read'], resumen: 'Consulta la bitácora' }, (ctx) =>
  A.leerAnexos('bitacora').filter((r) => (!ctx.query.paciente || r.paciente === ctx.query.paciente) && (!ctx.query.usuario || r.usuario === ctx.query.usuario))
    .slice(-Number(ctx.query.ultimos || 100)).reverse());

s.ruta('GET', '/verificacion', { alcances: ['auditoria:read'], resumen: 'Verifica la integridad de la cadena de hashes' }, () => {
  let anterior = '0'.repeat(64);
  const regs = A.leerAnexos('bitacora');
  for (const r of regs) {
    if (r.hashAnterior !== anterior || hashDe(r) !== r.hash) return { integra: false, registros: regs.length, rotoEn: r.seq, mensaje: `La cadena se rompe en el registro ${r.seq}: fue alterado o eliminado uno anterior` };
    anterior = r.hash;
  }
  return { integra: true, registros: regs.length, ultimoHash: anterior };
});

// SOLO DEMOSTRACIÓN: altera un registro en disco para mostrar que la verificación lo detecta
s.ruta('POST', '/demo/alterar', { alcances: ['plataforma:admin'], resumen: 'Simula una alteración maliciosa (demo)' }, () => {
  if (process.env.SOA_DEMO === 'no') s.problema(404, 'MODO_PRODUCCION', 'Endpoint de demostración deshabilitado');
  const ruta = A.rutaAnexos('bitacora');
  const lineas = fs.readFileSync(ruta, 'utf8').trim().split('\n');
  if (lineas.length < 2) s.problema(422, 'POCOS', 'Se necesitan al menos 2 registros');
  const i = Math.floor(lineas.length / 2); const r = JSON.parse(lineas[i]); r.usuario = 'usuario-borrado'; lineas[i] = JSON.stringify(r);
  fs.writeFileSync(ruta, lineas.join('\n') + '\n');
  return { alterado: r.seq };
});

module.exports = s;
