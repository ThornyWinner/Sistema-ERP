/**
 * Entregas.tsx — Entregas y resguardo de pedidos terminados (bitácora de entregas).
 *
 * Responde «¿dónde está el pedido y quién lo tiene?»: lista los pedidos listos o en
 * movimiento agrupados por sede, con la persona que firmó que los recibió. Desde aquí
 * cualquier persona del negocio registra una entrega o recepción (aunque la orden sea de
 * otro vendedor): busca el folio, anota piezas y firman los dos.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, ArrowRightLeft, MapPin, PackageCheck, Search, UserRound } from "lucide-react";
import { Card, CardContent } from "../components/Card";
import { Button } from "../components/ui/button";
import MovimientoDialog, { type PedidoMovimiento } from "../components/entregas/MovimientoDialog";
import {
  buscarPedidoEntrega,
  cargarPedidosEnResguardo,
  fechaHora,
  type PedidoEntrega,
  type PedidoResguardo,
  type TipoMovimiento,
} from "../lib/bitacoraEntregas";
import { formatFecha } from "../lib/fechas";

const SIN_REGISTRO = "Sin registro de quién lo tiene";

export default function Entregas() {
  const [pedidos, setPedidos] = useState<PedidoResguardo[] | null>(null);
  const [folio, setFolio] = useState("");
  const [buscando, setBuscando] = useState(false);
  const [encontrado, setEncontrado] = useState<PedidoEntrega | null | undefined>(undefined);
  const [dialogo, setDialogo] = useState<{ pedido: PedidoMovimiento; tipo: TipoMovimiento } | null>(null);

  const cargar = useCallback(async () => {
    try {
      setPedidos(await cargarPedidosEnResguardo());
    } catch (err: any) {
      toast.error("No se pudieron cargar los pedidos", { description: err?.message });
      setPedidos([]);
    }
  }, []);

  useEffect(() => {
    cargar();
  }, [cargar]);

  const buscar = async (ev?: React.FormEvent) => {
    ev?.preventDefault();
    if (folio.trim().length < 1) return;
    setBuscando(true);
    try {
      setEncontrado(await buscarPedidoEntrega(folio));
    } catch (err: any) {
      toast.error("No se pudo buscar", { description: err?.message });
    } finally {
      setBuscando(false);
    }
  };

  /** Abre el diálogo; trae las partidas de la orden (la lista no las incluye). */
  const abrir = async (folioOrden: string, tipo: TipoMovimiento) => {
    try {
      const p = await buscarPedidoEntrega(folioOrden);
      if (!p) return toast.error("No se encontró la orden");
      setDialogo({ pedido: p, tipo });
    } catch (err: any) {
      toast.error("No se pudo abrir la orden", { description: err?.message });
    }
  };

  // Agrupados por sede; los que nadie ha registrado van primero (es lo que hay que revisar).
  const grupos = useMemo(() => {
    const m = new Map<string, PedidoResguardo[]>();
    for (const p of pedidos ?? []) {
      const clave = p.custodia?.sede ?? SIN_REGISTRO;
      m.set(clave, [...(m.get(clave) ?? []), p]);
    }
    return [...m.entries()].sort(([a], [b]) => (a === SIN_REGISTRO ? -1 : b === SIN_REGISTRO ? 1 : a.localeCompare(b)));
  }, [pedidos]);

  return (
    <div className="p-6 space-y-6">
      <div>
        <h1>Entregas y resguardo</h1>
        <p className="text-muted-foreground mt-1">
          Dónde está cada pedido terminado y quién lo tiene. Cada vez que cambia de manos, regístrenlo con las firmas de los dos.
        </p>
      </div>

      {/* Buscar un folio (aunque sea de otro vendedor) */}
      <Card>
        <CardContent className="p-4 space-y-3">
          <form onSubmit={buscar} className="flex flex-wrap gap-2">
            <div className="relative min-w-[16rem] flex-1">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <input
                value={folio}
                onChange={(e) => setFolio(e.target.value)}
                placeholder="Folio de la orden, p. ej. ORD-2026-000061 o 61"
                aria-label="Folio de la orden"
                className="h-10 w-full rounded-md border border-border bg-input-background pl-9 pr-3 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
              />
            </div>
            <Button type="submit" disabled={buscando}>
              Buscar
            </Button>
          </form>
          {encontrado === null && <p className="text-sm text-muted-foreground">No hay ninguna orden con ese folio.</p>}
          {encontrado && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3">
              <div className="min-w-0 text-sm">
                <p className="font-medium">
                  {encontrado.folio} · {encontrado.cliente}
                </p>
                <p className="text-xs text-muted-foreground">
                  {encontrado.estado}
                  {encontrado.vendedor && ` · vendedor ${encontrado.vendedor}`}
                  {encontrado.custodia
                    ? ` · lo tiene ${encontrado.custodia.empleado} en ${encontrado.custodia.sede}`
                    : " · nadie ha registrado que lo tenga"}
                </p>
              </div>
              {encontrado.estado === "Entregada" || encontrado.estado === "Cancelada" ? (
                <span className="text-sm text-muted-foreground">Ya no admite movimientos ({encontrado.estado.toLowerCase()}).</span>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" onClick={() => setDialogo({ pedido: encontrado, tipo: "traspaso" })}>
                    <ArrowRightLeft className="h-4 w-4" />
                    Pasa a otra persona
                  </Button>
                  <Button onClick={() => setDialogo({ pedido: encontrado, tipo: "entrega_cliente" })}>
                    <PackageCheck className="h-4 w-4" />
                    Entregar al cliente
                  </Button>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {pedidos === null && <p className="text-sm text-muted-foreground">Cargando pedidos…</p>}
      {pedidos?.length === 0 && (
        <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
          No hay pedidos terminados pendientes de entregar.
        </p>
      )}

      {grupos.map(([sede, lista]) => (
        <section key={sede} className="space-y-2">
          <h2 className="flex items-center gap-2 text-base font-semibold">
            {sede === SIN_REGISTRO ? (
              <AlertTriangle className="h-4 w-4 text-status-in-progress" aria-hidden />
            ) : (
              <MapPin className="h-4 w-4 text-primary" aria-hidden />
            )}
            {sede}
            <span className="text-sm font-normal text-muted-foreground">({lista.length})</span>
          </h2>
          {sede === SIN_REGISTRO && (
            <p className="text-xs text-muted-foreground">
              Ya terminaron producción pero nadie ha firmado que los recibió. Registren quién los tiene.
            </p>
          )}
          <Card>
            <ul className="divide-y divide-border">
              {lista.map((p) => (
                <li key={p.orden_id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0 text-sm">
                    <p className="font-medium">
                      {p.folio} · {p.cliente}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {p.piezas} pieza(s)
                      {p.entregadas_cliente > 0 && ` · ${p.entregadas_cliente} ya con el cliente`}
                      {p.fecha_entrega && ` · entrega ${formatFecha(p.fecha_entrega)}`}
                      {p.vendedor && ` · ${p.vendedor}`}
                    </p>
                    {p.custodia && (
                      <p className="mt-0.5 flex items-center gap-1 text-xs">
                        <UserRound className="h-3.5 w-3.5 text-primary" aria-hidden />
                        Lo tiene <strong>{p.custodia.empleado}</strong>
                        <span className="text-muted-foreground">desde {fechaHora(p.custodia.desde)}</span>
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button variant="outline" size="sm" onClick={() => abrir(p.folio, "traspaso")}>
                      <ArrowRightLeft className="h-4 w-4" />
                      Pasa a otra persona
                    </Button>
                    <Button size="sm" onClick={() => abrir(p.folio, "entrega_cliente")}>
                      <PackageCheck className="h-4 w-4" />
                      Entregar al cliente
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        </section>
      ))}

      <MovimientoDialog
        pedido={dialogo?.pedido ?? null}
        tipoInicial={dialogo?.tipo}
        onClose={() => setDialogo(null)}
        onRegistrado={() => {
          cargar();
          if (encontrado) buscarPedidoEntrega(encontrado.folio).then(setEncontrado).catch(() => undefined);
        }}
      />
    </div>
  );
}
