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

/** Retrabajo (errores que reportó un taller) y horas de diseño del periodo (sql/diseno_marcas_errores_tiempos.sql). */
export interface RetrabajoTiempo {
  errores: {
    total: number;
    abiertos: number;
    horas_resolver: number | null;
    por_disenador: { nombre: string; errores: number; abiertos: number }[];
    por_tipo: { tipo: string; errores: number }[];
    por_taller: { taller: string; errores: number }[];
    recientes: {
      id: string;
      orden_id: string;
      folio: string;
      producto: string;
      taller: string;
      tipo: string;
      descripcion: string | null;
      estado: "abierto" | "resuelto";
      solucion: string | null;
      disenador: string;
      fecha: string;
    }[];
  };
  /** null para quien no ve tiempos (vendedor). */
  tiempo: {
    horas: number;
    por_disenador: { nombre: string; horas: number; disenos: number; promedio: number | null }[];
    por_diseno: {
      orden_id: string;
      folio: string;
      cliente: string | null;
      producto: string;
      disenadores: string;
      horas: number;
      cargo: number | null;
      por_hora: number | null;
    }[];
  } | null;
}

/** null si la BD aún no tiene la función (sección oculta). */
export async function cargarRetrabajoTiempo(desde: string, hasta: string): Promise<RetrabajoTiempo | null> {
  const { data, error } = await supabase.rpc("estadisticas_retrabajo_tiempo", { p_desde: desde, p_hasta: hasta });
  if (error) {
    if (["PGRST202", "42883", "42P01"].includes(error.code)) return null;
    throw error;
  }
  return data as RetrabajoTiempo;
}

// ------------------------------------------------------------------ motivos de rechazo
/** Cambios pedidos por motivo, por diseñador y por cliente (sql/diseno_motivos_rechazo.sql). */
export interface MotivosRechazoStats {
  rechazos: number;
  sinMotivo: number;
  porMotivo: { motivo: string; n: number }[];
  porDisenador: { nombre: string; rechazos: number; motivos: Record<string, number> }[];
  porCliente: { cliente: string; rechazos: number; motivos: Record<string, number> }[];
}

/** null si falta el script o el usuario no tiene permiso. */
export async function cargarMotivosRechazo(desde: string, hasta: string): Promise<MotivosRechazoStats | null> {
  const { data, error } = await supabase.rpc("motivos_rechazo_diseno", { p_desde: desde, p_hasta: hasta });
  if (error) return null;
  const d = data as any;
  return {
    rechazos: Number(d?.rechazos ?? 0),
    sinMotivo: Number(d?.sin_motivo ?? 0),
    porMotivo: ((d?.por_motivo ?? []) as any[]).map((x) => ({ motivo: x.motivo, n: Number(x.n) })),
    porDisenador: ((d?.por_disenador ?? []) as any[]).map((x) => ({ nombre: x.nombre, rechazos: Number(x.rechazos), motivos: x.motivos ?? {} })),
    porCliente: ((d?.por_cliente ?? []) as any[]).map((x) => ({ cliente: x.cliente, rechazos: Number(x.rechazos), motivos: x.motivos ?? {} })),
  };
}

// ------------------------------------------------------------------ calificación del cliente
/** Estrellas que dio el cliente al aprobar (sql/diseno_calificacion_cliente.sql). */
export interface CalificacionesDiseno {
  calificadas: number;
  promedio: number | null;
  sinCalificar: number;
  distribucion: { estrellas: number; n: number }[];
  porDisenador: { nombre: string; n: number; promedio: number; bajas: number }[];
  ultimas: {
    ordenId: string;
    folio: string;
    cliente: string;
    producto: string;
    version: number;
    estrellas: number;
    comentario: string | null;
    fecha: string;
    disenador: string;
  }[];
}

/** null si falta el script o el usuario no tiene permiso. */
export async function cargarCalificaciones(desde: string, hasta: string): Promise<CalificacionesDiseno | null> {
  const { data, error } = await supabase.rpc("calificaciones_diseno", { p_desde: desde, p_hasta: hasta });
  if (error || !data) return null;
  const d = data as any;
  return {
    calificadas: Number(d.calificadas ?? 0),
    promedio: d.promedio == null ? null : Number(d.promedio),
    sinCalificar: Number(d.sin_calificar ?? 0),
    distribucion: ((d.distribucion ?? []) as any[]).map((x) => ({ estrellas: Number(x.estrellas), n: Number(x.n) })),
    porDisenador: ((d.por_disenador ?? []) as any[]).map((x) => ({
      nombre: x.nombre,
      n: Number(x.n),
      promedio: Number(x.promedio),
      bajas: Number(x.bajas),
    })),
    ultimas: ((d.ultimas ?? []) as any[]).map((x) => ({
      ordenId: x.orden_id,
      folio: x.folio,
      cliente: x.cliente,
      producto: x.producto,
      version: x.version,
      estrellas: Number(x.estrellas),
      comentario: x.comentario ?? null,
      fecha: x.fecha,
      disenador: x.disenador,
    })),
  };
}

/** «★★★★☆» */
export const textoEstrellas = (n: number) => "★".repeat(Math.max(0, Math.min(5, n))) + "☆".repeat(5 - Math.max(0, Math.min(5, n)));
