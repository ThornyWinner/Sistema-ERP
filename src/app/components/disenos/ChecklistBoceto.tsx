/**
 * ChecklistBoceto.tsx — Casillas que Diseño palomea antes de que el boceto salga al
 * cliente (lib/checklistBoceto.ts).
 *
 *  - ChecklistBoceto: la lista; las que el sistema ya sabe vienen marcadas con la razón.
 *  - ChecklistBocetoDialog: para una versión ya subida que aún no lo tiene (p. ej. la que
 *    se subió desde la maqueta).
 */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ClipboardCheck, Sparkles } from "lucide-react";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import {
  ITEMS_CHECKLIST,
  guardarChecklist,
  type ChecklistPropuesta,
  type ClaveChecklist,
  type ContextoChecklist,
} from "../../lib/checklistBoceto";

/** Estado inicial: lo que el sistema ya sabe, marcado. */
export const checklistInicial = (ctx: ContextoChecklist): Partial<Record<ClaveChecklist, boolean>> =>
  Object.fromEntries(ctx.claves.map((k) => [k, !!ctx.auto[k]]));

export const checklistCompleto = (ctx: ContextoChecklist, marcadas: Partial<Record<ClaveChecklist, boolean>>) =>
  ctx.claves.every((k) => marcadas[k]);

export const checklistParaGuardar = (ctx: ContextoChecklist, marcadas: Partial<Record<ClaveChecklist, boolean>>): ChecklistPropuesta =>
  Object.fromEntries(ctx.claves.map((k) => [k, { ok: !!marcadas[k], auto: !!ctx.auto[k] && !!marcadas[k] }]));

export default function ChecklistBoceto({
  contexto,
  marcadas,
  onChange,
}: {
  contexto: ContextoChecklist;
  marcadas: Partial<Record<ClaveChecklist, boolean>>;
  onChange: (m: Partial<Record<ClaveChecklist, boolean>>) => void;
}) {
  const faltan = contexto.claves.filter((k) => !marcadas[k]).length;
  return (
    <fieldset className="space-y-1.5">
      <legend className="mb-1 flex w-full items-center gap-1.5 text-sm font-medium">
        <ClipboardCheck className="h-4 w-4 text-primary" /> Antes de enviar al cliente
        <span className={`ml-auto text-xs font-normal ${faltan ? "text-status-pending-text" : "text-status-completed-text"}`}>
          {faltan ? `Faltan ${faltan}` : "Completo"}
        </span>
      </legend>
      {contexto.claves.map((k) => {
        const item = ITEMS_CHECKLIST[k];
        const auto = contexto.auto[k];
        return (
          <label
            key={k}
            className={`flex cursor-pointer items-start gap-2.5 rounded-md border px-2.5 py-2 text-sm ${
              marcadas[k] ? "border-primary/40 bg-primary/5" : "border-border"
            }`}
          >
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4"
              checked={!!marcadas[k]}
              onChange={(e) => onChange({ ...marcadas, [k]: e.target.checked })}
            />
            <span className="min-w-0">
              <span className="block font-medium">{item.texto}</span>
              <span className="block text-xs text-muted-foreground">
                {auto ? (
                  <span className="inline-flex items-center gap-1">
                    <Sparkles className="h-3 w-3" /> {auto}
                  </span>
                ) : (
                  item.ayuda
                )}
              </span>
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}

export function ChecklistBocetoDialog({
  datos,
  onClose,
  onGuardado,
}: {
  datos: { propuestaId: string; version: number; titulo: string; contexto: ContextoChecklist } | null;
  onClose: () => void;
  onGuardado: () => void;
}) {
  const [marcadas, setMarcadas] = useState<Partial<Record<ClaveChecklist, boolean>>>({});
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    if (datos) setMarcadas(checklistInicial(datos.contexto));
  }, [datos]);

  if (!datos) return null;
  const completo = checklistCompleto(datos.contexto, marcadas);

  const guardar = async () => {
    setGuardando(true);
    try {
      await guardarChecklist(datos.propuestaId, checklistParaGuardar(datos.contexto, marcadas));
      toast.success(`Checklist del boceto v${datos.version} listo`, { description: "El vendedor ya lo puede enviar al cliente." });
      onGuardado();
    } catch (e: any) {
      toast.error("No se pudo guardar el checklist", { description: e?.message });
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !guardando && onClose()}>
      <DialogContent className="sm:max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Checklist del boceto v{datos.version}</DialogTitle>
          <DialogDescription>{datos.titulo}</DialogDescription>
        </DialogHeader>
        <ChecklistBoceto contexto={datos.contexto} marcadas={marcadas} onChange={setMarcadas} />
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={guardando}>
            Cancelar
          </Button>
          <Button onClick={guardar} disabled={!completo || guardando}>
            {guardando ? "Guardando…" : "Listo para enviar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
