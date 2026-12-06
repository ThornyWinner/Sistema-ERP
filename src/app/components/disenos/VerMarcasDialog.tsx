/**
 * VerMarcasDialog.tsx — El boceto con los puntos numerados que marcó el cliente al pedir
 * cambios desde el enlace, y la lista de lo que pidió en cada punto.
 */
import { useEffect, useState } from "react";
import { ImageOff, MapPin } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../ui/dialog";
import MarcasBoceto, { ListaMarcas } from "./MarcasBoceto";
import { enlaceArchivo, textoRespuesta, type PropuestaDiseno } from "../../lib/disenos";

export interface DatosMarcas {
  titulo: string;
  propuesta: PropuestaDiseno;
}

export default function VerMarcasDialog({ datos, onClose }: { datos: DatosMarcas | null; onClose: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  const [fallo, setFallo] = useState(false);
  const [activa, setActiva] = useState<number | null>(null);
  const ruta = datos?.propuesta.archivoPath;

  useEffect(() => {
    if (!ruta) return;
    let vigente = true;
    setUrl(null);
    setFallo(false);
    setActiva(null);
    enlaceArchivo(ruta, 3600)
      .then((u) => vigente && setUrl(u))
      .catch(() => vigente && setFallo(true));
    return () => {
      vigente = false;
    };
  }, [ruta]);

  const p = datos?.propuesta;
  // Lo que escribió aparte de las marcas (el texto numerado ya se ve en la lista).
  const extra = p?.respuestaComentarios?.split(/\n*Marcas en el diseño:\n/)[0]?.trim();

  return (
    <Dialog open={!!datos} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-4xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <MapPin className="h-5 w-5 text-primary" /> Cambios marcados por el cliente · v{p?.version}
          </DialogTitle>
          <DialogDescription>{datos?.titulo}</DialogDescription>
        </DialogHeader>
        {p && (
          <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_16rem]">
            <div className="flex min-h-48 items-center justify-center rounded-lg border border-border bg-secondary/40 p-2">
              {fallo ? (
                <ImageOff className="h-8 w-8 text-muted-foreground" aria-label="No se pudo cargar el boceto" />
              ) : !url ? (
                <div className="h-64 w-full animate-pulse rounded bg-secondary" />
              ) : (
                <MarcasBoceto
                  src={url}
                  alt={`Boceto versión ${p.version}`}
                  marcas={p.respuestaMarcas}
                  activa={activa}
                  onElegir={setActiva}
                  claseImagen="max-h-[65vh]"
                />
              )}
            </div>
            <div className="space-y-3">
              <ListaMarcas marcas={p.respuestaMarcas} activa={activa} onElegir={setActiva} />
              {extra && (
                <div className="rounded-lg bg-secondary p-2.5 text-sm">
                  <p className="text-xs font-medium text-muted-foreground">Además escribió:</p>
                  <p className="whitespace-pre-line">“{extra}”</p>
                </div>
              )}
              {textoRespuesta(p) && <p className="text-xs text-muted-foreground">{textoRespuesta(p)}</p>}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
