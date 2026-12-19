/**
 * AvisoOrdenCancelada.tsx — Aviso en "Productos y Flujo de Producción" del detalle de
 * una orden cancelada: la producción se detuvo y el avance es cómo quedó al cancelarse.
 *
 * La fecha de cancelación sale de historial_ordenes (el cambio de estado a "Cancelada");
 * si no se puede leer, el aviso se muestra sin fecha.
 */
import { useEffect, useState } from "react";
import { Ban } from "lucide-react";
import { supabase } from "../lib/supabase";
import { formatFecha } from "../lib/fechas";

/** Fecha (ISO) en que la orden pasó a "Cancelada"; null si no se encuentra. */
function useFechaCancelacion(ordenId: string): string | null {
  const [fecha, setFecha] = useState<string | null>(null);
  useEffect(() => {
    let vigente = true;
    supabase
      .from("historial_ordenes")
      .select("created_at, estado_nuevo:estados_orden!fk_historial_estado_nuevo!inner(nombre)")
      .eq("orden_id", ordenId)
      .eq("estado_nuevo.nombre", "Cancelada")
      .order("created_at", { ascending: false })
      .limit(1)
      .then(({ data, error }) => {
        if (!vigente) return;
        if (error) console.warn("historial_ordenes:", error.message);
        setFecha((data?.[0] as { created_at?: string } | undefined)?.created_at ?? null);
      });
    return () => {
      vigente = false;
    };
  }, [ordenId]);
  return fecha;
}

export default function AvisoOrdenCancelada({ ordenId }: { ordenId: string }) {
  const fecha = useFechaCancelacion(ordenId);
  return (
    <div
      role="status"
      className="flex items-start gap-3 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm"
    >
      <Ban className="mt-0.5 h-5 w-5 shrink-0 text-destructive" aria-hidden />
      <div>
        <p className="font-semibold text-destructive">
          Orden cancelada
          {fecha && ` el ${formatFecha(fecha, { day: "numeric", month: "long", year: "numeric" })}`}
        </p>
        <p className="mt-0.5 text-foreground">
          La producción se detuvo: los talleres no deben seguir trabajando estos productos. El avance de
          abajo es como quedó al cancelarse.
        </p>
      </div>
    </div>
  );
}
