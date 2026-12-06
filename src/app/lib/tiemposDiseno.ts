/**
 * tiemposDiseno.ts — Cronómetro por diseño (sql/diseno_marcas_errores_tiempos.sql).
 *
 * Cada diseñador tiene a lo más un cronómetro corriendo: iniciar uno pausa el anterior.
 * Un tramo olvidado se corta solo a las 10 h y al completar Diseño se pausa. Las horas
 * de cada producto se comparan contra el cargo de desarrollo en las estadísticas.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "./supabase";

/** Aviso en la tarjeta cuando un cronómetro lleva corriendo tanto (¿se olvidó?). */
export const HORAS_AVISO_CRONOMETRO = 4;

export interface TiempoProducto {
  /** Minutos acumulados (cerrados + el tramo abierto hasta ahora). */
  minutos: number;
  /** Quién lo tiene corriendo y desde cuándo. */
  abiertoUsuario: string | null;
  abiertoInicio: string | null;
}

const faltaMigracion = (err: any) => ["42P01", "42883", "PGRST202", "PGRST205", "42703"].includes(err?.code);

/** Resumen de tiempos de los productos indicados y mi cronómetro abierto (si hay). */
export function useTiemposDiseno(detalles: string[], usuarioId: string | null | undefined, activo = true) {
  const [porDetalle, setPorDetalle] = useState<Map<string, TiempoProducto>>(new Map());
  const [mio, setMio] = useState<{ detalleId: string; inicio: string } | null>(null);
  const [disponible, setDisponible] = useState(false);
  // Clave estable para no recargar en cada render.
  const clave = useMemo(() => [...detalles].sort().join(","), [detalles]);

  const recargar = useCallback(async () => {
    const ids = clave ? clave.split(",") : [];
    const [{ data, error }, propio] = await Promise.all([
      supabase.rpc("resumen_tiempos_diseno", { p_detalles: ids }),
      usuarioId
        ? supabase.from("tiempos_diseno").select("orden_detalle_id,inicio").eq("usuario_id", usuarioId).is("fin", null).maybeSingle()
        : Promise.resolve({ data: null }),
    ]);
    if (error) {
      // Sin la migración (o sin permiso) el cronómetro simplemente no se muestra.
      if (!faltaMigracion(error)) console.warn("Cronómetro de diseño:", error.message);
      setDisponible(false);
      return;
    }
    const mapa = new Map<string, TiempoProducto>();
    for (const r of (data as any[]) ?? [])
      mapa.set(r.orden_detalle_id, { minutos: Number(r.minutos) || 0, abiertoUsuario: r.abierto_usuario, abiertoInicio: r.abierto_inicio });
    setPorDetalle(mapa);
    setMio(propio.data ? { detalleId: (propio.data as any).orden_detalle_id, inicio: (propio.data as any).inicio } : null);
    setDisponible(true);
  }, [clave, usuarioId]);

  useEffect(() => {
    if (activo) void recargar();
  }, [activo, recargar]);

  return { porDetalle, mio, disponible, recargar };
}

export async function iniciarTiempoDiseno(detalleId: string) {
  const { error } = await supabase.rpc("iniciar_tiempo_diseno", { p_detalle: detalleId });
  if (error) throw error;
}

/** Pausa mi cronómetro; devuelve los minutos del tramo. */
export async function pausarTiempoDiseno(): Promise<number> {
  const { data, error } = await supabase.rpc("pausar_tiempo_diseno");
  if (error) throw error;
  return Number(data) || 0;
}

/** "1 h 25 min", "40 min". */
export function textoDuracion(minutos: number): string {
  const m = Math.max(0, Math.round(minutos));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}

/** Reloj "1:05:09" desde una fecha ISO, que avanza cada segundo. */
export function useReloj(desde: string | null): string | null {
  const [ahora, setAhora] = useState(() => Date.now());
  useEffect(() => {
    if (!desde) return;
    const t = window.setInterval(() => setAhora(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [desde]);
  if (!desde) return null;
  const s = Math.max(0, Math.floor((ahora - new Date(desde).getTime()) / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h}:${String(m).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}
