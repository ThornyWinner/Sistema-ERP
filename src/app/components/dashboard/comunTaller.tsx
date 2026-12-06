/**
 * comunTaller.tsx — Piezas compartidas de los Dashboards de los talleres con tableta
 * (Sublimación, Corte, Costura y Bordado).
 *
 *  - RegistroTurnoCard: botón grande para abrir la tableta al terminar el turno.
 *  - EtiquetaEntrega: semáforo de la fecha de entrega.
 *  - BarraAvance: piezas reportadas contra las del producto.
 */
import { Link } from "react-router";
import { CheckCircle2, Tablet } from "lucide-react";
import { Card, CardContent } from "../Card";
import { SEMAFORO, diasParaEntrega, semaforoEntrega } from "../../lib/asignacionDiseno";

export function RegistroTurnoCard({ verbo }: { verbo: string }) {
  return (
    <Card>
      <CardContent className="flex flex-col gap-4 p-6 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-lg font-semibold">¿Terminaste tu turno?</p>
          <p className="text-muted-foreground">
            Abre la tableta, toca tu nombre, escribe tu PIN y anota las piezas que {verbo} hoy.
          </p>
        </div>
        <Link
          to="/tableta"
          className="inline-flex shrink-0 items-center justify-center gap-3 rounded-xl bg-primary px-6 py-4 text-lg font-semibold text-primary-foreground hover:bg-primary/90"
        >
          <Tablet className="h-6 w-6" /> Registrar mis piezas del día
        </Link>
      </CardContent>
    </Card>
  );
}

export function EtiquetaEntrega({ fecha }: { fecha: string | undefined }) {
  const s = semaforoEntrega(fecha);
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ${SEMAFORO[s].clase}`}>
      <span className={`h-2 w-2 rounded-full ${SEMAFORO[s].punto}`} aria-hidden />
      {SEMAFORO[s].texto(diasParaEntrega(fecha))}
    </span>
  );
}

export function BarraAvance({ hechas, total, participio }: { hechas: number; total: number; participio: string }) {
  const pct = total ? Math.min(100, Math.round((hechas / total) * 100)) : 0;
  return (
    <div className="flex items-center gap-3">
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-secondary">
        <div className="h-full bg-primary" style={{ width: `${pct}%` }} />
      </div>
      <span className="text-xs text-muted-foreground whitespace-nowrap">
        {hechas >= total ? (
          <span className="inline-flex items-center gap-1 text-status-completed-text">
            <CheckCircle2 className="w-3 h-3" /> {hechas} de {total}
          </span>
        ) : (
          `${hechas} de ${total} ${participio}`
        )}
      </span>
    </div>
  );
}

/** Urgente = entrega en 3 días o menos, o ya vencida. */
export const esUrgente = (fecha: string | undefined) => ["rojo", "vencido"].includes(semaforoEntrega(fecha));
