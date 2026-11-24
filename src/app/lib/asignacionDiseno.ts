/**
 * asignacionDiseno.ts — Diseñador responsable de cada producto y semáforo de entrega
 * (sql/diseno_organizacion.sql).
 *
 * El diseñador asignado se guarda en produccion_taller.usuario_id (renglón de Diseño).
 * Lo asigna Diseño o el admin primario; el asignado recibe aviso. El tablero se ordena
 * por fecha de entrega con un semáforo y muestra la carga de trabajo por diseñador.
 */
import { useEffect, useState } from "react";
import { supabase } from "./supabase";
import { hoyISO } from "./fechas";

export interface Disenador {
  id: string;
  nombre: string;
}

export function useDisenadores(activo = true) {
  const [disenadores, setDisenadores] = useState<Disenador[]>([]);
  const [disponible, setDisponible] = useState(true);
  useEffect(() => {
    if (!activo) return;
    supabase.rpc("disenadores_activos").then(({ data, error }) => {
      if (error) {
        setDisponible(false);
        return;
      }
      setDisponible(true);
      setDisenadores(((data as any[]) ?? []).map((d) => ({ id: d.id, nombre: d.nombre })));
    });
  }, [activo]);
  return { disenadores, disponible };
}

export async function asignarDisenador(detalleId: string, usuarioId: string | null) {
  const { error } = await supabase.rpc("asignar_disenador", { p_detalle: detalleId, p_usuario: usuarioId });
  if (error) throw error;
}

export type Semaforo = "vencido" | "rojo" | "amarillo" | "verde" | "sin_fecha";

/** Días naturales que faltan para la entrega (negativo = ya pasó). */
export function diasParaEntrega(fechaEntrega: string | undefined): number | null {
  if (!fechaEntrega) return null;
  const hoy = new Date(hoyISO() + "T00:00:00");
  const f = new Date(fechaEntrega.slice(0, 10) + "T00:00:00");
  if (isNaN(f.getTime())) return null;
  return Math.round((f.getTime() - hoy.getTime()) / 86400000);
}

/**
 * Diseño va primero en la cadena: necesita terminar con margen para producir.
 * Rojo: entrega en 3 días o menos; amarillo: 4 a 7; verde: más de 7.
 */
export function semaforoEntrega(fechaEntrega: string | undefined): Semaforo {
  const d = diasParaEntrega(fechaEntrega);
  if (d === null) return "sin_fecha";
  if (d < 0) return "vencido";
  if (d <= 3) return "rojo";
  if (d <= 7) return "amarillo";
  return "verde";
}

export const SEMAFORO: Record<Semaforo, { texto: (d: number | null) => string; clase: string; punto: string }> = {
  vencido: {
    texto: (d) => `Entrega vencida hace ${Math.abs(d ?? 0)} día(s)`,
    clase: "bg-status-pending-bg text-status-pending-text",
    punto: "bg-red-600",
  },
  rojo: {
    texto: (d) => (d === 0 ? "Se entrega hoy" : `Entrega en ${d} día(s)`),
    clase: "bg-status-pending-bg text-status-pending-text",
    punto: "bg-red-500",
  },
  amarillo: {
    texto: (d) => `Entrega en ${d} días`,
    clase: "bg-status-in-progress-bg text-status-in-progress-text",
    punto: "bg-amber-500",
  },
  verde: {
    texto: (d) => `Entrega en ${d} días`,
    clase: "bg-status-completed-bg text-status-completed-text",
    punto: "bg-emerald-500",
  },
  sin_fecha: { texto: () => "Sin fecha de entrega", clase: "bg-secondary text-muted-foreground", punto: "bg-neutral-400" },
};
