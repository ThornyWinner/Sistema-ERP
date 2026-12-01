/**
 * MuestrasClienteCard.tsx — Muestras prestadas a un cliente (en su historial): las que
 * tiene ahora (con su fecha de regreso) y las devueltas incompletas. Desde aquí se
 * presta una nueva o se registra el regreso. El resto está en /muestras.
 */
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { Plus, Shirt, Undo2 } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "../Card";
import { Button } from "../ui/button";
import { PrestarMuestraDialog, DevolverMuestraDialog } from "./MuestraDialogs";
import { cargarMuestras, estadoMuestra, ESTADO_MUESTRA_LABEL, type Muestra } from "../../lib/muestras";
import { claseDiasRestantes, diasRestantes, formatFecha, textoDiasRestantes } from "../../lib/fechas";

export default function MuestrasClienteCard({
  clienteId,
  clienteNombre,
  puedeEditar,
}: {
  clienteId: string;
  clienteNombre: string;
  puedeEditar: boolean;
}) {
  const [muestras, setMuestras] = useState<Muestra[] | null>(null);
  const [prestar, setPrestar] = useState(false);
  const [devolver, setDevolver] = useState<Muestra | null>(null);

  const cargar = useCallback(() => {
    cargarMuestras(clienteId)
      .then(setMuestras)
      .catch(() => setMuestras([]));
  }, [clienteId]);

  useEffect(() => {
    cargar();
  }, [cargar]);

  if (!muestras) return null;
  const visibles = muestras.filter((m) => !m.devueltaEl || estadoMuestra(m) === "incompleta");
  const devueltas = muestras.length - visibles.length;

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2">
          <Shirt className="w-5 h-5 text-primary" />
          Muestras prestadas
        </CardTitle>
        {puedeEditar && (
          <Button size="sm" variant="outline" onClick={() => setPrestar(true)}>
            <Plus className="w-4 h-4" /> Prestar
          </Button>
        )}
      </CardHeader>
      <CardContent>
        {visibles.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No tiene muestras prestadas.
            {devueltas > 0 && ` ${devueltas} préstamo(s) anterior(es) ya regresaron.`}
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {visibles.map((m) => {
              const estado = estadoMuestra(m);
              const dias = diasRestantes(m.regresaEl);
              return (
                <li key={m.id} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                  <div className="min-w-0 flex-1 text-sm">
                    <p className="font-medium truncate">
                      {m.piezas} × {m.descripcion}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {estado === "incompleta" ? (
                        <span className="text-red-600 dark:text-red-400">
                          Regresaron {m.devueltas} de {m.piezas} el {formatFecha(m.devueltaEl)}
                        </span>
                      ) : (
                        <>
                          Prestada el {formatFecha(m.prestadaEl)} · regresa el {formatFecha(m.regresaEl)}{" "}
                          <span className={claseDiasRestantes(dias)}>({textoDiasRestantes(dias)})</span>
                        </>
                      )}
                      {m.recibio && ` · ${m.recibio}`}
                    </p>
                  </div>
                  {estado !== "incompleta" && puedeEditar ? (
                    <Button size="sm" variant="outline" onClick={() => setDevolver(m)}>
                      <Undo2 className="w-4 h-4" /> Regresó
                    </Button>
                  ) : (
                    <span className="text-xs text-muted-foreground whitespace-nowrap">{ESTADO_MUESTRA_LABEL[estado]}</span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {muestras.length > 0 && (
          <Link to={`/muestras?q=${encodeURIComponent(clienteNombre)}`} className="mt-3 inline-block text-sm text-primary hover:underline">
            Ver historial de préstamos →
          </Link>
        )}
      </CardContent>
      <PrestarMuestraDialog open={prestar} onClose={() => setPrestar(false)} onGuardada={cargar} cliente={clienteNombre} />
      <DevolverMuestraDialog muestra={devolver} onClose={() => setDevolver(null)} onDevuelta={cargar} />
    </Card>
  );
}
