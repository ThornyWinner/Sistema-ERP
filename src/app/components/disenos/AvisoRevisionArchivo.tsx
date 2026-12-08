/**
 * AvisoRevisionArchivo.tsx — Resultado de la revisión automática de un archivo
 * (lib/revisionArchivo.ts): resolución real al ancho de impresión y si un «vector» es
 * en realidad una foto. Solo informa; no bloquea la subida.
 */
import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Info, Loader2, XCircle } from "lucide-react";
import { revisarArchivo, type HallazgoRevision, type NivelRevision, type OpcionesRevision } from "../../lib/revisionArchivo";

const ESTILO: Record<NivelRevision, { icono: typeof Info; clase: string }> = {
  ok: { icono: CheckCircle2, clase: "text-status-completed-text" },
  info: { icono: Info, clase: "text-muted-foreground" },
  aviso: { icono: AlertTriangle, clase: "text-status-pending-text" },
  error: { icono: XCircle, clase: "text-red-700 dark:text-red-400 font-medium" },
};

export default function AvisoRevisionArchivo({
  archivo,
  uso,
  anchoCm,
  mostrarNombre = false,
  onRevisado,
}: {
  archivo: File | null;
  mostrarNombre?: boolean;
  /** Recibe el resultado (null mientras no hay archivo o se está revisando). */
  onRevisado?: (hallazgos: HallazgoRevision[] | null) => void;
} & OpcionesRevision) {
  const [hallazgos, setHallazgos] = useState<HallazgoRevision[] | null>(null);

  useEffect(() => {
    if (!archivo) {
      setHallazgos(null);
      return;
    }
    let vigente = true;
    setHallazgos(null);
    revisarArchivo(archivo, { uso, anchoCm })
      .then((h) => vigente && setHallazgos(h))
      .catch(() => vigente && setHallazgos([]));
    return () => {
      vigente = false;
    };
  }, [archivo, uso, anchoCm]);

  useEffect(() => {
    onRevisado?.(hallazgos);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hallazgos]);

  if (!archivo) return null;
  if (hallazgos === null)
    return (
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Revisando {mostrarNombre ? archivo.name : "el archivo"}…
      </p>
    );
  if (hallazgos.length === 0) return null;
  return (
    <ul className="space-y-1" aria-live="polite">
      {hallazgos.map((h, i) => {
        const e = ESTILO[h.nivel];
        return (
          <li key={i} className={`flex items-start gap-1.5 text-xs ${e.clase}`}>
            <e.icono className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            <span>
              {mostrarNombre && <span className="font-medium">{archivo.name}: </span>}
              {h.texto}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
