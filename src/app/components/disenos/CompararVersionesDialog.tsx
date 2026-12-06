/**
 * CompararVersionesDialog.tsx — Dos versiones del boceto lado a lado (por omisión la
 * anterior y la más nueva) con los cambios que pidió el cliente entre ellas, para
 * confirmar que se aplicaron antes de volver a mandarlo.
 */
import { useEffect, useState } from "react";
import { ArrowRight, Columns2, ExternalLink, FileText, ImageOff, MessageSquareWarning } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../ui/dialog";
import { ESTADO_PROPUESTA, enlaceArchivo, esPdf, textoRespuesta, type PropuestaDiseno } from "../../lib/disenos";
import { tiempoRelativo } from "../../lib/notificaciones";
import MarcasBoceto, { ListaMarcas } from "./MarcasBoceto";

export interface DatosComparacion {
  titulo: string;
  /** Versiones del producto, la más nueva primero. */
  versiones: PropuestaDiseno[];
}

function Panel({
  versiones,
  elegida,
  onElegir,
  etiqueta,
}: {
  versiones: PropuestaDiseno[];
  elegida: PropuestaDiseno;
  onElegir: (id: string) => void;
  etiqueta: string;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [fallo, setFallo] = useState(false);

  useEffect(() => {
    let vigente = true;
    setUrl(null);
    setFallo(false);
    enlaceArchivo(elegida.archivoPath, 3600)
      .then((u) => vigente && setUrl(u))
      .catch(() => vigente && setFallo(true));
    return () => {
      vigente = false;
    };
  }, [elegida.archivoPath]);

  const respuesta = textoRespuesta(elegida);

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex items-center gap-2">
        <span className="text-xs text-muted-foreground">{etiqueta}</span>
        <select
          aria-label={`Versión ${etiqueta.toLowerCase()}`}
          value={elegida.id}
          onChange={(e) => onElegir(e.target.value)}
          className="rounded border border-border bg-secondary px-2 py-1 text-sm"
        >
          {versiones.map((v) => (
            <option key={v.id} value={v.id}>
              Versión {v.version}
            </option>
          ))}
        </select>
        <span className={`ml-auto rounded-full px-2 py-0.5 text-xs font-medium ${ESTADO_PROPUESTA[elegida.estado].clase}`}>
          {ESTADO_PROPUESTA[elegida.estado].texto}
        </span>
      </div>

      <div className="flex aspect-square w-full items-center justify-center overflow-hidden rounded-lg border border-border bg-white">
        {fallo ? (
          <ImageOff className="h-8 w-8 text-muted-foreground" aria-label="No se pudo cargar el boceto" />
        ) : !url ? (
          <div className="h-full w-full animate-pulse bg-secondary" />
        ) : esPdf(elegida) ? (
          <a href={url} target="_blank" rel="noreferrer" className="flex flex-col items-center gap-2 text-primary">
            <FileText className="h-10 w-10" />
            <span className="text-sm font-medium">Abrir PDF</span>
          </a>
        ) : elegida.respuestaMarcas.length > 0 ? (
          <MarcasBoceto src={url} alt={`Boceto versión ${elegida.version}`} marcas={elegida.respuestaMarcas} claseImagen="max-h-[24rem]" />
        ) : (
          <a href={url} target="_blank" rel="noreferrer" title="Ver en grande" className="h-full w-full">
            <img src={url} alt={`Boceto versión ${elegida.version}`} className="h-full w-full object-contain" />
          </a>
        )}
      </div>

      {elegida.respuestaMarcas.length > 0 && !esPdf(elegida) && <ListaMarcas marcas={elegida.respuestaMarcas} />}

      <div className="space-y-1 text-xs text-muted-foreground">
        <p>Subida {tiempoRelativo(elegida.subidaAt)}</p>
        {respuesta && <p>{respuesta}</p>}
        {elegida.notas && <p>Notas de Diseño: {elegida.notas}</p>}
        {url && (
          <a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
            <ExternalLink className="h-3 w-3" /> Abrir en otra pestaña
          </a>
        )}
      </div>
    </div>
  );
}

export default function CompararVersionesDialog({ datos, onClose }: { datos: DatosComparacion | null; onClose: () => void }) {
  const [izq, setIzq] = useState<string | null>(null);
  const [der, setDer] = useState<string | null>(null);

  // Al abrir: la anterior a la izquierda y la más nueva a la derecha.
  useEffect(() => {
    if (!datos) return;
    setDer(datos.versiones[0]?.id ?? null);
    setIzq(datos.versiones[1]?.id ?? datos.versiones[0]?.id ?? null);
  }, [datos]);

  if (!datos) return null;
  const versiones = datos.versiones;
  const anterior = versiones.find((v) => v.id === izq) ?? versiones[1] ?? versiones[0];
  const nueva = versiones.find((v) => v.id === der) ?? versiones[0];
  if (!anterior || !nueva) return null;

  // Los cambios que pidió el cliente en la versión de la izquierda (si los pidió).
  const cambios = anterior.estado === "rechazada" || anterior.respuestaComentarios ? anterior.respuestaComentarios : null;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-4xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Columns2 className="h-5 w-5 text-primary" /> Comparar versiones
          </DialogTitle>
          <DialogDescription>{datos.titulo}</DialogDescription>
        </DialogHeader>

        {cambios && (
          <div className="flex items-start gap-2 rounded-lg bg-status-pending-bg p-3 text-sm text-status-pending-text">
            <MessageSquareWarning className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <p className="font-medium">
                Cambios que pidió el cliente en la versión {anterior.version}
                {nueva.version > anterior.version ? ` — revisa que estén en la versión ${nueva.version}` : ""}:
              </p>
              <p className="whitespace-pre-line">“{cambios}”</p>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-[1fr_auto_1fr]">
          <Panel versiones={versiones} elegida={anterior} onElegir={setIzq} etiqueta="Antes" />
          <ArrowRight className="mx-auto hidden h-5 w-5 self-center text-muted-foreground md:block" aria-hidden />
          <Panel versiones={versiones} elegida={nueva} onElegir={setDer} etiqueta="Después" />
        </div>
      </DialogContent>
    </Dialog>
  );
}
