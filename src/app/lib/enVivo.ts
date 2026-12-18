/**
 * enVivo.ts — Escucha cambios de tablas con Supabase Realtime y avisa para recargar
 * (sql/diseno_marca_agua_vivo.sql agrega las tablas de Diseño a la publicación).
 *
 * Los eventos respetan RLS: cada usuario solo recibe cambios de lo que puede ver. Varios
 * cambios seguidos (p. ej. subir un boceto toca varias filas) se juntan en una sola
 * recarga. Si la tabla no está en la publicación simplemente no llegan eventos y la
 * página funciona como antes (recargando a mano).
 *
 * Ponerse al día: si la pestaña estuvo oculta un rato (el navegador pausa las conexiones)
 * o el canal se cayó y volvió a conectarse, se recarga una vez con todas las tablas, porque
 * en ese tiempo pudieron perderse eventos.
 */
import { useEffect, useRef, useState } from "react";
import { supabase } from "./supabase";

export interface Suscripcion {
  tabla: string;
  /** Filtro de Realtime, p. ej. "taller_id=eq.<uuid>". */
  filtro?: string;
}

/** Espera tras el último cambio antes de recargar. */
const ESPERA_MS = 1200;
/** Tiempo oculta tras el cual, al volver a la pestaña, se recarga por si se perdió algo. */
const OCULTA_MS = 20_000;

/**
 * Llama a `alCambiar` (con las tablas que cambiaron) cuando cambia alguna de las tablas.
 * Devuelve si el canal está conectado (para mostrar «En vivo»).
 */
export function useCambiosEnVivo(
  nombre: string,
  suscripciones: Suscripcion[],
  alCambiar: (tablas: Set<string>) => void,
  activo = true
) {
  const [conectado, setConectado] = useState(false);
  const callback = useRef(alCambiar);
  callback.current = alCambiar;
  const clave = JSON.stringify(suscripciones);

  useEffect(() => {
    if (!activo) return;
    const lista: Suscripcion[] = JSON.parse(clave);
    if (lista.length === 0) return;
    let temporizador: ReturnType<typeof setTimeout> | undefined;
    let tablas = new Set<string>();
    const programar = (evento: { table?: string }) => {
      if (evento?.table) tablas.add(evento.table);
      clearTimeout(temporizador);
      temporizador = setTimeout(() => {
        const cambiadas = tablas;
        tablas = new Set();
        callback.current(cambiadas);
      }, ESPERA_MS);
    };

    const ponerseAlDia = () => {
      for (const s of lista) tablas.add(s.tabla);
      programar({});
    };
    let ocultaDesde: number | null = null;
    const alCambiarVisibilidad = () => {
      if (document.visibilityState === "hidden") ocultaDesde = Date.now();
      else if (ocultaDesde !== null) {
        if (Date.now() - ocultaDesde >= OCULTA_MS) ponerseAlDia();
        ocultaDesde = null;
      }
    };
    document.addEventListener("visibilitychange", alCambiarVisibilidad);

    let canal = supabase.channel(`${nombre}-${Math.random().toString(36).slice(2, 8)}`);
    for (const s of lista) {
      canal = canal.on(
        "postgres_changes" as any,
        { event: "*", schema: "public", table: s.tabla, ...(s.filtro ? { filter: s.filtro } : {}) },
        programar
      );
    }
    let seCayo = false;
    canal.subscribe((estado) => {
      setConectado(estado === "SUBSCRIBED");
      if (estado === "SUBSCRIBED") {
        if (seCayo) ponerseAlDia(); // volvió la conexión: lo que pasó mientras no llegó
        seCayo = false;
      } else if (estado === "CHANNEL_ERROR" || estado === "TIMED_OUT" || estado === "CLOSED") {
        seCayo = true;
      }
    });

    return () => {
      document.removeEventListener("visibilitychange", alCambiarVisibilidad);
      clearTimeout(temporizador);
      setConectado(false);
      void supabase.removeChannel(canal);
    };
  }, [nombre, clave, activo]);

  return conectado;
}

let idTallerDiseno: Promise<string | null> | null = null;

/** Id del taller de Diseño (para filtrar produccion_taller). */
export function useIdTallerDiseno() {
  const [id, setId] = useState<string | null>(null);
  useEffect(() => {
    idTallerDiseno ??= Promise.resolve(
      supabase
        .from("talleres")
        .select("id")
        .eq("nombre", "diseno")
        .maybeSingle()
        .then(({ data }) => (data?.id as string | undefined) ?? null)
    );
    let vigente = true;
    void idTallerDiseno.then((v) => vigente && setId(v));
    return () => {
      vigente = false;
    };
  }, []);
  return id;
}
