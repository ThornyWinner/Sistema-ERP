/**
 * muestraBordado.ts — Muestra física de bordado (sql/diseno_organizacion.sql).
 *
 * En pedidos grandes (50 piezas o más del mismo producto y color) Bordado cose una
 * muestra, sube su foto (disenos/<orden>/<detalle>/muestra-<archivo>) y el vendedor
 * registra el visto bueno del cliente. La BD no deja completar Bordado sin él (el
 * admin primario puede saltarlo). Si el cliente pide cambios, Bordado sube otra foto.
 */
import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase";
import { faltaMigracion } from "./logosCliente";

export const PIEZAS_MUESTRA = 50;

export type EstadoMuestra = "por_aprobar" | "aprobada" | "rechazada";
export const ESTADO_MUESTRA: Record<EstadoMuestra, { texto: string; clase: string }> = {
  por_aprobar: { texto: "Muestra por aprobar", clase: "bg-status-in-progress-bg text-status-in-progress-text" },
  aprobada: { texto: "Muestra aprobada", clase: "bg-status-completed-bg text-status-completed-text" },
  rechazada: { texto: "Cambios a la muestra", clase: "bg-status-pending-bg text-status-pending-text" },
};

export type CanalMuestra = "whatsapp" | "correo" | "telefono" | "presencial" | "otro";
export const CANALES_MUESTRA: Record<CanalMuestra, string> = {
  whatsapp: "WhatsApp",
  correo: "Correo",
  telefono: "Teléfono",
  presencial: "En persona",
  otro: "Otro",
};

export interface MuestraBordado {
  detalleId: string;
  ordenId: string;
  version: number;
  fotoPath: string;
  notas: string | null;
  estado: EstadoMuestra;
  subidaAt: string;
  respuestaQuien: string | null;
  respuestaCanal: CanalMuestra | null;
  respuestaComentarios: string | null;
  respuestaAt: string | null;
}

/** Muestras registradas y productos que la requieren (de una orden o todas las visibles). */
export function useMuestrasBordado(ordenId?: string, activo = true) {
  const [porDetalle, setPorDetalle] = useState<Map<string, MuestraBordado>>(new Map());
  const [requieren, setRequieren] = useState<Set<string>>(new Set());
  const [disponible, setDisponible] = useState(true);

  const recargar = useCallback(async () => {
    let q = supabase
      .from("muestras_bordado")
      .select("orden_detalle_id,orden_id,version,foto_path,notas,estado,subida_at,respuesta_quien,respuesta_canal,respuesta_comentarios,respuesta_at");
    if (ordenId) q = q.eq("orden_id", ordenId);
    const [m, r] = await Promise.all([q, supabase.rpc("productos_con_muestra", { p_orden: ordenId ?? null })]);
    if (m.error || r.error) {
      if (faltaMigracion(m.error) || faltaMigracion(r.error)) setDisponible(false);
      return;
    }
    setDisponible(true);
    setPorDetalle(
      new Map(
        ((m.data as any[]) ?? []).map((x) => [
          x.orden_detalle_id,
          {
            detalleId: x.orden_detalle_id,
            ordenId: x.orden_id,
            version: x.version,
            fotoPath: x.foto_path,
            notas: x.notas,
            estado: x.estado,
            subidaAt: x.subida_at,
            respuestaQuien: x.respuesta_quien,
            respuestaCanal: x.respuesta_canal,
            respuestaComentarios: x.respuesta_comentarios,
            respuestaAt: x.respuesta_at,
          } as MuestraBordado,
        ])
      )
    );
    setRequieren(new Set(((r.data as any[]) ?? []).map((x) => x.orden_detalle_id)));
  }, [ordenId]);

  useEffect(() => {
    if (activo) void recargar();
  }, [activo, recargar]);

  return { porDetalle, requieren, disponible, recargar };
}

const extension = (nombre: string) => (nombre.split(".").pop() || "").toLowerCase().replace(/[^a-z0-9]/g, "");

export async function subirMuestra(ordenId: string, detalleId: string, foto: File, notas: string) {
  if (!["png", "jpg", "jpeg", "webp", "heic"].includes(extension(foto.name))) throw new Error("La foto debe ser PNG, JPG, WEBP o HEIC.");
  if (foto.size > 20 * 1024 * 1024) throw new Error("La foto pasa de 20 MB.");
  const ruta = `${ordenId}/${detalleId}/muestra-${Date.now()}.${extension(foto.name)}`;
  const subida = await supabase.storage.from("disenos").upload(ruta, foto, { contentType: foto.type || "image/jpeg", upsert: false });
  if (subida.error) throw subida.error;
  const { error } = await supabase.rpc("subir_muestra_bordado", { p_detalle: detalleId, p_archivo: ruta, p_notas: notas.trim() || null });
  if (error) {
    await supabase.storage.from("disenos").remove([ruta]);
    throw error;
  }
}

export async function responderMuestra(detalleId: string, aprobada: boolean, quien: string, canal: CanalMuestra, comentarios: string) {
  const { error } = await supabase.rpc("responder_muestra_bordado", {
    p_detalle: detalleId,
    p_aprobada: aprobada,
    p_quien: quien.trim() || null,
    p_canal: canal,
    p_comentarios: comentarios.trim() || null,
  });
  if (error) throw error;
}

export async function enlaceMuestra(ruta: string, segundos = 3600) {
  const { data, error } = await supabase.storage.from("disenos").createSignedUrl(ruta, segundos);
  if (error || !data) throw error ?? new Error("No se pudo generar el enlace");
  return data.signedUrl;
}
