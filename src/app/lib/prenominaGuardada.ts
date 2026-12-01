/**
 * prenominaGuardada.ts — Prenóminas guardadas en la base de datos
 * (tabla prenominas de sql/entradas_material_prenomina.sql).
 *
 * Cada semana se guarda como borrador (ajustes y si se pagan horas extra) o se cierra
 * con la foto de lo calculado por persona. Una semana cerrada no se edita hasta que se
 * reabre. Si la tabla aún no existe, la pantalla sigue guardando el ajuste en el navegador.
 */
import { supabase } from "./supabase";
import { totalFila, type FilaNomina } from "./prenomina";

export type EstadoPrenomina = "borrador" | "cerrada";

export type PrenominaGuardada = {
  id: string;
  inicio: string;
  fin: string;
  estado: EstadoPrenomina;
  pagarHorasExtra: boolean;
  ajustes: Record<string, number>;
  total: number;
  personas: number;
  notas: string | null;
  cerradaAt: string | null;
  updatedAt: string;
};

/** La tabla no existe todavía (script sin aplicar). */
export class SinTablaPrenominas extends Error {}

const sinTabla = (e: { code?: string; message: string }) =>
  e.code === "42P01" || e.code === "PGRST205" || e.code === "PGRST202" || /Could not find|does not exist/i.test(e.message);

function normalizar(x: any): PrenominaGuardada {
  const ajustes: Record<string, number> = {};
  for (const [k, v] of Object.entries(x.ajustes ?? {})) {
    const n = Number(v);
    if (Number.isFinite(n) && n !== 0) ajustes[k] = n;
  }
  return {
    id: x.id,
    inicio: x.inicio,
    fin: x.fin,
    estado: x.estado,
    pagarHorasExtra: !!x.pagar_horas_extra,
    ajustes,
    total: Number(x.total ?? 0),
    personas: Array.isArray(x.filas) ? x.filas.length : 0,
    notas: x.notas ?? null,
    cerradaAt: x.cerrada_at ?? null,
    updatedAt: x.updated_at,
  };
}

export async function cargarPrenomina(inicio: string): Promise<PrenominaGuardada | null> {
  const { data, error } = await supabase.from("prenominas").select("*").eq("inicio", inicio).maybeSingle();
  if (error) {
    if (sinTabla(error)) throw new SinTablaPrenominas("Falta aplicar sql/entradas_material_prenomina.sql");
    throw new Error(error.message);
  }
  return data ? normalizar(data) : null;
}

/** Últimas semanas guardadas (sin la foto completa de las filas). */
export async function cargarHistorialPrenominas(limite = 12): Promise<PrenominaGuardada[]> {
  const { data, error } = await supabase
    .from("prenominas")
    .select("id,inicio,fin,estado,pagar_horas_extra,ajustes,total,notas,cerrada_at,updated_at,filas")
    .order("inicio", { ascending: false })
    .limit(limite);
  if (error) {
    if (sinTabla(error)) throw new SinTablaPrenominas("Falta aplicar sql/entradas_material_prenomina.sql");
    throw new Error(error.message);
  }
  return ((data ?? []) as any[]).map(normalizar);
}

/** Foto de lo calculado por persona que se guarda con la semana. */
export function fotoFilas(filas: FilaNomina[], pagarExtra: boolean, ajusteDe: (id: string) => number) {
  return filas.map((f) => {
    const ajuste = ajusteDe(f.empleado.id);
    return {
      empleado_id: f.empleado.id,
      nombre: f.empleado.nombre,
      puesto: f.empleado.puesto ?? null,
      salario_diario: f.empleado.salario_diario,
      laborables: f.laborables,
      pagados: f.pagados,
      faltas: f.faltas,
      no_pagados: f.noPagados,
      vacaciones: f.vacaciones,
      retardos: f.retardos,
      minutos_retardo: f.minutosRetardo,
      horas_extra: f.horasExtra,
      conceptos: f.conceptos
        .filter((c) => c.clave !== "horas_extra" || pagarExtra)
        .map((c) => ({ clave: c.clave, concepto: c.concepto, dias: c.dias ?? null, importe: c.importe })),
      ajuste,
      total: totalFila(f, pagarExtra, ajuste),
    };
  });
}

export async function guardarPrenomina(p: {
  inicio: string;
  pagarHorasExtra: boolean;
  ajustes: Record<string, number>;
  filas: ReturnType<typeof fotoFilas>;
  notas?: string | null;
  cerrar: boolean;
}): Promise<PrenominaGuardada> {
  const { data, error } = await supabase.rpc("guardar_prenomina", {
    p_inicio: p.inicio,
    p_pagar_horas_extra: p.pagarHorasExtra,
    p_ajustes: p.ajustes,
    p_filas: p.filas,
    p_notas: p.notas ?? null,
    p_cerrar: p.cerrar,
  });
  if (error) {
    if (sinTabla(error)) throw new SinTablaPrenominas("Falta aplicar sql/entradas_material_prenomina.sql");
    throw new Error(error.message);
  }
  return normalizar(data);
}

export async function reabrirPrenomina(inicio: string): Promise<PrenominaGuardada> {
  const { data, error } = await supabase.rpc("reabrir_prenomina", { p_inicio: inicio });
  if (error) throw new Error(error.message);
  return normalizar(data);
}
