/**
 * facturasOrden.ts — Facturas timbradas en CONTPAQi guardadas en su orden
 * (sql/facturas_xml_orden.sql).
 *
 * El admin primario sube el XML timbrado (y el PDF) a la orden; el vendedor de la orden
 * los descarga para mandárselos al cliente. Archivos en el bucket privado `facturas`,
 * ruta <uuid>/<uuid>.xml|pdf.
 */
import { supabase } from "./supabase";
import { leerCfdiXml, type CfdiXml, type TipoXml } from "./cfdiXml";

const BUCKET = "facturas";

export interface FacturaDeOrden {
  id: string;
  tipo_comprobante: TipoXml;
  serie: string | null;
  folio: number | null;
  fecha: string;
  estado: "vigente" | "cancelado" | "en_proceso" | "borrador";
  estado_detalle: string | null;
  uuid: string | null;
  receptor_rfc: string | null;
  receptor_nombre: string | null;
  metodo_pago: string | null;
  forma_pago: string | null;
  moneda: string;
  total: number;
  saldo: number;
  fecha_pago: string | null;
  xml_path: string | null;
  pdf_path: string | null;
  origen: "erp" | "contpaqi";
  subido_at: string | null;
}

/** Facturas, notas de crédito y complementos de pago de una orden. */
export async function facturasDeOrden(ordenId: string): Promise<FacturaDeOrden[]> {
  const { data, error } = await supabase.rpc("facturas_de_orden", { p_orden: ordenId });
  if (error) throw error;
  return ((data ?? []) as any[]).map((f) => ({ ...f, total: Number(f.total), saldo: Number(f.saldo) }));
}

/** CFDI ya registrado con ese folio fiscal (para avisar si se mueve de orden). */
export async function cfdiPorUuid(uuid: string) {
  const { data } = await supabase
    .from("cfdis")
    .select("id,orden_id,origen,estado,xml_path,pdf_path,ordenes(folio)")
    .eq("uuid", uuid)
    .maybeSingle();
  return data as unknown as
    | { id: string; orden_id: string | null; origen: string; estado: string; xml_path: string | null; pdf_path: string | null; ordenes: { folio: string } | null }
    | null;
}

/** RFC del emisor configurado (el XML debe ser de esta empresa). */
export async function rfcEmisor(): Promise<string | null> {
  const { data } = await supabase.from("empresa_fiscal").select("rfc").maybeSingle();
  return (data as { rfc: string } | null)?.rfc ?? null;
}

export async function leerArchivoXml(archivo: File): Promise<CfdiXml> {
  if (archivo.size > 5 * 1024 * 1024) throw new Error("El XML pesa más de 5 MB.");
  return leerCfdiXml(await archivo.text());
}

const ruta = (uuid: string, ext: "xml" | "pdf") => `${uuid}/${uuid}.${ext}`;

async function subir(path: string, archivo: File, tipo: string) {
  const { error } = await supabase.storage.from(BUCKET).upload(path, archivo, { contentType: tipo, upsert: true });
  if (error) throw new Error(`No se pudo subir el archivo: ${error.message}`);
}

/**
 * Sube el XML (y el PDF, si se da) y registra el CFDI ligado a la orden.
 * Si el registro falla y el CFDI no existía, borra los archivos recién subidos.
 */
export async function registrarFacturaXml(opciones: {
  cfdi: CfdiXml;
  xml: File;
  pdf?: File | null;
  ordenId: string | null;
  existia: boolean;
}): Promise<{ id: string; nuevo: boolean; orden_id: string | null; orden_anterior: string | null }> {
  const { cfdi, xml, pdf, ordenId, existia } = opciones;
  if (pdf && pdf.size > 5 * 1024 * 1024) throw new Error("El PDF pesa más de 5 MB.");
  const xmlPath = ruta(cfdi.uuid, "xml");
  const pdfPath = pdf ? ruta(cfdi.uuid, "pdf") : null;
  await subir(xmlPath, xml, "text/xml");
  if (pdf && pdfPath) await subir(pdfPath, pdf, "application/pdf");

  const { data, error } = await supabase.rpc("registrar_cfdi_xml", {
    p_orden: ordenId,
    p_datos: { ...cfdi, xml_path: xmlPath, pdf_path: pdfPath },
  });
  if (error) {
    if (!existia) await supabase.storage.from(BUCKET).remove([xmlPath, ...(pdfPath ? [pdfPath] : [])]);
    throw error;
  }
  return data as any;
}

/** Agrega (o reemplaza) el PDF de un CFDI ya registrado. */
export async function adjuntarPdf(cfdiId: string, uuid: string, pdf: File) {
  if (pdf.size > 5 * 1024 * 1024) throw new Error("El PDF pesa más de 5 MB.");
  const path = ruta(uuid, "pdf");
  await subir(path, pdf, "application/pdf");
  const { error } = await supabase.rpc("adjuntar_pdf_cfdi", { p_id: cfdiId, p_pdf_path: path });
  if (error) throw error;
}

/** Quita el CFDI de la orden (sigue en la lista de Facturación). */
export async function quitarDeOrden(cfdiId: string) {
  const { error } = await supabase.rpc("quitar_cfdi_de_orden", { p_id: cfdiId });
  if (error) throw error;
}

/** Nombre con que se descarga: "Factura A-2117 RFC.pdf". */
export function nombreArchivo(
  f: { tipo_comprobante: TipoXml; serie: string | null; folio: number | null; receptor_rfc: string | null; uuid: string | null },
  ext: "xml" | "pdf"
) {
  const tipo = { I: "Factura", E: "Nota de credito", T: "Traslado", P: "Complemento de pago" }[f.tipo_comprobante];
  const folio = f.folio != null ? `${f.serie ?? ""}${f.serie ? "-" : ""}${f.folio}` : (f.uuid ?? "").slice(0, 8);
  return `${tipo} ${folio}${f.receptor_rfc ? ` ${f.receptor_rfc}` : ""}.${ext}`;
}

/** Descarga un archivo del bucket con el nombre indicado. */
export async function descargarArchivoFactura(path: string, nombre: string) {
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, 300, { download: nombre });
  if (error || !data) throw error ?? new Error("No se pudo generar el enlace");
  const a = document.createElement("a");
  a.href = data.signedUrl;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** Abre el PDF en una pestaña nueva (para verlo o imprimirlo). */
export async function verPdfFactura(path: string) {
  // La pestaña se abre antes de pedir el enlace para que el navegador no la bloquee.
  const ventana = window.open("", "_blank");
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, 300);
  if (error || !data) {
    ventana?.close();
    throw error ?? new Error("No se pudo abrir el PDF");
  }
  if (ventana) ventana.location.href = data.signedUrl;
  else window.location.href = data.signedUrl;
}
