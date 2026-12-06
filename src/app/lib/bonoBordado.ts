/**
 * bonoBordado.ts — Bono de productividad de Bordado por millar de puntadas
 * (sql/bordado_mejoras.sql: produccion_puntadas_empleados y guardar_bono_bordado).
 *
 * Las puntadas de cada persona salen de lo que reportó en la tableta (piezas × puntadas
 * de los logos de bordado del producto). El bono = puntadas ÷ 1,000 × tarifa. Las piezas
 * de productos sin puntadas capturadas se cuentan aparte para avisar que no suman. Solo
 * el administrador primario lo consulta; en la prenómina se suma al ajuste de la persona.
 */
import { supabase } from "./supabase";
import { faltaMigracion } from "./logosCliente";

export interface BonoEmpleado {
  empleadoId: string;
  empleado: string;
  piezas: number;
  puntadas: number;
  piezasSinPuntadas: number;
  tarifaMillar: number;
  bono: number;
}

/** null = falta aplicar la migración. */
export async function cargarBonoBordado(desde: string, hasta: string): Promise<BonoEmpleado[] | null> {
  const { data, error } = await supabase.rpc("produccion_puntadas_empleados", { p_desde: desde, p_hasta: hasta });
  if (error) {
    if (faltaMigracion(error)) return null;
    throw error;
  }
  return ((data as any[]) ?? []).map((r) => ({
    empleadoId: r.empleado_id,
    empleado: r.empleado,
    piezas: Number(r.piezas ?? 0),
    puntadas: Number(r.puntadas ?? 0),
    piezasSinPuntadas: Number(r.piezas_sin_puntadas ?? 0),
    tarifaMillar: Number(r.tarifa_millar ?? 0),
    bono: Number(r.bono ?? 0),
  }));
}

/** Tarifa vigente ($ por millar); null si falta la migración. */
export async function cargarTarifaBono(): Promise<number | null> {
  const { data, error } = await supabase.from("parametros_produccion").select("bono_bordado_millar").maybeSingle();
  if (error) return null;
  return Number((data as any)?.bono_bordado_millar ?? 0);
}

export async function guardarTarifaBono(tarifa: number) {
  const { error } = await supabase.rpc("guardar_bono_bordado", { p_tarifa: tarifa });
  if (error) throw error;
}
