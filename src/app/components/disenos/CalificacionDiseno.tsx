/**
 * CalificacionDiseno.tsx — Estrellas que dio el cliente al diseño aprobado, con su
 * comentario (sql/diseno_calificacion_cliente.sql). Se ve en la hoja de diseño de la orden
 * y en la tarjeta de Diseño del detalle de la orden. Sin calificación no muestra nada.
 */
import { Star } from "lucide-react";
import type { PropuestaDiseno } from "../../lib/disenos";
import { formatFecha } from "../../lib/fechas";

const TEXTO = ["", "Muy malo", "Malo", "Regular", "Bueno", "Excelente"];

export default function CalificacionDiseno({
  propuesta,
}: {
  propuesta: Pick<PropuestaDiseno, "version" | "calificacion" | "calificacionComentario" | "calificacionAt"> | undefined;
}) {
  const n = propuesta?.calificacion;
  if (!propuesta || !n) return null;
  const baja = n <= 2;
  return (
    <div
      className={`rounded-lg px-3 py-2 text-sm ${baja ? "bg-red-500/10 text-red-800 dark:text-red-200" : "bg-secondary"}`}
      aria-label={`El cliente calificó el diseño con ${n} de 5 estrellas`}
    >
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-medium">Calificación del cliente</span>
        <span className="flex" aria-hidden>
          {[1, 2, 3, 4, 5].map((i) => (
            <Star key={i} className={`h-4 w-4 ${i <= n ? "fill-amber-400 text-amber-500" : "text-muted-foreground/40"}`} />
          ))}
        </span>
        <span>{TEXTO[n]}</span>
        <span className="text-xs text-muted-foreground">
          · v{propuesta.version}
          {propuesta.calificacionAt ? ` · ${formatFecha(propuesta.calificacionAt)}` : ""}
        </span>
      </p>
      {propuesta.calificacionComentario && <p className="mt-1 whitespace-pre-line">“{propuesta.calificacionComentario}”</p>}
    </div>
  );
}
