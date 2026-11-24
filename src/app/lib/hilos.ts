/**
 * hilos.ts — Catálogo de hilos de bordado (sql/diseno_organizacion.sql).
 *
 * Cada hilo tiene marca, código, nombre y muestra de color (hex), y opcionalmente se
 * liga a un material del inventario. Los logos y las órdenes guardan el texto
 * estandarizado ("Madeira 1147 Rojo"); con él se busca el hilo en el catálogo y se avisa
 * a Diseño y Bordado si está agotado o bajo antes de producir.
 *
 * catalogo_hilos() da la existencia del inventario sin abrir el inventario completo a
 * los talleres.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "./supabase";
import { faltaMigracion } from "./logosCliente";

export type EstadoHilo = "sin_inventario" | "agotado" | "bajo" | "ok";

export interface Hilo {
  id: string;
  marca: string;
  codigo: string;
  nombre: string;
  hex: string | null;
  activo: boolean;
  materialId: string | null;
  material: string | null;
  stock: number | null;
  stockMinimo: number | null;
  unidad: string | null;
  estado: EstadoHilo;
}

export const ESTADO_HILO: Record<EstadoHilo, { texto: string; clase: string }> = {
  sin_inventario: { texto: "Sin ligar a inventario", clase: "bg-secondary text-muted-foreground" },
  agotado: { texto: "Agotado", clase: "bg-status-pending-bg text-status-pending-text" },
  bajo: { texto: "Existencia baja", clase: "bg-status-in-progress-bg text-status-in-progress-text" },
  ok: { texto: "Hay existencia", clase: "bg-status-completed-bg text-status-completed-text" },
};

/** Texto estandarizado que se guarda en logos y órdenes: "Madeira 1147 Rojo". */
export const textoHilo = (h: Pick<Hilo, "marca" | "codigo" | "nombre">) => `${h.marca} ${h.codigo} ${h.nombre}`.trim();

const normal = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** Busca en el catálogo el hilo de un texto ("Madeira 1147 Rojo" o "1147"). */
export function buscarHilo(texto: string, catalogo: Hilo[]): Hilo | undefined {
  const t = normal(texto);
  if (!t) return undefined;
  return (
    catalogo.find((h) => normal(textoHilo(h)) === t) ??
    catalogo.find((h) => t.includes(normal(`${h.marca} ${h.codigo}`))) ??
    catalogo.find((h) => normal(h.codigo) === t)
  );
}

export async function cargarCatalogoHilos(): Promise<Hilo[]> {
  const { data, error } = await supabase.rpc("catalogo_hilos");
  if (error) throw error;
  return ((data as any[]) ?? []).map((r) => ({
    id: r.id,
    marca: r.marca,
    codigo: r.codigo,
    nombre: r.nombre,
    hex: r.hex,
    activo: r.activo,
    materialId: r.material_id,
    material: r.material,
    stock: r.stock === null ? null : Number(r.stock),
    stockMinimo: r.stock_minimo === null ? null : Number(r.stock_minimo),
    unidad: r.unidad,
    estado: r.estado,
  }));
}

/** Catálogo recargable. `disponible` = false sin la migración. */
export function useCatalogoHilos(activo = true) {
  const [hilos, setHilos] = useState<Hilo[]>([]);
  const [disponible, setDisponible] = useState(true);
  const [cargando, setCargando] = useState(true);

  const recargar = useCallback(async () => {
    try {
      setHilos(await cargarCatalogoHilos());
      setDisponible(true);
    } catch (err) {
      if (faltaMigracion(err)) setDisponible(false);
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => {
    if (activo) void recargar();
  }, [activo, recargar]);

  /** Hilos agotados o con existencia baja entre los textos dados. */
  const problemas = useCallback(
    (textos: string[]) => {
      const vistos = new Set<string>();
      const lista: Hilo[] = [];
      for (const t of textos) {
        const h = buscarHilo(t, hilos);
        if (h && (h.estado === "agotado" || h.estado === "bajo") && !vistos.has(h.id)) {
          vistos.add(h.id);
          lista.push(h);
        }
      }
      return lista;
    },
    [hilos]
  );

  const activos = useMemo(() => hilos.filter((h) => h.activo), [hilos]);

  return { hilos, activos, disponible, cargando, recargar, problemas };
}

export interface DatosHilo {
  marca: string;
  codigo: string;
  nombre: string;
  hex: string | null;
  materialId: string | null;
  activo: boolean;
}

export async function guardarHilo(id: string | null, d: DatosHilo) {
  const fila = {
    marca: d.marca.trim(),
    codigo: d.codigo.trim(),
    nombre: d.nombre.trim(),
    hex: d.hex && /^#[0-9a-f]{6}$/i.test(d.hex) ? d.hex.toLowerCase() : null,
    material_id: d.materialId || null,
    activo: d.activo,
  };
  const { error } = id
    ? await supabase.from("hilos_catalogo").update(fila).eq("id", id)
    : await supabase.from("hilos_catalogo").insert(fila);
  if (error) {
    if (error.code === "23505") throw new Error("Ya existe un hilo con esa marca y código.");
    throw error;
  }
}

/** Materiales tipo hilo del inventario, para ligarlos al catálogo. */
export async function cargarMaterialesHilo(): Promise<{ id: string; nombre: string; stock: number; unidad: string }[]> {
  const { data, error } = await supabase.rpc("materiales_hilo");
  if (error) throw error;
  return ((data as any[]) ?? []).map((r) => ({ id: r.id, nombre: r.nombre, stock: Number(r.stock ?? 0), unidad: r.unidad ?? "" }));
}

/** "Agotado: Madeira 1147 Rojo · Bajo: Isacord 0015 Blanco". */
export function textoProblemasHilo(lista: Hilo[]): string {
  const agotados = lista.filter((h) => h.estado === "agotado").map(textoHilo);
  const bajos = lista.filter((h) => h.estado === "bajo").map(textoHilo);
  return [agotados.length ? `Agotado: ${agotados.join(", ")}` : "", bajos.length ? `Bajo: ${bajos.join(", ")}` : ""]
    .filter(Boolean)
    .join(" · ");
}
