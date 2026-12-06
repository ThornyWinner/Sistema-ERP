/**
 * consumoBordado.ts — Hilo y entretela que gasta un producto bordado
 * (sql/bordado_mejoras.sql: consumos_bordado y registrar_consumo_bordado).
 *
 * Estimación (en el navegador, con los parámetros de Ajustes de Diseño):
 *  - Hilo: por cada color del logo, puntadas × piezas ÷ 1,000 × metros por millar. Las
 *    puntadas por color salen del ponchado leído; si no hay, las del logo se reparten en
 *    partes iguales entre sus hilos. El hilo se busca en el catálogo para saber qué
 *    material del inventario descontar y se convierte a su unidad (cono → metros ÷ metros
 *    por cono; metro → metros).
 *  - Entretela: (ancho + 2 márgenes) × (alto + 2 márgenes) por logo y pieza; se convierte
 *    a m², a metros de rollo (área ÷ ancho del rollo) o a piezas, según la unidad.
 *  - Se compara con la existencia para avisar antes de empezar si no alcanza.
 * Registrar (solo admin primario) genera las salidas del kárdex ligadas a la orden; el
 * costeo las toma solo. Anular regresa al almacén lo registrado.
 */
import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase";
import { faltaMigracion, type LogoCliente } from "./logosCliente";
import { buscarHilo, textoHilo, type Hilo } from "./hilos";
import { puntadasPorHilo, type PonchadoGuardado } from "./ponchados";
import type { ParametrosDiseno } from "./parametrosDiseno";

export interface MaterialEntretela {
  id: string;
  nombre: string;
  unidad: string;
  stock: number;
}

export interface LineaConsumo {
  clave: string;
  tipo: "hilo" | "entretela";
  descripcion: string;
  hex: string | null;
  /** Hilo: metros totales. Entretela: cm² totales. */
  base: number;
  /** En la unidad del material (null si no está ligado al inventario). */
  cantidad: number | null;
  unidad: string | null;
  materialId: string | null;
  stock: number | null;
  /** null = no se sabe (sin inventario). */
  alcanza: boolean | null;
  estimado: boolean;
}

export interface RegistroConsumo {
  ordenDetalleId: string;
  ordenId: string;
  detalle: { material_id: string; material: string; cantidad: number; unidad: string; nota: string | null }[];
  createdAt: string;
}

const r2 = (n: number) => Math.ceil(n * 100) / 100;
const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();

/** Metros de hilo → unidad del material. */
export function metrosAUnidad(metros: number, unidad: string | null, metrosCono: number): number {
  const u = norm(unidad ?? "");
  if (/^(m|mt|mts|metro|metros)$/.test(u)) return r2(metros);
  if (/^(km|kilometro|kilometros)$/.test(u)) return r2(metros / 1000);
  // Cono, carrete, pieza o cualquier otra: se cuenta en conos.
  return r2(metros / Math.max(metrosCono, 1));
}

/** cm² de entretela → unidad del material. */
export function areaAUnidad(cm2: number, piezas: number, unidad: string | null, anchoRolloCm: number): number {
  const u = norm(unidad ?? "");
  if (/(m2|m²|metro cuadrado|metros cuadrados)/.test(u)) return r2(cm2 / 10000);
  if (/^(pieza|piezas|pza|pzas|hoja|hojas|corte|cortes)$/.test(u)) return piezas;
  // Metro lineal de rollo (m, metro, rollo…).
  return r2(cm2 / Math.max(anchoRolloCm, 1) / 100);
}

/** Medidas del logo en cm (las capturadas o las del ponchado). */
function medidasCm(l: LogoCliente, p?: PonchadoGuardado | null): { ancho: number; alto: number } | null {
  const ancho = l.anchoCm ?? (p ? p.anchoMm / 10 : null);
  const alto = l.altoCm ?? (p ? p.altoMm / 10 : null);
  return ancho && alto ? { ancho, alto } : null;
}

export function estimarConsumo(params: {
  logos: LogoCliente[];
  ponchados: Map<string, PonchadoGuardado>;
  piezas: number;
  parametros: ParametrosDiseno;
  catalogo: Hilo[];
  entretela: MaterialEntretela | null;
}): LineaConsumo[] {
  const { logos, ponchados, piezas, parametros: p, catalogo, entretela } = params;
  const bordados = logos.filter((l) => l.tecnica === "bordado");
  const porHilo = new Map<string, LineaConsumo>();
  let cm2 = 0;
  let logosConArea = 0;

  for (const l of bordados) {
    const pon = ponchados.get(l.id) ?? null;
    const pasos = puntadasPorHilo(l, pon);
    for (const paso of pasos) {
      const metros = ((paso.puntadas * piezas) / 1000) * p.bordadoMetrosMillar;
      if (metros <= 0) continue;
      const h = buscarHilo(paso.hilo, catalogo);
      const clave = h ? `h:${h.id}` : `t:${norm(paso.hilo)}`;
      const previa = porHilo.get(clave);
      if (previa) {
        previa.base += metros;
        previa.estimado ||= pasos.estimado;
      } else {
        porHilo.set(clave, {
          clave,
          tipo: "hilo",
          descripcion: h ? textoHilo(h) : paso.hilo,
          hex: h?.hex ?? null,
          base: metros,
          cantidad: null,
          unidad: h?.unidad ?? null,
          materialId: h?.materialId ?? null,
          stock: h?.stock ?? null,
          alcanza: null,
          estimado: pasos.estimado,
        });
      }
    }
    const m = medidasCm(l, pon);
    if (m) {
      const margen = p.bordadoEntretelaMargenCm;
      cm2 += (m.ancho + 2 * margen) * (m.alto + 2 * margen) * piezas;
      logosConArea++;
    }
  }

  const lineas = [...porHilo.values()].map((x) => {
    const cantidad = x.materialId ? metrosAUnidad(x.base, x.unidad, p.bordadoMetrosCono) : null;
    return { ...x, base: Math.round(x.base), cantidad, alcanza: cantidad != null && x.stock != null ? x.stock >= cantidad : null };
  });

  if (entretela && cm2 > 0) {
    const cantidad = areaAUnidad(cm2, piezas * logosConArea, entretela.unidad, p.bordadoEntretelaAnchoCm);
    lineas.push({
      clave: `e:${entretela.id}`,
      tipo: "entretela",
      descripcion: entretela.nombre,
      hex: null,
      base: Math.round(cm2),
      cantidad,
      unidad: entretela.unidad,
      materialId: entretela.id,
      stock: entretela.stock,
      alcanza: entretela.stock >= cantidad,
      estimado: false,
    });
  }
  return lineas;
}

/** Material de entretela configurado (null si no hay o no se puede leer el inventario). */
export async function cargarEntretela(materialId: string | null): Promise<MaterialEntretela | null> {
  if (!materialId) return null;
  const { data } = await supabase.from("materiales").select("id,nombre,unidad,stock_actual").eq("id", materialId).maybeSingle();
  if (!data) return null;
  return { id: data.id, nombre: data.nombre, unidad: data.unidad, stock: Number(data.stock_actual ?? 0) };
}

/** Consumos registrados (por producto), de una orden o de todas las visibles. */
export function useConsumosBordado(activo = true) {
  const [porDetalle, setPorDetalle] = useState<Map<string, RegistroConsumo>>(new Map());
  const [disponible, setDisponible] = useState(true);
  const recargar = useCallback(async () => {
    const { data, error } = await supabase.from("consumos_bordado").select("*");
    if (error) {
      if (faltaMigracion(error)) setDisponible(false);
      return;
    }
    setDisponible(true);
    setPorDetalle(
      new Map(
        ((data as any[]) ?? []).map((r) => [
          r.orden_detalle_id,
          { ordenDetalleId: r.orden_detalle_id, ordenId: r.orden_id, detalle: r.detalle ?? [], createdAt: r.created_at },
        ])
      )
    );
  }, []);
  useEffect(() => {
    if (activo) void recargar();
  }, [activo, recargar]);
  return { porDetalle, disponible, recargar };
}

export async function registrarConsumoBordado(detalleId: string, lineas: LineaConsumo[]) {
  const { error } = await supabase.rpc("registrar_consumo_bordado", {
    p_detalle: detalleId,
    p_lineas: lineas
      .filter((l) => l.materialId && (l.cantidad ?? 0) > 0)
      .map((l) => ({
        material_id: l.materialId,
        cantidad: l.cantidad,
        nota: l.tipo === "hilo" ? `${l.descripcion} · ${l.base.toLocaleString("es-MX")} m` : `Entretela · ${(l.base / 10000).toFixed(2)} m²`,
      })),
  });
  if (error) throw error;
}

export async function anularConsumoBordado(detalleId: string) {
  const { error } = await supabase.rpc("anular_consumo_bordado", { p_detalle: detalleId });
  if (error) throw error;
}
