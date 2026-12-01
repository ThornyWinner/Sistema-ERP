/**
 * MuestraDialogs.tsx — Diálogos de muestras prestadas (lib/muestras.ts):
 *  - PrestarMuestraDialog: registrar (o corregir) un préstamo: cliente, qué se prestó,
 *    piezas, quién la recibió y cuándo regresa.
 *  - DevolverMuestraDialog: registrar el regreso con las piezas que volvieron.
 */
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { Button } from "../ui/button";
import CampoAutocompletar, { type Sugerencia } from "../CampoAutocompletar";
import { useErpData } from "../../context/ErpDataContext";
import { useSugerenciasCliente } from "../../lib/sugerenciasCaptura";
import { hoyISO } from "../../lib/fechas";
import {
  enDiasISO,
  guardarMuestra,
  marcarDevuelta,
  validarMuestra,
  type Muestra,
  type MuestraCaptura,
} from "../../lib/muestras";

const claseCampo =
  "w-full px-4 py-2 bg-secondary rounded-lg border border-transparent focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20";

const vacia = (cliente = ""): MuestraCaptura => ({
  clienteNombre: cliente,
  descripcion: "",
  piezas: 1,
  recibio: "",
  prestadaEl: hoyISO(),
  regresaEl: enDiasISO(7),
  notas: "",
});

export function PrestarMuestraDialog({
  open,
  onClose,
  onGuardada,
  editando,
  cliente,
}: {
  open: boolean;
  onClose: () => void;
  onGuardada: () => void;
  editando?: Muestra | null;
  /** Cliente fijo (desde su historial). */
  cliente?: string;
}) {
  const { productos: catalogo, ordenes } = useErpData();
  const sugerenciasCliente = useSugerenciasCliente(open && !cliente, ordenes);
  const [m, setM] = useState<MuestraCaptura>(vacia());
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    if (!open) return;
    setM(
      editando
        ? {
            clienteNombre: editando.clienteNombre,
            descripcion: editando.descripcion,
            piezas: editando.piezas,
            recibio: editando.recibio ?? "",
            prestadaEl: editando.prestadaEl,
            regresaEl: editando.regresaEl,
            notas: editando.notas ?? "",
          }
        : vacia(cliente)
    );
  }, [open, editando, cliente]);

  const sugerenciasPrenda = useMemo<Sugerencia<null>[]>(
    () => [
      ...["Muestrario de tallas", "Muestra de bordado", "Muestra de tela"].map((t) => ({
        key: `t-${t}`,
        titulo: t,
        grupo: "Frecuentes",
        dato: null,
      })),
      ...catalogo.map((p) => ({ key: p.id, titulo: p.nombre, detalle: p.categoria, grupo: "Catálogo de productos", dato: null })),
    ],
    [catalogo]
  );

  const guardar = async (e: React.FormEvent) => {
    e.preventDefault();
    const problema = validarMuestra(m);
    if (problema) return toast.error(problema);
    setGuardando(true);
    try {
      await guardarMuestra(m, editando?.id);
      toast.success(editando ? "Préstamo actualizado" : "Préstamo registrado", {
        description: editando ? undefined : "Te avisaremos en «Mis pendientes» cuando deba regresar.",
      });
      onGuardada();
      onClose();
    } catch (err) {
      toast.error("No se pudo guardar", { description: (err as Error).message });
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{editando ? "Editar préstamo" : "Prestar muestra"}</DialogTitle>
          <DialogDescription>Qué se le deja al cliente y cuándo debe regresar.</DialogDescription>
        </DialogHeader>
        <form onSubmit={guardar} className="space-y-4">
          <div>
            <label htmlFor="mu-cliente" className="block text-sm font-medium mb-1.5">
              Cliente *
            </label>
            {cliente ? (
              <p id="mu-cliente" className="text-sm">{cliente}</p>
            ) : (
              <CampoAutocompletar
                id="mu-cliente"
                required
                value={m.clienteNombre}
                onChange={(clienteNombre) => setM({ ...m, clienteNombre })}
                sugerencias={sugerenciasCliente}
                onElegir={(s) => setM({ ...m, clienteNombre: s.dato.nombre })}
                mostrarVacio={false}
                placeholder="Nombre, RFC o teléfono"
                className={claseCampo}
              />
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div className="sm:col-span-3">
              <label htmlFor="mu-desc" className="block text-sm font-medium mb-1.5">
                Qué se prestó *
              </label>
              <CampoAutocompletar
                id="mu-desc"
                required
                value={m.descripcion}
                onChange={(descripcion) => setM({ ...m, descripcion })}
                sugerencias={sugerenciasPrenda}
                onElegir={(s) => setM({ ...m, descripcion: s.titulo })}
                placeholder="Camisa Oxford azul talla M, muestrario de tallas…"
                className={claseCampo}
              />
            </div>
            <div>
              <label htmlFor="mu-piezas" className="block text-sm font-medium mb-1.5">
                Piezas *
              </label>
              <input
                id="mu-piezas"
                type="number"
                min={1}
                max={10000}
                required
                value={m.piezas || ""}
                onChange={(e) => setM({ ...m, piezas: Math.max(0, Math.floor(Number(e.target.value) || 0)) })}
                className={claseCampo}
              />
            </div>
          </div>
          <div>
            <label htmlFor="mu-recibio" className="block text-sm font-medium mb-1.5">
              Quién la recibió <span className="font-normal text-muted-foreground">(opcional)</span>
            </label>
            <input
              id="mu-recibio"
              value={m.recibio ?? ""}
              maxLength={120}
              onChange={(e) => setM({ ...m, recibio: e.target.value })}
              className={claseCampo}
              placeholder="Lic. Medina, Recursos Humanos"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="mu-prestada" className="block text-sm font-medium mb-1.5">
                Se prestó el *
              </label>
              <input
                id="mu-prestada"
                type="date"
                required
                value={m.prestadaEl}
                max={hoyISO()}
                onChange={(e) => setM({ ...m, prestadaEl: e.target.value })}
                className={claseCampo}
              />
            </div>
            <div>
              <label htmlFor="mu-regresa" className="block text-sm font-medium mb-1.5">
                Debe regresar el *
              </label>
              <input
                id="mu-regresa"
                type="date"
                required
                value={m.regresaEl}
                min={m.prestadaEl}
                onChange={(e) => setM({ ...m, regresaEl: e.target.value })}
                className={claseCampo}
              />
            </div>
          </div>
          <div>
            <label htmlFor="mu-notas" className="block text-sm font-medium mb-1.5">
              Notas <span className="font-normal text-muted-foreground">(opcional)</span>
            </label>
            <textarea
              id="mu-notas"
              rows={2}
              maxLength={500}
              value={m.notas ?? ""}
              onChange={(e) => setM({ ...m, notas: e.target.value })}
              className={claseCampo}
              placeholder="Para que el personal se mida antes del pedido…"
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" disabled={guardando}>
              {guardando && <Loader2 className="animate-spin" />}
              {editando ? "Guardar cambios" : "Registrar préstamo"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function DevolverMuestraDialog({
  muestra,
  onClose,
  onDevuelta,
}: {
  muestra: Muestra | null;
  onClose: () => void;
  onDevuelta: () => void;
}) {
  const [devueltas, setDevueltas] = useState(0);
  const [fecha, setFecha] = useState(hoyISO());
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    if (!muestra) return;
    setDevueltas(muestra.piezas);
    setFecha(hoyISO());
  }, [muestra]);

  if (!muestra) return null;
  const faltan = muestra.piezas - devueltas;

  const guardar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (devueltas < 0 || devueltas > muestra.piezas) return toast.error(`Las piezas devueltas van de 0 a ${muestra.piezas}`);
    if (fecha < muestra.prestadaEl) return toast.error("La fecha no puede ser anterior al préstamo");
    setGuardando(true);
    try {
      await marcarDevuelta(muestra.id, devueltas, fecha);
      if (faltan > 0) toast.warning(`Regresó incompleta: faltan ${faltan} pieza(s)`, { description: "Queda registrado en el préstamo." });
      else toast.success("Muestra devuelta");
      onDevuelta();
      onClose();
    } catch (err) {
      toast.error("No se pudo registrar", { description: (err as Error).message });
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Dialog open={!!muestra} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Registrar regreso</DialogTitle>
          <DialogDescription>
            {muestra.piezas} × {muestra.descripcion} · {muestra.clienteNombre}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={guardar} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="dv-piezas" className="block text-sm font-medium mb-1.5">
                Piezas que regresaron
              </label>
              <input
                id="dv-piezas"
                type="number"
                min={0}
                max={muestra.piezas}
                value={devueltas}
                onChange={(e) => setDevueltas(Math.floor(Number(e.target.value) || 0))}
                className={claseCampo}
              />
            </div>
            <div>
              <label htmlFor="dv-fecha" className="block text-sm font-medium mb-1.5">
                Fecha
              </label>
              <input
                id="dv-fecha"
                type="date"
                value={fecha}
                min={muestra.prestadaEl}
                max={hoyISO()}
                onChange={(e) => setFecha(e.target.value)}
                className={claseCampo}
              />
            </div>
          </div>
          {faltan > 0 && (
            <p className="text-sm rounded-lg bg-status-pending-bg text-status-pending-text px-3 py-2">
              Faltan {faltan} de {muestra.piezas} pieza(s): quedarán registradas como no devueltas.
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" disabled={guardando}>
              {guardando && <Loader2 className="animate-spin" />}
              Registrar regreso
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
