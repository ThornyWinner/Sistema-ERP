/**
 * MiPinDialog.tsx — Cada persona pone o cambia su PIN de 4 números. Con él confirma en
 * la bitácora de entregas cuando recibe un pedido en el equipo de otra persona (y en la
 * tableta del taller). Si ya tiene PIN, pide el actual.
 */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { cambiarMiPin, tengoPin } from "../../lib/bitacoraEntregas";
import { Button } from "../ui/button";
import { Label } from "../ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";

const clasePin =
  "w-full h-11 rounded-md border border-border bg-input-background px-3 text-lg tracking-[0.5em] focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20";

export default function MiPinDialog({ abierto, onClose }: { abierto: boolean; onClose: () => void }) {
  const [tiene, setTiene] = useState<boolean | null>(null);
  const [actual, setActual] = useState("");
  const [nuevo, setNuevo] = useState("");
  const [repetir, setRepetir] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    if (!abierto) return;
    setActual("");
    setNuevo("");
    setRepetir("");
    setError(null);
    setTiene(null);
    tengoPin()
      .then(setTiene)
      .catch(() => setTiene(false));
  }, [abierto]);

  const soloNumeros = (v: string) => v.replace(/\D/g, "").slice(0, 4);

  const guardar = async (ev: React.FormEvent) => {
    ev.preventDefault();
    setError(null);
    if (tiene && actual.length !== 4) return setError("Escribe tu PIN actual.");
    if (nuevo.length !== 4) return setError("El PIN nuevo debe ser de 4 números.");
    if (nuevo !== repetir) return setError("Los dos PIN nuevos no coinciden.");
    setGuardando(true);
    try {
      const r = await cambiarMiPin(actual, nuevo);
      if (!r.ok) return setError(r.error ?? "No se pudo guardar el PIN.");
      toast.success(tiene ? "PIN cambiado" : "PIN guardado");
      onClose();
    } catch (err: any) {
      setError(err?.message ?? "No se pudo guardar el PIN.");
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Dialog open={abierto} onOpenChange={(v) => !v && !guardando && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{tiene ? "Cambiar mi PIN" : "Poner mi PIN"}</DialogTitle>
          <DialogDescription>
            4 números que solo tú conoces. Los usas para confirmar cuando recibes o entregas un pedido en el equipo de otra
            persona. No lo compartas.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={guardar} className="space-y-3">
          {tiene && (
            <div className="space-y-1">
              <Label htmlFor="pin-actual">PIN actual</Label>
              <input id="pin-actual" type="password" inputMode="numeric" autoComplete="off" value={actual}
                onChange={(e) => setActual(soloNumeros(e.target.value))} className={clasePin} />
            </div>
          )}
          <div className="space-y-1">
            <Label htmlFor="pin-nuevo">PIN nuevo</Label>
            <input id="pin-nuevo" type="password" inputMode="numeric" autoComplete="off" value={nuevo}
              onChange={(e) => setNuevo(soloNumeros(e.target.value))} className={clasePin} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="pin-repetir">Repite el PIN nuevo</Label>
            <input id="pin-repetir" type="password" inputMode="numeric" autoComplete="off" value={repetir}
              onChange={(e) => setRepetir(soloNumeros(e.target.value))} className={clasePin} />
          </div>
          <p className="text-xs text-muted-foreground">No se permiten PIN fáciles como 1234 o 0000.</p>
          {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={guardando}>
              Cancelar
            </Button>
            <Button type="submit" disabled={guardando || tiene === null}>
              {guardando && <Loader2 className="animate-spin" />}
              Guardar PIN
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
