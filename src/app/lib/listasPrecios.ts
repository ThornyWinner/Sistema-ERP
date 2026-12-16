/**
 * listasPrecios.ts — Mayoreo por rangos de cantidad, precio mínimo y precios especiales
 * por cliente (sql/listas_precios.sql y sql/mayoreo_precio_por_rango.sql).
 *
 * Regla (precioSugerido):
 *  1. Si el cliente tiene precio fijo vigente para el producto, ese es el precio.
 *  2. Si no, el MÁS BAJO entre:
 *     - el precio del rango de mayoreo que alcance la cantidad (precio por pieza desde
 *       N piezas del mismo producto en la orden; aplica a todas las tallas), y
 *     - el precio de lista con el % del cliente para ese producto (o su % general).
 *  Sin rango ni condición del cliente se queda el precio de lista de la variante.
 *
 * El precio sugerido es el punto de partida: el vendedor puede escribir el que negoció
 * con el cliente. Si queda debajo del precio mínimo del producto, la orden necesita
 * autorización del administrador primario (bajoMinimo / partidasBajoMinimo).
 */
import { useEffect, useState } from "react";
import { supabase } from "./supabase";
import { formatMonto, redondearCentavos } from "./pagos";
import { hoyISO } from "./fechas";

export interface EscalaMayoreo {
  id: string;
  productoId: string;
  /** Desde cuántas piezas del producto aplica. */
  cantidadMin: number;
  /** Precio por pieza (antes de IVA). */
  precio: number;
}

export interface PrecioCliente {
  id: string;
  clienteId: string;
  cliente: string;
  productoId: string | null;
  producto?: string;
  descuentoPct: number | null;
  precio: number | null;
  vigenteHasta: string | null;
  notas: string | null;
}

export interface ListasPrecios {
  escalas: EscalaMayoreo[];
  preciosCliente: PrecioCliente[];
  /** Precio mínimo por pieza de cada producto que lo tiene (id → precio). */
  minimos: Map<string, number>;
}

export const LISTAS_VACIAS: ListasPrecios = { escalas: [], preciosCliente: [], minimos: new Map() };

export async function cargarListasPrecios(): Promise<ListasPrecios> {
  const [esc, pc, min] = await Promise.all([
    supabase.from("escalas_mayoreo").select("id,producto_id,cantidad_min,precio").order("cantidad_min"),
    supabase
      .from("precios_cliente")
      .select("id,cliente_id,producto_id,descuento_pct,precio,vigente_hasta,notas,clientes(razon_social),productos(nombre)")
      .order("updated_at", { ascending: false }),
    supabase.from("productos").select("id,precio_minimo").not("precio_minimo", "is", null),
  ]);
  if (esc.error) throw esc.error;
  if (pc.error) throw pc.error;
  if (min.error) throw min.error;
  return {
    escalas: (esc.data ?? [])
      .filter((r: any) => r.producto_id && r.precio != null)
      .map((r: any) => ({
        id: r.id,
        productoId: r.producto_id,
        cantidadMin: Number(r.cantidad_min),
        precio: Number(r.precio),
      })),
    preciosCliente: (pc.data ?? []).map((r: any) => ({
      id: r.id,
      clienteId: r.cliente_id,
      cliente: r.clientes?.razon_social ?? "",
      productoId: r.producto_id,
      producto: r.productos?.nombre ?? undefined,
      descuentoPct: r.descuento_pct == null ? null : Number(r.descuento_pct),
      precio: r.precio == null ? null : Number(r.precio),
      vigenteHasta: r.vigente_hasta,
      notas: r.notas,
    })),
    minimos: new Map((min.data ?? []).map((r: any) => [r.id as string, Number(r.precio_minimo)])),
  };
}

/** Listas de precios para los formularios; si falla (p. ej. sin migrar) quedan vacías. */
export function useListasPrecios(activo = true): ListasPrecios {
  const [listas, setListas] = useState<ListasPrecios>(LISTAS_VACIAS);
  useEffect(() => {
    if (!activo) return;
    let vigente = true;
    cargarListasPrecios()
      .then((l) => vigente && setListas(l))
      .catch(() => vigente && setListas(LISTAS_VACIAS));
    return () => {
      vigente = false;
    };
  }, [activo]);
  return listas;
}

const normalizar = (s: string) => s.trim().toUpperCase();

/** Condición vigente hoy (sin fecha o con fecha >= hoy). */
const vigente = (p: PrecioCliente, hoy = hoyISO()) => !p.vigenteHasta || p.vigenteHasta >= hoy;

/** Rangos de mayoreo del producto, de menos a más piezas. */
export function escalasDe(escalas: EscalaMayoreo[], productoId?: string | null): EscalaMayoreo[] {
  if (!productoId) return [];
  return escalas.filter((e) => e.productoId === productoId).sort((a, b) => a.cantidadMin - b.cantidadMin);
}

/** Precio mínimo por pieza del producto, o undefined si no tiene. */
export function minimoDe(listas: ListasPrecios, productoId?: string | null): number | undefined {
  return productoId ? listas.minimos.get(productoId) : undefined;
}

export interface PrecioCalculado {
  /** Precio unitario resultante (igual a la base si no aplica ninguna regla). */
  precio: number;
  /** Descripción de la regla aplicada, o null si no aplica ninguna. */
  regla: string | null;
  /** Siguiente rango de mayoreo que mejora el precio (para avisar "con N piezas…"). */
  siguiente?: { cantidadMin: number; precio: number };
}

/**
 * Precio sugerido para una partida.
 * @param cliente razón social tal como se captura (se compara sin mayúsculas/espacios).
 */
export function precioSugerido(
  listas: ListasPrecios,
  { cliente, productoId, precioBase, cantidad }: { cliente?: string; productoId?: string | null; precioBase: number; cantidad: number }
): PrecioCalculado {
  const base = Number(precioBase) || 0;
  const hoy = hoyISO();
  const nombre = cliente ? normalizar(cliente) : "";
  const delCliente = nombre
    ? listas.preciosCliente.filter((p) => normalizar(p.cliente) === nombre && vigente(p, hoy))
    : [];

  // 1. Precio fijo del cliente para el producto.
  const especifico = productoId ? delCliente.find((p) => p.productoId === productoId) : undefined;
  if (especifico?.precio != null) {
    return { precio: especifico.precio, regla: "Precio especial del cliente" };
  }

  // 2. El más bajo entre el rango de mayoreo y el % del cliente sobre la lista.
  const general = delCliente.find((p) => p.productoId === null);
  const pctCliente = especifico?.descuentoPct ?? general?.descuentoPct ?? 0;
  const conCliente = pctCliente > 0 && base > 0 ? redondearCentavos(base * (1 - pctCliente / 100)) : null;

  const escalas = escalasDe(listas.escalas, productoId);
  const rango = [...escalas].reverse().find((e) => cantidad >= e.cantidadMin);

  const candidatos: { precio: number; regla: string }[] = [];
  if (rango) {
    candidatos.push({
      precio: rango.precio,
      regla: rango.cantidadMin <= 1 ? "Precio por pieza" : `Mayoreo desde ${rango.cantidadMin} pzs`,
    });
  }
  if (conCliente != null) candidatos.push({ precio: conCliente, regla: `Descuento del cliente −${pctCliente} %` });

  const mejor = candidatos.sort((a, b) => a.precio - b.precio)[0];
  const precio = mejor ? mejor.precio : base;
  // Siguiente rango que baje el precio que hoy se obtiene.
  const siguienteRango = escalas.find((e) => e.cantidadMin > cantidad && e.precio < precio - 0.005);
  const siguiente = siguienteRango ? { cantidadMin: siguienteRango.cantidadMin, precio: siguienteRango.precio } : undefined;

  return { precio, regla: mejor?.regla ?? null, siguiente };
}

type PartidaMayoreo = { productoId?: string | null; nombre?: string; cantidad: number };

/** Mismo producto para el mayoreo: el del catálogo o, sin él, el mismo nombre. */
const claveMayoreo = (p: PartidaMayoreo) => p.productoId || (p.nombre ?? "").trim().toLowerCase();

/**
 * Piezas que cuentan para el mayoreo de una partida: todas las del mismo producto en el
 * documento (50 camisas en tallas M, L y XL son 50 piezas, no 3 partidas sueltas).
 */
export function piezasMayoreo(p: PartidaMayoreo, partidas: PartidaMayoreo[]): number {
  const clave = claveMayoreo(p);
  if (!clave) return p.cantidad || 0;
  return partidas.reduce((s, x) => (claveMayoreo(x) === clave ? s + (x.cantidad || 0) : s), 0);
}

/** "1+ pzs $250 · 12+ pzs $230 · 50+ pzs $210". */
export function textoEscalas(escalas: EscalaMayoreo[]): string {
  return escalas.map((e) => `${e.cantidadMin}+ pzs ${formatMonto(e.precio)}`).join(" · ");
}

/** "−10 %" o "$250 por pieza". */
export function textoCondicion(p: Pick<PrecioCliente, "descuentoPct" | "precio">): string {
  return p.precio != null ? `${formatMonto(p.precio)} por pieza` : `−${p.descuentoPct} %`;
}

// ---------------------------------------------------------------- precio mínimo

type PartidaPrecio = { productoId?: string | null; nombre?: string; cantidad: number; precioUnitario: number };

export interface PartidaBajoMinimo {
  indice: number;
  nombre: string;
  precio: number;
  minimo: number;
  /** Pesos que esta partida queda debajo del mínimo (cantidad × diferencia). */
  falta: number;
}

/** Partidas con precio debajo del mínimo de su producto. */
export function partidasBajoMinimo(listas: ListasPrecios, partidas: PartidaPrecio[]): PartidaBajoMinimo[] {
  return partidas.flatMap((p, indice) => {
    const minimo = minimoDe(listas, p.productoId);
    const precio = Number(p.precioUnitario) || 0;
    if (minimo == null || precio >= minimo - 0.005 || !(p.cantidad > 0)) return [];
    return [{ indice, nombre: p.nombre ?? "Producto", precio, minimo, falta: redondearCentavos(p.cantidad * (minimo - precio)) }];
  });
}

/** Total en pesos (antes de IVA) que las partidas quedan debajo de los mínimos. */
export function bajoMinimo(listas: ListasPrecios, partidas: PartidaPrecio[]): number {
  return redondearCentavos(partidasBajoMinimo(listas, partidas).reduce((s, p) => s + p.falta, 0));
}

/** Mensaje para el formulario, o null si todas respetan el mínimo. */
export function avisoBajoMinimo(lista: PartidaBajoMinimo[]): string | null {
  if (lista.length === 0) return null;
  const detalle = lista
    .map((p) => `${p.nombre} a ${formatMonto(p.precio)} (mínimo ${formatMonto(p.minimo)})`)
    .join("; ");
  return `Precio debajo del mínimo: ${detalle}. Pide autorización al administrador.`;
}

// ---------------------------------------------------------------- edición (admin primario)

/** Guarda los rangos de mayoreo y el precio mínimo de un producto ([] y null los quitan). */
export async function guardarMayoreoProducto(
  productoId: string,
  escalas: { cantidadMin: number; precio: number }[],
  precioMinimo: number | null
) {
  const { error } = await supabase.rpc("guardar_mayoreo_producto", {
    p_producto: productoId,
    p_escalas: escalas.map((e) => ({ cantidad_min: e.cantidadMin, precio: e.precio })),
    p_precio_minimo: precioMinimo,
  });
  if (error) throw error;
}

export interface PrecioClienteCaptura {
  clienteId: string;
  productoId: string | null;
  descuentoPct: number | null;
  precio: number | null;
  vigenteHasta: string | null;
  notas: string | null;
}

export async function guardarPrecioCliente(id: string | null, datos: PrecioClienteCaptura) {
  const fila = {
    cliente_id: datos.clienteId,
    producto_id: datos.productoId,
    descuento_pct: datos.descuentoPct,
    precio: datos.precio,
    vigente_hasta: datos.vigenteHasta || null,
    notas: datos.notas?.trim() || null,
  };
  const { error } = id
    ? await supabase.from("precios_cliente").update(fila).eq("id", id)
    : await supabase.from("precios_cliente").insert(fila);
  if (error) {
    if (error.code === "23505") throw new Error("Ese cliente ya tiene una condición para ese producto (edítala).");
    throw error;
  }
}

export async function eliminarPrecioCliente(id: string) {
  const { error } = await supabase.from("precios_cliente").delete().eq("id", id);
  if (error) throw error;
}
