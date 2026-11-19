// BAM: indicadores del negocio calculados en tiempo real a partir de los eventos del proceso,
// comparados con la línea base medida en el diagnóstico (sección 10.6 del informe).
const { crearServicio } = require('../../lib/servicio');

const s = crearServicio({ id: 'bam', descripcion: 'Monitoreo de la actividad del negocio', consumidores: ['Dirección', 'Convenios', 'Calidad'] });
const A = s.almacen;

const LINEA_BASE = {
  ordenAResultado: { valor: '26,4 h', meta: '< 6 h' }, coberturaPrevia: { valor: '41 %', meta: '> 95 %' }, tasaGlosa: { valor: '11,3 %', meta: '< 4 %' },
  dobleDigitacion: { valor: '18 %', meta: '0 %' }, recetasRedigitadas: { valor: '100 %', meta: '< 5 %' }, citasDuplicadas: { valor: '3,7 %', meta: '< 0,5 %' },
};

s.suscribir('*', (d, ev) => {
  const tipo = ev.type.replace('pe.estarbien.', '');
  const c = A.obtener('conteos', tipo) || { id: tipo, n: 0 };
  A.guardar('conteos', { ...c, n: c.n + 1, ultimo: ev.time });
  if (tipo === 'OrdenRegistrada' && d.tipo === 'LAB') A.guardar('ordenes', { id: d.ordenId, registrada: ev.time });
  if (tipo === 'ResultadoValidado') {
    const o = A.obtener('ordenes', d.ordenId);
    A.guardar('ordenes', { id: d.ordenId, ...(o || {}), resultado: ev.time, fueraDelSistema: !o });
  }
  if (tipo === 'PacienteAdmitido' && d.modalidad === 'CONVENIO') A.guardar('admisiones', { id: d.atencionId, conAutorizacion: !!d.autorizacion });
  if (tipo === 'LiquidacionRegistrada' && d.modalidad === 'CONVENIO') A.guardar('liquidaciones', { id: d.atencionId, liquidado: d.montoLiquidado, glosado: d.montoGlosado });
  if (tipo === 'RecetaDispensada') A.guardar('dispensaciones', { id: d.recetaId, conRecetaElectronica: true });
});

const pct = (a, b) => (b ? +(100 * a / b).toFixed(1) : null);
s.ruta('GET', '/indicadores', { alcances: ['bam:read'], resumen: 'Indicadores BAM frente a la línea base' }, async () => {
  const ordenes = A.listar('ordenes');
  const completas = ordenes.filter((o) => o.registrada && o.resultado);
  const segProm = completas.length ? completas.reduce((n, o) => n + (Date.parse(o.resultado) - Date.parse(o.registrada)) / 1000, 0) / completas.length : null;
  const adm = A.listar('admisiones'); const liq = A.listar('liquidaciones');
  const liquidado = liq.reduce((n, l) => n + l.liquidado, 0), glosado = liq.reduce((n, l) => n + l.glosado, 0);
  const disp = A.listar('dispensaciones');
  const dup = await s.llamar('registro', 'GET', '/servicios').catch(() => null); // presencia de la plataforma
  return {
    indicadores: [
      { id: 'ordenAResultado', nombre: 'Tiempo de orden a resultado', actual: segProm === null ? 'sin datos' : segProm < 3600 ? `${Math.round(segProm)} s (prototipo acelerado)` : `${(segProm / 3600).toFixed(1)} h`, n: completas.length, ...LINEA_BASE.ordenAResultado },
      { id: 'coberturaPrevia', nombre: 'Atenciones con cobertura verificada antes de atender', actual: adm.length ? `${pct(adm.filter((a) => a.conAutorizacion).length, adm.length)} %` : 'sin datos', n: adm.length, ...LINEA_BASE.coberturaPrevia },
      { id: 'tasaGlosa', nombre: 'Tasa de glosa (monto glosado / liquidado)', actual: liq.length ? `${pct(glosado, liquidado + glosado)} %` : 'sin datos', n: liq.length, ...LINEA_BASE.tasaGlosa },
      { id: 'dobleDigitacion', nombre: 'Resultados de órdenes digitadas fuera del sistema', actual: ordenes.length ? `${pct(ordenes.filter((o) => o.fueraDelSistema).length, ordenes.length)} %` : 'sin datos', n: ordenes.length, ...LINEA_BASE.dobleDigitacion },
      { id: 'recetasRedigitadas', nombre: 'Dispensaciones sin receta electrónica', actual: disp.length ? `${pct(disp.filter((x) => !x.conRecetaElectronica).length, disp.length)} %` : 'sin datos', n: disp.length, ...LINEA_BASE.recetasRedigitadas },
    ],
    eventos: A.listar('conteos').sort((a, b) => b.n - a.n),
    serviciosActivos: dup?.ok ? dup.body.filter((x) => x.salud === 'UP').length : null,
  };
});

module.exports = s;
