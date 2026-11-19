// SVC-Documento: genera PDF a partir de una plantilla y datos (sin lógica de negocio) y entrega enlaces
// temporales firmados (expiran en 15 minutos).
const crypto = require('crypto');
const fs = require('fs'); const path = require('path');
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');
const { crearServicio } = require('../../lib/servicio');
const { boveda } = require('../../lib/secretos');

const s = crearServicio({ id: 'documento', descripcion: 'Generación de PDF y enlaces temporales', consumidores: ['SVC-Resultado', 'SVC-Receta', 'SVC-Facturacion'] });
const DIR = path.join(s.almacen.dir, 'pdf'); fs.mkdirSync(DIR, { recursive: true });
const firma = (id, exp) => crypto.createHmac('sha256', boveda().indiceCiego).update(`${id}.${exp}`).digest('base64url');

const TITULOS = { RESULTADO: 'Informe de resultados de laboratorio', RECETA: 'Receta médica electrónica', COMPROBANTE: 'Representación impresa del comprobante', INFORME_IMAGEN: 'Informe de imágenes' };

s.ruta('POST', '/documentos', { alcances: ['documentos:write'], resumen: 'Genera un PDF',
  esquema: { type: 'object', required: ['plantilla', 'datos'], properties: { plantilla: { enum: Object.keys(TITULOS) } } } }, async (ctx) => {
  const { plantilla, datos } = ctx.body;
  const pdf = await PDFDocument.create();
  const pag = pdf.addPage([595, 842]);
  const f = await pdf.embedFont(StandardFonts.Helvetica), fb = await pdf.embedFont(StandardFonts.HelveticaBold);
  const limpio = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\x20-\x7E]/g, '');
  let y = 790;
  pag.drawRectangle({ x: 0, y: 805, width: 595, height: 37, color: rgb(0.12, 0.17, 0.27) });
  pag.drawText('CLINICA ESTAR BIEN', { x: 40, y: 818, size: 14, font: fb, color: rgb(1, 1, 1) });
  pag.drawText(limpio(TITULOS[plantilla]), { x: 40, y: y - 10, size: 16, font: fb }); y -= 40;
  for (const [k, v] of Object.entries(datos.cabecera || {})) { pag.drawText(limpio(`${k}: ${v}`), { x: 40, y, size: 10, font: f }); y -= 15; }
  y -= 10;
  for (const fila of datos.filas || []) {
    pag.drawText(limpio(fila.join('   |   ')).slice(0, 110), { x: 40, y, size: 9.5, font: f }); y -= 14;
    if (y < 60) break;
  }
  pag.drawText(limpio(`Documento generado por SVC-Documento - ${new Date().toISOString()}`), { x: 40, y: 30, size: 7, font: f, color: rgb(0.4, 0.4, 0.4) });
  const id = crypto.randomUUID();
  fs.writeFileSync(path.join(DIR, `${id}.pdf`), await pdf.save());
  const exp = Date.now() + 15 * 60000;
  return { status: 201, body: { documentoId: id, url: `/api/v1/documento/documentos/${id}?exp=${exp}&firma=${firma(id, exp)}`, expira: new Date(exp).toISOString() } };
});

s.ruta('GET', '/documentos/:id', { publico: true, resumen: 'Descarga con enlace temporal firmado' }, (ctx) => {
  const { exp, firma: fq } = ctx.query;
  if (!exp || Number(exp) < Date.now() || fq !== firma(ctx.params.id, exp)) s.problema(403, 'ENLACE_INVALIDO', 'Enlace vencido o alterado');
  const ruta = path.join(DIR, `${ctx.params.id.replace(/[^a-f0-9-]/g, '')}.pdf`);
  if (!fs.existsSync(ruta)) s.problema(404, 'NO_EXISTE', 'Documento no encontrado');
  return { status: 200, body: fs.readFileSync(ruta), headers: { 'content-type': 'application/pdf' } };
});

module.exports = s;
