/**
 * FilaTalleres.tsx — Lugar de la orden en la fila de cada taller y si se respetó el
 * orden de llegada (FIFO), para el detalle de la orden (sql/fila_talleres_orden.sql).
 *
 *  - useFilaTalleres(ordenId, version): pide a la BD, por producto y taller, el estado,
 *    desde cuándo está listo para entrar, su lugar en la fila y las órdenes más nuevas
 *    que se le adelantaron. `version` hace que se vuelva a pedir cuando cambian las órdenes.
 *  - <ResumenFifo>: aviso general arriba de los productos (se respetó / no se respetó).
 *  - <FilaTalleresProducto>: un renglón por taller bajo el avance de cada producto, con
 *    las piezas hechas en los talleres de la tableta y quién las hizo.
 *  - useAvancePersonasOrden(ordenId, version): piezas por persona de cada producto y taller
 *    (sql/avance_personas_orden.sql), para que el vendedor vea el avance detallado.
 *
 * Si el script aún no está aplicado, no se muestra nada (el resto del detalle sigue igual).
 */
import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Clock, Hourglass, ListOrdered } from "lucide-react";
import { supabase } from "../lib/supabase";
import { formatFecha } from "../lib/fechas";
import { NOMBRE_TALLER } from "../lib/avanceProduccion";
import type { Taller } from "../data/modelo";

export interface Adelantada {
  folio: string;
  creada: string;
  inicio: string;
}

export interface FilaTaller {
  ordenDetalleId: string;
  taller: Taller;
  estado: "pending" | "in-progress" | "completed";
  fechaInicio: string | null;
  fechaFin: string | null;
  /** Cuándo quedó listo para entrar (terminó los talleres anteriores); null = aún no. */
  disponibleDesde: string | null;
  /** Lugar en la fila del taller (1 = la orden más antigua con trabajo ahí); null si ya terminó. */
  lugar: number | null;
  enFila: number | null;
  /** Órdenes creadas después que se trabajaron antes en este taller. */
  adelantadas: Adelantada[];
}

const DIA_MES: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" };
const fecha = (iso: string | null) => formatFecha(iso, DIA_MES, "—");

/** Fila de talleres de la orden; [] mientras carga o si la función no existe. */
export function useFilaTalleres(ordenId: string | undefined, version: unknown): FilaTaller[] {
  const [filas, setFilas] = useState<FilaTaller[]>([]);
  useEffect(() => {
    if (!ordenId) return;
    let vigente = true;
    supabase.rpc("fila_talleres_orden", { p_orden: ordenId }).then(({ data, error }) => {
      if (!vigente) return;
      if (error) {
        // Sin sql/fila_talleres_orden.sql: simplemente no se muestra la fila.
        console.warn("fila_talleres_orden:", error.message);
        setFilas([]);
        return;
      }
      setFilas(
        ((data as any[]) ?? []).map((r) => ({
          ordenDetalleId: r.orden_detalle_id,
          taller: r.taller,
          estado: r.estado,
          fechaInicio: r.fecha_inicio,
          fechaFin: r.fecha_fin,
          disponibleDesde: r.disponible_desde,
          lugar: r.lugar,
          enFila: r.en_fila,
          adelantadas: Array.isArray(r.adelantadas) ? r.adelantadas : [],
        }))
      );
    });
    return () => {
      vigente = false;
    };
  }, [ordenId, version]);
  return filas;
}

/** Piezas que hizo una persona en un taller. */
export interface AportePersonaOrden {
  nombre: string;
  piezas: number;
}

/** Clave `${ordenDetalleId}|${taller}` → personas de más a menos piezas. */
export type AvancePersonas = Map<string, AportePersonaOrden[]>;

/** Quién hizo cuántas piezas en cada producto y taller; vacío si la función no existe. */
export function useAvancePersonasOrden(ordenId: string | undefined, version: unknown): AvancePersonas {
  const [avance, setAvance] = useState<AvancePersonas>(new Map());
  useEffect(() => {
    if (!ordenId) return;
    let vigente = true;
    supabase.rpc("avance_personas_orden", { p_orden: ordenId }).then(({ data, error }) => {
      if (!vigente) return;
      if (error) {
        // Sin sql/avance_personas_orden.sql: sólo se ven las piezas, sin nombres.
        console.warn("avance_personas_orden:", error.message);
        setAvance(new Map());
        return;
      }
      const mapa: AvancePersonas = new Map();
      for (const r of (data as any[]) ?? []) {
        const clave = `${r.orden_detalle_id}|${r.taller}`;
        mapa.set(clave, [...(mapa.get(clave) ?? []), { nombre: r.empleado, piezas: Number(r.piezas) }]);
      }
      setAvance(mapa);
    });
    return () => {
      vigente = false;
    };
  }, [ordenId, version]);
  return avance;
}

/** Folios únicos que se adelantaron en un taller, en todos los productos de la orden. */
function adelantadasPorTaller(filas: FilaTaller[]): Map<Taller, Adelantada[]> {
  const mapa = new Map<Taller, Map<string, Adelantada>>();
  for (const f of filas) {
    for (const a of f.adelantadas) {
      const porFolio = mapa.get(f.taller) ?? new Map<string, Adelantada>();
      if (!porFolio.has(a.folio)) porFolio.set(a.folio, a);
      mapa.set(f.taller, porFolio);
    }
  }
  return new Map([...mapa].map(([t, m]) => [t, [...m.values()]]));
}

/** Aviso general: si algún taller trabajó órdenes más nuevas antes que esta. */
export function ResumenFifo({ filas }: { filas: FilaTaller[] }) {
  if (filas.length === 0) return null;
  const saltos = adelantadasPorTaller(filas);
  if (saltos.size === 0) {
    return (
      <p className="flex items-start gap-2 rounded-lg bg-status-completed-bg px-3 py-2 text-sm text-status-completed-text">
        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        <span>Orden de llegada respetado: ningún taller ha trabajado un pedido más nuevo antes que este.</span>
      </p>
    );
  }
  return (
    <div role="status" className="flex items-start gap-2 rounded-lg bg-status-pending-bg px-3 py-2 text-sm text-status-pending-text">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <div>
        <p className="font-medium">No se respetó el orden de llegada</p>
        <ul className="mt-0.5 space-y-0.5">
          {[...saltos].map(([taller, lista]) => (
            <li key={taller}>
              {NOMBRE_TALLER[taller] ?? taller}: {lista.length === 1 ? "1 pedido más nuevo se trabajó" : `${lista.length} pedidos más nuevos se trabajaron`}{" "}
              antes que este ({lista.map((a) => a.folio).join(", ")}).
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** Texto del estado de un producto en un taller. */
function textoEstado(f: FilaTaller): { texto: string; icono: typeof Clock; clase: string } {
  if (f.estado === "completed")
    return { texto: `Terminado ${fecha(f.fechaFin)}`, icono: CheckCircle2, clase: "text-status-completed" };
  if (f.estado === "in-progress")
    return { texto: `Trabajando desde ${fecha(f.fechaInicio)}`, icono: Clock, clase: "text-status-in-progress" };
  if (f.disponibleDesde)
    return { texto: `Listo para entrar desde ${fecha(f.disponibleDesde)}`, icono: Hourglass, clase: "text-foreground" };
  return { texto: "Espera a que terminen los talleres anteriores", icono: Hourglass, clase: "text-muted-foreground" };
}

/** Un renglón por taller del producto: estado, piezas hechas (y quién), lugar en la fila y saltos de FIFO. */
export function FilaTalleresProducto({
  filas,
  cantidad,
  piezasTaller,
  personas,
}: {
  filas: FilaTaller[];
  /** Piezas del producto. */
  cantidad: number;
  /** Piezas reportadas en la tableta por taller (Diseño no lleva piezas). */
  piezasTaller?: Partial<Record<Taller, number>>;
  personas: AvancePersonas;
}) {
  if (filas.length === 0) return null;
  return (
    <div className="rounded-lg border border-border">
      <p className="flex items-center gap-1.5 border-b border-border px-3 py-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
        <ListOrdered className="h-3.5 w-3.5" aria-hidden /> Fila en talleres (orden de llegada)
      </p>
      <ul className="divide-y divide-border">
        {filas.map((f) => {
          const e = textoEstado(f);
          const Icono = e.icono;
          return (
            <li key={f.taller} className="px-3 py-2 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                <span className="flex items-center gap-2">
                  <Icono className={`h-4 w-4 shrink-0 ${e.clase}`} aria-hidden />
                  <span className="font-medium">{NOMBRE_TALLER[f.taller] ?? f.taller}</span>
                  <span className="text-muted-foreground">{e.texto}</span>
                </span>
                {f.lugar != null && f.enFila != null && (
                  <span className="tabular-nums text-muted-foreground">
                    {f.lugar === 1 ? (
                      <span className="font-medium text-foreground">Primero en la fila</span>
                    ) : (
                      <>
                        Lugar <span className="font-medium text-foreground">{f.lugar}</span> de {f.enFila} ·{" "}
                        {f.lugar - 1 === 1 ? "1 pedido antes" : `${f.lugar - 1} pedidos antes`}
                      </>
                    )}
                  </span>
                )}
              </div>
              <AvancePiezas
                hechas={f.taller === "diseno" ? undefined : piezasTaller?.[f.taller]}
                total={cantidad}
                completado={f.estado === "completed"}
                personas={personas.get(`${f.ordenDetalleId}|${f.taller}`)}
              />
              {f.adelantadas.length > 0 && (
                <p className="mt-1 flex items-start gap-1.5 text-xs text-status-pending-text">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                  <span>
                    Se le adelantaron:{" "}
                    {f.adelantadas
                      .map((a) => `${a.folio} (creado ${fecha(a.creada)}, empezó ${fecha(a.inicio)})`)
                      .join(", ")}
                  </span>
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Barra «X / Y piezas» y quién las hizo; nada si el taller no lleva piezas. */
function AvancePiezas({
  hechas,
  total,
  completado,
  personas,
}: {
  hechas: number | undefined;
  total: number;
  completado: boolean;
  personas: AportePersonaOrden[] | undefined;
}) {
  if (hechas === undefined || total <= 0) return null;
  // Si un admin lo marcó completado sin reportar piezas, la barra va llena.
  const mostradas = completado ? Math.max(hechas, total) : hechas;
  const pct = Math.min(100, Math.round((mostradas / total) * 100));
  return (
    <div className="mt-2 space-y-1">
      <div className="flex items-center gap-3">
        <div
          className="h-1.5 flex-1 overflow-hidden rounded-full bg-secondary"
          role="progressbar"
          aria-label="Piezas hechas"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={Math.min(mostradas, total)}
        >
          <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${pct}%` }} />
        </div>
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
          <span className="font-medium text-foreground">{Math.min(mostradas, total)}</span> / {total} piezas
        </span>
      </div>
      {personas && personas.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {personas.map((p) => `${p.nombre} ${p.piezas}`).join(" · ")}
        </p>
      )}
    </div>
  );
}
