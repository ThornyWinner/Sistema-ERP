/**
 * ponchados.ts — Lectura guardada del archivo de ponchado de cada logo
 * (tabla ponchados_logo, sql/bordado_mejoras.sql; el lector está en lectorPonchado.ts).
 *
 *  - guardarLecturaPonchado(): se llama al guardar el logo con su ponchado; deja
 *    puntadas, colores, puntadas por color y medidas en la BD (la usan la hoja de
 *    máquina, el consumo de hilo y la carga del taller).
 *  - usePonchados(): lecturas de una lista de logos (para tableros y fichas).
 *  - leerPonchadoGuardado(): descarga el ponchado del bucket y lo lee completo (con los
 *    trazos para la vista previa); si aún no tiene lectura guardada y el usuario puede
 *    editar logos, la guarda.
 * Sin la migración todo regresa vacío y no se interrumpe nada.
 */
import { useEffect, useMemo, useState } from "react";
import { supabase } from "./supabase";
import { faltaMigracion, type LogoCliente } from "./logosCliente";
import { esFormatoLegible, leerPonchado, type DatosPonchado, type FormatoPonchado, type ResultadoLectura } from "./lectorPonchado";

export interface PonchadoGuardado {
  logoId: string;
  archivo: string;
  formato: FormatoPonchado;
  puntadas: number;
  colores: number;
  puntadasPorColor: number[];
  anchoMm: number;
  altoMm: number;
  saltos: number;
  recortes: number;
  updatedAt: string;
}

const desdeFila = (r: any): PonchadoGuardado => ({
  logoId: r.logo_id,
  archivo: r.archivo,
  formato: r.formato,
  puntadas: Number(r.puntadas),
  colores: Number(r.colores),
  puntadasPorColor: ((r.puntadas_por_color as any[]) ?? []).map(Number),
  anchoMm: Number(r.ancho_mm),
  altoMm: Number(r.alto_mm),
  saltos: Number(r.saltos ?? 0),
  recortes: Number(r.recortes ?? 0),
  updatedAt: r.updated_at,
});

/** Guarda (o reemplaza) la lectura del ponchado vigente del logo. No lanza sin la migración. */
export async function guardarLecturaPonchado(logoId: string, archivo: string, d: DatosPonchado): Promise<boolean> {
  const { error } = await supabase.from("ponchados_logo").upsert(
    {
      logo_id: logoId,
      archivo,
      formato: d.formato,
      puntadas: d.puntadas,
      colores: d.colores,
      puntadas_por_color: d.puntadasPorColor,
      ancho_mm: Math.min(d.anchoMm, 2000),
      alto_mm: Math.min(d.altoMm, 2000),
      saltos: d.saltos,
      recortes: d.recortes,
    },
    { onConflict: "logo_id" }
  );
  if (error) {
    if (faltaMigracion(error)) return false;
    throw error;
  }
  return true;
}

/** Lecturas guardadas de varios logos. */
export async function cargarPonchados(logoIds: string[]): Promise<Map<string, PonchadoGuardado>> {
  const mapa = new Map<string, PonchadoGuardado>();
  if (logoIds.length === 0) return mapa;
  for (let i = 0; i < logoIds.length; i += 200) {
    const { data, error } = await supabase.from("ponchados_logo").select("*").in("logo_id", logoIds.slice(i, i + 200));
    if (error) {
      if (faltaMigracion(error)) return mapa;
      throw error;
    }
    for (const r of (data as any[]) ?? []) mapa.set(r.logo_id, desdeFila(r));
  }
  return mapa;
}

/** Lecturas de los logos dados (se recarga cuando cambia la lista). */
export function usePonchados(logoIds: string[], activo = true) {
  const clave = useMemo(() => [...new Set(logoIds)].sort().join(","), [logoIds]);
  const [porLogo, setPorLogo] = useState<Map<string, PonchadoGuardado>>(new Map());
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!activo || !clave) return;
    let vivo = true;
    cargarPonchados(clave.split(","))
      .then((m) => vivo && setPorLogo(m))
      .catch(() => undefined);
    return () => {
      vivo = false;
    };
  }, [clave, activo, version]);
  return { porLogo, recargar: () => setVersion((v) => v + 1) };
}

/**
 * Descarga y lee el ponchado de un logo. Con `guardar` (diseñador o admin primario),
 * deja la lectura en la BD si aún no estaba o era de otro archivo.
 */
export async function leerPonchadoGuardado(
  logo: Pick<LogoCliente, "id" | "archivoPonchado" | "archivoPonchadoNombre">,
  opciones?: { guardar?: boolean; guardado?: PonchadoGuardado | null }
): Promise<ResultadoLectura> {
  const ruta = logo.archivoPonchado;
  const nombre = logo.archivoPonchadoNombre || ruta || "";
  if (!ruta) return { ok: false, error: "El logo no tiene archivo de ponchado." };
  if (!esFormatoLegible(nombre) && !esFormatoLegible(ruta)) {
    return { ok: false, error: "Este formato no se puede leer automáticamente: captura las puntadas a mano." };
  }
  const { data, error } = await supabase.storage.from("logos_clientes").download(ruta);
  if (error || !data) return { ok: false, error: "No se pudo descargar el ponchado." };
  const r = await leerPonchado(data, esFormatoLegible(nombre) ? nombre : ruta);
  if (r.ok && opciones?.guardar && opciones.guardado?.archivo !== ruta) {
    await guardarLecturaPonchado(logo.id, ruta, r.datos).catch(() => undefined);
  }
  return r;
}

/**
 * Puntadas por color de un logo para la hoja de máquina y el consumo de hilo: las del
 * ponchado leído o, si no hay, las puntadas del logo (o su estimado antes del ponchado,
 * sql/diseno_estimado_puntadas.sql) repartidas en partes iguales entre sus hilos.
 * `estimado` = true cuando son repartidas.
 */
export function puntadasPorHilo(
  logo: Pick<LogoCliente, "hilos" | "puntadas"> & { puntadasEstimadas?: number | null },
  ponchado?: PonchadoGuardado | null
): PasoColor[] & { estimado: boolean } {
  let pasos: { hilo: string; puntadas: number }[];
  let estimado: boolean;
  if (ponchado && ponchado.puntadasPorColor.length > 0) {
    pasos = ponchado.puntadasPorColor.map((p, i) => ({ hilo: logo.hilos[i] ?? `Color ${i + 1} (sin hilo capturado)`, puntadas: p }));
    estimado = false;
  } else {
    const total = logo.puntadas ?? logo.puntadasEstimadas ?? 0;
    const hilos = logo.hilos.length ? logo.hilos : total > 0 ? ["Sin color indicado"] : [];
    const parte = hilos.length ? Math.round(total / hilos.length) : 0;
    pasos = hilos.map((h) => ({ hilo: h, puntadas: parte }));
    estimado = true;
  }
  // Un hilo que se repite en la secuencia usa la misma aguja.
  const agujas = new Map<string, number>();
  const r = pasos.map((p, i) => {
    const clave = p.hilo.trim().toLowerCase();
    if (!agujas.has(clave)) agujas.set(clave, agujas.size + 1);
    return { paso: i + 1, hilo: p.hilo, puntadas: p.puntadas, aguja: agujas.get(clave)! };
  });
  return Object.assign(r, { estimado });
}

export interface PasoColor {
  /** Orden en la secuencia de bordado. */
  paso: number;
  hilo: string;
  puntadas: number;
  /** Aguja sugerida (un hilo repetido usa la misma). */
  aguja: number;
}
