/**
 * catalogoPublico.ts — Lo que usa el visitante del catálogo compartido (/catalogo/:token),
 * sin sesión: cargarCatalogoPublico y solicitarCotizacion (sql/comprobantes_prospectos_catalogo.sql).
 * El lado del sistema está en lib/catalogoCompartido.ts.
 */
import { supabase } from "./supabase";


export interface ProductoPublico {
  id: string;
  nombre: string;
  categoria?: string;
  tipoPrenda?: string;
  imagenUrl?: string;
  composicion?: string;
  incluye?: string;
  tallas: string[];
  colores: string[];
  /** Precio de lista (desde). */
  precioBase?: number;
  /** Precio que ve el visitante (el del cliente si el catálogo es para uno). */
  precio?: number;
  escalas: { min: number; pct: number }[];
}

export interface CatalogoPublico {
  disponible: boolean;
  empresa?: string;
  titulo?: string;
  mensaje?: string;
  cliente?: string;
  vendedor?: string;
  mostrarPrecios: boolean;
  venceEl?: string;
  productos: ProductoPublico[];
}

/** Orden natural de tallas: XS, S, M, L, XL, 2XL… y luego números. */
const ORDEN_TALLAS = ["XXS", "XS", "CH", "S", "M", "MED", "G", "L", "XG", "XL", "XXL", "2XL", "XXXL", "3XL", "4XL", "5XL", "6XL"];
export function ordenarTallas(tallas: string[]): string[] {
  const rango = (t: string) => {
    const i = ORDEN_TALLAS.indexOf(t.toUpperCase().trim());
    if (i >= 0) return i;
    const n = parseFloat(t);
    return Number.isFinite(n) ? 100 + n : 1000;
  };
  return [...tallas].sort((a, b) => rango(a) - rango(b) || a.localeCompare(b, "es"));
}

/** null = el enlace no existe. */
export async function cargarCatalogoPublico(token: string): Promise<CatalogoPublico | null> {
  const { data, error } = await supabase.rpc("catalogo_publico", { p_token: token });
  if (error) throw error;
  if (!data) return null;
  const d = data as any;
  return {
    disponible: !!d.disponible,
    empresa: d.empresa ?? undefined,
    titulo: d.titulo ?? undefined,
    mensaje: d.mensaje ?? undefined,
    cliente: d.cliente ?? undefined,
    vendedor: d.vendedor ?? undefined,
    mostrarPrecios: !!d.mostrar_precios,
    venceEl: d.vence_el ?? undefined,
    productos: ((d.productos ?? []) as any[]).map((p) => ({
      id: p.id,
      nombre: p.nombre,
      categoria: p.categoria ?? undefined,
      tipoPrenda: p.tipo_prenda ?? undefined,
      imagenUrl: p.imagen_url ?? undefined,
      composicion: p.composicion ?? undefined,
      incluye: p.incluye ?? undefined,
      tallas: ordenarTallas((p.tallas ?? []) as string[]),
      colores: ((p.colores ?? []) as string[]).sort((a, b) => a.localeCompare(b, "es")),
      precioBase: p.precio_base == null ? undefined : Number(p.precio_base),
      precio: p.precio == null ? undefined : Number(p.precio),
      escalas: ((p.escalas ?? []) as any[]).map((e) => ({ min: Number(e.min), pct: Number(e.pct) })),
    })),
  };
}

export interface SolicitudCaptura {
  nombre: string;
  empresa: string;
  telefono: string;
  email: string;
  mensaje: string;
  productos: { productoId: string; cantidad: number; talla?: string; color?: string }[];
}

export async function solicitarCotizacion(token: string, s: SolicitudCaptura): Promise<{ productos: number; piezas: number }> {
  const { data, error } = await supabase.rpc("solicitar_desde_catalogo", {
    p_token: token,
    p_nombre: s.nombre,
    p_empresa: s.empresa || null,
    p_telefono: s.telefono || null,
    p_email: s.email || null,
    p_mensaje: s.mensaje || null,
    p_productos: s.productos.map((p) => ({ producto_id: p.productoId, cantidad: p.cantidad, talla: p.talla ?? null, color: p.color ?? null })),
  });
  if (error) throw new Error(error.message);
  return data as { productos: number; piezas: number };
}
