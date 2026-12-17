/**
 * PlantillasProductoDialog.tsx — Plantillas vigentes del tipo de prenda de un producto,
 * para descargarlas desde la tarjeta de Diseño (biblioteca completa en /disenos/plantillas).
 */
import { Link } from "react-router";
import { toast } from "sonner";
import { Download, FileStack } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../ui/dialog";
import { etiquetaTipoPrenda } from "../../data/modelo";
import { PROGRAMA_FORMATO, descargarPlantilla, type PlantillaPrenda } from "../../lib/plantillas";
import { formatFecha } from "../../lib/fechas";

export interface DatosPlantillasProducto {
  titulo: string;
  tipoPrenda: string;
  plantillas: PlantillaPrenda[];
}

export default function PlantillasProductoDialog({ datos, onClose }: { datos: DatosPlantillasProducto | null; onClose: () => void }) {
  const descargar = (p: PlantillaPrenda) =>
    descargarPlantilla(p).catch((err) => toast.error("No se pudo descargar", { description: err?.message }));

  return (
    <Dialog open={!!datos} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileStack className="w-5 h-5 text-primary" /> Plantillas · {datos ? etiquetaTipoPrenda(datos.tipoPrenda) : ""}
          </DialogTitle>
          <DialogDescription>{datos?.titulo}</DialogDescription>
        </DialogHeader>
        {datos && datos.plantillas.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border p-4 text-center text-sm text-muted-foreground">
            No hay plantillas de {etiquetaTipoPrenda(datos.tipoPrenda).toLowerCase()} todavía.
          </p>
        ) : (
          <ul className="space-y-2">
            {datos?.plantillas.map((p) => (
              <li key={p.id} className="flex items-center gap-3 rounded-lg border border-border p-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-primary/10 text-xs font-bold uppercase text-primary">
                  {p.formato}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="font-medium leading-snug">{p.nombre}</p>
                  <p className="text-xs text-muted-foreground">
                    {p.tallas ? `Tallas ${p.tallas}` : "Todas las tallas"} · {PROGRAMA_FORMATO[p.formato] ?? p.formato.toUpperCase()} · v{p.version} ·{" "}
                    {formatFecha(p.createdAt)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void descargar(p)}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/90"
                >
                  <Download className="w-4 h-4" /> Descargar
                </button>
              </li>
            ))}
          </ul>
        )}
        <Link to="/disenos/plantillas" className="text-sm text-primary hover:underline">
          Ver todas las plantillas
        </Link>
      </DialogContent>
    </Dialog>
  );
}
