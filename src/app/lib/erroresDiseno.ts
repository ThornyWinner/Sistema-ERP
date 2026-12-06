/**
 * erroresDiseno.ts — Errores del archivo de diseño que reporta un taller (Sublimación,
 * Corte o Bordado) desde la tableta (sql/diseno_marcas_errores_tiempos.sql).
 *
 * Al reportarlo el producto regresa a Diseño; el diseñador lo corrige y lo marca como
 * resuelto en la tarjeta. Mientras siga abierto, Diseño no se puede completar.
 */
import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase";

export type TipoErrorDiseno = "ponchado" | "medidas" | "espejo" | "colores" | "ortografia" | "archivo" | "otro";
export type TallerErrorDiseno = "sublimacion" | "corte" | "bordado";

/** Tipos de error con su texto, y en qué talleres tiene sentido cada uno. */
export const TIPOS_ERROR: { tipo: TipoErrorDiseno; texto: string; ayuda: string; talleres: TallerErrorDiseno[] }[] = [
  { tipo: "ponchado", texto: "Ponchado", ayuda: "Puntadas, densidad o recorrido", talleres: ["bordado"] },
  { tipo: "medidas", texto: "Medidas", ayuda: "Tamaño o molde no cuadra", talleres: ["sublimacion", "corte", "bordado"] },
  { tipo: "espejo", texto: "Sin espejo", ayuda: "Sale al revés", talleres: ["sublimacion"] },
  { tipo: "colores", texto: "Colores", ayuda: "No son los aprobados", talleres: ["sublimacion", "bordado"] },
  { tipo: "ortografia", texto: "Texto mal", ayuda: "Ortografía, nombre o número", talleres: ["sublimacion", "corte", "bordado"] },
  { tipo: "archivo", texto: "Archivo", ayuda: "No abre, falta o está incompleto", talleres: ["sublimacion", "corte", "bordado"] },
  { tipo: "otro", texto: "Otro", ayuda: "Explícalo en la nota", talleres: ["sublimacion", "corte", "bordado"] },
];

export const textoTipoError = (t: string) => TIPOS_ERROR.find((x) => x.tipo === t)?.texto ?? t;

export const NOMBRE_TALLER_ERROR: Record<TallerErrorDiseno, string> = {
  sublimacion: "Sublimación",
  corte: "Corte",
  bordado: "Bordado",
};

export interface ErrorDiseno {
  id: string;
  detalleId: string;
  ordenId: string;
  produccionTallerId: string | null;
  taller: TallerErrorDiseno;
  tipo: TipoErrorDiseno;
  descripcion: string | null;
  reportadoAt: string;
  disenadorId: string | null;
  estado: "abierto" | "resuelto" | "descartado";
  solucion: string | null;
  resueltoAt: string | null;
  /** Nombre de la persona del taller que lo reportó. */
  quien: string | null;
}

const faltaMigracion = (err: any) => ["42P01", "42883", "PGRST202", "PGRST205", "42703"].includes(err?.code);

const desdeFila = (r: any): ErrorDiseno => ({
  id: r.id,
  detalleId: r.orden_detalle_id,
  ordenId: r.orden_id,
  produccionTallerId: r.produccion_taller_id,
  taller: r.taller,
  tipo: r.tipo,
  descripcion: r.descripcion,
  reportadoAt: r.reportado_at,
  disenadorId: r.disenador_id,
  estado: r.estado,
  solucion: r.solucion,
  resueltoAt: r.resuelto_at,
  quien: r.empleados?.nombre ?? null,
});

const COLUMNAS =
  "id,orden_detalle_id,orden_id,produccion_taller_id,taller,tipo,descripcion,reportado_at,disenador_id,estado,solucion,resuelto_at";

/** Errores de diseño visibles (de las órdenes que el usuario puede ver), por producto. */
export function useErroresDiseno(activo = true) {
  const [porDetalle, setPorDetalle] = useState<Map<string, ErrorDiseno[]>>(new Map());
  const [disponible, setDisponible] = useState(false);

  const recargar = useCallback(async () => {
    // Abiertos todos; cerrados solo los de los últimos 60 días (historial de la tarjeta).
    const desde = new Date(Date.now() - 60 * 24 * 3600 * 1000).toISOString();
    let r: any = await supabase
      .from("errores_diseno")
      .select(`${COLUMNAS},empleados(nombre)`)
      .or(`estado.eq.abierto,reportado_at.gte.${desde}`)
      .order("reportado_at", { ascending: false });
    // Si la cuenta no puede leer empleados, sin el nombre.
    if (r.error && !faltaMigracion(r.error)) {
      r = await supabase.from("errores_diseno").select(COLUMNAS).or(`estado.eq.abierto,reportado_at.gte.${desde}`).order("reportado_at", { ascending: false });
    }
    if (r.error) {
      setDisponible(false);
      return;
    }
    const mapa = new Map<string, ErrorDiseno[]>();
    for (const e of ((r.data as any[]) ?? []).map(desdeFila)) mapa.set(e.detalleId, [...(mapa.get(e.detalleId) ?? []), e]);
    setPorDetalle(mapa);
    setDisponible(true);
  }, []);

  useEffect(() => {
    if (activo) void recargar();
  }, [activo, recargar]);

  const abiertos = useCallback((detalleId: string) => (porDetalle.get(detalleId) ?? []).filter((e) => e.estado === "abierto"), [porDetalle]);

  return { porDetalle, abiertos, disponible, recargar };
}

/** Errores abiertos de los trabajos de la tableta (id de produccion_taller → tipos). */
export async function erroresAbiertosDeTrabajos(ids: string[]): Promise<Map<string, TipoErrorDiseno[]>> {
  const mapa = new Map<string, TipoErrorDiseno[]>();
  if (!ids.length) return mapa;
  const { data, error } = await supabase
    .from("errores_diseno")
    .select("produccion_taller_id,tipo")
    .eq("estado", "abierto")
    .in("produccion_taller_id", ids.slice(0, 150));
  if (error) return mapa;
  for (const r of (data as any[]) ?? []) mapa.set(r.produccion_taller_id, [...(mapa.get(r.produccion_taller_id) ?? []), r.tipo]);
  return mapa;
}

export type RespuestaReporteError = { ok: true; id: string; repetido: boolean } | { ok: false; error: string };

export async function reportarErrorDiseno(params: {
  taller: TallerErrorDiseno;
  empleado: string;
  pin: string | null;
  trabajo: string;
  tipo: TipoErrorDiseno;
  descripcion: string | null;
}): Promise<RespuestaReporteError> {
  const { data, error } = await supabase.rpc("reportar_error_diseno", {
    p_taller: params.taller,
    p_empleado: params.empleado,
    p_pin: params.pin,
    p_trabajo: params.trabajo,
    p_tipo: params.tipo,
    p_descripcion: params.descripcion,
  });
  if (error) {
    if (faltaMigracion(error)) throw new Error("Falta instalar los reportes de error de diseño (sql/diseno_marcas_errores_tiempos.sql).");
    throw error;
  }
  return data as RespuestaReporteError;
}

export async function resolverErrorDiseno(id: string, solucion: string, descartar = false) {
  const { error } = await supabase.rpc("resolver_error_diseno", { p_id: id, p_solucion: solucion.trim(), p_descartar: descartar });
  if (error) throw error;
}
