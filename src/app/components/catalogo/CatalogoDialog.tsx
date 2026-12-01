/**
 * CatalogoDialog.tsx — Alta o edición de un catálogo compartido (lib/catalogoCompartido.ts):
 * título y mensaje, para qué cliente (sus precios especiales), si muestra precios, qué
 * categorías, solo con foto, vigencia y si está activo.
 */
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { ImageOff, Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { Button } from "../ui/button";
import CampoAutocompletar from "../CampoAutocompletar";
import { useErpData } from "../../context/ErpDataContext";
import { useSugerenciasCliente } from "../../lib/sugerenciasCaptura";
import { hoyISO } from "../../lib/fechas";
import { guardarCatalogo, type CatalogoCaptura, type CatalogoCompartido, type CategoriaCatalogo } from "../../lib/catalogoCompartido";

const claseCampo =
  "w-full px-4 py-2 bg-secondary rounded-lg border border-transparent focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20";

const vacio = (): CatalogoCaptura => ({
  titulo: "Catálogo de uniformes",
  mensaje: "",
  clienteId: null,
  mostrarPrecios: true,
  categorias: null,
  soloConFoto: false,
  venceEl: "",
  activo: true,
});

export default function CatalogoDialog({
  open,
  editando,
  categorias,
  onClose,
  onGuardado,
}: {
  open: boolean;
  editando?: CatalogoCompartido | null;
  categorias: CategoriaCatalogo[];
  onClose: () => void;
  onGuardado: (r: { id: string; token: string; nuevo: boolean }) => void;
}) {
  const { ordenes } = useErpData();
  const sugerencias = useSugerenciasCliente(open, ordenes);
  // Solo clientes del catálogo (los precios especiales van ligados a su ficha).
  const sugerenciasCatalogo = useMemo(() => sugerencias.filter((s) => !!s.dato.id), [sugerencias]);
  const [c, setC] = useState<CatalogoCaptura>(vacio());
  const [cliente, setCliente] = useState("");
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editando) {
      setC({
        titulo: editando.titulo,
        mensaje: editando.mensaje ?? "",
        clienteId: editando.clienteId ?? null,
        mostrarPrecios: editando.mostrarPrecios,
        categorias: editando.categorias,
        soloConFoto: editando.soloConFoto,
        venceEl: editando.venceEl ?? "",
        activo: editando.activo,
      });
      setCliente(editando.cliente ?? "");
    } else {
      setC(vacio());
      setCliente("");
    }
  }, [open, editando]);

  const elegidas = new Set(c.categorias ?? []);
  const incluidas = c.categorias?.length ? categorias.filter((k) => elegidas.has(k.id)) : categorias;
  const total = incluidas.reduce((s, k) => s + k.productos, 0);
  const conFoto = incluidas.reduce((s, k) => s + k.conFoto, 0);

  const alternar = (id: string) => {
    const s = new Set(c.categorias ?? []);
    if (s.has(id)) s.delete(id);
    else s.add(id);
    setC({ ...c, categorias: s.size ? [...s] : null });
  };

  const guardar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!c.titulo.trim()) return toast.error("Ponle un título");
    if (cliente.trim() && !c.clienteId) return toast.error("Elige el cliente de la lista (o deja el campo vacío)");
    if ((c.soloConFoto ? conFoto : total) === 0) return toast.error("Con estas opciones el catálogo quedaría vacío");
    setGuardando(true);
    try {
      const r = await guardarCatalogo(c, editando?.id);
      onGuardado({ ...r, nuevo: !editando });
      onClose();
    } catch (err) {
      toast.error("No se pudo guardar", { description: (err as Error).message });
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !guardando && onClose()}>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{editando ? "Editar catálogo" : "Nuevo catálogo"}</DialogTitle>
          <DialogDescription>Un enlace con tus productos para mandar por WhatsApp o correo. Desde ahí te piden cotización.</DialogDescription>
        </DialogHeader>
        <form onSubmit={guardar} className="space-y-4">
          <div>
            <label htmlFor="ct-titulo" className="block text-sm font-medium mb-1.5">
              Título *
            </label>
            <input id="ct-titulo" required maxLength={120} value={c.titulo} onChange={(e) => setC({ ...c, titulo: e.target.value })} className={claseCampo} />
          </div>
          <div>
            <label htmlFor="ct-mensaje" className="block text-sm font-medium mb-1.5">
              Mensaje <span className="font-normal text-muted-foreground">(opcional)</span>
            </label>
            <textarea
              id="ct-mensaje"
              rows={2}
              maxLength={500}
              value={c.mensaje}
              onChange={(e) => setC({ ...c, mensaje: e.target.value })}
              className={claseCampo}
              placeholder="Hola, te comparto nuestros uniformes industriales. Elige los que te interesen y te cotizo."
            />
          </div>
          <div>
            <label htmlFor="ct-cliente" className="block text-sm font-medium mb-1.5">
              Para un cliente <span className="font-normal text-muted-foreground">(opcional: muestra sus precios especiales)</span>
            </label>
            <CampoAutocompletar
              id="ct-cliente"
              value={cliente}
              onChange={(v) => {
                setCliente(v);
                setC((x) => ({ ...x, clienteId: null }));
              }}
              sugerencias={sugerenciasCatalogo}
              onElegir={(s) => {
                setCliente(s.dato.nombre);
                setC((x) => ({ ...x, clienteId: s.dato.id ?? null }));
              }}
              mostrarVacio={false}
              placeholder="Vacío = precios de lista, para cualquiera"
              className={claseCampo}
            />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={c.mostrarPrecios} onChange={(e) => setC({ ...c, mostrarPrecios: e.target.checked })} className="w-4 h-4" />
            Mostrar precios (desde, por pieza, más IVA)
          </label>
          <fieldset>
            <legend className="text-sm font-medium mb-1.5">
              Categorías <span className="font-normal text-muted-foreground">(ninguna elegida = todas)</span>
            </legend>
            <div className="flex flex-wrap gap-2">
              {categorias.map((k) => (
                <button
                  key={k.id}
                  type="button"
                  aria-pressed={elegidas.has(k.id)}
                  onClick={() => alternar(k.id)}
                  className={`px-3 py-1.5 rounded-full text-sm border ${
                    elegidas.has(k.id) ? "bg-primary text-primary-foreground border-transparent" : "border-border hover:bg-secondary"
                  }`}
                >
                  {k.nombre} <span className="opacity-70">({k.productos})</span>
                </button>
              ))}
            </div>
          </fieldset>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={c.soloConFoto} onChange={(e) => setC({ ...c, soloConFoto: e.target.checked })} className="w-4 h-4" />
            Solo productos con foto
          </label>
          <p
            className={`flex items-start gap-2 text-xs rounded-lg px-3 py-2 ${
              conFoto < total / 2 ? "bg-status-pending-bg text-status-pending-text" : "bg-secondary text-muted-foreground"
            }`}
          >
            <ImageOff className="w-4 h-4 shrink-0" aria-hidden />
            <span>
              {c.soloConFoto ? conFoto : total} producto(s) en el catálogo · {conFoto} de {total} con foto.
              {conFoto < total && (
                <>
                  {" "}
                  Las fotos se cargan en{" "}
                  <Link to="/inventario/productos" className="underline">
                    Inventario de productos
                  </Link>
                  ; sin foto se muestra un dibujo de la prenda.
                </>
              )}
            </span>
          </p>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="ct-vence" className="block text-sm font-medium mb-1.5">
                Válido hasta <span className="font-normal text-muted-foreground">(opcional)</span>
              </label>
              <input id="ct-vence" type="date" min={hoyISO()} value={c.venceEl} onChange={(e) => setC({ ...c, venceEl: e.target.value })} className={claseCampo} />
            </div>
            {editando && (
              <label className="flex items-center gap-2 text-sm self-end pb-2">
                <input type="checkbox" checked={c.activo} onChange={(e) => setC({ ...c, activo: e.target.checked })} className="w-4 h-4" />
                Enlace activo
              </label>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={guardando}>
              Cancelar
            </Button>
            <Button type="submit" disabled={guardando}>
              {guardando && <Loader2 className="animate-spin" />}
              {editando ? "Guardar cambios" : "Crear catálogo"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
