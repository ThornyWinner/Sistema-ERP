/**
 * plantillas.ts — Biblioteca de plantillas de prenda (sql/diseno_rondas_bordado_plantillas.sql).
 *
 * Plantillas oficiales (CDR, AI, PDF, DXF…) por tipo de prenda y tallas, en el bucket
 * privado `plantillas_prenda` (plantillas/<id>-<aleatorio>.<ext>). Para cambiar el
 * archivo se sube una versión nueva: la anterior queda archivada (consultable).
 */
import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase";
import { faltaMigracion } from "./logosCliente";

export interface PlantillaPrenda {
  id: string;
  nombre: string;
  tipoPrenda: string;
  tallas: string | null;
  formato: string;
  ruta: string;
  nombreArchivo: string;
  tamano: number | null;
  notas: string | null;
  version: number;
  anteriorId: string | null;
  activa: boolean;
  subidoPor: string | null;
  createdAt: string;
}

export const EXTENSIONES_PLANTILLA = ["cdr", "ai", "pdf", "eps", "svg", "dxf", "plt", "psd", "png", "jpg", "jpeg", "zip", "rar"];
export const TAMANO_MAX_PLANTILLA = 50 * 1024 * 1024;

export const PROGRAMA_FORMATO: Record<string, string> = {
  cdr: "CorelDRAW",
  ai: "Illustrator",
  eps: "EPS",
  pdf: "PDF",
  svg: "SVG",
  dxf: "Trazo DXF",
  plt: "Trazo PLT",
  psd: "Photoshop",
  zip: "ZIP",
  rar: "RAR",
};

const extension = (nombre: string) => (nombre.split(".").pop() || "").toLowerCase().replace(/[^a-z0-9]/g, "");
const BUCKET = "plantillas_prenda";

const desdeFila = (r: any): PlantillaPrenda => ({
  id: r.id,
  nombre: r.nombre,
  tipoPrenda: r.tipo_prenda,
  tallas: r.tallas,
  formato: r.formato,
  ruta: r.archivo_path,
  nombreArchivo: r.nombre_archivo,
  tamano: r.tamano,
  notas: r.notas,
  version: r.version,
  anteriorId: r.anterior_id,
  activa: r.activa,
  subidoPor: r.usuarios?.nombre ?? null,
  createdAt: r.created_at,
});

/** Todas las plantillas visibles (vigentes y archivadas), más nuevas primero. */
export function usePlantillas(activo = true) {
  const [plantillas, setPlantillas] = useState<PlantillaPrenda[]>([]);
  const [disponible, setDisponible] = useState(true);
  const [cargando, setCargando] = useState(true);

  const recargar = useCallback(async () => {
    const { data, error } = await supabase
      .from("plantillas_prenda")
      .select("id,nombre,tipo_prenda,tallas,formato,archivo_path,nombre_archivo,tamano,notas,version,anterior_id,activa,created_at,usuarios:subido_por(nombre)")
      .order("created_at", { ascending: false });
    setCargando(false);
    if (error) {
      if (faltaMigracion(error)) setDisponible(false);
      return;
    }
    setDisponible(true);
    setPlantillas(((data as any[]) ?? []).map(desdeFila));
  }, []);

  useEffect(() => {
    if (activo) void recargar();
  }, [activo, recargar]);

  return { plantillas, vigentes: plantillas.filter((p) => p.activa), disponible, cargando, recargar };
}

export function validarPlantilla(f: File): string | null {
  if (f.size > TAMANO_MAX_PLANTILLA) return `${f.name} pasa de 50 MB: comprímelo en .zip.`;
  if (!EXTENSIONES_PLANTILLA.includes(extension(f.name))) return `Formato no válido (${f.name}). Usa CDR, AI, PDF, EPS, SVG, DXF, PLT o ZIP.`;
  return null;
}

async function subirArchivo(archivo: File): Promise<string> {
  const err = validarPlantilla(archivo);
  if (err) throw new Error(err);
  const ruta = `plantillas/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${extension(archivo.name)}`;
  const { error } = await supabase.storage.from(BUCKET).upload(ruta, archivo, {
    contentType: archivo.type || "application/octet-stream",
    upsert: false,
  });
  if (error) throw error;
  return ruta;
}

export async function crearPlantilla(d: { nombre: string; tipoPrenda: string; tallas: string; notas: string; archivo: File }) {
  const ruta = await subirArchivo(d.archivo);
  const { error } = await supabase.from("plantillas_prenda").insert({
    nombre: d.nombre.trim(),
    tipo_prenda: d.tipoPrenda,
    tallas: d.tallas.trim() || null,
    formato: extension(d.archivo.name),
    archivo_path: ruta,
    nombre_archivo: d.archivo.name.slice(0, 200),
    tamano: d.archivo.size,
    notas: d.notas.trim() || null,
  });
  if (error) {
    await supabase.storage.from(BUCKET).remove([ruta]);
    throw error;
  }
}

/** Sube una versión nueva; la anterior queda archivada. */
export async function reemplazarPlantilla(anterior: PlantillaPrenda, archivo: File, notas: string) {
  const ruta = await subirArchivo(archivo);
  const { error } = await supabase.rpc("reemplazar_plantilla", {
    p_anterior: anterior.id,
    p_archivo: ruta,
    p_nombre_archivo: archivo.name,
    p_tamano: archivo.size,
    p_notas: notas.trim() || null,
  });
  if (error) {
    await supabase.storage.from(BUCKET).remove([ruta]);
    throw error;
  }
}

export async function editarPlantilla(p: PlantillaPrenda, c: { nombre: string; tipoPrenda: string; tallas: string; notas: string }) {
  const { data, error } = await supabase
    .from("plantillas_prenda")
    .update({ nombre: c.nombre.trim(), tipo_prenda: c.tipoPrenda, tallas: c.tallas.trim() || null, notas: c.notas.trim() || null })
    .eq("id", p.id)
    .select("id");
  if (error) throw error;
  if (!data?.length) throw new Error(PLANTILLA_NO_EXISTE);
}

/** El update no tocó ninguna fila: la plantilla ya no existe. */
export const PLANTILLA_NO_EXISTE = "Esta plantilla ya no existe: alguien la quitó mientras la tenías abierta.";

/** Archivar (deja de salir como vigente) o volver a activar. */
export async function archivarPlantilla(p: PlantillaPrenda, activa: boolean) {
  const { data, error } = await supabase.from("plantillas_prenda").update({ activa }).eq("id", p.id).select("id");
  if (error) throw error;
  if (!data?.length) throw new Error(PLANTILLA_NO_EXISTE);
}

export async function descargarPlantilla(p: PlantillaPrenda) {
  const nombre = p.nombreArchivo.includes(".") ? p.nombreArchivo : `${p.nombre}.${p.formato}`;
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(p.ruta, 600, { download: nombre });
  if (error || !data) throw error ?? new Error("No se pudo generar el enlace");
  const a = document.createElement("a");
  a.href = data.signedUrl;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** Plantillas vigentes de un tipo de prenda (para la tarjeta de Diseño). */
export const plantillasDe = (vigentes: PlantillaPrenda[], tipoPrenda: string) => vigentes.filter((p) => p.tipoPrenda === tipoPrenda);
