/**
 * encuestas.ts — Encuesta al entregar (sql/encuesta_muestras.sql).
 *
 * Cuando la orden se entrega, el enlace de seguimiento (/pedido/:token) le pide al
 * cliente una calificación de 1 a 5 y un comentario. Aquí: responderla (página pública)
 * y consultar las calificaciones por cliente, por vendedor o por orden.
 */
import { supabase } from "./supabase";

export interface Encuesta {
  ordenId: string;
  folio: string;
  cliente: string;
  calificacion: number;
  comentario?: string;
  nombre?: string;
  fecha: string;
}

/** Calificación desde la página pública (solo sin sesión; la BD lo verifica). */
export async function responderEncuesta(
  token: string,
  r: { calificacion: number; comentario?: string; nombre?: string }
): Promise<void> {
  const { error } = await supabase.rpc("responder_encuesta_entrega", {
    p_token: token,
    p_calificacion: r.calificacion,
    p_comentario: r.comentario?.trim() || null,
    p_nombre: r.nombre?.trim() || null,
  });
  if (error) throw error;
}

const COLUMNAS = "orden_id,calificacion,comentario,nombre,created_at,ordenes!inner(folio,cliente_id,vendedor_id,clientes(razon_social,nombre_comercial))";

const mapear = (r: any): Encuesta => ({
  ordenId: r.orden_id,
  folio: r.ordenes?.folio ?? "",
  cliente: r.ordenes?.clientes?.nombre_comercial || r.ordenes?.clientes?.razon_social || "",
  calificacion: Number(r.calificacion),
  comentario: r.comentario ?? undefined,
  nombre: r.nombre ?? undefined,
  fecha: r.created_at,
});

/** Sin la tabla (script sin aplicar) no hay encuestas, sin error. */
const sinTabla = (e: { code?: string } | null) => e?.code === "42P01" || e?.code === "PGRST205" || e?.code === "PGRST200";

export async function encuestasDeCliente(clienteId: string): Promise<Encuesta[]> {
  const { data, error } = await supabase
    .from("encuestas_entrega")
    .select(COLUMNAS)
    .eq("ordenes.cliente_id", clienteId)
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) {
    if (sinTabla(error)) return [];
    throw error;
  }
  return (data ?? []).map(mapear);
}

/** Encuestas de las órdenes de un vendedor en los últimos `dias`. */
export async function encuestasDeVendedor(vendedorId: string, dias = 90): Promise<Encuesta[]> {
  const desde = new Date(Date.now() - dias * 86400000).toISOString();
  const { data, error } = await supabase
    .from("encuestas_entrega")
    .select(COLUMNAS)
    .eq("ordenes.vendedor_id", vendedorId)
    .gte("created_at", desde)
    .order("created_at", { ascending: false })
    .limit(500);
  if (error) {
    if (sinTabla(error)) return [];
    throw error;
  }
  return (data ?? []).map(mapear);
}

export async function encuestaDeOrden(ordenId: string): Promise<Encuesta | null> {
  const { data, error } = await supabase.from("encuestas_entrega").select(COLUMNAS).eq("orden_id", ordenId).maybeSingle();
  if (error) {
    if (sinTabla(error)) return null;
    throw error;
  }
  return data ? mapear(data) : null;
}

/** Promedio con un decimal (null si no hay). */
export function promedio(encuestas: Pick<Encuesta, "calificacion">[]): number | null {
  if (!encuestas.length) return null;
  return Math.round((encuestas.reduce((s, e) => s + e.calificacion, 0) / encuestas.length) * 10) / 10;
}

export const TEXTO_CALIFICACION: Record<number, string> = {
  1: "Muy mal",
  2: "Mal",
  3: "Regular",
  4: "Bien",
  5: "Excelente",
};

/** "★★★★☆" para mostrar una calificación en texto. */
export const estrellas = (n: number) => "★".repeat(Math.round(n)) + "☆".repeat(5 - Math.round(n));
