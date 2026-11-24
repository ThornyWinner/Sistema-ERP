/**
 * RevisionDisenoDialog.tsx — Revisión técnica del archivo final de un producto antes de
 * terminar Diseño (textos en curvas, escala 1:1, espejo, ponchado probado…).
 *
 * La lista depende de los talleres del producto y la da la BD. Solo el diseñador y el
 * admin primario la marcan; los demás la consultan. Se puede guardar a medias; Diseño
 * no se completa hasta que esté toda marcada para la versión aprobada vigente.
 */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ClipboardCheck, Save } from "lucide-react";
import { Button } from "../ui/button";
import { Label } from "../ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { cargarRevision, guardarRevision, type RevisionDiseno } from "../../lib/revisionDiseno";
import { tiempoRelativo } from "../../lib/notificaciones";

export interface DatosRevision {
  detalleId: string;
  titulo: string;
  editable: boolean;
}

export default function RevisionDisenoDialog({
  datos,
  onClose,
  onGuardado,
}: {
  datos: DatosRevision | null;
  onClose: () => void;
  onGuardado: (completa: boolean) => void;
}) {
  const [rev, setRev] = useState<RevisionDiseno | null>(null);
  const [marcados, setMarcados] = useState<Set<string>>(new Set());
  const [notas, setNotas] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  const detalleId = datos?.detalleId;
  useEffect(() => {
    if (!detalleId) return;
    setRev(null);
    setError(null);
    cargarRevision(detalleId)
      .then((r) => {
        setRev(r);
        setMarcados(new Set(r.marcados));
        setNotas(r.notas ?? "");
      })
      .catch((err) => setError(err?.message ?? "No se pudo cargar la revisión"));
  }, [detalleId]);

  if (!datos) return null;
  const editable = datos.editable && !!rev?.aprobada;
  const grupos = [...new Set((rev?.items ?? []).map((i) => i.grupo))];
  const total = rev?.items.length ?? 0;
  const hechos = (rev?.items ?? []).filter((i) => marcados.has(i.clave)).length;

  const alternar = (clave: string) =>
    setMarcados((prev) => {
      const s = new Set(prev);
      if (s.has(clave)) s.delete(clave);
      else s.add(clave);
      return s;
    });

  const guardar = async () => {
    setGuardando(true);
    try {
      const r = await guardarRevision(datos.detalleId, [...marcados], notas);
      toast.success(r.completa ? "Revisión técnica completa" : `Revisión guardada (faltan ${r.faltan})`, {
        description: r.completa ? "Ya puedes completar Diseño." : undefined,
      });
      onGuardado(r.completa);
    } catch (err: any) {
      toast.error("No se pudo guardar la revisión", { description: err?.message });
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Dialog open={!!datos} onOpenChange={(o) => !o && !guardando && onClose()}>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ClipboardCheck className="w-5 h-5 text-primary" /> Revisión técnica del archivo final
          </DialogTitle>
          <DialogDescription>{datos.titulo}</DialogDescription>
        </DialogHeader>

        {error ? (
          <p className="text-sm text-muted-foreground">{error}</p>
        ) : !rev ? (
          <div className="h-40 animate-pulse rounded-md bg-secondary" />
        ) : (
          <div className="space-y-4">
            {!rev.aprobada && (
              <p className="rounded-md bg-status-pending-bg p-3 text-sm text-status-pending-text">
                El cliente aún no aprueba el diseño. La revisión se hace sobre el archivo final de la versión aprobada.
              </p>
            )}
            {rev.desactualizada && (
              <p className="rounded-md bg-status-in-progress-bg p-3 text-sm text-status-in-progress-text">
                Se aprobó una versión nueva: la revisión anterior ya no vale y hay que revisar de nuevo.
              </p>
            )}
            <p className="text-sm text-muted-foreground">
              {hechos} de {total} revisados
              {rev.revisadoAt && ` · última vez ${tiempoRelativo(rev.revisadoAt)}${rev.revisadoPor ? ` por ${rev.revisadoPor}` : ""}`}
            </p>
            {grupos.map((g) => (
              <fieldset key={g} className="space-y-2">
                <legend className="text-sm font-medium">{g}</legend>
                {rev.items
                  .filter((i) => i.grupo === g)
                  .map((i) => (
                    <label key={i.clave} className="flex items-start gap-3 text-sm">
                      <input
                        type="checkbox"
                        className="mt-0.5 h-4 w-4"
                        checked={marcados.has(i.clave)}
                        disabled={!editable}
                        onChange={() => alternar(i.clave)}
                      />
                      <span>{i.texto}</span>
                    </label>
                  ))}
              </fieldset>
            ))}
            <div className="space-y-1.5">
              <Label htmlFor="revision-notas">Notas (opcional)</Label>
              <textarea
                id="revision-notas"
                rows={2}
                maxLength={1000}
                disabled={!editable}
                value={notas}
                onChange={(e) => setNotas(e.target.value)}
                placeholder="Se ajustó el grosor de la letra a 6 mm para el bordado…"
                className="w-full rounded-md border border-border bg-secondary px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 disabled:opacity-80"
              />
            </div>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={guardando}>
            Cerrar
          </Button>
          {editable && (
            <Button onClick={guardar} disabled={guardando} className="gap-2">
              <Save className="w-4 h-4" />
              {guardando ? "Guardando…" : hechos === total ? "Guardar revisión completa" : "Guardar avance"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
