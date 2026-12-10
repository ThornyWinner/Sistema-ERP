/**
 * estimadoPuntadas.ts — Estimado de puntadas antes del ponchado (plan de Diseño, mejora #5;
 * sql/diseno_estimado_puntadas.sql).
 *
 *   puntadas ≈ ancho × alto (cm) × cobertura × base
 *
 * cobertura = qué tanto del rectángulo ocupa el diseño (medida en la imagen con
 * lib/coloresLogo.ts, o supuesta: ligero 30 %, normal 50 %, lleno 80 %).
 * base = puntadas por cm² cubierto. Empieza en 310 y calibracion_puntadas() la ajusta con
 * los logos que ya tienen ponchado real (mediana de real ÷ ancho × alto × cobertura).
 */
import { useEffect, useState } from "react";
import { supabase } from "./supabase";

export const BASE_INICIAL = 310;

export interface ComparacionPuntadas {
  nombre: string;
  cliente: string;
  estimado: number;
  real: number;
  diferenciaPct: number;
}

export interface CalibracionPuntadas {
  base: number;
  baseInicial: number;
  /** Logos con ponchado real que ajustaron la base (con menos de 3 se usa la inicial). */
  muestras: number;
  /** Diseño y administración: qué tanto se equivocó el estimado (mediana, en %). */
  errorMedianoPct: number | null;
  comparaciones: ComparacionPuntadas[];
}

const SIN_CALIBRAR: CalibracionPuntadas = {
  base: BASE_INICIAL,
  baseInicial: BASE_INICIAL,
  muestras: 0,
  errorMedianoPct: null,
  comparaciones: [],
};

export async function cargarCalibracionPuntadas(): Promise<CalibracionPuntadas> {
  const { data, error } = await supabase.rpc("calibracion_puntadas");
  if (error || !data) return SIN_CALIBRAR;
  const d = data as any;
  return {
    base: Number(d.base ?? BASE_INICIAL),
    baseInicial: Number(d.base_inicial ?? BASE_INICIAL),
    muestras: Number(d.muestras ?? 0),
    errorMedianoPct: d.error_mediano_pct == null ? null : Number(d.error_mediano_pct),
    comparaciones: ((d.comparaciones as any[]) ?? []).map((c) => ({
      nombre: c.nombre,
      cliente: c.cliente,
      estimado: Number(c.estimado),
      real: Number(c.real),
      diferenciaPct: Number(c.diferencia_pct),
    })),
  };
}

/** Calibración (sin la migración: la base inicial). */
export function useCalibracionPuntadas(activo = true) {
  const [calibracion, setCalibracion] = useState<CalibracionPuntadas>(SIN_CALIBRAR);
  useEffect(() => {
    if (!activo) return;
    let vigente = true;
    void cargarCalibracionPuntadas().then((c) => vigente && setCalibracion(c));
    return () => {
      vigente = false;
    };
  }, [activo]);
  return calibracion;
}

/** Puntadas estimadas, redondeadas a centenas (0 si falta un dato). */
export function estimarPorCobertura(anchoCm: number | null, altoCm: number | null, cobertura: number | null, base: number) {
  if (!anchoCm || !altoCm || !cobertura || anchoCm <= 0 || altoCm <= 0) return 0;
  return Math.max(100, Math.round((anchoCm * altoCm * cobertura * base) / 100) * 100);
}

/** «la base se ajustó con N ponchados» o «base inicial». */
export const textoBase = (c: CalibracionPuntadas) =>
  c.muestras >= 3
    ? `${Math.round(c.base)} puntadas/cm², ajustada con ${c.muestras} logo${c.muestras === 1 ? "" : "s"} con ponchado`
    : `${Math.round(c.base)} puntadas/cm² (inicial; se ajusta al juntar 3 logos con ponchado y cobertura medida)`;

/** Diferencia de un estimado contra el real, en %. */
export const diferenciaPct = (estimado: number, real: number) => Math.round(((estimado - real) / real) * 100);
