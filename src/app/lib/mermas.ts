/**
 * mermas.ts — Piezas dañadas en producción (sql/bordado_mejoras.sql: mermas_produccion y
 * reportar_merma).
 *
 * Se reportan desde la tableta de Bordado (modo detallado) con el PIN de la persona:
 * cuántas piezas, qué les pasó (mosaicos grandes), en qué máquina y una nota opcional.
 * Si la orden tiene prendas recibidas del cliente, la merma se marca como prenda del
 * cliente y se avisa también al vendedor (hay que reponerla). Los tableros muestran las
 * piezas dañadas por producto y el resumen de los últimos 30 días por causa y máquina.
 */
import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase";
import { faltaMigracion } from "./logosCliente";
import { fechaISO, hoyISO } from "./fechas";

export type CausaMerma = "perforada" | "registro" | "hilo" | "posicion" | "mancha" | "maquina" | "otro";

export const CAUSAS_MERMA: { causa: CausaMerma; texto: string; ayuda: string }[] = [
  { causa: "perforada", texto: "Prenda perforada", ayuda: "Agujero o tela rota" },
  { causa: "registro", texto: "Bordado movido", ayuda: "Colores fuera de su lugar" },
  { causa: "hilo", texto: "Hilo roto", ayuda: "Puntadas sueltas o mal rematadas" },
  { causa: "posicion", texto: "Logo chueco", ayuda: "O en otro lugar de la prenda" },
  { causa: "mancha", texto: "Mancha o quemada", ayuda: "Aceite, marca del aro, plancha" },
  { causa: "maquina", texto: "Falla de máquina", ayuda: "Atoró, rompió aguja, se trabó" },
  { causa: "otro", texto: "Otro", ayuda: "Escribe qué pasó" },
];
export const textoCausa = (c: CausaMerma) => CAUSAS_MERMA.find((x) => x.causa === c)?.texto ?? c;

export interface Merma {
  id: string;
  taller: string;
  ordenDetalleId: string | null;
  ordenId: string | null;
  empleadoId: string | null;
  maquinaId: string | null;
  cantidad: number;
  causa: CausaMerma;
  prendaCliente: boolean;
  descripcion: string | null;
  fecha: string;
  origen: "tableta" | "captura";
}

const desdeFila = (r: any): Merma => ({
  id: r.id,
  taller: r.taller,
  ordenDetalleId: r.orden_detalle_id,
  ordenId: r.orden_id,
  empleadoId: r.empleado_id,
  maquinaId: r.maquina_id,
  cantidad: Number(r.cantidad),
  causa: r.causa,
  prendaCliente: !!r.prenda_cliente,
  descripcion: r.descripcion,
  fecha: r.fecha,
  origen: r.origen,
});

export type RespuestaMerma = { ok: true; prenda_cliente: boolean } | { ok: false; error: string };

export async function reportarMerma(p: {
  taller: string;
  empleado: string;
  pin: string | null;
  trabajo: string;
  cantidad: number;
  causa: CausaMerma;
  maquina: string | null;
  descripcion: string | null;
}): Promise<RespuestaMerma> {
  const { data, error } = await supabase.rpc("reportar_merma", {
    p_taller: p.taller,
    p_empleado: p.empleado,
    p_pin: p.pin,
    p_trabajo: p.trabajo,
    p_cantidad: p.cantidad,
    p_causa: p.causa,
    p_maquina: p.maquina,
    p_descripcion: p.descripcion,
  });
  if (error) throw error;
  return data as RespuestaMerma;
}

/** Mermas de un taller desde una fecha (por omisión, 30 días). `disponible` = false sin la migración. */
export function useMermas(taller: string, dias = 30, activo = true) {
  const [mermas, setMermas] = useState<Merma[]>([]);
  const [disponible, setDisponible] = useState(true);
  const recargar = useCallback(async () => {
    const desde = new Date();
    desde.setDate(desde.getDate() - dias);
    const { data, error } = await supabase
      .from("mermas_produccion")
      .select("*")
      .eq("taller", taller)
      .gte("fecha", fechaISO(desde))
      .lte("fecha", hoyISO())
      .order("fecha", { ascending: false })
      .limit(1000);
    if (error) {
      if (faltaMigracion(error)) setDisponible(false);
      return;
    }
    setDisponible(true);
    setMermas(((data as any[]) ?? []).map(desdeFila));
  }, [taller, dias]);
  useEffect(() => {
    if (activo) void recargar();
  }, [activo, recargar]);
  return { mermas, disponible, recargar };
}

export async function borrarMerma(id: string) {
  const { error } = await supabase.from("mermas_produccion").delete().eq("id", id);
  if (error) throw error;
}

/** Totales por causa, ordenados de mayor a menor. */
export function resumenPorCausa(mermas: Merma[]): { causa: CausaMerma; piezas: number }[] {
  const m = new Map<CausaMerma, number>();
  for (const x of mermas) m.set(x.causa, (m.get(x.causa) ?? 0) + x.cantidad);
  return [...m.entries()].map(([causa, piezas]) => ({ causa, piezas })).sort((a, b) => b.piezas - a.piezas);
}
