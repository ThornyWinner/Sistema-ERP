/**
 * cargaTalleres.ts — Carga de cada taller y fecha de entrega sugerida (sql/carga_talleres.sql).
 *
 * La cola de cada taller es lo que falta por hacer de sus órdenes vivas; la capacidad
 * (piezas por día) es la que fije el admin o, si no, la mayor entre lo reportado en la
 * tableta y lo terminado los últimos 30 días. La fecha sugerida recorre los talleres de la orden en
 * secuencia y por FIFO, y cuenta días hábiles (sin domingos ni días inhábiles).
 *
 * Bordado (sql/bordado_mejoras.sql): con bordadoras registradas se mide en horas de cabeza
 * (piezas × minutos según las puntadas del logo) y su capacidad sale de las máquinas
 * (cabezas × jornada × eficiencia); ahí no se fija capacidad a mano.
 */
import { useEffect, useRef, useState } from "react";
import { supabase } from "./supabase";
import type { Taller } from "../data/modelo";

export const NOMBRE_TALLER: Record<string, string> = {
  diseno: "Diseño",
  sublimacion: "Sublimación",
  corte: "Corte",
  costura: "Costura",
  bordado: "Bordado",
};

export type FuenteCapacidad = "manual" | "tableta" | "terminadas" | "maquinas" | null;

export interface CargaTaller {
  taller_id: string;
  taller: string;
  unidad: "piezas" | "diseños" | "horas";
  partidas_pendientes: number;
  pendiente: number;
  capacidad_reportada: number | null;
  dias_reportados: number;
  capacidad_terminadas: number | null;
  dias_terminadas: number;
  capacidad_manual: number | null;
  capacidad: number | null;
  fuente: FuenteCapacidad;
  dias_cola: number | null;
  libre_el: string | null;
}

export interface TallerSugerencia {
  taller: string;
  unidad: string;
  nuevas: number;
  pendiente: number;
  capacidad: number | null;
  fuente: FuenteCapacidad;
  dias_cola: number | null;
  inicio: number;
  fin: number;
  sin_datos: boolean;
}

export interface SugerenciaEntrega {
  fecha: string;
  dias_habiles: number;
  dias_produccion: number;
  colchon: number;
  talleres: TallerSugerencia[];
}

export const TEXTO_FUENTE: Record<Exclude<FuenteCapacidad, null>, string> = {
  manual: "fijada a mano",
  tableta: "reportes de la tableta",
  terminadas: "partidas terminadas",
  maquinas: "bordadoras activas (cabezas × jornada × eficiencia)",
};

const num = (v: unknown) => (v == null ? null : Number(v));

function faltaScript(e: { message: string; code?: string }) {
  return e.code === "PGRST202" || e.code === "42883" || /Could not find|does not exist/i.test(e.message)
    ? "Falta aplicar sql/costeo_ordenes.sql y sql/carga_talleres.sql en la base de datos."
    : e.message;
}

export async function cargarCargaTalleres(): Promise<CargaTaller[]> {
  const { data, error } = await supabase.rpc("carga_talleres");
  if (error) throw new Error(faltaScript(error));
  return ((data ?? []) as any[]).map((x) => ({
    ...x,
    partidas_pendientes: Number(x.partidas_pendientes ?? 0),
    pendiente: Number(x.pendiente ?? 0),
    capacidad_reportada: num(x.capacidad_reportada),
    dias_reportados: Number(x.dias_reportados ?? 0),
    capacidad_terminadas: num(x.capacidad_terminadas),
    dias_terminadas: Number(x.dias_terminadas ?? 0),
    capacidad_manual: num(x.capacidad_manual),
    capacidad: num(x.capacidad),
    dias_cola: num(x.dias_cola),
  }));
}

export async function guardarCapacidadManual(tallerId: string, capacidad: number | null) {
  const { error } = await supabase.from("talleres").update({ capacidad_diaria: capacidad }).eq("id", tallerId);
  if (error) throw new Error(faltaScript(error));
}

export interface PartidaParaSugerencia {
  talleres: Taller[];
  cantidad: number;
  /** Puntadas por pieza (Bordado); sin ellas se usan las supuestas de Ajustes de Diseño. */
  puntadas?: number | null;
}

export async function sugerirFechaEntrega(partidas: PartidaParaSugerencia[]): Promise<SugerenciaEntrega> {
  const { data, error } = await supabase.rpc("sugerir_fecha_entrega", { p_partidas: partidas });
  if (error) throw new Error(faltaScript(error));
  const d = data as any;
  return {
    fecha: d.fecha,
    dias_habiles: Number(d.dias_habiles),
    dias_produccion: Number(d.dias_produccion),
    colchon: Number(d.colchon),
    talleres: (d.talleres ?? []).map((t: any) => ({
      ...t,
      nuevas: Number(t.nuevas),
      pendiente: Number(t.pendiente ?? 0),
      capacidad: num(t.capacidad),
      dias_cola: num(t.dias_cola),
      inicio: Number(t.inicio),
      fin: Number(t.fin),
    })),
  };
}

/**
 * Sugerencia que se recalcula (con espera de 600 ms) cuando cambian los productos de la
 * orden. Devuelve null si no hay productos que pasen por talleres.
 */
export function useSugerenciaEntrega(partidas: PartidaParaSugerencia[], activo: boolean) {
  const [sugerencia, setSugerencia] = useState<SugerenciaEntrega | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);
  const clave = JSON.stringify(partidas.filter((p) => p.talleres.length && p.cantidad > 0));
  const ultima = useRef(0);

  useEffect(() => {
    const validas = JSON.parse(clave) as PartidaParaSugerencia[];
    if (!activo || !validas.length) {
      ultima.current++;
      setSugerencia(null);
      setError(null);
      setCargando(false);
      return;
    }
    const id = ++ultima.current;
    setCargando(true);
    const t = setTimeout(() => {
      sugerirFechaEntrega(validas)
        .then((s) => {
          if (id !== ultima.current) return;
          setSugerencia(s);
          setError(null);
        })
        .catch((e) => id === ultima.current && setError((e as Error).message))
        .finally(() => id === ultima.current && setCargando(false));
    }, 600);
    return () => clearTimeout(t);
  }, [clave, activo]);

  return { sugerencia, error, cargando };
}

/** "1.5 días" / "1 día" / "medio día". */
export function textoDias(d: number | null): string {
  if (d == null) return "—";
  if (d > 0 && d < 0.75) return "menos de un día";
  const r = Math.round(d * 2) / 2;
  return `${r.toLocaleString("es-MX")} ${r === 1 ? "día" : "días"}`;
}
