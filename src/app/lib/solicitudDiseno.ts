/**
 * solicitudDiseno.ts — Solicitud de diseño por producto (sql/diseno_organizacion.sql).
 *
 * El vendedor anota qué pidió el cliente, cómo viene su logo (vector, alta o baja
 * resolución), los colores y sube lo que mandó (logo, fotos, muestras) a
 * disenos/<orden>/<detalle>/ref-<archivo>. Marca lo que todavía falta; mientras falte
 * algo, el producto aparece en Diseño como «Esperando archivos del cliente». Si Diseño
 * pide algo nuevo, el vendedor recibe aviso; cuando ya no falta nada, Diseño recibe aviso.
 */
import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase";
import { faltaMigracion } from "./logosCliente";

export type Faltante = "logo" | "colores" | "textos" | "ubicacion" | "referencia" | "tallas";
export const FALTANTES: Record<Faltante, string> = {
  logo: "Logo en vectores o alta resolución",
  colores: "Colores definidos (Pantone / muestra)",
  textos: "Textos, nombres o números",
  ubicacion: "Ubicación y tamaño",
  referencia: "Foto o muestra de referencia",
  tallas: "Tallas confirmadas",
};

export type CalidadLogo = "vector" | "alta" | "baja" | "sin_logo" | "biblioteca";
export const CALIDADES: Record<CalidadLogo, { texto: string; ayuda: string }> = {
  vector: { texto: "Vectorial (.ai, .cdr, .eps, .svg, .pdf)", ayuda: "Se usa directo." },
  alta: { texto: "Imagen en alta resolución", ayuda: "Puede requerir ajustes." },
  baja: { texto: "Imagen de baja resolución / foto", ayuda: "Hay que vectorizarlo (cargo de desarrollo)." },
  sin_logo: { texto: "No tiene logo (diseño desde cero)", ayuda: "Diseño propone desde cero." },
  biblioteca: { texto: "Ya está en la biblioteca", ayuda: "Pedido repetido: se usa el guardado." },
};

export interface SolicitudDiseno {
  detalleId: string;
  ordenId: string;
  descripcion: string;
  calidadLogo: CalidadLogo | null;
  colores: string;
  faltantes: Faltante[];
  esperandoDesde: string | null;
  updatedAt: string | null;
}

export interface ReferenciaDiseno {
  id: string;
  detalleId: string;
  ruta: string;
  nombre: string;
  tamano: number | null;
  createdAt: string;
}

export const EXTENSIONES_REFERENCIA = [
  "png", "jpg", "jpeg", "webp", "gif", "heic", "pdf", "ai", "cdr", "eps", "svg", "psd", "zip", "dst", "pes", "emb",
];
export const TAMANO_MAX_REFERENCIA = 50 * 1024 * 1024;

const extension = (nombre: string) => (nombre.split(".").pop() || "").toLowerCase().replace(/[^a-z0-9]/g, "");
const esImagen = (ruta: string) => ["png", "jpg", "jpeg", "webp", "gif"].includes(extension(ruta));
export { esImagen as esImagenReferencia };

const desdeFila = (r: any): SolicitudDiseno => ({
  detalleId: r.orden_detalle_id,
  ordenId: r.orden_id,
  descripcion: r.descripcion ?? "",
  calidadLogo: r.calidad_logo ?? null,
  colores: r.colores ?? "",
  faltantes: r.faltantes ?? [],
  esperandoDesde: r.esperando_desde ?? null,
  updatedAt: r.updated_at ?? null,
});

/** Solicitudes de una orden (o de todas las visibles), por producto. */
export function useSolicitudesDiseno(ordenId?: string, activo = true) {
  const [porDetalle, setPorDetalle] = useState<Map<string, SolicitudDiseno>>(new Map());
  const [disponible, setDisponible] = useState(true);

  const recargar = useCallback(async () => {
    let q = supabase.from("solicitudes_diseno").select("orden_detalle_id,orden_id,descripcion,calidad_logo,colores,faltantes,esperando_desde,updated_at");
    if (ordenId) q = q.eq("orden_id", ordenId);
    const { data, error } = await q;
    if (error) {
      if (faltaMigracion(error)) setDisponible(false);
      return;
    }
    setDisponible(true);
    setPorDetalle(new Map(((data as any[]) ?? []).map((r) => [r.orden_detalle_id, desdeFila(r)])));
  }, [ordenId]);

  useEffect(() => {
    if (activo) void recargar();
  }, [activo, recargar]);

  return { porDetalle, disponible, recargar };
}

export async function cargarReferencias(detalleId: string): Promise<ReferenciaDiseno[]> {
  const { data, error } = await supabase
    .from("referencias_diseno")
    .select("id,orden_detalle_id,archivo_path,nombre,tamano,created_at")
    .eq("orden_detalle_id", detalleId)
    .order("created_at");
  if (error) throw error;
  return ((data as any[]) ?? []).map((r) => ({
    id: r.id,
    detalleId: r.orden_detalle_id,
    ruta: r.archivo_path,
    nombre: r.nombre,
    tamano: r.tamano,
    createdAt: r.created_at,
  }));
}

/** Número de archivos de referencia por producto (para las tarjetas). */
export async function contarReferencias(ordenId?: string): Promise<Map<string, number>> {
  let q = supabase.from("referencias_diseno").select("orden_detalle_id");
  if (ordenId) q = q.eq("orden_id", ordenId);
  const { data, error } = await q;
  if (error) return new Map();
  const m = new Map<string, number>();
  for (const r of (data as any[]) ?? []) m.set(r.orden_detalle_id, (m.get(r.orden_detalle_id) ?? 0) + 1);
  return m;
}

export async function guardarSolicitud(s: Pick<SolicitudDiseno, "detalleId" | "descripcion" | "calidadLogo" | "colores" | "faltantes">) {
  const { error } = await supabase.rpc("guardar_solicitud_diseno", {
    p_detalle: s.detalleId,
    p_descripcion: s.descripcion.trim() || null,
    p_calidad: s.calidadLogo,
    p_colores: s.colores.trim() || null,
    p_faltantes: s.faltantes,
  });
  if (error) throw error;
}

export function validarReferencia(f: File): string | null {
  if (f.size > TAMANO_MAX_REFERENCIA) return "El archivo pasa de 50 MB.";
  if (!EXTENSIONES_REFERENCIA.includes(extension(f.name))) return `Formato no válido (${f.name}).`;
  return null;
}

export async function subirReferencia(ordenId: string, detalleId: string, archivo: File) {
  const err = validarReferencia(archivo);
  if (err) throw new Error(err);
  const ruta = `${ordenId}/${detalleId}/ref-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${extension(archivo.name)}`;
  const subida = await supabase.storage
    .from("disenos")
    .upload(ruta, archivo, { contentType: archivo.type || "application/octet-stream", upsert: false });
  if (subida.error) throw subida.error;
  const { error } = await supabase.rpc("registrar_referencia_diseno", {
    p_detalle: detalleId,
    p_archivo: ruta,
    p_nombre: archivo.name,
    p_tamano: archivo.size,
  });
  if (error) {
    await supabase.storage.from("disenos").remove([ruta]);
    throw error;
  }
}

export async function borrarReferencia(r: ReferenciaDiseno) {
  const { data, error } = await supabase.rpc("borrar_referencia_diseno", { p_id: r.id });
  if (error) throw error;
  await supabase.storage.from("disenos").remove([String(data ?? r.ruta)]);
}

export async function enlaceReferencia(r: ReferenciaDiseno, descarga = false) {
  const { data, error } = await supabase.storage
    .from("disenos")
    .createSignedUrl(r.ruta, 3600, descarga ? { download: r.nombre } : undefined);
  if (error || !data) throw error ?? new Error("No se pudo generar el enlace");
  return data.signedUrl;
}
