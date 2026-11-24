/**
 * MuestraBordadoDialog.tsx — Foto de la muestra física de bordado y visto bueno del cliente.
 *
 *  - Bordado (o Diseño / admin primario) sube la foto de la muestra cosida.
 *  - Quien edita la orden (vendedor dueño, admin primario) registra si el cliente la
 *    aprueba o qué cambios pide. Sin la aprobación, Bordado no se completa.
 */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, Camera, XCircle } from "lucide-react";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import {
  CANALES_MUESTRA,
  ESTADO_MUESTRA,
  PIEZAS_MUESTRA,
  enlaceMuestra,
  responderMuestra,
  subirMuestra,
  type CanalMuestra,
  type MuestraBordado,
} from "../../lib/muestraBordado";
import { tiempoRelativo } from "../../lib/notificaciones";

export interface DatosMuestra {
  ordenId: string;
  detalleId: string;
  titulo: string;
  muestra?: MuestraBordado;
  /** Bordado / Diseño / admin primario: sube la foto. */
  puedeSubir: boolean;
  /** Quien edita la orden: registra la respuesta del cliente. */
  puedeResponder: boolean;
  clienteDefecto?: string;
}

const campo =
  "w-full rounded-md border border-border bg-secondary px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20";

export default function MuestraBordadoDialog({
  datos,
  onClose,
  onGuardado,
}: {
  datos: DatosMuestra | null;
  onClose: () => void;
  onGuardado: () => void;
}) {
  const [foto, setFoto] = useState<File | null>(null);
  const [notas, setNotas] = useState("");
  const [url, setUrl] = useState<string | null>(null);
  const [local, setLocal] = useState<string | null>(null);
  const [quien, setQuien] = useState("");
  const [canal, setCanal] = useState<CanalMuestra>("whatsapp");
  const [comentarios, setComentarios] = useState("");
  const [ocupado, setOcupado] = useState(false);

  const muestra = datos?.muestra;
  useEffect(() => {
    if (!datos) return;
    setFoto(null);
    setNotas("");
    setQuien(datos.clienteDefecto ?? "");
    setCanal("whatsapp");
    setComentarios("");
    setUrl(null);
    if (muestra) enlaceMuestra(muestra.fotoPath).then(setUrl).catch(() => setUrl(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [datos?.detalleId, muestra?.version]);

  useEffect(() => {
    if (!foto) {
      setLocal(null);
      return;
    }
    const u = URL.createObjectURL(foto);
    setLocal(u);
    return () => URL.revokeObjectURL(u);
  }, [foto]);

  if (!datos) return null;
  const porAprobar = muestra?.estado === "por_aprobar";
  // Se sube una foto si no hay muestra o si el cliente pidió cambios (o para reemplazar la que espera respuesta).
  const mostrarSubida = datos.puedeSubir && muestra?.estado !== "aprobada";

  const ejecutar = async (fn: () => Promise<void>, ok: string) => {
    setOcupado(true);
    try {
      await fn();
      toast.success(ok);
      onGuardado();
    } catch (err: any) {
      toast.error("No se pudo guardar", { description: err?.message });
    } finally {
      setOcupado(false);
    }
  };

  return (
    <Dialog open={!!datos} onOpenChange={(o) => !o && !ocupado && onClose()}>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Muestra física de bordado</DialogTitle>
          <DialogDescription>
            {datos.titulo}. Con {PIEZAS_MUESTRA} piezas o más se borda primero una muestra y el cliente la aprueba antes de producir la serie.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {muestra && (
            <div className="space-y-2 rounded-lg border border-border p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${ESTADO_MUESTRA[muestra.estado].clase}`}>
                  {ESTADO_MUESTRA[muestra.estado].texto}
                </span>
                <span className="text-xs text-muted-foreground">
                  Foto {muestra.version} · subida {tiempoRelativo(muestra.subidaAt)}
                </span>
              </div>
              {url ? (
                <a href={url} target="_blank" rel="noreferrer">
                  <img src={url} alt="Foto de la muestra de bordado" className="max-h-64 w-full rounded-md border border-border object-contain bg-white" />
                </a>
              ) : (
                <p className="text-xs text-muted-foreground">No se pudo cargar la foto.</p>
              )}
              {muestra.notas && <p className="text-sm text-muted-foreground">Notas de Bordado: {muestra.notas}</p>}
              {muestra.respuestaAt && (
                <p className="text-sm">
                  {muestra.estado === "aprobada" ? "Aprobada" : "Cambios pedidos"}
                  {muestra.respuestaQuien ? ` por ${muestra.respuestaQuien}` : ""}
                  {muestra.respuestaCanal ? ` (${CANALES_MUESTRA[muestra.respuestaCanal]})` : ""} {tiempoRelativo(muestra.respuestaAt)}
                  {muestra.respuestaComentarios && <span className="block text-muted-foreground">“{muestra.respuestaComentarios}”</span>}
                </p>
              )}
            </div>
          )}

          {!muestra && !datos.puedeSubir && (
            <p className="text-sm text-muted-foreground">Bordado aún no sube la foto de la muestra. Te llegará un aviso cuando esté lista.</p>
          )}

          {datos.puedeResponder && porAprobar && (
            <section className="space-y-3 rounded-lg border border-border p-3">
              <h3 className="text-sm font-medium">Respuesta del cliente</h3>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="mu-quien">¿Quién respondió?</Label>
                  <Input id="mu-quien" value={quien} maxLength={120} onChange={(e) => setQuien(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="mu-canal">Medio</Label>
                  <select id="mu-canal" value={canal} onChange={(e) => setCanal(e.target.value as CanalMuestra)} className={campo}>
                    {Object.entries(CANALES_MUESTRA).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="mu-com">Comentarios (obligatorio si pide cambios)</Label>
                <textarea id="mu-com" rows={2} maxLength={2000} value={comentarios} onChange={(e) => setComentarios(e.target.value)} className={campo} />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  className="gap-2"
                  disabled={ocupado || !quien.trim()}
                  onClick={() => ejecutar(() => responderMuestra(datos.detalleId, true, quien, canal, comentarios), "Muestra aprobada: Bordado ya puede producir la serie")}
                >
                  <CheckCircle2 className="w-4 h-4" /> Aprobó la muestra
                </Button>
                <Button
                  variant="outline"
                  className="gap-2"
                  disabled={ocupado || !comentarios.trim()}
                  onClick={() => ejecutar(() => responderMuestra(datos.detalleId, false, quien, canal, comentarios), "Cambios registrados; se avisó a Bordado")}
                >
                  <XCircle className="w-4 h-4" /> Pidió cambios
                </Button>
              </div>
            </section>
          )}

          {mostrarSubida && (
            <section className="space-y-3 rounded-lg border border-border p-3">
              <h3 className="text-sm font-medium">
                {muestra ? (muestra.estado === "rechazada" ? "Subir foto de la muestra corregida" : "Reemplazar foto") : "Subir foto de la muestra"}
              </h3>
              {local && <img src={local} alt="Foto seleccionada" className="max-h-48 w-full rounded-md border border-border object-contain bg-white" />}
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-border px-3 py-2 text-sm hover:bg-secondary">
                <Camera className="w-4 h-4" /> {foto ? foto.name : "Elegir o tomar foto"}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/heic"
                  capture="environment"
                  className="sr-only"
                  onChange={(e) => setFoto(e.target.files?.[0] ?? null)}
                />
              </label>
              <textarea
                aria-label="Notas para el vendedor"
                rows={2}
                maxLength={1000}
                value={notas}
                onChange={(e) => setNotas(e.target.value)}
                placeholder="Notas: tela de la muestra, cambios respecto al boceto, tiempo por pieza…"
                className={campo}
              />
              <Button
                className="gap-2"
                disabled={!foto || ocupado}
                onClick={() => ejecutar(() => subirMuestra(datos.ordenId, datos.detalleId, foto!, notas), "Foto subida; se avisó al vendedor")}
              >
                <Camera className="w-4 h-4" /> {ocupado ? "Subiendo…" : "Subir y avisar al vendedor"}
              </Button>
            </section>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={ocupado}>
            Cerrar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
