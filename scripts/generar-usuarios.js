// Genera semillas/usuarios.json (contraseñas con hash + sal y secretos TOTP). Contraseña de demo: Estarbien2026
const crypto = require('crypto'); const fs = require('fs'); const path = require('path');
const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const sec = () => Array.from(crypto.randomBytes(20)).map((b) => A[b % 32]).join('');
const base = [
  ['paciente01', 'María Quispe Rojas', 'paciente', 'MORRO_SOLAR', false, '45871236'],
  ['admision01', 'Rosa Huamán (Admisión)', 'admision', 'MORRO_SOLAR', false],
  ['medico01', 'Dr. Carlos Paredes (Medicina interna)', 'medico', 'MORRO_SOLAR', true],
  ['medico02', 'Dra. Lucía Vega (Dermatología)', 'medico', 'LOS_OLIVOS', true],
  ['tecnologo01', 'Jorge Salas (Laboratorio)', 'tecnologo', 'MORRO_SOLAR', false],
  ['farmacia01', 'Ana Torres (Farmacia)', 'farmacia', 'MORRO_SOLAR', false],
  ['convenios01', 'Pedro Ríos (Convenios)', 'convenios', 'MORRO_SOLAR', true],
  ['admin01', 'Administrador de TI', 'admin', 'MORRO_SOLAR', true],
];
const usuarios = base.map(([usuario, nombre, rol, sede, mfa, documento]) => {
  const sal = crypto.randomBytes(8).toString('hex');
  return { usuario, nombre, rol, sede, mfa, documento, sal, hash: crypto.createHash('sha256').update(`${sal}:Estarbien2026`).digest('hex'), totp: mfa ? sec() : undefined };
});
fs.writeFileSync(path.join(__dirname, '..', 'semillas', 'usuarios.json'), JSON.stringify(usuarios, null, 2));
console.log('usuarios.json generado');
