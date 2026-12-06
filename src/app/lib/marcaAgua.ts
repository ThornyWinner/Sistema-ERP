/**
 * marcaAgua.ts — Copia del boceto con marca de agua para el cliente
 * (sql/diseno_marca_agua_vivo.sql).
 *
 * Al mandar un boceto (imagen) al cliente se genera, en el navegador, una copia JPG con
 * «BOCETO · <empresa> · no válido para producción» repetido en diagonal y una franja
 * inferior con el folio. Se guarda junto al original como
 * <orden>/<detalle>/cliente-<id de la propuesta>.jpg y se reutiliza en los siguientes
 * envíos. Los PDF no se marcan: se mandan tal cual.
 */
import { supabase } from "./supabase";
import { NOMBRE_EMPRESA } from "./documentoVenta";
import { esPdf, type PropuestaDiseno } from "./disenos";

/** Lado mayor de la copia: suficiente para revisar a detalle sin servir el archivo completo. */
const LADO_MAX = 1800;

export const rutaVistaCliente = (p: Pick<PropuestaDiseno, "id" | "archivoPath">) =>
  p.archivoPath.replace(/[^/]+$/, "") + `cliente-${p.id}.jpg`;

/** Dibuja la marca de agua sobre la imagen y devuelve el JPG. */
export async function imagenConMarca(original: Blob, folio: string, version: number): Promise<Blob> {
  const bitmap = await createImageBitmap(original);
  const escala = Math.min(1, LADO_MAX / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * escala));
  const h = Math.max(1, Math.round(bitmap.height * escala));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("El navegador no permite generar la marca de agua");

  // Fondo blanco: los PNG transparentes saldrían negros en JPG.
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();

  // Texto repetido en diagonal, claro con contorno oscuro para verse en cualquier fondo.
  const base = Math.max(14, Math.round(Math.min(w, h) / 18));
  const texto = `BOCETO · ${NOMBRE_EMPRESA.toUpperCase()} · NO VÁLIDO PARA PRODUCCIÓN`;
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.rotate(-Math.PI / 6);
  ctx.font = `600 ${base}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineWidth = Math.max(1, base / 14);
  const diag = Math.hypot(w, h);
  const ancho = ctx.measureText(texto).width + base * 3;
  const paso = base * 4;
  for (let y = -diag / 2, fila = 0; y <= diag / 2; y += paso, fila++) {
    const desfase = fila % 2 ? ancho / 2 : 0;
    for (let x = -diag / 2 - desfase; x <= diag / 2 + ancho; x += ancho) {
      ctx.strokeStyle = "rgba(0,0,0,0.22)";
      ctx.strokeText(texto, x, y);
      ctx.fillStyle = "rgba(255,255,255,0.38)";
      ctx.fillText(texto, x, y);
    }
  }
  ctx.restore();

  // Franja inferior con el folio y la versión.
  const franja = Math.round(base * 1.6);
  ctx.fillStyle = "rgba(17,17,17,0.72)";
  ctx.fillRect(0, h - franja, w, franja);
  ctx.fillStyle = "#ffffff";
  ctx.font = `500 ${Math.round(base * 0.62)}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(`Boceto para aprobación · Orden ${folio} · Versión ${version} · ${NOMBRE_EMPRESA}`, w / 2, h - franja / 2, w - 16);

  return await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("No se pudo generar la imagen"))), "image/jpeg", 0.86)
  );
}

/**
 * Ruta del archivo que se le manda al cliente: la copia con marca de agua (la crea si
 * aún no existe) o el PDF original.
 */
export async function rutaParaCliente(p: PropuestaDiseno, folio: string): Promise<string> {
  if (esPdf(p)) return p.archivoPath;
  const ruta = rutaVistaCliente(p);
  const bucket = supabase.storage.from("disenos");

  // ¿Ya existe? (se generó en un envío anterior)
  const { data: existe } = await bucket.createSignedUrl(ruta, 60);
  if (existe?.signedUrl) return ruta;

  const { data: original, error: errDescarga } = await bucket.download(p.archivoPath);
  if (errDescarga || !original) throw errDescarga ?? new Error("No se pudo leer el boceto");
  const marcada = await imagenConMarca(original, folio, p.version);
  const { error } = await bucket.upload(ruta, marcada, { contentType: "image/jpeg", upsert: false });
  // Si otra persona la acaba de generar, se usa esa.
  if (error && !/exists|duplicate/i.test(error.message)) throw error;
  return ruta;
}
