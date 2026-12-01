/**
 * CalificacionesCard.tsx — Calificaciones de la encuesta al entregar (lib/encuestas.ts).
 *
 *  - CalificacionesCard: promedio, reparto y últimos comentarios. Se usa en el historial
 *    del cliente (sus pedidos) y en el Dashboard del vendedor (sus órdenes, 90 días).
 *  - CalificacionOrden: la calificación de una orden, en su detalle.
 * Sin el script aplicado o sin calificaciones, no estorban.
 */
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { Star } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "../Card";
import { encuestaDeOrden, promedio, TEXTO_CALIFICACION, type Encuesta } from "../../lib/encuestas";
import { tiempoRelativo } from "../../lib/notificaciones";

function Estrellas({ valor, clase = "w-4 h-4" }: { valor: number; clase?: string }) {
  return (
    <span className="inline-flex" aria-label={`${valor} de 5`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} className={`${clase} ${n <= Math.round(valor) ? "fill-amber-400 text-amber-400" : "text-muted-foreground/30"}`} aria-hidden />
      ))}
    </span>
  );
}

export default function CalificacionesCard({
  titulo,
  cargar,
  mostrarCliente = false,
  vacio,
}: {
  titulo: string;
  /** Debe ser estable (useCallback) para no recargar en cada render. */
  cargar: () => Promise<Encuesta[]>;
  mostrarCliente?: boolean;
  /** Texto sin calificaciones; sin él, la tarjeta no se muestra. */
  vacio?: string;
}) {
  const [encuestas, setEncuestas] = useState<Encuesta[] | null>(null);

  useEffect(() => {
    let vivo = true;
    cargar()
      .then((e) => vivo && setEncuestas(e))
      .catch(() => vivo && setEncuestas([]));
    return () => {
      vivo = false;
    };
  }, [cargar]);

  if (!encuestas || (encuestas.length === 0 && !vacio)) return null;

  const prom = promedio(encuestas);
  const bajas = encuestas.filter((e) => e.calificacion <= 3).length;
  const conComentario = encuestas.filter((e) => e.comentario || e.calificacion <= 3).slice(0, 4);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Star className="w-5 h-5 text-amber-500" />
          {titulo}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {encuestas.length === 0 ? (
          <p className="text-sm text-muted-foreground">{vacio}</p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="text-3xl font-semibold">{prom?.toFixed(1)}</span>
              <div>
                <Estrellas valor={prom ?? 0} />
                <p className="text-xs text-muted-foreground">
                  {encuestas.length} calificación{encuestas.length === 1 ? "" : "es"}
                  {bajas > 0 && <span className="text-red-600 dark:text-red-400"> · {bajas} de 3 o menos</span>}
                </p>
              </div>
            </div>
            {conComentario.length > 0 && (
              <ul className="divide-y divide-border">
                {conComentario.map((e) => (
                  <li key={e.ordenId} className="py-2.5 first:pt-0 last:pb-0 text-sm">
                    <div className="flex flex-wrap items-center gap-x-2">
                      <Estrellas valor={e.calificacion} clase="w-3.5 h-3.5" />
                      <Link to={`/ordenes/${e.ordenId}`} className="font-medium hover:text-primary">
                        {e.folio}
                      </Link>
                      {mostrarCliente && e.cliente && <span className="text-muted-foreground truncate">· {e.cliente}</span>}
                      <span className="text-xs text-muted-foreground">· {tiempoRelativo(e.fecha)}</span>
                    </div>
                    <p className={e.comentario ? "mt-0.5" : "mt-0.5 text-muted-foreground"}>
                      {e.comentario ? `“${e.comentario}”` : `${TEXTO_CALIFICACION[e.calificacion]}, sin comentario`}
                      {e.nombre && <span className="text-muted-foreground"> — {e.nombre}</span>}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

/** Calificación de una orden entregada (en su detalle). */
export function CalificacionOrden({ ordenId }: { ordenId: string }) {
  const [encuesta, setEncuesta] = useState<Encuesta | null>(null);
  useEffect(() => {
    let vivo = true;
    encuestaDeOrden(ordenId)
      .then((e) => vivo && setEncuesta(e))
      .catch(() => undefined);
    return () => {
      vivo = false;
    };
  }, [ordenId]);
  if (!encuesta) return null;
  return (
    <div
      className={`rounded-lg px-4 py-3 text-sm ${
        encuesta.calificacion <= 3 ? "bg-red-500/10 text-red-800 dark:text-red-200" : "bg-secondary"
      }`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">Calificación del cliente:</span>
        <Estrellas valor={encuesta.calificacion} />
        <span>{TEXTO_CALIFICACION[encuesta.calificacion]}</span>
        <span className="text-xs opacity-75">· {tiempoRelativo(encuesta.fecha)}</span>
      </div>
      {encuesta.comentario && (
        <p className="mt-1">
          “{encuesta.comentario}”{encuesta.nombre && <span className="opacity-75"> — {encuesta.nombre}</span>}
        </p>
      )}
    </div>
  );
}
