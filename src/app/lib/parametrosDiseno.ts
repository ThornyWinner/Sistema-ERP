/**
 * parametrosDiseno.ts — Parámetros de Diseño, rondas de corrección y calculadora de
 * bordado (sql/diseno_rondas_bordado_plantillas.sql).
 *
 *  - Rondas: cada versión con cambios pedidos por el cliente es una ronda. El pedido
 *    incluye N; desde la N+1 cada ronda se puede cobrar (partida en la orden) o el admin
 *    primario la bonifica.
 *  - Bordado: minutos por pieza = puntadas ÷ puntadas por minuto + manejo (aro, recorte);
 *    precio por pieza = máx(mínimo, millares × precio del millar) − descuento por volumen.
 *    El costo por minuto de máquina solo lo reciben los administradores.
 *  - Por máquina (sql/bordado_mejoras.sql): una bordadora de N cabezas borda N piezas a
 *    la vez; cada ciclo tarda puntadas ÷ su velocidad + manejo. tiemposPorMaquina() da las
 *    horas del pedido en cada bordadora activa.
 *  - Jornada, eficiencia, puntadas supuestas, hilo (metros por millar y por cono) y
 *    entretela: los usan la carga de talleres y el consumo de material.
 */
import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase";
import { faltaMigracion } from "./logosCliente";
import type { PropuestaDiseno } from "./disenos";

export interface DescuentoVolumen {
  desde: number;
  pct: number;
}

export interface ParametrosDiseno {
  rondasIncluidas: number;
  precioRondaExtra: number;
  bordadoPpm: number;
  bordadoMinutosManejo: number;
  bordadoCabezas: number;
  bordadoPrecioMillar: number;
  bordadoPrecioMinimo: number;
  bordadoDescuentos: DescuentoVolumen[];
  /** Solo para administradores (null para los demás). */
  bordadoCostoMinuto: number | null;
  bordadoHorasJornada: number;
  bordadoEficienciaPct: number;
  bordadoPuntadasOmision: number;
  bordadoMetrosMillar: number;
  bordadoMetrosCono: number;
  bordadoEntretelaMaterial: string | null;
  bordadoEntretelaMargenCm: number;
  bordadoEntretelaAnchoCm: number;
  /** false = falta sql/bordado_mejoras.sql (los campos de arriba traen valores por omisión). */
  bordadoAmpliado: boolean;
}

const desdeJson = (d: any): ParametrosDiseno => ({
  rondasIncluidas: Number(d.rondas_incluidas ?? 2),
  precioRondaExtra: Number(d.precio_ronda_extra ?? 0),
  bordadoPpm: Number(d.bordado_ppm ?? 700),
  bordadoMinutosManejo: Number(d.bordado_minutos_manejo ?? 1.5),
  bordadoCabezas: Number(d.bordado_cabezas ?? 1),
  bordadoPrecioMillar: Number(d.bordado_precio_millar ?? 0),
  bordadoPrecioMinimo: Number(d.bordado_precio_minimo ?? 0),
  bordadoDescuentos: ((d.bordado_descuentos ?? []) as any[]).map((x) => ({ desde: Number(x.desde), pct: Number(x.pct) })),
  bordadoCostoMinuto: d.bordado_costo_minuto == null ? null : Number(d.bordado_costo_minuto),
  // Sin sql/bordado_mejoras.sql no vienen: valores por omisión de la migración.
  bordadoHorasJornada: Number(d.bordado_horas_jornada ?? 8),
  bordadoEficienciaPct: Number(d.bordado_eficiencia_pct ?? 70),
  bordadoPuntadasOmision: Number(d.bordado_puntadas_omision ?? 8000),
  bordadoMetrosMillar: Number(d.bordado_metros_millar ?? 5),
  bordadoMetrosCono: Number(d.bordado_metros_cono ?? 5000),
  bordadoEntretelaMaterial: d.bordado_entretela_material ?? null,
  bordadoEntretelaMargenCm: Number(d.bordado_entretela_margen_cm ?? 2),
  bordadoEntretelaAnchoCm: Number(d.bordado_entretela_ancho_cm ?? 100),
  bordadoAmpliado: d.bordado_horas_jornada != null,
});

// Una sola carga por sesión de página; se comparte entre componentes.
let cache: Promise<ParametrosDiseno | null> | null = null;
const oyentes = new Set<(p: ParametrosDiseno | null) => void>();

async function pedirParametros(): Promise<ParametrosDiseno | null> {
  const { data, error } = await supabase.rpc("parametros_diseno_actuales");
  if (error) {
    if (faltaMigracion(error) || /function .* does not exist|Could not find the function/i.test(error.message)) return null;
    throw error;
  }
  return data ? desdeJson(data) : null;
}

/** Parámetros vigentes (null = falta la migración o no hay sesión). */
export function useParametrosDiseno() {
  const [parametros, setParametros] = useState<ParametrosDiseno | null>(null);
  const [cargando, setCargando] = useState(true);

  useEffect(() => {
    let vivo = true;
    cache ??= pedirParametros().catch(() => null);
    void cache.then((p) => {
      if (vivo) {
        setParametros(p);
        setCargando(false);
      }
    });
    const oir = (p: ParametrosDiseno | null) => vivo && setParametros(p);
    oyentes.add(oir);
    return () => {
      vivo = false;
      oyentes.delete(oir);
    };
  }, []);

  return { parametros, cargando };
}

export async function guardarParametrosDiseno(
  p: Omit<ParametrosDiseno, "bordadoCostoMinuto" | "bordadoAmpliado"> & { bordadoCostoMinuto: number }
) {
  const { data, error } = await supabase.rpc("guardar_parametros_diseno", {
    p: {
      rondas_incluidas: p.rondasIncluidas,
      precio_ronda_extra: p.precioRondaExtra,
      bordado_ppm: p.bordadoPpm,
      bordado_minutos_manejo: p.bordadoMinutosManejo,
      bordado_cabezas: p.bordadoCabezas,
      bordado_precio_millar: p.bordadoPrecioMillar,
      bordado_precio_minimo: p.bordadoPrecioMinimo,
      bordado_descuentos: p.bordadoDescuentos,
      bordado_costo_minuto: p.bordadoCostoMinuto,
      bordado_horas_jornada: p.bordadoHorasJornada,
      bordado_eficiencia_pct: p.bordadoEficienciaPct,
      bordado_puntadas_omision: p.bordadoPuntadasOmision,
      bordado_metros_millar: p.bordadoMetrosMillar,
      bordado_metros_cono: p.bordadoMetrosCono,
      bordado_entretela_material: p.bordadoEntretelaMaterial ?? "",
      bordado_entretela_margen_cm: p.bordadoEntretelaMargenCm,
      bordado_entretela_ancho_cm: p.bordadoEntretelaAnchoCm,
    },
  });
  if (error) throw error;
  const nuevos = desdeJson(data);
  cache = Promise.resolve(nuevos);
  oyentes.forEach((o) => o(nuevos));
  return nuevos;
}

// ------------------------------------------------------------------ rondas de corrección
export interface CargoRondas {
  id: string;
  detalleId: string;
  rondas: number;
  estado: "cobrado" | "bonificado";
  monto: number;
  nota: string | null;
}

export interface Rondas {
  /** Rondas de cambios que ha pedido el cliente. */
  cambios: number;
  incluidas: number;
  extra: number;
  /** Ya cobradas o bonificadas. */
  cubiertas: number;
  /** Extra sin cobrar ni bonificar. */
  pendientes: number;
  precio: number;
}

/** Igual que private.rondas_diseno: cuenta las versiones con cambios pedidos. */
export function calcularRondas(versiones: PropuestaDiseno[], cargos: CargoRondas[], p: ParametrosDiseno): Rondas {
  const cambios = versiones.filter((v) => v.estado === "rechazada").length;
  const extra = Math.max(cambios - p.rondasIncluidas, 0);
  const cubiertas = cargos.reduce((s, c) => s + c.rondas, 0);
  return { cambios, incluidas: p.rondasIncluidas, extra, cubiertas, pendientes: Math.max(extra - cubiertas, 0), precio: p.precioRondaExtra };
}

/** «Incluye 2 rondas de cambios; esta sería la 3.ª ($250 + IVA)». */
export function avisoSiguienteRonda(cambiosPrevios: number, p: ParametrosDiseno): { texto: string; conCargo: boolean } {
  const siguiente = cambiosPrevios + 1;
  const conCargo = siguiente > p.rondasIncluidas && p.precioRondaExtra > 0;
  if (conCargo)
    return {
      conCargo,
      texto: `Esta es la ronda ${siguiente} de cambios. El pedido incluye ${p.rondasIncluidas}; esta ronda tiene costo de ${pesos(p.precioRondaExtra)} + IVA.`,
    };
  const quedan = p.rondasIncluidas - siguiente;
  return {
    conCargo,
    texto: `Ronda ${siguiente} de ${p.rondasIncluidas} incluidas${quedan === 0 ? "; la siguiente ya tendría costo." : "."}`,
  };
}

/** Cargos de rondas (cobrados o bonificados) por producto. */
export function useCargosRondas(ordenId?: string, activo = true) {
  const [porDetalle, setPorDetalle] = useState<Map<string, CargoRondas[]>>(new Map());
  const [disponible, setDisponible] = useState(true);

  const recargar = useCallback(async () => {
    let q = supabase.from("cargos_rondas_diseno").select("id,orden_detalle_id,rondas,estado,monto,nota");
    if (ordenId) q = q.eq("orden_id", ordenId);
    const { data, error } = await q;
    if (error) {
      if (faltaMigracion(error)) setDisponible(false);
      return;
    }
    setDisponible(true);
    const m = new Map<string, CargoRondas[]>();
    for (const r of (data as any[]) ?? []) {
      const c: CargoRondas = { id: r.id, detalleId: r.orden_detalle_id, rondas: r.rondas, estado: r.estado, monto: Number(r.monto), nota: r.nota };
      m.set(c.detalleId, [...(m.get(c.detalleId) ?? []), c]);
    }
    setPorDetalle(m);
  }, [ordenId]);

  useEffect(() => {
    if (activo) void recargar();
  }, [activo, recargar]);

  return { porDetalle, disponible, recargar };
}

export async function agregarCargoRondas(detalleId: string) {
  const { error } = await supabase.rpc("agregar_cargo_rondas", { p_detalle: detalleId });
  if (error) throw error;
}

export async function bonificarRondas(detalleId: string, nota: string) {
  const { error } = await supabase.rpc("bonificar_rondas", { p_detalle: detalleId, p_nota: nota.trim() });
  if (error) throw error;
}

export interface RondasPublicas {
  incluidas: number;
  cambios: number;
  precio: number;
  siguienteConCargo: boolean;
}

/** Para el enlace de aprobación (sin sesión). null si no aplica o falta la migración. */
export async function cargarRondasPublicas(token: string): Promise<RondasPublicas | null> {
  const { data, error } = await supabase.rpc("rondas_propuesta_publica", { p_token: token });
  if (error || !data) return null;
  const d = data as any;
  return { incluidas: Number(d.incluidas), cambios: Number(d.cambios), precio: Number(d.precio), siguienteConCargo: !!d.siguiente_con_cargo };
}

// ------------------------------------------------------------------ calculadora de bordado
export const pesos = (n: number) => `$${n.toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Cobertura aproximada del logo para estimar puntadas por tamaño. */
export const DENSIDADES = {
  ligero: { texto: "Ligero (contorno, letras delgadas)", factor: 0.3 },
  normal: { texto: "Normal (logo con relleno parcial)", factor: 0.5 },
  lleno: { texto: "Lleno (escudo o fondo relleno)", factor: 0.8 },
} as const;
export type Densidad = keyof typeof DENSIDADES;

/** ~310 puntadas por cm² de relleno completo (≈ 2,000 por pulgada²). */
export const estimarPuntadas = (anchoCm: number, altoCm: number, densidad: Densidad) =>
  Math.round((Math.max(anchoCm, 0) * Math.max(altoCm, 0) * 310 * DENSIDADES[densidad].factor) / 100) * 100;

export interface ResultadoBordado {
  puntadas: number;
  minutosPieza: number;
  precioBase: number;
  descuentoPct: number;
  precioPieza: number;
  total: number;
  /** Horas de máquina para todo el pedido (repartidas entre cabezas). */
  horasPedido: number;
  /** Solo admins: costo de máquina por pieza y margen. */
  costoPieza: number | null;
  margenPct: number | null;
  aplicaMinimo: boolean;
}

const redondear50 = (n: number) => Math.round(n * 2) / 2;

export function calcularBordado(p: ParametrosDiseno, puntadas: number, cantidad: number): ResultadoBordado {
  const pts = Math.max(0, Math.round(puntadas));
  const piezas = Math.max(1, Math.round(cantidad));
  const minutosPieza = pts / p.bordadoPpm + p.bordadoMinutosManejo;
  const porMillar = (pts / 1000) * p.bordadoPrecioMillar;
  const aplicaMinimo = porMillar < p.bordadoPrecioMinimo;
  const precioBase = Math.max(porMillar, p.bordadoPrecioMinimo);
  const descuentoPct = [...p.bordadoDescuentos].sort((a, b) => b.desde - a.desde).find((d) => piezas >= d.desde)?.pct ?? 0;
  const precioPieza = redondear50(precioBase * (1 - descuentoPct / 100));
  const costoPieza = p.bordadoCostoMinuto == null ? null : Math.round(minutosPieza * p.bordadoCostoMinuto * 100) / 100;
  return {
    puntadas: pts,
    minutosPieza,
    precioBase,
    descuentoPct,
    precioPieza,
    total: precioPieza * piezas,
    horasPedido: (minutosPieza * piezas) / Math.max(1, p.bordadoCabezas) / 60,
    costoPieza,
    margenPct: costoPieza != null && precioPieza > 0 ? Math.round(((precioPieza - costoPieza) / precioPieza) * 100) : null,
    aplicaMinimo,
  };
}

/** Bordadora activa con sus cabezas y velocidad (null = la de Ajustes de Diseño). */
export interface MaquinaBordado {
  id: string;
  nombre: string;
  cabezas: number;
  ppm: number | null;
}

export interface TiempoMaquina {
  maquina: MaquinaBordado;
  /** Veces que se carga la máquina (piezas ÷ cabezas, hacia arriba). */
  ciclos: number;
  minutosCiclo: number;
  horas: number;
}

/** Horas del pedido en cada bordadora (la más rápida primero). */
export function tiemposPorMaquina(p: ParametrosDiseno, puntadas: number, piezas: number, maquinas: MaquinaBordado[]): TiempoMaquina[] {
  const n = Math.max(1, Math.round(piezas));
  return maquinas
    .filter((m) => m.cabezas > 0)
    .map((m) => {
      const ciclos = Math.ceil(n / m.cabezas);
      const minutosCiclo = Math.max(0, puntadas) / (m.ppm ?? p.bordadoPpm) + p.bordadoMinutosManejo;
      return { maquina: m, ciclos, minutosCiclo, horas: (ciclos * minutosCiclo) / 60 };
    })
    .sort((a, b) => a.horas - b.horas);
}

/** Bordadoras activas (tabla maquinas del taller de Bordado). */
export async function cargarMaquinasBordado(): Promise<MaquinaBordado[]> {
  const { data, error } = await supabase
    .from("maquinas")
    .select("*, talleres!inner(nombre)")
    .eq("talleres.nombre", "bordado")
    .eq("activo", true)
    .order("orden");
  if (error) {
    if (faltaMigracion(error)) return [];
    throw error;
  }
  return ((data as any[]) ?? [])
    .filter((m) => Number(m.cabezas) > 0)
    .map((m) => ({ id: m.id, nombre: m.nombre, cabezas: Number(m.cabezas), ppm: m.ppm == null ? null : Number(m.ppm) }));
}

let cacheMaquinas: Promise<MaquinaBordado[]> | null = null;
/** Bordadoras activas (una carga por página). */
export function useMaquinasBordado(activo = true) {
  const [maquinas, setMaquinas] = useState<MaquinaBordado[]>([]);
  useEffect(() => {
    if (!activo) return;
    let vivo = true;
    cacheMaquinas ??= cargarMaquinasBordado().catch(() => []);
    void cacheMaquinas.then((m) => vivo && setMaquinas(m));
    return () => {
      vivo = false;
    };
  }, [activo]);
  return maquinas;
}

export const textoMinutos = (min: number) =>
  min < 1 ? `${Math.round(min * 60)} s` : `${min.toLocaleString("es-MX", { maximumFractionDigits: 1 })} min`;
export const textoHoras = (h: number) =>
  h < 1 ? `${Math.round(h * 60)} min` : `${h.toLocaleString("es-MX", { maximumFractionDigits: 1 })} h`;
