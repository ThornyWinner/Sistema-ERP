/**
 * SolicitudDisenoDialog.tsx — Lo que el cliente pidió y mandó para su diseño.
 *
 * El vendedor (o Diseño) anota la descripción, cómo viene el logo, los colores, sube
 * los archivos del cliente y marca lo que aún falta. Mientras falte algo el producto
 * aparece en Diseño como «Esperando archivos del cliente».
 */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Download, FileQuestion, Save, Trash2, Upload } from "lucide-react";
import { Button } from "../ui/button";
import { Label } from "../ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import {
  CALIDADES,
  EXTENSIONES_REFERENCIA,
  FALTANTES,
  borrarReferencia,
  cargarReferencias,
  enlaceReferencia,
  esImagenReferencia,
  guardarSolicitud,
  subirReferencia,
  validarReferencia,
  type CalidadLogo,
  type Faltante,
  type ReferenciaDiseno,
  type SolicitudDiseno,
} from "../../lib/solicitudDiseno";
import { tiempoRelativo } from "../../lib/notificaciones";

export interface DatosSolicitud {
  ordenId: string;
  detalleId: string;
  titulo: string;
  solicitud?: SolicitudDiseno;
  editable: boolean;
}

const campo =
  "w-full rounded-md border border-border bg-secondary px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 disabled:opacity-80";

export default function SolicitudDisenoDialog({
  datos,
  onClose,
  onGuardado,
}: {
  datos: DatosSolicitud | null;
  onClose: () => void;
  onGuardado: () => void;
}) {
  const [descripcion, setDescripcion] = useState("");
  const [calidad, setCalidad] = useState<CalidadLogo | "">("");
  const [colores, setColores] = useState("");
  const [faltantes, setFaltantes] = useState<Faltante[]>([]);
  const [refs, setRefs] = useState<ReferenciaDiseno[]>([]);
  const [miniaturas, setMiniaturas] = useState<Record<string, string>>({});
  const [guardando, setGuardando] = useState(false);
  const [subiendo, setSubiendo] = useState(false);

  const detalleId = datos?.detalleId;
  const recargarRefs = async (id: string) => {
    try {
      const lista = await cargarReferencias(id);
      setRefs(lista);
      const urls: Record<string, string> = {};
      await Promise.all(
        lista
          .filter((r) => esImagenReferencia(r.ruta))
          .map(async (r) => {
            urls[r.id] = await enlaceReferencia(r).catch(() => "");
          })
      );
      setMiniaturas(urls);
    } catch {
      setRefs([]);
    }
  };

  useEffect(() => {
    if (!datos) return;
    const s = datos.solicitud;
    setDescripcion(s?.descripcion ?? "");
    setCalidad(s?.calidadLogo ?? "");
    setColores(s?.colores ?? "");
    setFaltantes(s?.faltantes ?? []);
    setRefs([]);
    setMiniaturas({});
    void recargarRefs(datos.detalleId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detalleId]);

  if (!datos) return null;
  const { editable } = datos;

  const alternar = (f: Faltante) => setFaltantes((xs) => (xs.includes(f) ? xs.filter((x) => x !== f) : [...xs, f]));

  const guardar = async () => {
    setGuardando(true);
    try {
      await guardarSolicitud({ detalleId: datos.detalleId, descripcion, calidadLogo: calidad || null, colores, faltantes });
      toast.success(faltantes.length ? "Solicitud guardada: queda esperando archivos del cliente" : "Solicitud guardada: Diseño ya puede empezar");
      onGuardado();
    } catch (err: any) {
      toast.error("No se pudo guardar la solicitud", { description: err?.message });
    } finally {
      setGuardando(false);
    }
  };

  const subir = async (archivos: FileList | null) => {
    if (!archivos?.length) return;
    const lista = Array.from(archivos);
    const malo = lista.map(validarReferencia).find(Boolean);
    if (malo) {
      toast.error(malo);
      return;
    }
    setSubiendo(true);
    try {
      for (const f of lista) await subirReferencia(datos.ordenId, datos.detalleId, f);
      toast.success(lista.length === 1 ? "Archivo agregado" : `${lista.length} archivos agregados`);
      await recargarRefs(datos.detalleId);
    } catch (err: any) {
      toast.error("No se pudo subir", { description: err?.message });
      await recargarRefs(datos.detalleId);
    } finally {
      setSubiendo(false);
    }
  };

  const abrir = async (r: ReferenciaDiseno, descarga: boolean) => {
    try {
      const url = await enlaceReferencia(r, descarga);
      if (descarga) {
        const a = document.createElement("a");
        a.href = url;
        a.rel = "noreferrer";
        document.body.appendChild(a);
        a.click();
        a.remove();
      } else window.open(url, "_blank", "noopener,noreferrer");
    } catch (err: any) {
      toast.error("No se pudo abrir", { description: err?.message });
    }
  };

  return (
    <Dialog open={!!datos} onOpenChange={(o) => !o && !guardando && !subiendo && onClose()}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileQuestion className="w-5 h-5" /> Solicitud de diseño
          </DialogTitle>
          <DialogDescription>{datos.titulo}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="sol-desc">¿Qué pidió el cliente?</Label>
            <textarea
              id="sol-desc"
              rows={3}
              maxLength={2000}
              disabled={!editable}
              value={descripcion}
              onChange={(e) => setDescripcion(e.target.value)}
              placeholder="Logo al frente en pecho izquierdo, nombre de cada jugador en la espalda, colores del equipo…"
              className={campo}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="sol-calidad">¿Cómo viene su logo?</Label>
              <select id="sol-calidad" disabled={!editable} value={calidad} onChange={(e) => setCalidad(e.target.value as CalidadLogo | "")} className={campo}>
                <option value="">Sin indicar</option>
                {Object.entries(CALIDADES).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.texto}
                  </option>
                ))}
              </select>
              {calidad && <p className="text-xs text-muted-foreground">{CALIDADES[calidad].ayuda}</p>}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sol-colores">Colores</Label>
              <textarea
                id="sol-colores"
                rows={2}
                maxLength={500}
                disabled={!editable}
                value={colores}
                onChange={(e) => setColores(e.target.value)}
                placeholder="Azul marino y dorado (como su uniforme actual)"
                className={campo}
              />
            </div>
          </div>

          <section className="space-y-2 rounded-lg border border-border p-3">
            <h3 className="text-sm font-medium">Archivos que mandó el cliente ({refs.length})</h3>
            {refs.length === 0 && <p className="text-sm text-muted-foreground">Ninguno todavía.</p>}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {refs.map((r) => (
                <div key={r.id} className="flex items-center gap-2 rounded-md border border-border p-2 text-sm">
                  {miniaturas[r.id] ? (
                    <img src={miniaturas[r.id]} alt="" className="h-10 w-10 rounded object-cover bg-white" />
                  ) : (
                    <span className="flex h-10 w-10 items-center justify-center rounded bg-secondary text-[10px] uppercase text-muted-foreground">
                      {r.nombre.split(".").pop()}
                    </span>
                  )}
                  <button type="button" className="flex-1 min-w-0 truncate text-left hover:underline" onClick={() => abrir(r, false)} title={r.nombre}>
                    {r.nombre}
                  </button>
                  <Button size="icon" variant="ghost" aria-label={`Descargar ${r.nombre}`} onClick={() => abrir(r, true)}>
                    <Download className="w-4 h-4" />
                  </Button>
                  {editable && (
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={`Quitar ${r.nombre}`}
                      onClick={() =>
                        borrarReferencia(r)
                          .then(() => recargarRefs(datos.detalleId))
                          .catch((e) => toast.error("No se pudo quitar", { description: e?.message }))
                      }
                    >
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  )}
                </div>
              ))}
            </div>
            {editable && (
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-border px-3 py-2 text-sm hover:bg-secondary">
                <Upload className="w-4 h-4" /> {subiendo ? "Subiendo…" : "Agregar archivos"}
                <input
                  type="file"
                  multiple
                  className="sr-only"
                  disabled={subiendo}
                  accept={EXTENSIONES_REFERENCIA.map((e) => "." + e).join(",")}
                  onChange={(e) => {
                    void subir(e.target.files);
                    e.target.value = "";
                  }}
                />
              </label>
            )}
            <p className="text-xs text-muted-foreground">Logo, fotos, capturas de WhatsApp, .ai/.cdr/.pdf… hasta 50 MB cada uno.</p>
          </section>

          <section className="space-y-2">
            <h3 className="text-sm font-medium">¿Qué falta que mande el cliente?</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {(Object.keys(FALTANTES) as Faltante[]).map((f) => (
                <label key={f} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" disabled={!editable} checked={faltantes.includes(f)} onChange={() => alternar(f)} />
                  {FALTANTES[f]}
                </label>
              ))}
            </div>
            <p className={`text-xs ${faltantes.length ? "text-status-pending-text" : "text-muted-foreground"}`}>
              {faltantes.length
                ? `Quedará en «Esperando archivos del cliente»${datos.solicitud?.esperandoDesde ? ` (desde ${tiempoRelativo(datos.solicitud.esperandoDesde)})` : ""}.`
                : "Sin pendientes: Diseño puede empezar."}
            </p>
          </section>
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose} disabled={guardando}>
            Cerrar
          </Button>
          {editable && (
            <Button onClick={guardar} disabled={guardando || subiendo} className="gap-2">
              <Save className="w-4 h-4" /> {guardando ? "Guardando…" : "Guardar solicitud"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
