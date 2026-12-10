/**
 * aprobacionPublica.ts — El cliente aprueba el boceto desde un enlace, sin iniciar
 * sesión (sql/aprobacion_enlace_revision.sql).
 *
 *  Lado del vendedor:
 *   - prepararEnlaceAprobacion(): al enviar el boceto genera un enlace firmado de 30 días
 *     a la imagen (el bucket sigue privado) y devuelve la URL /aprobar-diseno/<token>.
 *     Reenviar renueva la imagen y conserva el mismo enlace.
 *   - useEnlacesAprobacion(): cuándo abrió el cliente cada enlace.
 *  Lado del cliente (/aprobar-diseno/:token):
 *   - cargarPropuestaPublica() y responderPropuestaPublica(): la BD valida todo y solo
 *     acepta una respuesta por versión.
 */
import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase";
import type { MarcaBoceto, MotivoRechazo, PropuestaDiseno } from "./disenos";
import { enlacePublico } from "./urlPublica";

/** Vigencia de la imagen en el enlace del cliente. */
export const DIAS_ENLACE = 30;

export const urlAprobacion = (token: string) => enlacePublico(`/aprobar-diseno/${token}`);

const faltaFuncion = (err: any) => ["PGRST202", "42883", "PGRST205", "42P01"].includes(err?.code);

/**
 * Crea o renueva el enlace de aprobación de una versión. Devuelve la URL para el cliente,
 * o null si la BD aún no tiene sql/aprobacion_enlace_revision.sql (se usa el enlace directo).
 * `ruta` es el archivo que verá el cliente: la copia con marca de agua (lib/marcaAgua.ts)
 * o el PDF original.
 */
export async function prepararEnlaceAprobacion(p: PropuestaDiseno, ruta = p.archivoPath): Promise<string | null> {
  const segundos = DIAS_ENLACE * 24 * 3600;
  const { data: firmado, error: errFirma } = await supabase.storage.from("disenos").createSignedUrl(ruta, segundos);
  if (errFirma || !firmado) throw errFirma ?? new Error("No se pudo generar el enlace del boceto");
  const { data, error } = await supabase.rpc("preparar_enlace_aprobacion", {
    p_id: p.id,
    p_url: firmado.signedUrl,
    p_segundos: segundos,
  });
  if (error) {
    if (faltaFuncion(error)) return null;
    throw error;
  }
  return urlAprobacion(data as string);
}

export interface EnlaceAprobacion {
  propuestaId: string;
  abiertoAt: string | null;
  ultimoAbiertoAt: string | null;
  vecesAbierto: number;
  urlExpira: string;
}

/** Enlaces de las propuestas de una orden (solo los ve quien puede editarla). */
export function useEnlacesAprobacion(ordenId: string, activo = true) {
  const [porPropuesta, setPorPropuesta] = useState<Map<string, EnlaceAprobacion>>(new Map());

  const recargar = useCallback(async () => {
    const { data, error } = await supabase
      .from("enlaces_aprobacion")
      .select("propuesta_id,abierto_at,ultimo_abierto_at,veces_abierto,url_expira")
      .eq("orden_id", ordenId);
    if (error) return; // sin la migración o sin permiso: no se muestra
    setPorPropuesta(
      new Map(
        ((data as any[]) ?? []).map((r) => [
          r.propuesta_id,
          {
            propuestaId: r.propuesta_id,
            abiertoAt: r.abierto_at,
            ultimoAbiertoAt: r.ultimo_abierto_at,
            vecesAbierto: r.veces_abierto,
            urlExpira: r.url_expira,
          },
        ])
      )
    );
  }, [ordenId]);

  useEffect(() => {
    if (activo) void recargar();
  }, [activo, recargar]);

  return { porPropuesta, recargar };
}

// ---------------------------------------------------------------- página pública

export interface PropuestaPublica {
  empresa?: string;
  folio: string;
  cliente?: string;
  vendedor?: string;
  producto: string;
  color?: string;
  piezas: number;
  tallas: { talla: string; piezas: number }[];
  fechaEntrega?: string;
  version: number;
  estado: "por_enviar" | "enviada" | "aprobada" | "rechazada" | "reemplazada";
  pendiente: boolean;
  cancelada: boolean;
  url: string | null;
  esPdf: boolean;
  vencido: boolean;
  respuesta: { fecha: string; quien: string | null; comentarios: string | null; canal: string | null } | null;
  hayNueva: boolean;
  nuevaToken: string | null;
}

/** null = el enlace no existe. */
export async function cargarPropuestaPublica(token: string): Promise<PropuestaPublica | null> {
  const { data, error } = await supabase.rpc("propuesta_publica", { p_token: token });
  if (error) throw error;
  if (!data) return null;
  const d = data as any;
  return {
    empresa: d.empresa ?? undefined,
    folio: d.folio,
    cliente: d.cliente ?? undefined,
    vendedor: d.vendedor ?? undefined,
    producto: d.producto,
    color: d.color ?? undefined,
    piezas: Number(d.piezas ?? 0),
    tallas: (d.tallas ?? []).map((t: any) => ({ talla: t.talla, piezas: Number(t.piezas) })),
    fechaEntrega: d.fecha_entrega ?? undefined,
    version: d.version,
    estado: d.estado,
    pendiente: !!d.pendiente,
    cancelada: !!d.cancelada,
    url: d.url ?? null,
    esPdf: !!d.es_pdf,
    vencido: !!d.vencido,
    respuesta: d.respuesta ?? null,
    hayNueva: !!d.hay_nueva,
    nuevaToken: d.nueva_token ?? null,
  };
}

export async function responderPropuestaPublica(
  token: string,
  r: { aprobada: boolean; nombre: string; comentarios: string; marcas?: MarcaBoceto[]; motivos?: MotivoRechazo[] }
): Promise<{ estado: "aprobada" | "rechazada"; nombre: string }> {
  const base = {
    p_token: token,
    p_aprobada: r.aprobada,
    p_nombre: r.nombre.trim(),
    p_comentarios: r.comentarios.trim() || null,
  };
  const marcas = !r.aprobada && r.marcas?.length ? r.marcas.map((m) => ({ x: m.x, y: m.y, texto: m.texto.trim() })) : null;
  const motivos = !r.aprobada && r.motivos?.length ? r.motivos : null;
  const conMarcas = marcas ? { ...base, p_marcas: marcas } : base;
  let { data, error } = await supabase.rpc("responder_propuesta_publica", motivos ? { ...conMarcas, p_motivos: motivos } : conMarcas);
  // Sin sql/diseno_motivos_rechazo.sql la función no recibe motivos: se reintenta sin ellos.
  if (error && motivos && faltaFuncion(error)) ({ data, error } = await supabase.rpc("responder_propuesta_publica", conMarcas));
  // Sin sql/diseno_marcas_errores_tiempos.sql la función no recibe marcas: el texto
  // numerado ya va en los comentarios, así que se reintenta sin ellas.
  if (error && marcas && faltaFuncion(error)) ({ data, error } = await supabase.rpc("responder_propuesta_publica", base));
  if (error) throw new Error(error.message);
  return data as { estado: "aprobada" | "rechazada"; nombre: string };
}

// ---------------------------------------------------------------- calificación (#9)
/** Calificación del diseño aprobado (sql/diseno_calificacion_cliente.sql). */
export interface CalificacionPublica {
  /** Aprobado, sin calificar y dentro de los 30 días. */
  puede: boolean;
  estrellas: number | null;
  comentario: string | null;
}

/** null si el enlace no existe o falta el script (la página simplemente no la muestra). */
export async function cargarCalificacionPublica(token: string): Promise<CalificacionPublica | null> {
  const { data, error } = await supabase.rpc("calificacion_diseno_publica", { p_token: token });
  if (error || !data) return null;
  const d = data as any;
  return { puede: !!d.puede, estrellas: d.estrellas ?? null, comentario: d.comentario ?? null };
}

export async function calificarDisenoPublico(token: string, estrellas: number, comentario: string) {
  const { error } = await supabase.rpc("calificar_diseno_publico", {
    p_token: token,
    p_estrellas: estrellas,
    p_comentario: comentario.trim() || null,
  });
  if (error) throw new Error(error.message);
}
