/**
 * PrendasClienteCard.tsx — Sección «Prendas del cliente» del detalle de la orden
 * (lib/recepcionesPrendas.ts, sql/bordado_mejoras.sql).
 *
 * Aparece en órdenes con productos que pasan por Bordado. Registra las prendas que trae
 * el cliente (conteo, quién las entregó) e imprime el comprobante con folio RP. Al
 * entregar el pedido se cierra con bordadas, sobrantes y dañadas; las dañadas se
 * sugieren con lo reportado en la tableta. Avisa si lo que sale no cuadra con lo recibido.
 */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { PackageCheck, PackageOpen, Printer, Trash2 } from "lucide-react";
import type { Orden } from "../../data/modelo";
import { useAuth } from "../../context/AuthContext";
import { Card, CardContent, CardHeader, CardTitle } from "../Card";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { confirmar } from "../Confirmar";
import { formatFecha, hoyISO } from "../../lib/fechas";
import {
  borrarRecepcion,
  cerrarRecepcion,
  diferenciaRecepcion,
  imprimirComprobanteRecepcion,
  registrarRecepcion,
  useRecepcionesOrden,
  type RecepcionPrendas,
} from "../../lib/recepcionesPrendas";

const campo =
  "w-full rounded-md border border-border bg-secondary px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20";
const entero = (s: string) => (/^\d+$/.test(s.trim()) ? Number(s.trim()) : NaN);

export default function PrendasClienteCard({ orden, puedeEditar }: { orden: Orden; puedeEditar: boolean }) {
  const { user } = useAuth();
  const conBordado = (orden.productos ?? []).some((p) => p.talleres.includes("bordado"));
  const { recepciones, danadasProduccion, disponible, recargar } = useRecepcionesOrden(conBordado ? orden.id : undefined);
  const [nueva, setNueva] = useState(false);
  const [cerrar, setCerrar] = useState<RecepcionPrendas | null>(null);
  const datosOrden = { folio: orden.numero, cliente: orden.cliente };

  if (!conBordado || !disponible) return null;
  if (recepciones.length === 0 && !puedeEditar) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <PackageOpen className="w-5 h-5 text-primary" /> Prendas del cliente
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {recepciones.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Si el cliente trae sus propias prendas para bordar, regístralas al recibirlas: se cuentan, se le da comprobante y
            al entregar se cuadra cuántas salen.
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {recepciones.map((r) => {
              const dif = r.fechaCierre ? diferenciaRecepcion(r) : 0;
              return (
                <li key={r.id} className="py-3 flex flex-wrap items-start gap-3">
                  <div className="flex-1 min-w-56">
                    <p className="font-medium">
                      {r.folio} · {r.cantidad.toLocaleString("es-MX")} {r.descripcion}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Recibidas el {formatFecha(r.fecha, { day: "numeric", month: "short", year: "numeric" })}
                      {r.entrego ? ` · entregó ${r.entrego}` : ""}
                    </p>
                    {r.fechaCierre ? (
                      <p className="text-xs">
                        Salieron el {formatFecha(r.fechaCierre, { day: "numeric", month: "short" })}: {r.entregadas} bordadas, {r.sobrantes} sobrantes,{" "}
                        {r.danadas} dañadas
                        {dif !== 0 && (
                          <span className="ml-1 font-medium text-status-pending-text">
                            · {dif > 0 ? `faltan ${dif}` : `sobran ${-dif}`} contra lo recibido
                          </span>
                        )}
                      </p>
                    ) : (
                      <p className="text-xs text-status-in-progress-text">En el taller (sin cerrar)</p>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1">
                    <Button size="sm" variant="ghost" onClick={() => imprimirComprobanteRecepcion(r, datosOrden)}>
                      <Printer /> Comprobante
                    </Button>
                    {puedeEditar && (
                      <Button size="sm" variant="outline" onClick={() => setCerrar(r)}>
                        <PackageCheck /> {r.fechaCierre ? "Corregir entrega" : "Registrar entrega"}
                      </Button>
                    )}
                    {user?.rol === "admin_primario" && (
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`Borrar ${r.folio}`}
                        onClick={async () => {
                          if (!(await confirmar({ titulo: `¿Borrar ${r.folio}?`, mensaje: "Se quita el registro de la recepción.", peligro: true })))
                            return;
                          try {
                            await borrarRecepcion(r.id);
                            void recargar();
                          } catch (err: any) {
                            toast.error("No se pudo borrar", { description: err?.message });
                          }
                        }}
                      >
                        <Trash2 />
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {danadasProduccion > 0 && (
          <p className="text-sm text-status-pending-text">
            En producción se reportaron {danadasProduccion} prenda{danadasProduccion === 1 ? "" : "s"} del cliente dañada
            {danadasProduccion === 1 ? "" : "s"}.
          </p>
        )}
        {puedeEditar && (
          <Button variant="outline" onClick={() => setNueva(true)}>
            <PackageOpen /> Registrar prendas recibidas
          </Button>
        )}
      </CardContent>

      <NuevaRecepcionDialog
        abierto={nueva}
        ordenId={orden.id}
        onClose={() => setNueva(false)}
        onGuardada={(r) => {
          setNueva(false);
          void recargar();
          imprimirComprobanteRecepcion(r, datosOrden);
        }}
      />
      <CerrarRecepcionDialog
        recepcion={cerrar}
        danadasSugeridas={danadasProduccion}
        onClose={() => setCerrar(null)}
        onGuardado={() => {
          setCerrar(null);
          void recargar();
        }}
      />
    </Card>
  );
}

function NuevaRecepcionDialog({
  abierto,
  ordenId,
  onClose,
  onGuardada,
}: {
  abierto: boolean;
  ordenId: string;
  onClose: () => void;
  onGuardada: (r: RecepcionPrendas) => void;
}) {
  const [fecha, setFecha] = useState(hoyISO());
  const [descripcion, setDescripcion] = useState("");
  const [cantidad, setCantidad] = useState("");
  const [entrego, setEntrego] = useState("");
  const [notas, setNotas] = useState("");
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    if (!abierto) return;
    setFecha(hoyISO());
    setDescripcion("");
    setCantidad("");
    setEntrego("");
    setNotas("");
  }, [abierto]);

  const n = entero(cantidad);
  const error = !descripcion.trim()
    ? "Describe las prendas (p. ej. «playeras polo azul marino, tallas mixtas»)."
    : !(n >= 1 && n <= 100000)
    ? "Escribe cuántas prendas se recibieron."
    : null;

  const guardar = async () => {
    if (error) return;
    setGuardando(true);
    try {
      const r = await registrarRecepcion({ ordenId, fecha, descripcion, cantidad: n, entrego, notas });
      toast.success(`Recepción ${r.folio} registrada`);
      onGuardada(r);
    } catch (err: any) {
      toast.error("No se pudo registrar", { description: err?.message });
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Dialog open={abierto} onOpenChange={(o) => !o && !guardando && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Prendas recibidas del cliente</DialogTitle>
          <DialogDescription>Cuéntalas frente al cliente. Al guardar se imprime el comprobante.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2 space-y-1">
            <Label htmlFor="rp-desc">Prendas</Label>
            <Input id="rp-desc" maxLength={300} value={descripcion} onChange={(e) => setDescripcion(e.target.value)} placeholder="Playeras polo azul marino, tallas mixtas" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="rp-cant">Cantidad</Label>
            <Input id="rp-cant" inputMode="numeric" value={cantidad} onChange={(e) => setCantidad(e.target.value)} placeholder="50" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="rp-fecha">Fecha</Label>
            <Input id="rp-fecha" type="date" value={fecha} max={hoyISO()} onChange={(e) => setFecha(e.target.value)} />
          </div>
          <div className="col-span-2 space-y-1">
            <Label htmlFor="rp-entrego">Quién las entregó (opcional)</Label>
            <Input id="rp-entrego" maxLength={120} value={entrego} onChange={(e) => setEntrego(e.target.value)} />
          </div>
          <div className="col-span-2 space-y-1">
            <Label htmlFor="rp-notas">Notas (opcional)</Label>
            <textarea
              id="rp-notas"
              rows={2}
              maxLength={500}
              value={notas}
              onChange={(e) => setNotas(e.target.value)}
              placeholder="2 traen una mancha de origen; vienen en 3 bolsas"
              className={campo}
            />
          </div>
          {error && <p className="col-span-2 text-sm text-muted-foreground">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={guardando}>
            Cancelar
          </Button>
          <Button onClick={() => void guardar()} disabled={!!error || guardando}>
            {guardando ? "Guardando…" : "Guardar e imprimir"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CerrarRecepcionDialog({
  recepcion,
  danadasSugeridas,
  onClose,
  onGuardado,
}: {
  recepcion: RecepcionPrendas | null;
  danadasSugeridas: number;
  onClose: () => void;
  onGuardado: () => void;
}) {
  const [entregadas, setEntregadas] = useState("");
  const [sobrantes, setSobrantes] = useState("");
  const [danadas, setDanadas] = useState("");
  const [fecha, setFecha] = useState(hoyISO());
  const [recibio, setRecibio] = useState("");
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    if (!recepcion) return;
    const dan = recepcion.danadas ?? Math.min(danadasSugeridas, recepcion.cantidad);
    setDanadas(String(dan));
    setSobrantes(String(recepcion.sobrantes ?? 0));
    setEntregadas(String(recepcion.entregadas ?? recepcion.cantidad - dan));
    setFecha(recepcion.fechaCierre ?? hoyISO());
    setRecibio(recepcion.recibioCierre ?? "");
  }, [recepcion, danadasSugeridas]);

  const e = entero(entregadas);
  const s = entero(sobrantes);
  const d = entero(danadas);
  const invalido = [e, s, d].some((x) => isNaN(x));
  const dif = recepcion && !invalido ? recepcion.cantidad - e - s - d : 0;

  const guardar = async (deshacer = false) => {
    if (!recepcion || (!deshacer && invalido)) return;
    setGuardando(true);
    try {
      await cerrarRecepcion(recepcion.id, deshacer ? null : { entregadas: e, sobrantes: s, danadas: d, fecha, recibio });
      toast.success(deshacer ? "La recepción quedó abierta" : "Entrega registrada");
      onGuardado();
    } catch (err: any) {
      toast.error("No se pudo guardar", { description: err?.message });
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Dialog open={!!recepcion} onOpenChange={(o) => !o && !guardando && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Entrega de {recepcion?.folio}</DialogTitle>
          <DialogDescription>
            Se recibieron {recepcion?.cantidad.toLocaleString("es-MX")} {recepcion?.descripcion}. ¿Cuántas salen?
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-3 gap-3">
          <div className="space-y-1">
            <Label htmlFor="rc-ent">Bordadas</Label>
            <Input id="rc-ent" inputMode="numeric" value={entregadas} onChange={(x) => setEntregadas(x.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="rc-sob">Sobrantes</Label>
            <Input id="rc-sob" inputMode="numeric" value={sobrantes} onChange={(x) => setSobrantes(x.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="rc-dan">Dañadas</Label>
            <Input id="rc-dan" inputMode="numeric" value={danadas} onChange={(x) => setDanadas(x.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="rc-fecha">Fecha</Label>
            <Input id="rc-fecha" type="date" value={fecha} max={hoyISO()} onChange={(x) => setFecha(x.target.value)} />
          </div>
          <div className="col-span-2 space-y-1">
            <Label htmlFor="rc-recibio">Quién recibió (opcional)</Label>
            <Input id="rc-recibio" maxLength={120} value={recibio} onChange={(x) => setRecibio(x.target.value)} />
          </div>
          {danadasSugeridas > 0 && (
            <p className="col-span-3 text-xs text-muted-foreground">La tableta tiene {danadasSugeridas} prenda(s) del cliente reportadas como dañadas.</p>
          )}
          {invalido ? (
            <p className="col-span-3 text-sm text-muted-foreground">Escribe números enteros.</p>
          ) : dif !== 0 ? (
            <p className="col-span-3 text-sm text-status-pending-text">
              No cuadra: {dif > 0 ? `faltan ${dif}` : `sobran ${-dif}`} contra las {recepcion?.cantidad} recibidas. Se puede guardar, pero revísalo.
            </p>
          ) : (
            <p className="col-span-3 text-sm text-status-completed-text">Cuadra con lo recibido.</p>
          )}
        </div>
        <DialogFooter className="flex-wrap gap-2">
          {recepcion?.fechaCierre && (
            <Button variant="ghost" onClick={() => void guardar(true)} disabled={guardando}>
              Reabrir
            </Button>
          )}
          <Button variant="outline" onClick={onClose} disabled={guardando}>
            Cancelar
          </Button>
          <Button onClick={() => void guardar()} disabled={invalido || guardando}>
            {guardando ? "Guardando…" : "Guardar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
