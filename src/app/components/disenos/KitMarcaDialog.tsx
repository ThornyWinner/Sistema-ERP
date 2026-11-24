/**
 * KitMarcaDialog.tsx — Kit de marca del cliente: colores corporativos, tipografías,
 * reglas de uso y archivos (manual, fuentes, logotipos oficiales).
 *
 * Diseño y el admin primario lo editan; vendedores y administración lo consultan.
 * Sin la migración (sql/diseno_organizacion.sql) avisa y no deja editar.
 */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Download, Palette, Plus, Save, Trash2, Upload } from "lucide-react";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import {
  EXTENSIONES_MARCA,
  TIPOS_ARCHIVO_MARCA,
  cargarKitMarca,
  descargarArchivoMarca,
  guardarKitMarca,
  quitarArchivoMarca,
  subirArchivoMarca,
  validarArchivoMarca,
  type ColorMarca,
  type KitMarca,
  type TipoArchivoMarca,
} from "../../lib/kitMarca";
import { faltaMigracion } from "../../lib/logosCliente";
import { tiempoRelativo } from "../../lib/notificaciones";

export interface DestinoKit {
  clienteId: string;
  cliente: string;
  editable: boolean;
}

const campo =
  "w-full rounded-md border border-border bg-secondary px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 disabled:opacity-80";

export default function KitMarcaDialog({ destino, onClose }: { destino: DestinoKit | null; onClose: () => void }) {
  const [kit, setKit] = useState<KitMarca | null>(null);
  const [sinTabla, setSinTabla] = useState(false);
  const [tipografias, setTipografias] = useState("");
  const [cambios, setCambios] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [tipoArchivo, setTipoArchivo] = useState<TipoArchivoMarca>("manual");
  const [subiendo, setSubiendo] = useState(false);

  const clienteId = destino?.clienteId;
  const recargar = async (id: string) => {
    try {
      const k = await cargarKitMarca(id);
      setKit(k);
      setTipografias(k.tipografias.join("\n"));
      setSinTabla(false);
    } catch (err: any) {
      if (faltaMigracion(err)) setSinTabla(true);
      else toast.error("No se pudo cargar el kit de marca", { description: err?.message });
    }
  };

  useEffect(() => {
    if (!clienteId) return;
    setKit(null);
    setCambios(false);
    void recargar(clienteId);
  }, [clienteId]);

  if (!destino) return null;
  const editable = destino.editable && !sinTabla && !!kit;

  const setColor = (i: number, c: Partial<ColorMarca>) => {
    setKit((k) => (k ? { ...k, colores: k.colores.map((x, j) => (j === i ? { ...x, ...c } : x)) } : k));
    setCambios(true);
  };

  const guardar = async () => {
    if (!kit) return;
    setGuardando(true);
    try {
      await guardarKitMarca(destino.clienteId, {
        colores: kit.colores,
        tipografias: tipografias.split(/\n+/),
        notas: kit.notas,
      });
      setCambios(false);
      toast.success("Kit de marca guardado");
      await recargar(destino.clienteId);
    } catch (err: any) {
      toast.error("No se pudo guardar", { description: err?.message });
    } finally {
      setGuardando(false);
    }
  };

  const subir = async (f: File | undefined) => {
    if (!f) return;
    const err = validarArchivoMarca(f);
    if (err) {
      toast.error(err);
      return;
    }
    setSubiendo(true);
    try {
      await subirArchivoMarca(destino.clienteId, tipoArchivo, f);
      toast.success("Archivo agregado al kit");
      await recargar(destino.clienteId);
    } catch (e: any) {
      toast.error("No se pudo subir", { description: e?.message });
    } finally {
      setSubiendo(false);
    }
  };

  return (
    <Dialog open={!!destino} onOpenChange={(o) => !o && !guardando && !subiendo && onClose()}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Palette className="w-5 h-5" /> Kit de marca
          </DialogTitle>
          <DialogDescription>{destino.cliente}: colores, tipografías y manual para respetar su imagen en cada pedido.</DialogDescription>
        </DialogHeader>

        {sinTabla ? (
          <p className="text-sm text-muted-foreground">El kit de marca se activa al aplicar sql/diseno_organizacion.sql.</p>
        ) : !kit ? (
          <p className="text-sm text-muted-foreground">Cargando…</p>
        ) : (
          <div className="space-y-5">
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-medium">Colores corporativos</h3>
                {editable && kit.colores.length < 30 && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="gap-1"
                    onClick={() => {
                      setKit({ ...kit, colores: [...kit.colores, { nombre: "", pantone: "", hex: "#000000" }] });
                      setCambios(true);
                    }}
                  >
                    <Plus className="w-4 h-4" /> Color
                  </Button>
                )}
              </div>
              {kit.colores.length === 0 && <p className="text-sm text-muted-foreground">Sin colores registrados.</p>}
              {kit.colores.map((c, i) => (
                <div key={i} className="flex flex-wrap items-center gap-2">
                  {editable ? (
                    <input
                      type="color"
                      aria-label={`Muestra del color ${i + 1}`}
                      value={/^#[0-9a-f]{6}$/i.test(c.hex) ? c.hex : "#000000"}
                      onChange={(e) => setColor(i, { hex: e.target.value })}
                      className="h-9 w-12 cursor-pointer rounded border border-border bg-transparent"
                    />
                  ) : (
                    <span className="h-9 w-12 rounded border border-border" style={{ background: c.hex || "transparent" }} />
                  )}
                  <Input
                    className="flex-1 min-w-[140px]"
                    aria-label="Nombre del color"
                    disabled={!editable}
                    value={c.nombre}
                    maxLength={60}
                    onChange={(e) => setColor(i, { nombre: e.target.value })}
                    placeholder="Azul corporativo"
                  />
                  <Input
                    className="w-36"
                    aria-label="Pantone"
                    disabled={!editable}
                    value={c.pantone}
                    maxLength={40}
                    onChange={(e) => setColor(i, { pantone: e.target.value })}
                    placeholder="Pantone 286 C"
                  />
                  <span className="w-20 text-xs text-muted-foreground font-mono">{c.hex}</span>
                  {editable && (
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label="Quitar color"
                      onClick={() => {
                        setKit({ ...kit, colores: kit.colores.filter((_, j) => j !== i) });
                        setCambios(true);
                      }}
                    >
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  )}
                </div>
              ))}
            </section>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="kit-tipos">Tipografías</Label>
                <textarea
                  id="kit-tipos"
                  rows={3}
                  disabled={!editable}
                  value={tipografias}
                  onChange={(e) => {
                    setTipografias(e.target.value);
                    setCambios(true);
                  }}
                  placeholder={"Montserrat Bold (títulos)\nOpen Sans (textos)"}
                  className={campo}
                />
                <p className="text-xs text-muted-foreground">Una por renglón.</p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="kit-notas">Reglas de uso</Label>
                <textarea
                  id="kit-notas"
                  rows={3}
                  maxLength={3000}
                  disabled={!editable}
                  value={kit.notas}
                  onChange={(e) => {
                    setKit({ ...kit, notas: e.target.value });
                    setCambios(true);
                  }}
                  placeholder="Área de respeto de 1 cm; nunca sobre fondo rojo; en prendas oscuras, versión en blanco…"
                  className={campo}
                />
              </div>
            </div>

            <section className="space-y-2 border-t border-border pt-4">
              <h3 className="text-sm font-medium">Archivos</h3>
              {kit.archivos.length === 0 && <p className="text-sm text-muted-foreground">Sin archivos (manual de marca, fuentes…).</p>}
              {kit.archivos.map((a) => (
                <div key={a.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm">
                  <span className="rounded-full bg-secondary px-2 py-0.5 text-xs">{TIPOS_ARCHIVO_MARCA[a.tipo]}</span>
                  <span className="flex-1 min-w-[140px] truncate">{a.nombre}</span>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="gap-1"
                    onClick={() => descargarArchivoMarca(a).catch((e) => toast.error("No se pudo descargar", { description: e?.message }))}
                  >
                    <Download className="w-4 h-4" /> Descargar
                  </Button>
                  {editable && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="gap-1"
                      onClick={() =>
                        quitarArchivoMarca(a)
                          .then(() => recargar(destino.clienteId))
                          .catch((e) => toast.error("No se pudo quitar", { description: e?.message }))
                      }
                    >
                      <Trash2 className="w-4 h-4" /> Quitar
                    </Button>
                  )}
                </div>
              ))}
              {editable && (
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Tipo de archivo"
                    value={tipoArchivo}
                    onChange={(e) => setTipoArchivo(e.target.value as TipoArchivoMarca)}
                    className="rounded-md border border-border bg-secondary px-2 py-2 text-sm"
                  >
                    {Object.entries(TIPOS_ARCHIVO_MARCA).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                  <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-border px-3 py-2 text-sm hover:bg-secondary">
                    <Upload className="w-4 h-4" /> {subiendo ? "Subiendo…" : "Subir archivo"}
                    <input
                      type="file"
                      className="sr-only"
                      disabled={subiendo}
                      accept={EXTENSIONES_MARCA.map((e) => "." + e).join(",")}
                      onChange={(e) => {
                        void subir(e.target.files?.[0]);
                        e.target.value = "";
                      }}
                    />
                  </label>
                  <span className="text-xs text-muted-foreground">PDF, fuentes (.ttf/.otf), .zip, imágenes, .ai/.cdr/.eps · hasta 50 MB</span>
                </div>
              )}
            </section>

            {kit.updatedAt && <p className="text-xs text-muted-foreground">Última edición {tiempoRelativo(kit.updatedAt)}.</p>}
          </div>
        )}

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose} disabled={guardando}>
            Cerrar
          </Button>
          {editable && (
            <Button onClick={guardar} disabled={!cambios || guardando} className="gap-2">
              <Save className="w-4 h-4" /> {guardando ? "Guardando…" : "Guardar"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
