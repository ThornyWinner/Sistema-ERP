/**
 * CatalogoHilosDialog.tsx — Catálogo de hilos de bordado.
 *
 * Lista los hilos (marca, código, nombre, muestra de color) con su existencia en el
 * inventario. Diseño y el admin primario dan de alta, editan, ligan el hilo a un
 * material del inventario y archivan; los demás solo consultan.
 */
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Pencil, Plus, Save, X } from "lucide-react";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { MuestraHilo } from "./SelectorHilos";
import {
  ESTADO_HILO,
  cargarMaterialesHilo,
  guardarHilo,
  textoHilo,
  useCatalogoHilos,
  type DatosHilo,
  type Hilo,
} from "../../lib/hilos";

const VACIO: DatosHilo = { marca: "Madeira", codigo: "", nombre: "", hex: "#cc0000", materialId: null, activo: true };

export default function CatalogoHilosDialog({ open, onClose, editable }: { open: boolean; onClose: () => void; editable: boolean }) {
  const catalogo = useCatalogoHilos(open);
  const [materiales, setMateriales] = useState<{ id: string; nombre: string; stock: number; unidad: string }[]>([]);
  const [editando, setEditando] = useState<{ id: string | null; datos: DatosHilo } | null>(null);
  const [busqueda, setBusqueda] = useState("");
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    if (open && editable) cargarMaterialesHilo().then(setMateriales).catch(() => setMateriales([]));
  }, [open, editable]);

  const lista = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    return catalogo.hilos.filter((h) => !q || textoHilo(h).toLowerCase().includes(q));
  }, [catalogo.hilos, busqueda]);

  const editar = (h: Hilo) =>
    setEditando({ id: h.id, datos: { marca: h.marca, codigo: h.codigo, nombre: h.nombre, hex: h.hex ?? "#000000", materialId: h.materialId, activo: h.activo } });

  const set = <K extends keyof DatosHilo>(k: K, v: DatosHilo[K]) =>
    setEditando((e) => (e ? { ...e, datos: { ...e.datos, [k]: v } } : e));

  const error = !editando
    ? null
    : !editando.datos.marca.trim()
    ? "Escribe la marca."
    : !editando.datos.codigo.trim()
    ? "Escribe el código del color."
    : !editando.datos.nombre.trim()
    ? "Escribe el nombre del color."
    : null;

  const guardar = async () => {
    if (!editando || error) return;
    setGuardando(true);
    try {
      await guardarHilo(editando.id, editando.datos);
      toast.success(editando.id ? "Hilo actualizado" : "Hilo agregado al catálogo");
      setEditando(null);
      await catalogo.recargar();
    } catch (err: any) {
      toast.error("No se pudo guardar", { description: err?.message });
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !guardando && onClose()}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Catálogo de hilos</DialogTitle>
          <DialogDescription>
            Marca, código y color de cada hilo. Ligado al inventario de materiales, Diseño y Bordado ven si está agotado antes de producir.
          </DialogDescription>
        </DialogHeader>

        {!catalogo.disponible ? (
          <p className="text-sm text-muted-foreground">El catálogo se activa al aplicar sql/diseno_organizacion.sql.</p>
        ) : (
          <div className="space-y-4">
            {editando ? (
              <div className="space-y-3 rounded-lg border border-border p-3">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="hilo-marca">Marca</Label>
                    <Input id="hilo-marca" maxLength={60} value={editando.datos.marca} onChange={(e) => set("marca", e.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="hilo-codigo">Código</Label>
                    <Input id="hilo-codigo" maxLength={30} value={editando.datos.codigo} onChange={(e) => set("codigo", e.target.value)} placeholder="1147" />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="hilo-nombre">Color</Label>
                    <Input id="hilo-nombre" maxLength={80} value={editando.datos.nombre} onChange={(e) => set("nombre", e.target.value)} placeholder="Rojo" />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="hilo-hex">Muestra</Label>
                    <input
                      id="hilo-hex"
                      type="color"
                      value={editando.datos.hex ?? "#000000"}
                      onChange={(e) => set("hex", e.target.value)}
                      className="h-9 w-full cursor-pointer rounded border border-border bg-transparent"
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="hilo-material">Material del inventario</Label>
                  <select
                    id="hilo-material"
                    value={editando.datos.materialId ?? ""}
                    onChange={(e) => set("materialId", e.target.value || null)}
                    className="w-full rounded-md border border-border bg-secondary px-3 py-2 text-sm"
                  >
                    <option value="">Sin ligar (no se revisa existencia)</option>
                    {materiales.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.nombre} — {m.stock} {m.unidad}
                      </option>
                    ))}
                  </select>
                </div>
                {editando.id && (
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={!editando.datos.activo} onChange={(e) => set("activo", !e.target.checked)} />
                    Archivar (ya no se usa; no aparece para elegir)
                  </label>
                )}
                {error && <p className="text-xs text-muted-foreground">{error}</p>}
                <div className="flex gap-2">
                  <Button size="sm" className="gap-1" disabled={!!error || guardando} onClick={guardar}>
                    <Save className="w-4 h-4" /> {guardando ? "Guardando…" : "Guardar"}
                  </Button>
                  <Button size="sm" variant="ghost" className="gap-1" onClick={() => setEditando(null)} disabled={guardando}>
                    <X className="w-4 h-4" /> Cancelar
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex gap-2">
                <Input aria-label="Buscar hilo" placeholder="Buscar por marca, código o color…" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} />
                {editable && (
                  <Button className="gap-1 shrink-0" onClick={() => setEditando({ id: null, datos: VACIO })}>
                    <Plus className="w-4 h-4" /> Hilo
                  </Button>
                )}
              </div>
            )}

            {lista.length === 0 ? (
              <p className="text-sm text-muted-foreground">{catalogo.hilos.length ? "Sin coincidencias." : "El catálogo está vacío."}</p>
            ) : (
              <div className="divide-y divide-border rounded-lg border border-border">
                {lista.map((h) => (
                  <div key={h.id} className={`flex flex-wrap items-center gap-3 px-3 py-2 text-sm ${h.activo ? "" : "opacity-60"}`}>
                    <MuestraHilo hex={h.hex} className="h-5 w-5" />
                    <span className="flex-1 min-w-[160px]">
                      {textoHilo(h)}
                      {!h.activo && <span className="ml-2 text-xs text-muted-foreground">(archivado)</span>}
                    </span>
                    <span className={`rounded-full px-2 py-0.5 text-xs ${ESTADO_HILO[h.estado].clase}`}>
                      {ESTADO_HILO[h.estado].texto}
                      {h.stock !== null && h.estado !== "sin_inventario" ? ` · ${h.stock} ${h.unidad ?? ""}` : ""}
                    </span>
                    {editable && !editando && (
                      <Button size="icon" variant="ghost" aria-label={`Editar ${textoHilo(h)}`} onClick={() => editar(h)}>
                        <Pencil className="w-4 h-4" />
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={guardando}>
            Cerrar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
