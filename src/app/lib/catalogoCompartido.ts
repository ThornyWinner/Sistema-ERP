/**
 * catalogoCompartido.ts — Catálogos que el vendedor comparte por enlace
 * (/catalogo/:token, sql/comprobantes_prospectos_catalogo.sql).
 *
 *  - Del lado del sistema: cargarCatalogos / guardarCatalogo / eliminarCatalogo /
 *    cambiarEnlaceCatalogo, cargarSolicitudesCatalogo / marcarSolicitudAtendida y
 *    capturaDesdeSolicitud (llena una cotización con lo que pidió el visitante).
 *  - Lo del visitante (sin sesión) está en lib/catalogoPublico.ts, aparte, para que la
 *    página pública no cargue el formulario de órdenes.
 *
 * Cada catálogo puede limitarse a unas categorías, ocultar precios, mostrar solo
 * productos con foto y llevar los precios especiales de un cliente (listas de precios).
 */
import { supabase } from "./supabase";
import { productoVacio, type ProductoCaptura } from "../components/NuevaOrdenMultiProducto";
import type { Producto } from "../data/modelo";
import { enlacePublico } from "./urlPublica";

export const enlaceCatalogo = (token: string) => enlacePublico(`/catalogo/${token}`);

// ---------------------------------------------------------------- sistema

export interface CatalogoCompartido {
  id: string;
  token: string;
  titulo: string;
  mensaje?: string;
  clienteId?: string;
  cliente?: string;
  mostrarPrecios: boolean;
  /** null = todas las categorías. */
  categorias: string[] | null;
  soloConFoto: boolean;
  activo: boolean;
  venceEl?: string;
  vendedorId: string;
  vendedor?: string;
  vistas: number;
  ultimaVistaAt?: string;
  createdAt: string;
}

const SELECT_CATALOGO =
  "id,token,titulo,mensaje,cliente_id,mostrar_precios,categorias,solo_con_foto,activo,vence_el,vendedor_id,vistas,ultima_vista_at,created_at," +
  "cliente:clientes(razon_social,nombre_comercial),vendedor:usuarios(nombre)";

export async function cargarCatalogos(nombreVendedor?: (id: string) => string | undefined): Promise<CatalogoCompartido[]> {
  const { data, error } = await supabase.from("catalogos_compartidos").select(SELECT_CATALOGO).order("created_at", { ascending: false });
  if (error) throw error;
  return ((data as any[]) ?? []).map((r) => ({
    id: r.id,
    token: r.token,
    titulo: r.titulo,
    mensaje: r.mensaje ?? undefined,
    clienteId: r.cliente_id ?? undefined,
    cliente: r.cliente?.nombre_comercial || r.cliente?.razon_social || undefined,
    mostrarPrecios: r.mostrar_precios,
    categorias: r.categorias ?? null,
    soloConFoto: r.solo_con_foto,
    activo: r.activo,
    venceEl: r.vence_el ?? undefined,
    vendedorId: r.vendedor_id,
    vendedor: r.vendedor?.nombre ?? nombreVendedor?.(r.vendedor_id),
    vistas: Number(r.vistas ?? 0),
    ultimaVistaAt: r.ultima_vista_at ?? undefined,
    createdAt: r.created_at,
  }));
}

export interface CatalogoCaptura {
  titulo: string;
  mensaje: string;
  clienteId: string | null;
  mostrarPrecios: boolean;
  categorias: string[] | null;
  soloConFoto: boolean;
  venceEl: string;
  activo: boolean;
}

export async function guardarCatalogo(c: CatalogoCaptura, id?: string): Promise<{ id: string; token: string }> {
  const fila = {
    titulo: c.titulo.trim(),
    mensaje: c.mensaje.trim() || null,
    cliente_id: c.clienteId,
    mostrar_precios: c.mostrarPrecios,
    categorias: c.categorias && c.categorias.length ? c.categorias : null,
    solo_con_foto: c.soloConFoto,
    vence_el: c.venceEl || null,
    activo: c.activo,
    updated_at: new Date().toISOString(),
  };
  const r = id
    ? await supabase.from("catalogos_compartidos").update(fila).eq("id", id).select("id,token").single()
    : await supabase.from("catalogos_compartidos").insert(fila).select("id,token").single();
  if (r.error) throw r.error;
  return r.data as { id: string; token: string };
}

export async function activarCatalogo(id: string, activo: boolean) {
  const { error } = await supabase.from("catalogos_compartidos").update({ activo, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) throw error;
}

/** Cambia el enlace (el anterior deja de funcionar). */
export async function cambiarEnlaceCatalogo(id: string): Promise<string> {
  const token = crypto.randomUUID();
  const { error } = await supabase.from("catalogos_compartidos").update({ token, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) throw error;
  return token;
}

export async function eliminarCatalogo(id: string) {
  const { error } = await supabase.from("catalogos_compartidos").delete().eq("id", id);
  if (error) throw error;
}

export interface CategoriaCatalogo {
  id: string;
  nombre: string;
  productos: number;
  conFoto: number;
}

/** Categorías con cuántos productos tienen y cuántos con foto (para armar el catálogo). */
export async function cargarCategoriasCatalogo(): Promise<CategoriaCatalogo[]> {
  const [cats, prods] = await Promise.all([
    supabase.from("categorias_producto").select("id,nombre").order("nombre"),
    supabase.from("productos").select("categoria_id,imagen_url").limit(5000),
  ]);
  if (cats.error) throw cats.error;
  if (prods.error) throw prods.error;
  return ((cats.data as any[]) ?? [])
    .map((c) => {
      const deCat = ((prods.data as any[]) ?? []).filter((p) => p.categoria_id === c.id);
      return { id: c.id, nombre: c.nombre, productos: deCat.length, conFoto: deCat.filter((p) => !!p.imagen_url).length };
    })
    .filter((c) => c.productos > 0);
}

export interface PartidaSolicitud {
  productoId: string;
  nombre: string;
  cantidad: number;
  precio?: number;
  talla?: string;
  color?: string;
}

export interface SolicitudCatalogo {
  id: string;
  catalogoId: string;
  catalogo?: string;
  vendedorId: string;
  prospectoId?: string;
  clienteId?: string;
  nombre: string;
  empresa?: string;
  telefono?: string;
  email?: string;
  mensaje?: string;
  productos: PartidaSolicitud[];
  piezas: number;
  atendidaAt?: string;
  createdAt: string;
}

export async function cargarSolicitudesCatalogo(): Promise<SolicitudCatalogo[]> {
  const { data, error } = await supabase
    .from("solicitudes_catalogo")
    .select("id,catalogo_id,vendedor_id,prospecto_id,cliente_id,nombre,empresa,telefono,email,mensaje,productos,piezas,atendida_at,created_at,catalogo:catalogos_compartidos(titulo)")
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) throw error;
  return ((data as any[]) ?? []).map((r) => ({
    id: r.id,
    catalogoId: r.catalogo_id,
    catalogo: r.catalogo?.titulo ?? undefined,
    vendedorId: r.vendedor_id,
    prospectoId: r.prospecto_id ?? undefined,
    clienteId: r.cliente_id ?? undefined,
    nombre: r.nombre,
    empresa: r.empresa ?? undefined,
    telefono: r.telefono ?? undefined,
    email: r.email ?? undefined,
    mensaje: r.mensaje ?? undefined,
    productos: ((r.productos ?? []) as any[]).map((p) => ({
      productoId: p.producto_id,
      nombre: p.nombre,
      cantidad: Number(p.cantidad ?? 1),
      precio: p.precio == null ? undefined : Number(p.precio),
      talla: p.talla ?? undefined,
      color: p.color ?? undefined,
    })),
    piezas: Number(r.piezas ?? 0),
    atendidaAt: r.atendida_at ?? undefined,
    createdAt: r.created_at,
  }));
}

export async function marcarSolicitudAtendida(id: string, atendida: boolean) {
  const { error } = await supabase
    .from("solicitudes_catalogo")
    .update({ atendida_at: atendida ? new Date().toISOString() : null })
    .eq("id", id);
  if (error) throw error;
}

/** Partidas de cotización con lo que pidió el visitante (precio del catálogo o de lista). */
export function partidasDesdeSolicitud(s: SolicitudCatalogo, catalogo: Producto[]): ProductoCaptura[] {
  return s.productos.map((x) => {
    const p = catalogo.find((c) => c.id === x.productoId);
    const precio = x.precio ?? p?.precio ?? 0;
    return {
      ...productoVacio(),
      nombre: x.nombre,
      productoId: x.productoId,
      ...(p ? { tipoPrenda: p.tipo } : {}),
      talla: x.talla ?? "",
      color: x.color ?? "",
      cantidad: x.cantidad,
      precioUnitario: precio,
      ...(p?.precio ? { precioLista: p.precio } : {}),
    };
  });
}
