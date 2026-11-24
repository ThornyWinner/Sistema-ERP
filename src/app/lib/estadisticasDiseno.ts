/**
 * estadisticasDiseno.ts — Rondas de aprobación y tiempos de respuesta del cliente
 * (public.estadisticas_diseno en sql/diseno_biblioteca_fichas.sql).
 *
 * Una "ronda" es cada versión del boceto que se le mostró al cliente. El periodo se
 * cuenta por la fecha en que se registró la aprobación. Cada usuario ve solo lo de las
 * órdenes que puede ver (el vendedor, las suyas).
 */
import { supabase } from "./supabase";

/** Horas que se le dan al cliente para responder antes de avisar al vendedor. */
export const HORAS_SIN_RESPUESTA = 48;

export interface EstadisticasDiseno {
  resumen: {
    aprobados: number;
    rondas_promedio: number | null;
    primera_ronda_pct: number | null;
    dias_hasta_aprobacion: number | null;
    respuestas: number;
    cambios_pedidos: number;
    horas_respuesta_cliente: number | null;
    versiones_subidas: number;
    esperando: number;
    esperando_48h: number;
  };
  distribucion: { rondas: number; productos: number }[] | null;
  por_disenador: { nombre: string; aprobados: number; rondas_promedio: number; primera_ronda_pct: number; versiones_subidas: number }[] | null;
  por_vendedor: { nombre: string; respuestas: number; horas_respuesta: number | null; esperando_48h: number }[] | null;
  por_cliente: { cliente: string; aprobados: number; rondas_promedio: number; max_rondas: number }[] | null;
  esperando:
    | {
        id: string;
        orden_id: string;
        folio: string;
        cliente: string;
        producto: string;
        version: number;
        vendedor: string | null;
        enviada_at: string;
        horas: number;
      }[]
    | null;
  ultimos_cambios: { folio: string; cliente: string; version: number; cambios: string; fecha: string }[] | null;
}

export async function cargarEstadisticasDiseno(desde: string, hasta: string): Promise<EstadisticasDiseno> {
  const { data, error } = await supabase.rpc("estadisticas_diseno", { p_desde: desde, p_hasta: hasta });
  if (error) throw error;
  return data as EstadisticasDiseno;
}

/** Horas desde que se mandó el boceto, o null si no se ha enviado. */
export function horasEsperando(enviadaAt: string | null | undefined): number | null {
  if (!enviadaAt) return null;
  return Math.floor((Date.now() - new Date(enviadaAt).getTime()) / 3_600_000);
}

/** "3 h", "2 días", "5 días". */
export function textoEspera(horas: number): string {
  if (horas < 24) return `${horas} h`;
  const dias = Math.floor(horas / 24);
  return `${dias} ${dias === 1 ? "día" : "días"}`;
}
