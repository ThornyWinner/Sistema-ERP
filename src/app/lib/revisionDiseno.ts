/**
 * revisionDiseno.ts — Revisión técnica del archivo final antes de terminar Diseño
 * (sql/aprobacion_enlace_revision.sql).
 *
 * Con el diseño ya aprobado por el cliente, el diseñador marca una lista que depende de
 * los talleres del producto: textos en curvas, escala 1:1, ortografía, colores, editable
 * guardado; espejo, resolución, perfil y sangrado (Sublimación); ponchado probado, letra
 * mínima y puntadas (Bordado); ubicación en el molde (Corte). La lista sale de la BD
 * (private.items_revision), que además no deja terminar Diseño sin completarla para la
 * versión aprobada vigente. Si Diseño sube una versión nueva, hay que revisar otra vez.
 */
import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase";

export interface ItemRevision {
  clave: string;
  grupo: string;
  texto: string;
}

export interface RevisionDiseno {
  items: ItemRevision[];
  marcados: string[];
  notas: string | null;
  completa: boolean;
  /** ¿Hay una versión aprobada? (sin ella no se puede revisar) */
  aprobada: boolean;
  /** Había una revisión, pero de una versión anterior. */
  desactualizada: boolean;
  revisadoAt: string | null;
  revisadoPor: string | null;
}

export async function cargarRevision(detalleId: string): Promise<RevisionDiseno> {
  const { data, error } = await supabase.rpc("revision_diseno", { p_detalle: detalleId });
  if (error) throw error;
  const d = data as any;
  return {
    items: d.items ?? [],
    marcados: d.marcados ?? [],
    notas: d.notas ?? null,
    completa: !!d.completa,
    aprobada: !!d.aprobada,
    desactualizada: !!d.desactualizada,
    revisadoAt: d.revisado_at ?? null,
    revisadoPor: d.revisado_por ?? null,
  };
}

export async function guardarRevision(detalleId: string, marcados: string[], notas: string) {
  const { data, error } = await supabase.rpc("guardar_revision_diseno", {
    p_detalle: detalleId,
    p_marcados: marcados,
    p_notas: notas.trim() || null,
  });
  if (error) throw error;
  return data as { completa: boolean; faltan: number };
}

/** Revisiones guardadas (para las tarjetas): por producto, la versión revisada y si quedó completa. */
export function useRevisiones() {
  const [porDetalle, setPorDetalle] = useState<Map<string, { propuestaId: string | null; completa: boolean }>>(new Map());
  const [disponible, setDisponible] = useState(true);

  const recargar = useCallback(async () => {
    const { data, error } = await supabase.from("revisiones_diseno").select("orden_detalle_id,propuesta_id,completa");
    if (error) {
      setDisponible(false);
      return;
    }
    setDisponible(true);
    setPorDetalle(
      new Map(((data as any[]) ?? []).map((r) => [r.orden_detalle_id, { propuestaId: r.propuesta_id, completa: r.completa }]))
    );
  }, []);

  useEffect(() => {
    void recargar();
  }, [recargar]);

  return { porDetalle, disponible, recargar };
}
