/**
 * galeria.ts — Galería de trabajos aprobados (sql/diseno_galeria.sql).
 *
 * La última versión aprobada de cada producto, con el giro del cliente, la técnica
 * (sublimación / bordado, por los talleres que recorre) y la prenda. El vendedor la usa
 * para enseñar ejemplos; Diseño (y quien puede ligar logos a la orden) copia uno como
 * referencia de un producto nuevo («Usar como base»).
 *
 * Permiso del cliente (clientes.permiso_galeria):
 *   permitido → se enseña a otros clientes y sirve de base para cualquiera;
 *   privado   → no se enseña; solo sirve de base para el mismo cliente;
 *   null      → aún no se pregunta (igual que privado para usarlo de base).
 */
import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase";
import { faltaMigracion } from "./logosCliente";
import { subirReferencia } from "./solicitudDiseno";

export type PermisoGaleria = "permitido" | "privado" | null;
export type TecnicaGaleria = "sublimacion" | "bordado";

export const TECNICAS_GALERIA: Record<TecnicaGaleria, string> = {
  sublimacion: "Sublimación",
  bordado: "Bordado",
};

export const PERMISOS_GALERIA: Record<"permitido" | "privado" | "sin", { texto: string; ayuda: string; clase: string }> = {
  permitido: {
    texto: "Se puede enseñar",
    ayuda: "El cliente aceptó que sus diseños se enseñen y sirvan de base para otros.",
    clase: "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300",
  },
  privado: {
    texto: "Privado",
    ayuda: "No se enseña a otros clientes; solo sirve de base para el mismo cliente.",
    clase: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300",
  },
  sin: {
    texto: "Pregunta antes de enseñarlo",
    ayuda: "Aún no se le pregunta al cliente. Solo sirve de base para el mismo cliente.",
    clase: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  },
};
export const clavePermiso = (p: PermisoGaleria) => (p ?? "sin") as keyof typeof PERMISOS_GALERIA;

export interface TrabajoGaleria {
  propuestaId: string;
  ordenId: string;
  folio: string;
  detalleId: string;
  version: number;
  archivoPath: string;
  notas: string | null;
  aprobadaAt: string;
  clienteId: string | null;
  cliente: string;
  giro: string | null;
  permiso: PermisoGaleria;
  prenda: string | null;
  producto: string;
  color: string | null;
  cantidad: number;
  tecnicas: TecnicaGaleria[];
  disenador: string | null;
  oculta: boolean;
  usos: number;
  esMiOrden: boolean;
}

const desdeFila = (r: any): TrabajoGaleria => ({
  propuestaId: r.propuesta_id,
  ordenId: r.orden_id,
  folio: r.folio ?? "",
  detalleId: r.orden_detalle_id,
  version: r.version,
  archivoPath: r.archivo_path,
  notas: r.notas ?? null,
  aprobadaAt: r.aprobada_at,
  clienteId: r.cliente_id ?? null,
  cliente: r.cliente ?? "Sin cliente",
  giro: r.giro ?? null,
  permiso: r.permiso_galeria ?? null,
  prenda: r.prenda ?? null,
  producto: r.producto ?? "Producto",
  color: r.color ?? null,
  cantidad: r.cantidad ?? 0,
  tecnicas: (r.tecnicas ?? []) as TecnicaGaleria[],
  disenador: r.disenador ?? null,
  oculta: !!r.oculta,
  usos: r.usos ?? 0,
  esMiOrden: !!r.es_mi_orden,
});

export function useGaleriaDisenos(activo = true) {
  const [trabajos, setTrabajos] = useState<TrabajoGaleria[]>([]);
  const [cargando, setCargando] = useState(true);
  const [disponible, setDisponible] = useState(true);

  const recargar = useCallback(async () => {
    const { data, error } = await supabase.rpc("galeria_disenos");
    setCargando(false);
    if (error) {
      if (faltaMigracion(error)) setDisponible(false);
      return;
    }
    setDisponible(true);
    setTrabajos(((data as any[]) ?? []).map(desdeFila));
  }, []);

  useEffect(() => {
    if (activo) void recargar();
  }, [activo, recargar]);

  return { trabajos, cargando, disponible, recargar };
}

export const esPdfGaleria = (t: Pick<TrabajoGaleria, "archivoPath">) => t.archivoPath.toLowerCase().endsWith(".pdf");

/** ¿Se puede usar este trabajo como base para un producto de este cliente? */
export function puedeUsarComoBase(t: TrabajoGaleria, clienteDestino: string | null | undefined): boolean {
  return t.permiso === "permitido" || (!!t.clienteId && t.clienteId === clienteDestino);
}

export async function guardarGaleriaCliente(clienteId: string, giro: string, permiso: PermisoGaleria) {
  const { error } = await supabase.rpc("guardar_galeria_cliente", { p_cliente: clienteId, p_giro: giro.trim() || null, p_permiso: permiso });
  if (error) throw error;
}

export async function ocultarEnGaleria(propuestaId: string, oculta: boolean) {
  const { error } = await supabase.rpc("ocultar_en_galeria", { p_propuesta: propuestaId, p_oculta: oculta });
  if (error) throw error;
}

/**
 * Copia el boceto aprobado como archivo de referencia del producto destino. Primero se
 * registra (la base revisa el permiso del cliente) y luego se sube la copia.
 */
export async function usarComoBase(t: TrabajoGaleria, destino: { ordenId: string; detalleId: string }) {
  const { error } = await supabase.rpc("registrar_diseno_base", { p_detalle: destino.detalleId, p_propuesta: t.propuestaId });
  if (error) throw error;
  const { data, error: e2 } = await supabase.storage.from("disenos").download(t.archivoPath);
  if (e2 || !data) throw e2 ?? new Error("No se pudo descargar el diseño");
  const ext = (t.archivoPath.split(".").pop() || "png").toLowerCase();
  const nombre = `Base ${t.folio} v${t.version} - ${t.cliente}`.replace(/[\\/:*?"<>|]/g, "").slice(0, 120) + `.${ext}`;
  await subirReferencia(destino.ordenId, destino.detalleId, new File([data], nombre, { type: data.type || "image/png" }));
}
