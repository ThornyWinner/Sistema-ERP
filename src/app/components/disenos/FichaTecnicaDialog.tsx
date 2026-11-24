/**
 * FichaTecnicaDialog.tsx — Ficha técnica del diseño de un producto.
 *
 * Diseño (y el admin primario) anota la tela y las indicaciones para Corte,
 * Sublimación y Bordado; cualquiera que vea la orden genera el PDF con el boceto
 * aprobado, los logos (medidas, posición, colores, hilos, ponchado) y el desglose de
 * tallas. Sin aprobación del cliente el PDF sale marcado como BORRADOR.
 */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { FileDown, Save } from "lucide-react";
import type { Orden, ProductoOrden } from "../../data/mockData";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import BocetoMiniatura from "./BocetoMiniatura";
import LogoMiniatura from "./LogoMiniatura";
import { textoRespuesta, type PropuestaDiseno } from "../../lib/disenos";
import { resumenMedidas, type LogoCliente } from "../../lib/logosCliente";
import {
  cargarFicha,
  desgloseTallas,
  fichaVacia,
  guardarFicha,
  imprimirFichaTecnica,
  type FichaTecnica,
} from "../../lib/fichaTecnica";
import { tiempoRelativo } from "../../lib/notificaciones";
import { cargarRevision } from "../../lib/revisionDiseno";

export interface DatosFicha {
  orden: Orden;
  producto: ProductoOrden;
  versiones: PropuestaDiseno[];
  logos: LogoCliente[];
  /** Diseñador o admin primario: puede editar las indicaciones. */
  editable: boolean;
}

const campo =
  "w-full rounded-md border border-border bg-secondary px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 disabled:opacity-80";

export default function FichaTecnicaDialog({ datos, onClose }: { datos: DatosFicha | null; onClose: () => void }) {
  const [ficha, setFicha] = useState<FichaTecnica | null>(null);
  const [sinTabla, setSinTabla] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [generando, setGenerando] = useState(false);
  const [cambios, setCambios] = useState(false);

  const detalleId = datos?.producto.id;
  useEffect(() => {
    if (!detalleId) return;
    setFicha(null);
    setCambios(false);
    setSinTabla(false);
    cargarFicha(detalleId)
      .then(setFicha)
      .catch(() => {
        // Sin la migración: se puede generar el PDF, pero sin indicaciones guardadas.
        setSinTabla(true);
        setFicha(fichaVacia(detalleId));
      });
  }, [detalleId]);

  if (!datos) return null;
  const { orden, producto, versiones, logos } = datos;
  const aprobada = versiones.find((v) => v.estado === "aprobada");
  const ultima = versiones[0];
  const tallas = desgloseTallas(orden, producto);
  const editable = datos.editable && !sinTabla;
  const pasa = (t: string) => producto.talleres.includes(t as never);

  const set = (k: keyof FichaTecnica, v: string) => {
    setFicha((f) => (f ? { ...f, [k]: v } : f));
    setCambios(true);
  };

  const guardar = async () => {
    if (!ficha) return false;
    setGuardando(true);
    try {
      await guardarFicha(ficha);
      setCambios(false);
      toast.success("Ficha técnica guardada");
      return true;
    } catch (err: any) {
      toast.error("No se pudo guardar la ficha", { description: err?.message });
      return false;
    } finally {
      setGuardando(false);
    }
  };

  const generar = async () => {
    if (!ficha) return;
    if (editable && cambios && !(await guardar())) return;
    setGenerando(true);
    try {
      // Sin la migración de revisión (o sin diseño aprobado) simplemente no se imprime.
      const revision = aprobada ? await cargarRevision(producto.id).catch(() => null) : null;
      await imprimirFichaTecnica({ orden, producto, aprobada, ultima, logos, ficha, revision });
    } catch (err: any) {
      toast.error("No se pudo generar la ficha", { description: err?.message });
    } finally {
      setGenerando(false);
    }
  };

  const area = (k: keyof FichaTecnica, label: string, placeholder: string) => (
    <div className="space-y-1.5">
      <Label htmlFor={`ficha-${k}`}>{label}</Label>
      <textarea
        id={`ficha-${k}`}
        rows={2}
        maxLength={2000}
        disabled={!editable}
        value={(ficha?.[k] as string) ?? ""}
        onChange={(e) => set(k, e.target.value)}
        placeholder={editable ? placeholder : "Sin indicaciones"}
        className={campo}
      />
    </div>
  );

  return (
    <Dialog open={!!datos} onOpenChange={(o) => !o && !guardando && onClose()}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Ficha técnica</DialogTitle>
          <DialogDescription>
            {orden.numero} · {producto.nombre} · {orden.cliente}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="flex flex-wrap items-start gap-4 rounded-lg border border-border p-3">
            {(aprobada ?? ultima) && <BocetoMiniatura propuesta={(aprobada ?? ultima)!} className="h-20 w-20" />}
            <div className="flex-1 min-w-[200px] text-sm space-y-1">
              {aprobada ? (
                <p className="text-status-completed-text">
                  Versión {aprobada.version} aprobada. {textoRespuesta(aprobada)}
                </p>
              ) : (
                <p className="text-status-pending-text">
                  El cliente aún no aprueba el diseño: la ficha saldrá marcada como BORRADOR.
                </p>
              )}
              <p className="text-muted-foreground">
                Tallas:{" "}
                {tallas.length ? tallas.map(([t, n]) => `${t} ${n}`).join(" · ") : "—"} (total {tallas.reduce((s, [, n]) => s + n, 0)})
              </p>
              <p className="text-muted-foreground">
                {logos.length} logo(s) ligados{logos.length ? `: ${logos.map((l) => l.nombre).join(", ")}` : " — agrégalos desde «Logos»."}
              </p>
            </div>
          </div>

          {logos.length > 0 && (
            <div className="flex flex-wrap gap-3">
              {logos.map((l) => (
                <div key={l.id} className="flex items-center gap-2 text-xs">
                  <LogoMiniatura logo={l} className="h-10 w-10" />
                  <span>
                    {l.nombre}
                    <br />
                    <span className="text-muted-foreground">{resumenMedidas(l) || "Sin medidas"}</span>
                  </span>
                </div>
              ))}
            </div>
          )}

          {sinTabla && (
            <p className="text-xs text-muted-foreground">
              Las indicaciones por taller se activan al aplicar sql/diseno_biblioteca_fichas.sql.
            </p>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="ficha-tela">Tela</Label>
            <Input
              id="ficha-tela"
              maxLength={200}
              disabled={!editable}
              value={ficha?.tela ?? ""}
              onChange={(e) => set("tela", e.target.value)}
              placeholder={editable ? "Dry-fit 150 g blanco / Gabardina 100% algodón" : "—"}
            />
          </div>
          {pasa("corte") && area("notasCorte", "Para Corte", "Cortar con el hilo de la tela a lo largo; tallas CH–XL con molde 2026…")}
          {pasa("sublimacion") &&
            area("notasSublimacion", "Para Sublimación", "Perfil de color, papel, temperatura y tiempo de planchado, espejo del diseño…")}
          {(pasa("bordado") || producto.personalizacion) &&
            area("notasBordado", "Para Bordado", "Respaldo, aro, orden de colores, tensión, prueba en retazo antes de producir…")}
          {area("notasGenerales", "Indicaciones generales", "Revisar que el logo quede derecho respecto a la tapeta…")}

          {ficha?.updatedAt && (
            <p className="text-xs text-muted-foreground">Última edición {tiempoRelativo(ficha.updatedAt)}.</p>
          )}
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose} disabled={guardando}>
            Cerrar
          </Button>
          {editable && (
            <Button variant="outline" onClick={guardar} disabled={!cambios || guardando} className="gap-2">
              <Save className="w-4 h-4" /> {guardando ? "Guardando…" : "Guardar"}
            </Button>
          )}
          <Button onClick={generar} disabled={!ficha || generando || guardando} className="gap-2">
            <FileDown className="w-4 h-4" /> {generando ? "Preparando…" : "Generar PDF"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
