/**
 * conversacion.ts — Conversación interna por producto (plan de Diseño, mejora #6;
 * sql/diseno_conversacion_partida.sql).
 *
 * Un hilo por partida entre vendedor, Diseño, administración y los talleres del producto,
 * con menciones (avisan aunque la persona no siga la partida) y un adjunto por mensaje
 * (bucket «disenos», <orden>/<partida>/msg-…). Los mensajes no se editan ni se borran.
 */
import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase";
import { useCambiosEnVivo } from "./enVivo";
import { idsGrupoDiseno } from "./grupoDiseno";
import type { Orden, ProductoOrden } from "../data/modelo";

export interface MensajePartida {
  id: string;
  autorId: string | null;
  autorNombre: string;
  autorRol: string | null;
  texto: string;
  menciones: { id: string; nombre: string }[];
  adjuntoPath: string | null;
  adjuntoNombre: string | null;
  adjuntoTipo: string | null;
  createdAt: string;
  mio: boolean;
}

export interface ParticipantePartida {
  id: string;
  nombre: string;
  rol: string;
}

export interface SinLeerPartida {
  sinLeer: number;
  /** De los sin leer, en cuántos me mencionaron. */
  menciones: number;
  total: number;
}

export const ROL_CORTO: Record<string, string> = {
  admin_primario: "Administración",
  admin_secundario: "Administración",
  vendedor: "Ventas",
  disenador: "Diseño",
  sublimador: "Sublimación",
  bordador: "Bordado",
  costurera: "Costura",
  cortador: "Corte",
};

export const ADJUNTO_MAX = 20 * 1024 * 1024;
export const ADJUNTO_ACCEPT =
  ".png,.jpg,.jpeg,.webp,.gif,.heic,.pdf,.ai,.cdr,.eps,.svg,.psd,.zip,.dst,.pes,.emb,.xls,.xlsx,.doc,.docx,.csv,.txt";
const EXT_VALIDA = /\.(png|jpe?g|webp|gif|heic|pdf|ai|cdr|eps|svg|psd|zip|dst|pes|emb|xlsx?|docx?|csv|txt)$/i;

/** Sin sql/diseno_conversacion_partida.sql. */
export const faltaConversacion = (err: any) => ["PGRST202", "42883", "42P01", "PGRST205"].includes(err?.code);

export async function cargarMensajes(detalleId: string): Promise<MensajePartida[]> {
  const { data, error } = await supabase.rpc("mensajes_partida", { p_detalle: detalleId });
  if (error) throw error;
  return ((data as any[]) ?? []).map((r) => ({
    id: r.id,
    autorId: r.autor_id,
    autorNombre: r.autor_nombre,
    autorRol: r.autor_rol,
    texto: r.texto ?? "",
    menciones: r.menciones ?? [],
    adjuntoPath: r.adjunto_path,
    adjuntoNombre: r.adjunto_nombre,
    adjuntoTipo: r.adjunto_tipo,
    createdAt: r.created_at,
    mio: !!r.mio,
  }));
}

export async function cargarParticipantes(detalleId: string): Promise<ParticipantePartida[]> {
  const { data, error } = await supabase.rpc("participantes_partida", { p_detalle: detalleId });
  if (error) throw error;
  return ((data as any[]) ?? []).map((r) => ({ id: r.id, nombre: r.nombre, rol: r.rol }));
}

export async function marcarLeidos(detalleId: string) {
  await supabase.rpc("marcar_mensajes_leidos", { p_detalle: detalleId });
}

export function validarAdjunto(f: File): string | null {
  if (f.size > ADJUNTO_MAX) return "El archivo pasa de 20 MB.";
  if (!EXT_VALIDA.test(f.name)) return "Ese tipo de archivo no se puede adjuntar.";
  return null;
}

/** Sube el adjunto (si hay) y envía el mensaje. */
export async function enviarMensaje(p: {
  ordenId: string;
  detalleId: string;
  texto: string;
  menciones: string[];
  adjunto?: File | null;
}) {
  let ruta: string | null = null;
  if (p.adjunto) {
    const err = validarAdjunto(p.adjunto);
    if (err) throw new Error(err);
    const limpio = p.adjunto.name
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-zA-Z0-9._-]+/g, "_")
      .slice(-80);
    ruta = `${p.ordenId}/${p.detalleId}/msg-${Date.now()}-${limpio}`;
    const { error } = await supabase.storage
      .from("disenos")
      .upload(ruta, p.adjunto, { contentType: p.adjunto.type || "application/octet-stream", upsert: false });
    if (error) throw error;
  }
  const { error } = await supabase.rpc("enviar_mensaje_partida", {
    p_detalle: p.detalleId,
    p_texto: p.texto,
    p_menciones: p.menciones,
    p_adjunto: ruta,
    p_adjunto_nombre: p.adjunto?.name ?? null,
    p_adjunto_tipo: p.adjunto?.type || null,
  });
  if (error) {
    if (ruta) await supabase.storage.from("disenos").remove([ruta]);
    throw error;
  }
}

export async function enlaceAdjunto(path: string, descarga?: string): Promise<string> {
  const { data, error } = await supabase.storage
    .from("disenos")
    .createSignedUrl(path, 3600, descarga ? { download: descarga } : undefined);
  if (error) throw error;
  return data.signedUrl;
}

export const esImagenAdjunto = (m: Pick<MensajePartida, "adjuntoTipo" | "adjuntoPath">) =>
  /^image\/(png|jpe?g|webp|gif)$/i.test(m.adjuntoTipo ?? "") || /\.(png|jpe?g|webp|gif)$/i.test(m.adjuntoPath ?? "");

/**
 * Mensajes sin leer por partida (de una orden o de todas las visibles), en vivo.
 * `disponible` = false sin la migración (los botones no se muestran).
 */
export function useMensajesSinLeer(ordenId?: string | null, activo = true) {
  const [porDetalle, setPorDetalle] = useState<Map<string, SinLeerPartida>>(new Map());
  const [disponible, setDisponible] = useState(true);

  const recargar = useCallback(async () => {
    const { data, error } = await supabase.rpc("mensajes_sin_leer", { p_orden: ordenId ?? null });
    if (error) {
      if (faltaConversacion(error)) setDisponible(false);
      return;
    }
    setDisponible(true);
    const m = new Map<string, SinLeerPartida>();
    for (const r of (data as any[]) ?? [])
      m.set(r.orden_detalle_id, { sinLeer: Number(r.sin_leer), menciones: Number(r.menciones), total: Number(r.total) });
    setPorDetalle(m);
  }, [ordenId]);

  useEffect(() => {
    if (activo) void recargar();
  }, [activo, recargar]);

  useCambiosEnVivo(
    "mensajes-partida",
    [{ tabla: "mensajes_partida", ...(ordenId ? { filtro: `orden_id=eq.${ordenId}` } : {}) }],
    () => void recargar(),
    activo && disponible
  );

  return { porDetalle, disponible, recargar };
}

/**
 * Partida donde vive el hilo de un producto. Las tallas de una misma prenda (grupo de
 * Diseño, lib/grupoDiseno.ts) comparten uno: el de la partida que ya tiene mensajes o, si
 * ninguna, la primera del grupo en el orden de la orden.
 */
export function hiloDe(orden: Orden, producto: ProductoOrden, conMensajes: (detalleId: string) => boolean): string {
  const ids = new Set(idsGrupoDiseno(orden, producto));
  const enOrden = orden.productos.map((p) => p.id).filter((id) => ids.has(id));
  return enOrden.find(conMensajes) ?? enOrden[0] ?? producto.id;
}
