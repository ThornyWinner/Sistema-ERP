/**
 * muestras.ts — Control de muestras prestadas (sql/encuesta_muestras.sql).
 *
 * Qué se le prestó a un cliente (una muestra, un muestrario de tallas…), cuántas piezas,
 * quién la recibió y cuándo regresa. Al devolverla se anotan las piezas que regresaron;
 * las que faltan quedan registradas como perdidas. Las que ya deben regresar aparecen en
 * "Mis pendientes". El vendedor ve las suyas; los administradores, todas.
 */
import { supabase } from "./supabase";
import { hoyISO } from "./fechas";

export interface Muestra {
  id: string;
  clienteId?: string;
  clienteNombre: string;
  descripcion: string;
  piezas: number;
  recibio?: string;
  prestadaEl: string;
  regresaEl: string;
  devueltaEl?: string;
  devueltas?: number;
  notas?: string;
  vendedorId: string;
  vendedor?: string;
}

export type EstadoMuestra = "prestada" | "vencida" | "devuelta" | "incompleta";

export const ESTADO_MUESTRA_LABEL: Record<EstadoMuestra, string> = {
  prestada: "Prestada",
  vencida: "Sin regresar",
  devuelta: "Devuelta",
  incompleta: "Regresó incompleta",
};

export function estadoMuestra(m: Muestra, hoy = hoyISO()): EstadoMuestra {
  if (m.devueltaEl) return (m.devueltas ?? m.piezas) < m.piezas ? "incompleta" : "devuelta";
  return m.regresaEl < hoy ? "vencida" : "prestada";
}

const COLUMNAS =
  "id,cliente_id,cliente_nombre,descripcion,piezas,recibio,prestada_el,regresa_el,devuelta_el,devueltas,notas,vendedor_id,usuarios(nombre)";

const mapear = (r: any): Muestra => ({
  id: r.id,
  clienteId: r.cliente_id ?? undefined,
  clienteNombre: r.cliente_nombre,
  descripcion: r.descripcion,
  piezas: Number(r.piezas),
  recibio: r.recibio ?? undefined,
  prestadaEl: r.prestada_el,
  regresaEl: r.regresa_el,
  devueltaEl: r.devuelta_el ?? undefined,
  devueltas: r.devueltas == null ? undefined : Number(r.devueltas),
  notas: r.notas ?? undefined,
  vendedorId: r.vendedor_id,
  vendedor: r.usuarios?.nombre ?? undefined,
});

/** Todas las que puede ver el usuario (o las de un cliente). */
export async function cargarMuestras(clienteId?: string): Promise<Muestra[]> {
  let q = supabase.from("muestras_prestadas").select(COLUMNAS);
  if (clienteId) q = q.eq("cliente_id", clienteId);
  const { data, error } = await q.order("devuelta_el", { ascending: false, nullsFirst: true }).order("regresa_el");
  if (error) throw error;
  return (data ?? []).map(mapear);
}

export interface MuestraCaptura {
  clienteNombre: string;
  descripcion: string;
  piezas: number;
  recibio?: string;
  prestadaEl: string;
  regresaEl: string;
  notas?: string;
}

export function validarMuestra(m: MuestraCaptura): string | null {
  if (!m.clienteNombre.trim()) return "Indica a qué cliente se le prestó";
  if (!m.descripcion.trim()) return "Describe qué se prestó";
  if (!Number.isInteger(m.piezas) || m.piezas < 1) return "Las piezas deben ser al menos 1";
  if (!m.regresaEl) return "Indica cuándo debe regresar";
  if (m.regresaEl < m.prestadaEl) return "La fecha de regreso no puede ser anterior al préstamo";
  return null;
}

const fila = (m: MuestraCaptura) => ({
  cliente_nombre: m.clienteNombre.trim(),
  descripcion: m.descripcion.trim(),
  piezas: m.piezas,
  recibio: m.recibio?.trim() || null,
  prestada_el: m.prestadaEl,
  regresa_el: m.regresaEl,
  notas: m.notas?.trim() || null,
});

export async function guardarMuestra(m: MuestraCaptura, id?: string) {
  const { error } = id
    ? await supabase.from("muestras_prestadas").update(fila(m)).eq("id", id)
    : await supabase.from("muestras_prestadas").insert(fila(m));
  if (error) throw error;
}

/** Registra el regreso: cuántas piezas volvieron y qué día. */
export async function marcarDevuelta(id: string, devueltas: number, fecha: string) {
  const { error } = await supabase.from("muestras_prestadas").update({ devuelta_el: fecha, devueltas }).eq("id", id);
  if (error) throw error;
}

/** Deshace el regreso (se capturó por error). */
export async function deshacerDevolucion(id: string) {
  const { error } = await supabase.from("muestras_prestadas").update({ devuelta_el: null, devueltas: null }).eq("id", id);
  if (error) throw error;
}

export async function eliminarMuestra(id: string) {
  const { error } = await supabase.from("muestras_prestadas").delete().eq("id", id);
  if (error) throw error;
}

/** Fecha ISO de hoy + `dias`. */
export function enDiasISO(dias: number): string {
  const d = new Date();
  d.setDate(d.getDate() + dias);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
