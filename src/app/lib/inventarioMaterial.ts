/**
 * inventarioMaterial.ts — Compras, conteo físico y kárdex de materiales
 * (sql/entradas_material_prenomina.sql).
 *
 * Una compra sube la existencia y recalcula el precio del material como promedio
 * ponderado; las salidas a órdenes toman ese precio, así el costeo refleja lo pagado.
 * El conteo físico fija la existencia contada y deja la diferencia en el kárdex.
 */
import { supabase } from "./supabase";

export type MovimientoMaterial = {
  id: string;
  tipo: "entrada" | "salida" | "ajuste" | string;
  cantidad: number;
  stockAnterior: number | null;
  stockNuevo: number | null;
  costoUnitario: number | null;
  motivo: string;
  referencia: string | null;
  proveedor: string | null;
  folio: string | null;
  usuario: string | null;
  fecha: string;
};

export type ResultadoEntrada = { stock: number; precioAnterior: number; precio: number };

function mensaje(e: { message: string; code?: string }): string {
  if (e.code === "PGRST202" || e.code === "42883" || e.code === "42703" || /Could not find|does not exist/i.test(e.message)) {
    return "Falta aplicar sql/entradas_material_prenomina.sql en la base de datos.";
  }
  return e.message;
}

/** Precio promedio ponderado que quedaría tras una compra (para la vista previa). */
export function precioPromedio(stock: number, precio: number, cantidad: number, costo: number): number {
  const total = stock + cantidad;
  if (total <= 0) return costo;
  return Math.round(((stock * precio + cantidad * costo) / total) * 100) / 100;
}

export async function registrarEntradaMaterial(p: {
  materialId: string;
  cantidad: number;
  costoUnitario: number;
  proveedorId?: string | null;
  referencia?: string;
  notas?: string;
}): Promise<ResultadoEntrada> {
  const { data, error } = await supabase.rpc("registrar_entrada_material", {
    p_material: p.materialId,
    p_cantidad: p.cantidad,
    p_costo_unitario: p.costoUnitario,
    p_proveedor: p.proveedorId || null,
    p_referencia: p.referencia?.trim() || null,
    p_notas: p.notas?.trim() || null,
  });
  if (error) throw new Error(mensaje(error));
  const d = data as any;
  return { stock: Number(d.stock), precioAnterior: Number(d.precio_anterior), precio: Number(d.precio) };
}

export async function ajustarExistenciaMaterial(materialId: string, stock: number, motivo: string): Promise<void> {
  const { error } = await supabase.rpc("ajustar_existencia_material", {
    p_material: materialId,
    p_stock: stock,
    p_motivo: motivo,
  });
  if (error) throw new Error(mensaje(error));
}

/** Últimos movimientos de un material, del más reciente al más antiguo. */
export async function cargarKardex(materialId: string, limite = 100): Promise<MovimientoMaterial[]> {
  const conProveedor = await supabase
    .from("movimientos_material")
    .select("id,tipo_movimiento,cantidad,stock_anterior,stock_nuevo,costo_unitario,motivo,referencia,created_at,proveedores(nombre),ordenes(folio),usuarios(nombre)")
    .eq("material_id", materialId)
    .order("created_at", { ascending: false })
    .limit(limite);
  // Sin el script nuevo no existen proveedor_id ni referencia: se cae a la consulta básica.
  const r = conProveedor.error
    ? await supabase
        .from("movimientos_material")
        .select("id,tipo_movimiento,cantidad,stock_anterior,stock_nuevo,costo_unitario,motivo,created_at,ordenes(folio),usuarios(nombre)")
        .eq("material_id", materialId)
        .order("created_at", { ascending: false })
        .limit(limite)
    : conProveedor;
  if (r.error) throw new Error(mensaje(r.error));
  const num = (v: unknown) => (v == null ? null : Number(v));
  return ((r.data ?? []) as any[]).map((m) => ({
    id: m.id,
    tipo: m.tipo_movimiento,
    cantidad: Number(m.cantidad ?? 0),
    stockAnterior: num(m.stock_anterior),
    stockNuevo: num(m.stock_nuevo),
    costoUnitario: num(m.costo_unitario),
    motivo: m.motivo ?? "",
    referencia: m.referencia ?? null,
    proveedor: m.proveedores?.nombre ?? null,
    folio: m.ordenes?.folio ?? null,
    usuario: m.usuarios?.nombre ?? null,
    fecha: m.created_at,
  }));
}
