/**
 * ErroresTallerDialog.tsx — Errores de diseño que reportó un taller desde la tableta.
 * El diseñador escribe qué corrigió y lo marca como corregido; el admin primario además
 * puede descartarlo (no era error del diseño: no cuenta como retrabajo). Mientras haya
 * alguno abierto, Diseño no se puede completar.
 */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../ui/dialog";
import { NOMBRE_TALLER_ERROR, resolverErrorDiseno, textoTipoError, type ErrorDiseno } from "../../lib/erroresDiseno";
import { tiempoRelativo } from "../../lib/notificaciones";

export interface DatosErroresTaller {
  titulo: string;
  errores: ErrorDiseno[];
  editable: boolean;
  puedeDescartar: boolean;
}

export default function ErroresTallerDialog({
  datos,
  onClose,
  onCambio,
}: {
  datos: DatosErroresTaller | null;
  onClose: () => void;
  onCambio: () => void;
}) {
  const [textos, setTextos] = useState<Record<string, string>>({});
  const [guardando, setGuardando] = useState<string | null>(null);

  useEffect(() => {
    if (datos) setTextos({});
  }, [datos]);

  const cerrar = async (e: ErrorDiseno, descartar: boolean) => {
    const t = (textos[e.id] ?? "").trim();
    if (t.length < 3) {
      toast.error(descartar ? "Escribe por qué se descarta" : "Escribe qué se corrigió");
      return;
    }
    setGuardando(e.id);
    try {
      await resolverErrorDiseno(e.id, t, descartar);
      toast.success(descartar ? "Reporte descartado" : "Error marcado como corregido", { description: "Se avisó al taller y al vendedor." });
      onCambio();
    } catch (err: any) {
      toast.error("No se pudo guardar", { description: err?.message });
    } finally {
      setGuardando(null);
    }
  };

  const abiertos = datos?.errores.filter((e) => e.estado === "abierto") ?? [];
  const cerrados = datos?.errores.filter((e) => e.estado !== "abierto") ?? [];

  return (
    <Dialog open={!!datos} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-status-pending" /> Errores reportados por el taller
          </DialogTitle>
          <DialogDescription>{datos?.titulo}</DialogDescription>
        </DialogHeader>

        {abiertos.length === 0 && <p className="text-sm text-muted-foreground">No hay errores pendientes.</p>}
        <ul className="space-y-3">
          {abiertos.map((e) => (
            <li key={e.id} className="space-y-2 rounded-lg border border-status-pending/40 bg-status-pending-bg/40 p-3">
              <div className="text-sm">
                <p className="font-medium text-status-pending-text">
                  {NOMBRE_TALLER_ERROR[e.taller]}: {textoTipoError(e.tipo)}
                </p>
                {e.descripcion && <p className="mt-0.5">“{e.descripcion}”</p>}
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {e.quien ? `${e.quien} · ` : ""}
                  {tiempoRelativo(e.reportadoAt)}
                </p>
              </div>
              {datos?.editable && (
                <>
                  <label className="sr-only" htmlFor={`solucion-${e.id}`}>
                    Qué se corrigió
                  </label>
                  <textarea
                    id={`solucion-${e.id}`}
                    rows={2}
                    maxLength={1000}
                    value={textos[e.id] ?? ""}
                    onChange={(ev) => setTextos((t) => ({ ...t, [e.id]: ev.target.value }))}
                    placeholder="¿Qué se corrigió? Ej. se subió el archivo final con espejo"
                    className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                  />
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" className="gap-1.5" disabled={guardando === e.id} onClick={() => void cerrar(e, false)}>
                      <CheckCircle2 className="h-4 w-4" /> Marcar como corregido
                    </Button>
                    {datos.puedeDescartar && (
                      <Button size="sm" variant="outline" disabled={guardando === e.id} onClick={() => void cerrar(e, true)}>
                        Descartar (no era del diseño)
                      </Button>
                    )}
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>

        {cerrados.length > 0 && (
          <div className="space-y-1.5 border-t border-border pt-3">
            <p className="text-xs font-medium text-muted-foreground">Anteriores</p>
            <ul className="space-y-1.5 text-xs text-muted-foreground">
              {cerrados.map((e) => (
                <li key={e.id}>
                  <span className="font-medium text-foreground">
                    {NOMBRE_TALLER_ERROR[e.taller]}: {textoTipoError(e.tipo)}
                  </span>{" "}
                  · {e.estado === "descartado" ? "descartado" : "corregido"} {e.resueltoAt ? tiempoRelativo(e.resueltoAt) : ""}
                  {e.solucion ? ` — ${e.solucion}` : ""}
                </li>
              ))}
            </ul>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
