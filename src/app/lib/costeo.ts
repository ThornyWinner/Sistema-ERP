/**
 * costeo.ts — Costo y margen real por orden y por cliente (sql/costeo_ordenes.sql).
 *
 * Costo = mercancía (costo de compra de la prenda) + materiales consumidos (kárdex
 * ligado a la orden) + mano de obra (salario del día de cada persona repartido entre
 * las piezas que reportó en la tableta) + indirectos (% opcional).
 * Venta = subtotal − descuento, sin IVA. Todo es exclusivo del administrador primario.
 */
import { supabase } from "./supabase";

export interface CosteoOrden {
  orden_id: string;
  folio: string;
  fecha: string;
  cliente_id: string | null;
  cliente: string | null;
  vendedor: string | null;
  estado: string | null;
  tipo_venta: string | null;
  piezas: number;
  venta: number;
  costo_mercancia: number;
  costo_materiales: number;
  costo_mano_obra: number;
  indirectos: number;
  costo_total: number;
  margen: number;
  margen_pct: number | null;
  /** Partidas de comercialización / venta directa sin costo de compra. */
  partidas_sin_costo: number;
  /** Partidas que usan el costo de compra vigente porque no tenían uno congelado. */
  costos_estimados: number;
}

export interface CosteoCliente {
  cliente_id: string | null;
  cliente: string;
  ordenes: number;
  piezas: number;
  venta: number;
  costo_mercancia: number;
  costo_materiales: number;
  costo_mano_obra: number;
  indirectos: number;
  costo_total: number;
  margen: number;
  margen_pct: number | null;
  incompletas: number;
}

export interface PartidaCosto {
  id: string;
  descripcion: string;
  detalle: string;
  tipo_produccion: string | null;
  cantidad: number;
  precio_unitario: number;
  costo_unitario: number | null;
  origen: "automatico" | "manual" | "estimado" | null;
}

export interface MovimientoCosto {
  id: string;
  tipo: "salida" | "entrada" | "ajuste";
  material: string;
  unidad: string;
  cantidad: number;
  costo_unitario: number;
  importe: number;
  motivo: string | null;
  fecha: string;
  usuario: string | null;
  devuelto: number;
}

export interface ManoObraCosto {
  empleado: string;
  taller: string;
  fecha: string;
  piezas: number;
  piezas_dia: number;
  costo_dia: number;
  importe: number;
}

export interface ParametrosProduccion {
  factor_mano_obra: number;
  indirectos_pct: number;
  dias_colchon_entrega: number;
  updated_at?: string;
}

export interface DetalleCosteo {
  resumen: CosteoOrden | null;
  parametros: ParametrosProduccion;
  partidas: PartidaCosto[];
  materiales: MovimientoCosto[];
  mano_obra: ManoObraCosto[];
}

const num = (v: unknown) => (v == null ? 0 : Number(v));
const numONull = (v: unknown) => (v == null ? null : Number(v));

function normalizarCosteo(x: any): CosteoOrden {
  return {
    ...x,
    piezas: num(x.piezas),
    venta: num(x.venta),
    costo_mercancia: num(x.costo_mercancia),
    costo_materiales: num(x.costo_materiales),
    costo_mano_obra: num(x.costo_mano_obra),
    indirectos: num(x.indirectos),
    costo_total: num(x.costo_total),
    margen: num(x.margen),
    margen_pct: numONull(x.margen_pct),
    partidas_sin_costo: num(x.partidas_sin_costo),
    costos_estimados: num(x.costos_estimados),
  };
}

/** Mensaje claro cuando falta aplicar el script de la BD. */
export function errorCosteo(e: { message: string; code?: string }): string {
  if (e.code === "PGRST202" || e.code === "42883" || e.code === "42P01" || /does not exist|Could not find/i.test(e.message)) {
    return "Falta aplicar sql/costeo_ordenes.sql en la base de datos.";
  }
  return e.message;
}

export async function cargarCosteoOrdenes(desde: string, hasta: string): Promise<CosteoOrden[]> {
  const { data, error } = await supabase.rpc("costeo_ordenes", { p_desde: desde, p_hasta: hasta });
  if (error) throw new Error(errorCosteo(error));
  return ((data ?? []) as any[]).map(normalizarCosteo);
}

export async function cargarDetalleCosteo(ordenId: string): Promise<DetalleCosteo> {
  const { data, error } = await supabase.rpc("costeo_orden", { p_orden: ordenId });
  if (error) throw new Error(errorCosteo(error));
  const d = data as any;
  return {
    resumen: d.resumen ? normalizarCosteo(d.resumen) : null,
    parametros: {
      factor_mano_obra: num(d.parametros?.factor_mano_obra ?? 1),
      indirectos_pct: num(d.parametros?.indirectos_pct),
      dias_colchon_entrega: num(d.parametros?.dias_colchon_entrega),
    },
    partidas: (d.partidas ?? []).map((p: any) => ({
      ...p,
      cantidad: num(p.cantidad),
      precio_unitario: num(p.precio_unitario),
      costo_unitario: numONull(p.costo_unitario),
    })),
    materiales: (d.materiales ?? []).map((m: any) => ({
      ...m,
      cantidad: num(m.cantidad),
      costo_unitario: num(m.costo_unitario),
      importe: num(m.importe),
      devuelto: num(m.devuelto),
    })),
    mano_obra: (d.mano_obra ?? []).map((m: any) => ({
      ...m,
      piezas: num(m.piezas),
      piezas_dia: num(m.piezas_dia),
      costo_dia: num(m.costo_dia),
      importe: num(m.importe),
    })),
  };
}

/** Agrupa el costeo por cliente (las órdenes sin cliente quedan en "Mostrador"). */
export function agruparPorCliente(ordenes: CosteoOrden[]): CosteoCliente[] {
  const mapa = new Map<string, CosteoCliente>();
  for (const o of ordenes) {
    const clave = o.cliente_id ?? "_sin";
    const c = mapa.get(clave) ?? {
      cliente_id: o.cliente_id,
      cliente: o.cliente ?? "Mostrador / sin cliente",
      ordenes: 0, piezas: 0, venta: 0, costo_mercancia: 0, costo_materiales: 0, costo_mano_obra: 0,
      indirectos: 0, costo_total: 0, margen: 0, margen_pct: null, incompletas: 0,
    };
    c.ordenes += 1;
    c.piezas += o.piezas;
    c.venta += o.venta;
    c.costo_mercancia += o.costo_mercancia;
    c.costo_materiales += o.costo_materiales;
    c.costo_mano_obra += o.costo_mano_obra;
    c.indirectos += o.indirectos;
    c.costo_total += o.costo_total;
    c.margen += o.margen;
    if (costeoIncompleto(o)) c.incompletas += 1;
    mapa.set(clave, c);
  }
  return [...mapa.values()]
    .map((c) => ({ ...c, margen_pct: c.venta > 0 ? Math.round((c.margen * 1000) / c.venta) / 10 : null }))
    .sort((a, b) => b.venta - a.venta);
}

/**
 * Una orden cuyo costo seguramente está incompleto: le faltan costos de compra, o es de
 * fabricación y no tiene ni materiales ni mano de obra registrados.
 */
export function costeoIncompleto(o: CosteoOrden): boolean {
  if (o.partidas_sin_costo > 0) return true;
  const fabrica = /fabric|mixt/i.test(o.tipo_venta ?? "");
  return fabrica && o.costo_materiales === 0 && o.costo_mano_obra === 0;
}

/** Color del margen: rojo si es negativo, ámbar si es bajo (< 20 %), verde si no. */
export function claseMargen(pct: number | null): string {
  if (pct == null) return "text-muted-foreground";
  if (pct < 0) return "text-red-600 dark:text-red-400 font-semibold";
  if (pct < 20) return "text-amber-600 dark:text-amber-400 font-medium";
  return "text-emerald-600 dark:text-emerald-400 font-medium";
}

export const formatPct = (pct: number | null) =>
  pct == null ? "—" : `${pct.toLocaleString("es-MX", { maximumFractionDigits: 1 })} %`;

// ---------------------------------------------------------------------------
// Escrituras
// ---------------------------------------------------------------------------

async function rpc(nombre: string, args: Record<string, unknown>) {
  const { data, error } = await supabase.rpc(nombre, args);
  if (error) throw new Error(errorCosteo(error));
  return data;
}

export const registrarConsumoMaterial = (ordenId: string, materialId: string, cantidad: number, notas?: string) =>
  rpc("registrar_consumo_material", { p_orden: ordenId, p_material: materialId, p_cantidad: cantidad, p_notas: notas ?? null });

export const devolverConsumoMaterial = (movimientoId: string, cantidad?: number) =>
  rpc("devolver_consumo_material", { p_movimiento: movimientoId, p_cantidad: cantidad ?? null });

export const guardarCostoPartida = (detalleId: string, costo: number | null) =>
  rpc("guardar_costo_partida", { p_detalle: detalleId, p_costo: costo });

export const guardarCostoCompra = (productoId: string, varianteId: string | null, costo: number | null) =>
  rpc("guardar_costo_compra", { p_producto: productoId, p_variante: varianteId, p_costo: costo });

export async function cargarParametrosProduccion(): Promise<ParametrosProduccion> {
  const { data, error } = await supabase.from("parametros_produccion").select("factor_mano_obra,indirectos_pct,dias_colchon_entrega,updated_at").maybeSingle();
  if (error) throw new Error(errorCosteo(error));
  return {
    factor_mano_obra: num(data?.factor_mano_obra ?? 1.1667),
    indirectos_pct: num(data?.indirectos_pct),
    dias_colchon_entrega: num(data?.dias_colchon_entrega ?? 1),
    updated_at: data?.updated_at,
  };
}

export const guardarParametrosProduccion = (p: ParametrosProduccion) =>
  rpc("guardar_parametros_produccion", {
    p_factor_mano_obra: p.factor_mano_obra,
    p_indirectos_pct: p.indirectos_pct,
    p_dias_colchon: p.dias_colchon_entrega,
  });
