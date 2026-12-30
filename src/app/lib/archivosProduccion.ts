/**
 * archivosProduccion.ts — Archivos finales de Diseño listos para producir
 * (sql/diseno_archivos_estampado.sql).
 *
 * Diseño sube, por producto de la orden, el archivo con el que trabaja cada taller
 * (impresión para Sublimación, trazos o patrones para Corte, ponchado para Bordado…) a
 * disenos/<orden>/<detalle>/final-<…> y marca a qué taller(es) va. Los tableros de esos
 * talleres lo descargan desde la tarjeta.
 *
 * Archivos pesados (sql/diseno_archivos_pesados.sql): lo que pasa de 50 MB (los .cdr llegan
 * a varios GB) no se sube; se registra con su ruta en la PC de Diseño, que es donde están
 * conectados la impresora de sublimación y el plotter, y opcionalmente con una vista previa
 * ligera (PNG/JPG/PDF) para que el taller vea qué se imprimió o cortó.
 */
import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase";
import { faltaMigracion } from "./logosCliente";
import type { Taller } from "../data/modelo";

export type TallerDestino = Exclude<Taller, "diseno">;

export const TALLERES_DESTINO: { valor: TallerDestino; texto: string }[] = [
  { valor: "sublimacion", texto: "Sublimación" },
  { valor: "corte", texto: "Corte" },
  { valor: "bordado", texto: "Bordado" },
  { valor: "costura", texto: "Costura" },
];

export const EXTENSIONES_FINAL = [
  "pdf", "png", "jpg", "jpeg", "tif", "tiff", "webp", "ai", "cdr", "eps", "svg", "psd",
  "dxf", "plt", "hpgl", "zip", "rar", "dst", "pes", "emb", "exp", "jef",
];
/** Límite del bucket `disenos`. */
export const TAMANO_MAX_FINAL = 50 * 1024 * 1024;
/** Formatos de la vista previa de un archivo que se queda en la PC de Diseño. */
export const EXTENSIONES_VISTA = ["png", "jpg", "jpeg", "webp", "pdf"];

export interface ArchivoProduccion {
  id: string;
  detalleId: string;
  ordenId: string;
  /** Ruta en el bucket; null si el archivo se quedó en la PC de Diseño. */
  ruta: string | null;
  /** Dónde está en la PC de Diseño (archivos pesados). */
  ubicacion: string | null;
  /** Vista previa ligera en el bucket (solo archivos en la PC de Diseño). */
  vista: string | null;
  nombre: string;
  tamano: number | null;
  talleres: TallerDestino[];
  notas: string | null;
  createdAt: string;
}

const extension = (nombre: string) => (nombre.split(".").pop() || "").toLowerCase().replace(/[^a-z0-9]/g, "");

export const textoTamano = (b: number | null) =>
  b == null
    ? ""
    : b >= 1024 * 1024 * 1024
    ? `${(b / 1024 / 1024 / 1024).toFixed(1)} GB`
    : b >= 1024 * 1024
    ? `${(b / 1024 / 1024).toFixed(1)} MB`
    : `${Math.max(1, Math.round(b / 1024))} KB`;

const COLUMNAS = "id,orden_detalle_id,orden_id,archivo_path,ubicacion,vista_path,nombre,tamano,talleres,notas,created_at";
const COLUMNAS_SIN_UBICACION = "id,orden_detalle_id,orden_id,archivo_path,nombre,tamano,talleres,notas,created_at";

/** Archivos finales visibles (de una orden o todos), por producto; más nuevo primero. */
export function useArchivosProduccion(ordenId?: string, activo = true) {
  const [porDetalle, setPorDetalle] = useState<Map<string, ArchivoProduccion[]>>(new Map());
  const [disponible, setDisponible] = useState(true);

  const recargar = useCallback(async () => {
    const consulta = (columnas: string) => {
      let q = supabase.from("archivos_produccion").select(columnas).order("created_at", { ascending: false });
      if (ordenId) q = q.eq("orden_id", ordenId);
      return q;
    };
    let { data, error } = await consulta(COLUMNAS);
    // Sin sql/diseno_archivos_pesados.sql: sin ruta en la PC ni vista previa.
    if (error?.code === "42703") ({ data, error } = await consulta(COLUMNAS_SIN_UBICACION));
    if (error) {
      if (faltaMigracion(error)) setDisponible(false);
      return;
    }
    setDisponible(true);
    const mapa = new Map<string, ArchivoProduccion[]>();
    for (const r of (data as any[]) ?? []) {
      const a: ArchivoProduccion = {
        id: r.id,
        detalleId: r.orden_detalle_id,
        ordenId: r.orden_id,
        ruta: r.archivo_path ?? null,
        ubicacion: r.ubicacion ?? null,
        vista: r.vista_path ?? null,
        nombre: r.nombre,
        tamano: r.tamano,
        talleres: r.talleres ?? [],
        notas: r.notas,
        createdAt: r.created_at,
      };
      mapa.set(a.detalleId, [...(mapa.get(a.detalleId) ?? []), a]);
    }
    setPorDetalle(mapa);
  }, [ordenId]);

  useEffect(() => {
    if (activo) void recargar();
  }, [activo, recargar]);

  /** Archivos de un producto (todos, o solo los de un taller). */
  const de = (detalleId: string, taller?: TallerDestino) =>
    (porDetalle.get(detalleId) ?? []).filter((a) => !taller || a.talleres.includes(taller));

  return { porDetalle, de, disponible, recargar };
}

/** Formato válido para archivo final (el tamaño se revisa aparte: lo pesado va a la PC). */
export const formatoFinalValido = (nombre: string) => EXTENSIONES_FINAL.includes(extension(nombre));
export const esPesado = (f: File) => f.size > TAMANO_MAX_FINAL;

export function validarArchivoFinal(f: File): string | null {
  if (f.size > TAMANO_MAX_FINAL) return `${f.name} pasa de 50 MB: regístralo como archivo en la PC de Diseño.`;
  if (!formatoFinalValido(f.name)) return `Formato no válido (${f.name}).`;
  return null;
}

export function validarVista(f: File): string | null {
  if (f.size > TAMANO_MAX_FINAL) return `La vista previa pasa de 50 MB: expórtala como JPG o PNG más ligera.`;
  if (!EXTENSIONES_VISTA.includes(extension(f.name))) return "La vista previa va en PNG, JPG, WEBP o PDF.";
  return null;
}

/**
 * Limpia la ruta pegada desde el Explorador («Copiar como ruta» la pone entre comillas).
 * Devuelve también el nombre del archivo si la ruta termina en uno.
 */
export function limpiarUbicacion(texto: string): { ubicacion: string; nombre: string | null } {
  const ubicacion = texto.trim().replace(/^["']+|["']+$/g, "").trim();
  const ultimo = ubicacion.split(/[\\/]/).pop() ?? "";
  return { ubicacion, nombre: /\.[a-z0-9]{2,5}$/i.test(ultimo) ? ultimo : null };
}

/**
 * Registra un archivo que se queda en la PC de Diseño (no se sube). La vista previa,
 * si la hay, sí se sube al bucket como final-vista-….
 */
export async function registrarArchivoLocal(
  ordenId: string,
  detalleId: string,
  datos: { nombre: string; tamano: number | null; ubicacion: string },
  talleres: TallerDestino[],
  notas: string,
  vista: File | null
) {
  const bucket = supabase.storage.from("disenos");
  let rutaVista: string | null = null;
  if (vista) {
    const err = validarVista(vista);
    if (err) throw new Error(err);
    rutaVista = `${ordenId}/${detalleId}/final-vista-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${extension(vista.name)}`;
    const subida = await bucket.upload(rutaVista, vista, { contentType: vista.type || "application/octet-stream", upsert: false });
    if (subida.error) throw subida.error;
  }
  const { error } = await supabase.rpc("registrar_archivo_produccion_local", {
    p_detalle: detalleId,
    p_nombre: datos.nombre,
    p_tamano: datos.tamano,
    p_ubicacion: datos.ubicacion,
    p_talleres: talleres,
    p_notas: notas.trim() || null,
    p_vista: rutaVista,
  });
  if (error) {
    if (rutaVista) await bucket.remove([rutaVista]);
    throw error;
  }
}

export async function subirArchivoProduccion(
  ordenId: string,
  detalleId: string,
  archivo: File,
  talleres: TallerDestino[],
  notas: string
) {
  const err = validarArchivoFinal(archivo);
  if (err) throw new Error(err);
  const ruta = `${ordenId}/${detalleId}/final-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${extension(archivo.name)}`;
  const bucket = supabase.storage.from("disenos");
  const subida = await bucket.upload(ruta, archivo, { contentType: archivo.type || "application/octet-stream", upsert: false });
  if (subida.error) throw subida.error;
  const { error } = await supabase.rpc("registrar_archivo_produccion", {
    p_detalle: detalleId,
    p_archivo: ruta,
    p_nombre: archivo.name,
    p_tamano: archivo.size,
    p_talleres: talleres,
    p_notas: notas.trim() || null,
  });
  if (error) {
    await bucket.remove([ruta]);
    throw error;
  }
}

export async function borrarArchivoProduccion(a: ArchivoProduccion) {
  const { data, error } = await supabase.rpc("borrar_archivo_produccion", { p_id: a.id });
  if (error) throw error;
  // Con sql/diseno_archivos_pesados.sql devuelve todas las rutas (archivo y vista); antes, solo una.
  const rutas = (Array.isArray(data) ? data : [data ?? a.ruta]).filter((r): r is string => typeof r === "string" && !!r);
  if (rutas.length) await supabase.storage.from("disenos").remove(rutas);
}

/** Descarga con su nombre original (solo los que se subieron al ERP). */
export async function descargarArchivoProduccion(a: ArchivoProduccion) {
  if (!a.ruta) throw new Error("Este archivo está en la PC de Diseño; no se descarga desde el ERP.");
  const { data, error } = await supabase.storage.from("disenos").createSignedUrl(a.ruta, 600, { download: a.nombre });
  if (error || !data) throw error ?? new Error("No se pudo generar el enlace");
  const link = document.createElement("a");
  link.href = data.signedUrl;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
}

/** Talleres que exigen archivo final para completar Diseño (lo valida la BD). */
export const TALLERES_CON_ARCHIVO_FINAL = ["sublimacion", "corte", "bordado"] as const;

/**
 * Talleres del producto que aún no tienen su archivo final. Para Bordado también cuenta
 * un logo de la biblioteca ligado con su ponchado (igual que private.talleres_sin_archivo_final).
 */
export function talleresSinArchivoFinal(
  talleresProducto: Taller[],
  archivos: ArchivoProduccion[],
  logos: { archivoPonchado?: string | null }[] = []
): TallerDestino[] {
  return TALLERES_CON_ARCHIVO_FINAL.filter(
    (t) =>
      talleresProducto.includes(t) &&
      !archivos.some((a) => a.talleres.includes(t)) &&
      !(t === "bordado" && logos.some((l) => !!l.archivoPonchado))
  );
}

export const textoTalleres = (talleres: TallerDestino[]) =>
  talleres.map((t) => TALLERES_DESTINO.find((d) => d.valor === t)?.texto ?? t).join(", ");

/** Abre la vista previa de un archivo que está en la PC de Diseño. */
export async function verVistaArchivo(a: ArchivoProduccion) {
  if (!a.vista) return;
  // Se abre la pestaña antes de esperar a la URL para que el navegador no la bloquee.
  const ventana = window.open("", "_blank");
  const { data, error } = await supabase.storage.from("disenos").createSignedUrl(a.vista, 600);
  if (error || !data) {
    ventana?.close();
    throw error ?? new Error("No se pudo abrir la vista previa");
  }
  if (ventana) ventana.location.href = data.signedUrl;
  else window.location.href = data.signedUrl;
}

/** Copia la ruta de la PC de Diseño al portapapeles. */
export async function copiarUbicacion(a: ArchivoProduccion) {
  if (!a.ubicacion) return;
  await navigator.clipboard.writeText(a.ubicacion);
}
