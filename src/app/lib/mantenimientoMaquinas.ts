/**
 * mantenimientoMaquinas.ts — Contador de puntadas y bitácora de servicio de las
 * bordadoras (sql/bordado_mejoras.sql: estado_maquinas_bordado y servicios_maquina).
 *
 * El contador se calcula con los reportes de la tableta: piezas × puntadas del logo ÷
 * cabezas (lo que marca el contador de la Tajima). Un servicio marcado «reinicia el
 * contador» pone en cero las puntadas desde el último servicio; con «servicio cada N
 * millones» en la máquina se avisa al acercarse (80 %) y al pasarse.
 * Solo administradores (la BD lo exige).
 */
import { supabase } from "./supabase";
import { faltaMigracion } from "./logosCliente";

export type TipoServicio = "servicio" | "agujas" | "reparacion" | "limpieza" | "otro";
export const TIPOS_SERVICIO: Record<TipoServicio, string> = {
  servicio: "Servicio completo",
  agujas: "Cambio de agujas",
  reparacion: "Reparación",
  limpieza: "Limpieza y lubricación",
  otro: "Otro",
};

export interface EstadoMaquina {
  maquinaId: string;
  nombre: string;
  cabezas: number | null;
  ppm: number | null;
  activo: boolean;
  servicioCadaMillones: number | null;
  ultimoServicio: string | null;
  puntadasTotal: number;
  puntadasDesdeServicio: number;
  piezasSinPuntadas: number;
  horasParo30d: number;
}

export interface ServicioMaquina {
  id: string;
  maquinaId: string;
  fecha: string;
  tipo: TipoServicio;
  descripcion: string | null;
  costo: number | null;
  horasParo: number | null;
  reiniciaContador: boolean;
}

/** null = falta la migración. */
export async function cargarEstadoMaquinas(): Promise<EstadoMaquina[] | null> {
  const { data, error } = await supabase.rpc("estado_maquinas_bordado");
  if (error) {
    if (faltaMigracion(error)) return null;
    throw error;
  }
  return ((data as any[]) ?? []).map((r) => ({
    maquinaId: r.maquina_id,
    nombre: r.nombre,
    cabezas: r.cabezas == null ? null : Number(r.cabezas),
    ppm: r.ppm == null ? null : Number(r.ppm),
    activo: !!r.activo,
    servicioCadaMillones: r.servicio_cada_millones == null ? null : Number(r.servicio_cada_millones),
    ultimoServicio: r.ultimo_servicio,
    puntadasTotal: Number(r.puntadas_total ?? 0),
    puntadasDesdeServicio: Number(r.puntadas_desde_servicio ?? 0),
    piezasSinPuntadas: Number(r.piezas_sin_puntadas ?? 0),
    horasParo30d: Number(r.horas_paro_30d ?? 0),
  }));
}

export async function cargarServicios(maquinaId: string): Promise<ServicioMaquina[]> {
  const { data, error } = await supabase
    .from("servicios_maquina")
    .select("*")
    .eq("maquina_id", maquinaId)
    .order("fecha", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) throw error;
  return ((data as any[]) ?? []).map((r) => ({
    id: r.id,
    maquinaId: r.maquina_id,
    fecha: r.fecha,
    tipo: r.tipo,
    descripcion: r.descripcion,
    costo: r.costo == null ? null : Number(r.costo),
    horasParo: r.horas_paro == null ? null : Number(r.horas_paro),
    reiniciaContador: !!r.reinicia_contador,
  }));
}

export async function registrarServicio(s: Omit<ServicioMaquina, "id">) {
  const { error } = await supabase.from("servicios_maquina").insert({
    maquina_id: s.maquinaId,
    fecha: s.fecha,
    tipo: s.tipo,
    descripcion: s.descripcion?.trim() || null,
    costo: s.costo,
    horas_paro: s.horasParo,
    reinicia_contador: s.reiniciaContador,
  });
  if (error) throw error;
}

export async function borrarServicio(id: string) {
  const { error } = await supabase.from("servicios_maquina").delete().eq("id", id);
  if (error) throw error;
}

/** Situación del servicio: sin aviso, cerca (≥ 80 %) o vencido. */
export function avisoServicio(m: Pick<EstadoMaquina, "servicioCadaMillones" | "puntadasDesdeServicio">): {
  nivel: "ninguno" | "ok" | "cerca" | "vencido";
  pct: number;
} {
  if (!m.servicioCadaMillones) return { nivel: "ninguno", pct: 0 };
  const pct = Math.round((m.puntadasDesdeServicio / (m.servicioCadaMillones * 1_000_000)) * 100);
  return { nivel: pct >= 100 ? "vencido" : pct >= 80 ? "cerca" : "ok", pct };
}

/** 12.4 M, 850 mil, 3,200. */
export function textoPuntadas(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toLocaleString("es-MX", { maximumFractionDigits: 1 })} M`;
  if (n >= 10_000) return `${Math.round(n / 1000).toLocaleString("es-MX")} mil`;
  return n.toLocaleString("es-MX");
}
