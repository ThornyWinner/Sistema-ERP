/**
 * checklistBoceto.ts — Checklist antes de enviar el boceto (sql/diseno_checklist_boceto.sql).
 *
 * Diseño palomea una lista corta según la técnica antes de que el boceto salga al
 * cliente. Algunas casillas las marca el sistema con lo que ya sabe:
 *  - medida, colores y posición: de los logos ligados al producto;
 *  - calidad del archivo: si la revisión automática no encontró problemas.
 * Sin checklist, la base no deja enviar la versión ni generar su enlace de aprobación
 * (el admin primario sí puede saltarlo).
 */
import { supabase } from "./supabase";
import type { LogoCliente } from "./logosCliente";
import type { HallazgoRevision } from "./revisionArchivo";
import type { ProductoOrden } from "../data/modelo";

export type ClaveChecklist = "ortografia" | "colores" | "medida" | "posicion" | "prenda" | "espejo" | "letra_minima" | "archivo";

export const ITEMS_CHECKLIST: Record<ClaveChecklist, { texto: string; ayuda: string }> = {
  ortografia: { texto: "Textos revisados letra por letra", ayuda: "Nombre del cliente, acentos, mayúsculas, teléfonos y correos." },
  colores: { texto: "Colores asignados", ayuda: "Hilos del catálogo o Pantone, iguales a los de la orden." },
  medida: { texto: "Medida en cm indicada", ayuda: "Ancho y alto del logo en la prenda." },
  posicion: { texto: "Posición en la prenda indicada", ayuda: "Pecho, espalda, manga… y a qué distancia." },
  prenda: { texto: "Prenda y color iguales a la orden", ayuda: "Modelo, color de la tela y tallas que se ven en el boceto." },
  espejo: { texto: "Archivo de impresión en espejo", ayuda: "Sublimación: el archivo para imprimir va al revés." },
  letra_minima: { texto: "Letras de al menos 5 mm de alto", ayuda: "Bordado: las letras más chicas no se leen bien en hilo." },
  archivo: { texto: "Calidad del archivo revisada", ayuda: "Resolución suficiente y vectores de verdad." },
};

export type ChecklistPropuesta = Partial<Record<ClaveChecklist, { ok: boolean; auto: boolean }>>;

export interface ContextoChecklist {
  /** Casillas que aplican a este producto, en orden. */
  claves: ClaveChecklist[];
  /** Las que el sistema ya puede dar por buenas. */
  auto: Partial<Record<ClaveChecklist, string>>;
}

/** Casillas según la ruta del producto y lo que ya saben los logos ligados. */
export function contextoChecklist(producto: Pick<ProductoOrden, "progreso">, logos: LogoCliente[] = []): ContextoChecklist {
  const talleres = Object.keys(producto.progreso ?? {});
  const tecnicas = new Set(logos.map((l) => l.tecnica));
  const claves: ClaveChecklist[] = ["ortografia", "colores", "medida", "posicion", "prenda"];
  if (talleres.includes("sublimacion") || tecnicas.has("sublimacion")) claves.push("espejo");
  if (talleres.includes("bordado") || tecnicas.has("bordado")) claves.push("letra_minima");
  claves.push("archivo");

  const auto: ContextoChecklist["auto"] = {};
  if (logos.length > 0) {
    if (logos.every((l) => l.anchoCm || l.altoCm)) auto.medida = "Los logos ligados tienen medida";
    if (logos.every((l) => l.colores.length > 0 || l.hilos.length > 0)) auto.colores = "Los logos ligados tienen colores o hilos";
    if (logos.every((l) => l.ubicacion || l.posicion)) auto.posicion = "Los logos ligados tienen ubicación";
  }
  return { claves, auto };
}

/** ¿La revisión automática pudo revisar el archivo y no encontró avisos ni errores? */
export const archivoSinProblemas = (hallazgos: HallazgoRevision[] | null) =>
  !!hallazgos && hallazgos.some((h) => h.nivel === "ok") && !hallazgos.some((h) => h.nivel === "aviso" || h.nivel === "error");

export async function guardarChecklist(propuestaId: string, items: ChecklistPropuesta): Promise<void> {
  const { error } = await supabase.rpc("guardar_checklist_propuesta", { p_id: propuestaId, p_items: items });
  if (error) throw error;
}

/** El script aún no se aplica (la función no existe): se sigue sin checklist. */
export const sinScriptChecklist = (e: any) => e?.code === "PGRST202" || e?.code === "42883";

export interface EfectoChecklist {
  enviados: number;
  aprobados: number;
  conCambios: number;
  productos: number;
  errores: number;
}

export async function cargarEfectoChecklist(desde: string, hasta: string): Promise<{ con: EfectoChecklist; sin: EfectoChecklist } | null> {
  const { data, error } = await supabase.rpc("efecto_checklist_diseno", { p_desde: desde, p_hasta: hasta });
  if (error) {
    if (sinScriptChecklist(error)) return null;
    throw error;
  }
  const lado = (x: any): EfectoChecklist => ({
    enviados: Number(x?.enviados ?? 0),
    aprobados: Number(x?.aprobados ?? 0),
    conCambios: Number(x?.con_cambios ?? 0),
    productos: Number(x?.productos ?? 0),
    errores: Number(x?.errores ?? 0),
  });
  const d = data as any;
  return { con: lado(d?.con), sin: lado(d?.sin) };
}
