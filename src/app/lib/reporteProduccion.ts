/**
 * reporteProduccion.ts — Reporte diario por persona desde la tableta del taller
 * (sql/reporte_produccion.sql).
 *
 * La tableta tiene sesión abierta con la cuenta del taller; cada persona toca su nombre,
 * escribe su PIN y reporta cuántas piezas terminó de cada trabajo. La BD suma lo reportado
 * en produccion_taller.piezas_hechas y mueve el paso a "en proceso" / "completado".
 */
import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase";
import type { Taller } from "../data/modelo";

/** Talleres que reportan desde tableta (Diseño trabaja en su propio tablero). */
export const TALLERES_TABLETA = ["sublimacion", "corte", "costura", "bordado"] as const;
export type TallerTableta = (typeof TALLERES_TABLETA)[number];

export const NOMBRE_TALLER_TABLETA: Record<TallerTableta, string> = {
  sublimacion: "Sublimación",
  corte: "Corte",
  costura: "Costura",
  bordado: "Bordado",
};

export type ModoReporte = "sencillo" | "detallado";

export interface PersonaTableta {
  id: string;
  nombre: string;
  puesto: string | null;
  tiene_pin: boolean;
  reporto_hoy: boolean;
}

export interface MaquinaTableta {
  id: string;
  nombre: string;
  cabezas: number | null;
}

export interface DatosTableta {
  taller: { id: string; nombre: TallerTableta; modo: ModoReporte };
  hoy: string;
  /** El admin primario puede capturar a nombre de alguien sin su PIN. */
  puede_capturar: boolean;
  personas: PersonaTableta[];
  maquinas: MaquinaTableta[];
}

export interface TrabajoTableta {
  /** id de produccion_taller (el paso de este producto en este taller). */
  id: string;
  orden_id: string;
  folio: string;
  cliente: string;
  producto: string;
  tipo_prenda: string | null;
  talla: string | null;
  color: string | null;
  /** Piezas de la partida (descontando devoluciones). */
  cantidad: number;
  /** Ya reportadas en este taller. */
  hechas: number;
  estado: "pending" | "in-progress" | "completed";
  fecha_entrega: string | null;
  imagen_url: string | null;
  /** Lugar y notas de la personalización ("espalda aplicación"). */
  aplicacion: string | null;
  /** Taller anterior en el flujo, para saber si el trabajo ya llegó. */
  anterior: { taller: Taller; estado: "pending" | "in-progress" | "completed"; hechas: number } | null;
  /** Bordado: falta el visto bueno de la muestra física; no se puede reportar. */
  requiere_muestra: boolean;
}

export interface RenglonHoy {
  cliente: string | null;
  descripcion: string;
  cantidad: number;
  tipo: "piezas" | "digitalizacion";
  hora: string;
}

export interface ResumenPersona {
  hoy: RenglonHoy[];
  piezas_semana: number;
}

export type RespuestaEntrar =
  | ({ ok: true; empleado: { id: string; nombre: string }; trabajos: TrabajoTableta[] } & ResumenPersona)
  | { ok: false; error: string };

export type PartidaEnvio =
  | { tipo: "piezas"; produccion_taller_id: string; cantidad: number; maquina_id: string | null }
  | { tipo: "digitalizacion"; cantidad: number; descripcion: string; cliente: string | null };

export type RespuestaEnvio =
  | ({ ok: true; reporte_id: string; piezas?: number; repetido?: boolean } & ResumenPersona)
  | { ok: false; error: string };

/** Mensaje legible de un error de Supabase / PostgREST. */
export function mensajeError(error: unknown): string {
  const msg = (error as { message?: string })?.message ?? String(error);
  if (/Failed to fetch|NetworkError|network/i.test(msg)) return "No hay internet. Revisa la señal e inténtalo otra vez.";
  if (/function .*tableta_.* does not exist|Could not find the function/i.test(msg))
    return "Falta instalar el reporte de producción en la base de datos (sql/reporte_produccion.sql).";
  return msg;
}

export async function cargarTableta(taller: TallerTableta | null): Promise<DatosTableta> {
  const { data, error } = await supabase.rpc("tableta_taller", { p_taller: taller });
  if (error) throw error;
  return data as DatosTableta;
}

export async function entrarTableta(taller: TallerTableta, empleado: string, pin: string | null): Promise<RespuestaEntrar> {
  const { data, error } = await supabase.rpc("tableta_entrar", { p_taller: taller, p_empleado: empleado, p_pin: pin });
  if (error) throw error;
  return data as RespuestaEntrar;
}

export async function enviarReporte(params: {
  taller: TallerTableta;
  empleado: string;
  pin: string | null;
  clave: string;
  partidas: PartidaEnvio[];
  notas: string | null;
}): Promise<RespuestaEnvio> {
  const { data, error } = await supabase.rpc("tableta_enviar_reporte", {
    p_taller: params.taller,
    p_empleado: params.empleado,
    p_pin: params.pin,
    p_clave: params.clave,
    p_partidas: params.partidas,
    p_notas: params.notas,
  });
  if (error) throw error;
  return data as RespuestaEnvio;
}

export async function asignarPin(empleado: string, pin: string | null): Promise<void> {
  const { error } = await supabase.rpc("asignar_pin_empleado", { p_empleado: empleado, p_pin: pin });
  if (error) throw error;
}

/** Piezas que faltan de un trabajo en este taller. */
export const faltan = (t: Pick<TrabajoTableta, "cantidad" | "hechas">) => Math.max(t.cantidad - t.hechas, 0);

/**
 * ¿El trabajo ya llegó al taller? Sí si no hay taller antes, o si el anterior ya
 * terminó o reportó piezas. Solo sirve para ordenar y dar una pista: no bloquea.
 */
export function yaLlego(t: TrabajoTableta): boolean {
  return !t.anterior || t.anterior.estado === "completed" || t.anterior.hechas > 0;
}

/** Texto corto del avance del taller anterior ("Corte lleva 20 de 60"). */
export function textoAnterior(t: TrabajoTableta, nombres: Record<string, string>): string | null {
  if (!t.anterior) return null;
  const nombre = nombres[t.anterior.taller] ?? t.anterior.taller;
  if (t.anterior.estado === "completed") return `${nombre} ya terminó`;
  if (t.anterior.hechas > 0) return `${nombre} lleva ${t.anterior.hechas} de ${t.cantidad}`;
  return `Todavía está en ${nombre}`;
}


// ------------------------------------------------------------------ avance por persona

/** Piezas que reportó cada persona en un trabajo, de más a menos. */
export interface AportePersona {
  nombre: string;
  piezas: number;
}

/**
 * Quién hizo cuántas piezas de cada producto en un taller, para el tablero de
 * supervisión. Clave: id del producto de la orden (orden_detalle). Solo los
 * administradores pueden leer los reportes; para los demás queda vacío.
 */
export function useAportesTaller(taller: TallerTableta) {
  const [aportes, setAportes] = useState<Map<string, AportePersona[]>>(new Map());

  const recargar = useCallback(async () => {
    const { data, error } = await supabase
      .from("reporte_produccion_partidas")
      .select("cantidad, produccion_taller!inner(orden_detalle_id, talleres!inner(nombre)), reportes_produccion!inner(empleados(nombre))")
      .eq("tipo", "piezas")
      .eq("produccion_taller.talleres.nombre", taller);
    if (error || !data) {
      setAportes(new Map());
      return;
    }
    const suma = new Map<string, Map<string, number>>();
    for (const r of data as any[]) {
      const detalle: string | undefined = r.produccion_taller?.orden_detalle_id;
      if (!detalle) continue;
      // Sin nombre (p. ej. el admin secundario no lee empleados): solo se ve la barra.
      const nombre: string | undefined = r.reportes_produccion?.empleados?.nombre;
      if (!nombre) continue;
      const porPersona = suma.get(detalle) ?? new Map<string, number>();
      porPersona.set(nombre, (porPersona.get(nombre) ?? 0) + Number(r.cantidad ?? 0));
      suma.set(detalle, porPersona);
    }
    setAportes(
      new Map(
        [...suma].map(([detalle, personas]) => [
          detalle,
          [...personas].map(([nombre, piezas]) => ({ nombre, piezas })).sort((a, b) => b.piezas - a.piezas),
        ])
      )
    );
  }, [taller]);

  useEffect(() => {
    void recargar();
  }, [recargar]);

  return { aportes, recargar };
}
