/**
 * grupoDiseno.ts — Las tallas de una misma prenda se diseñan una sola vez
 * (sql/diseno_agrupar_tallas.sql).
 *
 * Una orden suele traer una partida por talla (o por corte: Dama / Caballero) de la misma
 * prenda y color. Para Diseño es un solo trabajo: un boceto, una aprobación, una revisión
 * y unos archivos finales. Por eso las partidas que pasan por Diseño y comparten
 * prenda + color en la misma orden forman un GRUPO:
 *  - el trabajo (bocetos, logos, solicitud, revisión, archivos, cronómetro) se guarda en la
 *    partida PRINCIPAL: la primera del grupo que ya tenga bocetos o, si ninguna, la primera;
 *  - la BD valida las reglas por grupo (boceto aprobado, revisión, archivo final, errores),
 *    así que al completar Diseño se completan todas las partidas del grupo;
 *  - los talleres, que trabajan por partida, buscan el diseño en todo el grupo.
 *
 * La clave debe coincidir con private.clave_prenda_diseno (misma limpieza de espacios y
 * minúsculas; los acentos sí cuentan).
 */
import type { Orden, ProductoOrden, TallerEstado } from "../data/modelo";

const limpiar = (s: string | undefined) => (s ?? "").trim().replace(/\s+/g, " ").toLowerCase();

export const clavePrendaDiseno = (p: Pick<ProductoOrden, "nombre" | "color">) => `${limpiar(p.nombre)}|${limpiar(p.color)}`;

export interface GrupoDiseno {
  clave: string;
  /** Partida donde se guarda el trabajo de Diseño. */
  principal: ProductoOrden;
  /** Todas las partidas del grupo (incluye la principal), en el orden de la orden. */
  miembros: ProductoOrden[];
  /** Piezas de todo el grupo. */
  cantidad: number;
}

/**
 * Grupos de Diseño de una orden. `tieneTrabajo(id)` indica si una partida ya tiene bocetos
 * (para elegir como principal la que ya trae el trabajo en órdenes anteriores a este cambio).
 */
export function gruposDisenoOrden(orden: Orden, tieneTrabajo?: (detalleId: string) => boolean): GrupoDiseno[] {
  const grupos = new Map<string, ProductoOrden[]>();
  for (const p of orden.productos) {
    if (!p.talleres.includes("diseno")) continue;
    const clave = clavePrendaDiseno(p);
    grupos.set(clave, [...(grupos.get(clave) ?? []), p]);
  }
  return [...grupos.entries()].map(([clave, miembros]) => ({
    clave,
    principal: (tieneTrabajo && miembros.find((m) => tieneTrabajo(m.id))) || miembros[0],
    miembros,
    cantidad: miembros.reduce((s, m) => s + Math.max(m.cantidad, 0), 0),
  }));
}

/** Ids de las partidas del mismo grupo de Diseño que `producto` (la propia primero). */
export function idsGrupoDiseno(orden: Orden, producto: ProductoOrden): string[] {
  if (!producto.talleres.includes("diseno")) return [producto.id];
  const clave = clavePrendaDiseno(producto);
  const otros = orden.productos.filter((p) => p.id !== producto.id && p.talleres.includes("diseno") && clavePrendaDiseno(p) === clave);
  return [producto.id, ...otros.map((p) => p.id)];
}

/** Lo de la primera partida del grupo que tenga algo (bocetos, logos…). */
export function primeroConDatos<T>(mapa: Map<string, T[]>, ids: string[]): T[] {
  for (const id of ids) {
    const v = mapa.get(id);
    if (v && v.length) return v;
  }
  return [];
}

/** Lo de todas las partidas del grupo junto (archivos, errores…). */
export function todosDelGrupo<T>(mapa: Map<string, T[]>, ids: string[]): T[] {
  return ids.flatMap((id) => mapa.get(id) ?? []);
}

/** Estado de Diseño del grupo: terminado solo si todas lo están. */
export function estadoGrupoDiseno(miembros: ProductoOrden[]): TallerEstado {
  const estados = miembros.map((m) => m.progreso.diseno || "pending");
  if (estados.every((e) => e === "completed")) return "completed";
  if (estados.every((e) => e === "pending")) return "pending";
  return "in-progress";
}

/** «Dama: M 1 · XL 2 / Caballero: M 1 · G 4» (vacío si el grupo es una sola partida sin talla). */
export function textoTallasGrupo(miembros: ProductoOrden[]): string {
  if (miembros.length === 1 && !miembros[0].talla) return "";
  const porCorte = new Map<string, Map<string, number>>();
  for (const m of miembros) {
    const corte = [m.corte, m.manga && `manga ${m.manga.toLowerCase()}`].filter(Boolean).join(" ");
    const tallas = porCorte.get(corte) ?? new Map<string, number>();
    const t = m.talla || "s/talla";
    tallas.set(t, (tallas.get(t) ?? 0) + m.cantidad);
    porCorte.set(corte, tallas);
  }
  return [...porCorte.entries()]
    .map(([corte, tallas]) => {
      const lista = [...tallas.entries()].map(([t, n]) => `${t} ${n}`).join(" · ");
      return corte ? `${corte}: ${lista}` : lista;
    })
    .join(" / ");
}
