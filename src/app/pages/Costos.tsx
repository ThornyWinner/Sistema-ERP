/**
 * Costos.tsx — Costo y margen real (ruta /costos, solo administrador primario).
 *
 * Pestañas:
 *  - Por orden:   venta sin IVA, costo por rubro (mercancía, materiales, mano de obra,
 *                 indirectos) y margen de cada orden del periodo; abre el desglose.
 *  - Por cliente: lo mismo sumado por cliente, para ver quién deja y quién no.
 *  - Costos de compra: costo de cada producto (y, si cambia, de cada variante).
 *  - Parámetros: factor de mano de obra e indirectos.
 *
 * Ver sql/costeo_ordenes.sql y lib/costeo.ts.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { AlertTriangle, ChevronDown, Download, Percent, Save, Search, Shield, TrendingUp, Wallet } from "lucide-react";
import { supabase } from "../lib/supabase";
import { useAuth } from "../context/AuthContext";
import { fechaISO, formatFecha, hoyISO } from "../lib/fechas";
import { formatMonto } from "../lib/pagos";
import { descargarArchivo, escribirCsv } from "../lib/facturacion";
import {
  agruparPorCliente,
  cargarCosteoOrdenes,
  cargarParametrosProduccion,
  claseMargen,
  costeoIncompleto,
  errorCosteo,
  formatPct,
  guardarCostoCompra,
  guardarParametrosProduccion,
  type CosteoOrden,
  type ParametrosProduccion,
} from "../lib/costeo";
import StatCard from "../components/StatCard";
import { Card, CardContent } from "../components/Card";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../components/ui/dialog";
import CosteoOrdenPanel from "../components/costos/CosteoOrdenPanel";

type Pestana = "ordenes" | "clientes" | "compra" | "parametros";
type Orden = "fecha" | "margen_pct" | "margen" | "venta";

function rangoPredefinido(clave: string): [string, string] {
  const hoy = new Date();
  const y = hoy.getFullYear();
  const m = hoy.getMonth();
  switch (clave) {
    case "mes":
      return [fechaISO(new Date(y, m, 1)), hoyISO()];
    case "mes_pasado":
      return [fechaISO(new Date(y, m - 1, 1)), fechaISO(new Date(y, m, 0))];
    case "anio":
      return [`${y}-01-01`, hoyISO()];
    default: {
      const d = new Date(hoy);
      d.setDate(d.getDate() - 89);
      return [fechaISO(d), hoyISO()];
    }
  }
}

export default function Costos() {
  const { user } = useAuth();
  const esAdmin = user?.rol === "admin_primario";
  const [pestana, setPestana] = useState<Pestana>("ordenes");
  const [[desde, hasta], setRango] = useState<[string, string]>(() => rangoPredefinido("90"));
  const [ordenes, setOrdenes] = useState<CosteoOrden[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [abierta, setAbierta] = useState<CosteoOrden | null>(null);

  const cargar = useCallback(async () => {
    setCargando(true);
    try {
      setOrdenes(await cargarCosteoOrdenes(desde, hasta));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setCargando(false);
    }
  }, [desde, hasta]);

  useEffect(() => {
    if (esAdmin) void cargar();
  }, [esAdmin, cargar]);

  if (!esAdmin) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="text-center">
          <Shield className="w-16 h-16 text-neutral-300 dark:text-neutral-600 mx-auto mb-4" />
          <h2 className="text-2xl mb-2">Acceso Restringido</h2>
          <p className="text-muted-foreground">Solo el administrador primario consulta costos y márgenes</p>
        </div>
      </div>
    );
  }

  const tot = ordenes.reduce(
    (a, o) => ({
      venta: a.venta + o.venta,
      costo: a.costo + o.costo_total,
      margen: a.margen + o.margen,
      incompletas: a.incompletas + (costeoIncompleto(o) ? 1 : 0),
    }),
    { venta: 0, costo: 0, margen: 0, incompletas: 0 }
  );
  const margenPct = tot.venta > 0 ? Math.round((tot.margen * 1000) / tot.venta) / 10 : null;

  const pestanas: { clave: Pestana; texto: string }[] = [
    { clave: "ordenes", texto: "Por orden" },
    { clave: "clientes", texto: "Por cliente" },
    { clave: "compra", texto: "Costos de compra" },
    { clave: "parametros", texto: "Parámetros" },
  ];
  const conPeriodo = pestana === "ordenes" || pestana === "clientes";

  return (
    <div className="p-6 space-y-6">
      <div>
        <h1>Costos y márgenes</h1>
        <p className="text-muted-foreground mt-1">
          Lo que realmente costó cada orden: prenda comprada, materiales consumidos y mano de obra reportada en la tableta
        </p>
      </div>

      <div className="flex gap-1 border-b border-border overflow-x-auto" role="tablist">
        {pestanas.map((p) => (
          <button
            key={p.clave}
            role="tab"
            aria-selected={pestana === p.clave}
            onClick={() => setPestana(p.clave)}
            className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px whitespace-nowrap transition-colors ${
              pestana === p.clave ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground"
            }`}
          >
            {p.texto}
          </button>
        ))}
      </div>

      {conPeriodo && (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="co-desde">Desde</Label>
              <Input id="co-desde" type="date" value={desde} max={hasta} onChange={(e) => e.target.value && setRango([e.target.value, hasta])} className="w-40" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="co-hasta">Hasta</Label>
              <Input id="co-hasta" type="date" value={hasta} min={desde} onChange={(e) => e.target.value && setRango([desde, e.target.value])} className="w-40" />
            </div>
            <div className="flex flex-wrap gap-1">
              {[
                ["mes", "Este mes"],
                ["mes_pasado", "Mes pasado"],
                ["90", "90 días"],
                ["anio", "Este año"],
              ].map(([c, t]) => (
                <Button key={c} variant="outline" size="sm" onClick={() => setRango(rangoPredefinido(c))}>
                  {t}
                </Button>
              ))}
            </div>
          </div>

          {error ? (
            <p className="rounded-lg bg-status-pending-bg px-4 py-3 text-sm text-status-pending-text">{error}</p>
          ) : (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <StatCard title="Venta sin IVA" value={formatMonto(Math.round(tot.venta))} icon={Wallet} color="primary" footer={`${ordenes.length} órdenes (sin canceladas)`} />
              <StatCard title="Costo real" value={formatMonto(Math.round(tot.costo))} icon={TrendingUp} color="warning" footer="Mercancía + materiales + mano de obra" />
              <StatCard title="Margen" value={formatMonto(Math.round(tot.margen))} icon={Percent} color={tot.margen < 0 ? "danger" : "success"} footer={`${formatPct(margenPct)} de la venta`} />
              <StatCard title="Costeo incompleto" value={tot.incompletas} icon={AlertTriangle} color={tot.incompletas ? "danger" : "success"} footer="Sin costo de compra o sin materiales ni mano de obra" />
            </div>
          )}
        </>
      )}

      {conPeriodo && cargando ? (
        <p className="py-12 text-center text-muted-foreground">Calculando…</p>
      ) : pestana === "ordenes" ? (
        !error && <TablaOrdenes ordenes={ordenes} onAbrir={setAbierta} desde={desde} hasta={hasta} />
      ) : pestana === "clientes" ? (
        !error && <TablaClientes ordenes={ordenes} desde={desde} hasta={hasta} />
      ) : pestana === "compra" ? (
        <CostosCompra />
      ) : (
        <Parametros onGuardado={cargar} />
      )}

      <Dialog open={!!abierta} onOpenChange={(a) => !a && setAbierta(null)}>
        <DialogContent className="sm:max-w-4xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              Costo de {abierta?.folio}
            </DialogTitle>
            <DialogDescription>
              {abierta?.cliente ?? "Sin cliente"} · {formatFecha(abierta?.fecha)} ·{" "}
              {abierta && (
                <Link to={`/ordenes/${abierta.orden_id}`} className="text-primary hover:underline">
                  Abrir la orden
                </Link>
              )}
            </DialogDescription>
          </DialogHeader>
          {abierta && <CosteoOrdenPanel ordenId={abierta.orden_id} onCambio={cargar} />}
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Por orden
// ---------------------------------------------------------------------------

function TablaOrdenes({ ordenes, onAbrir, desde, hasta }: { ordenes: CosteoOrden[]; onAbrir: (o: CosteoOrden) => void; desde: string; hasta: string }) {
  const [busqueda, setBusqueda] = useState("");
  const [orden, setOrden] = useState<Orden>("fecha");
  const [soloIncompletas, setSoloIncompletas] = useState(false);

  const filas = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    const f = ordenes.filter(
      (o) =>
        (!q || o.folio.toLowerCase().includes(q) || (o.cliente ?? "").toLowerCase().includes(q) || (o.vendedor ?? "").toLowerCase().includes(q)) &&
        (!soloIncompletas || costeoIncompleto(o))
    );
    const val = (o: CosteoOrden) => (orden === "fecha" ? 0 : orden === "margen_pct" ? o.margen_pct ?? 0 : o[orden]);
    return orden === "fecha" ? f : [...f].sort((a, b) => (orden === "margen_pct" || orden === "margen" ? val(a) - val(b) : val(b) - val(a)));
  }, [ordenes, busqueda, orden, soloIncompletas]);

  const exportar = () => {
    descargarArchivo(
      `costeo-ordenes_${desde}_${hasta}.csv`,
      escribirCsv(
        ["Folio", "Fecha", "Cliente", "Vendedor", "Estado", "Tipo", "Piezas", "Venta sin IVA", "Mercancía", "Materiales", "Mano de obra", "Indirectos", "Costo total", "Margen", "Margen %"],
        filas.map((o) => [o.folio, o.fecha, o.cliente, o.vendedor, o.estado, o.tipo_venta, o.piezas, o.venta, o.costo_mercancia, o.costo_materiales, o.costo_mano_obra, o.indirectos, o.costo_total, o.margen, o.margen_pct])
      )
    );
  };

  return (
    <Card>
      <CardContent className="space-y-4 pt-6">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-52">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Folio, cliente o vendedor" className="pl-9" aria-label="Buscar orden" />
          </div>
          <select value={orden} onChange={(e) => setOrden(e.target.value as Orden)} aria-label="Ordenar por"
            className="h-9 rounded-md border border-input bg-input-background px-3 text-sm">
            <option value="fecha">Más recientes</option>
            <option value="margen_pct">Menor margen %</option>
            <option value="margen">Menor margen $</option>
            <option value="venta">Mayor venta</option>
          </select>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={soloIncompletas} onChange={(e) => setSoloIncompletas(e.target.checked)} />
            Solo costeo incompleto
          </label>
          <Button variant="outline" size="sm" onClick={exportar} disabled={!filas.length}>
            <Download className="w-4 h-4" />
            CSV
          </Button>
        </div>

        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Orden</TableHead>
                <TableHead className="text-right">Venta</TableHead>
                <TableHead className="text-right">Mercancía</TableHead>
                <TableHead className="text-right">Materiales</TableHead>
                <TableHead className="text-right">Mano de obra</TableHead>
                <TableHead className="text-right">Costo</TableHead>
                <TableHead className="text-right">Margen</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filas.map((o) => (
                <TableRow key={o.orden_id} className="cursor-pointer hover:bg-secondary/50" onClick={() => onAbrir(o)}>
                  <TableCell>
                    <button type="button" className="text-left" onClick={(e) => { e.stopPropagation(); onAbrir(o); }}>
                      <span className="font-medium">{o.folio}</span>
                      {costeoIncompleto(o) && (
                        <AlertTriangle className="ml-1.5 inline w-3.5 h-3.5 text-amber-500" aria-label="Costeo incompleto" />
                      )}
                      <span className="block text-xs text-muted-foreground">
                        {o.cliente ?? "Sin cliente"} · {formatFecha(o.fecha, { day: "numeric", month: "short" })} · {o.piezas} pzs
                      </span>
                    </button>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{formatMonto(o.venta)}</TableCell>
                  <TableCell className="text-right tabular-nums text-muted-foreground">{formatMonto(o.costo_mercancia)}</TableCell>
                  <TableCell className="text-right tabular-nums text-muted-foreground">{formatMonto(o.costo_materiales)}</TableCell>
                  <TableCell className="text-right tabular-nums text-muted-foreground">{formatMonto(o.costo_mano_obra)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatMonto(o.costo_total)}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    <span className={claseMargen(o.margen_pct)}>{formatPct(o.margen_pct)}</span>
                    <span className="block text-xs text-muted-foreground">{formatMonto(o.margen)}</span>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {!filas.length && <p className="py-8 text-center text-sm text-muted-foreground">No hay órdenes en el periodo.</p>}
        </div>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Por cliente
// ---------------------------------------------------------------------------

function TablaClientes({ ordenes, desde, hasta }: { ordenes: CosteoOrden[]; desde: string; hasta: string }) {
  const clientes = useMemo(() => agruparPorCliente(ordenes), [ordenes]);
  const exportar = () =>
    descargarArchivo(
      `costeo-clientes_${desde}_${hasta}.csv`,
      escribirCsv(
        ["Cliente", "Órdenes", "Piezas", "Venta sin IVA", "Mercancía", "Materiales", "Mano de obra", "Indirectos", "Costo total", "Margen", "Margen %", "Órdenes con costeo incompleto"],
        clientes.map((c) => [c.cliente, c.ordenes, c.piezas, c.venta.toFixed(2), c.costo_mercancia.toFixed(2), c.costo_materiales.toFixed(2), c.costo_mano_obra.toFixed(2), c.indirectos.toFixed(2), c.costo_total.toFixed(2), c.margen.toFixed(2), c.margen_pct, c.incompletas])
      )
    );

  return (
    <Card>
      <CardContent className="space-y-4 pt-6">
        <div className="flex justify-end">
          <Button variant="outline" size="sm" onClick={exportar} disabled={!clientes.length}>
            <Download className="w-4 h-4" />
            CSV
          </Button>
        </div>
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Cliente</TableHead>
                <TableHead className="text-right">Órdenes</TableHead>
                <TableHead className="text-right">Piezas</TableHead>
                <TableHead className="text-right">Venta</TableHead>
                <TableHead className="text-right">Costo</TableHead>
                <TableHead className="text-right">Margen</TableHead>
                <TableHead className="text-right">Margen por pieza</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {clientes.map((c) => (
                <TableRow key={c.cliente_id ?? "_sin"}>
                  <TableCell>
                    {c.cliente_id ? (
                      <Link to={`/clientes/historial/${c.cliente_id}`} className="font-medium hover:text-primary">
                        {c.cliente}
                      </Link>
                    ) : (
                      <span className="font-medium">{c.cliente}</span>
                    )}
                    {c.incompletas > 0 && (
                      <span className="block text-xs text-amber-600 dark:text-amber-400">{c.incompletas} con costeo incompleto</span>
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{c.ordenes}</TableCell>
                  <TableCell className="text-right tabular-nums">{c.piezas}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatMonto(Math.round(c.venta * 100) / 100)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatMonto(Math.round(c.costo_total * 100) / 100)}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    <span className={claseMargen(c.margen_pct)}>{formatPct(c.margen_pct)}</span>
                    <span className="block text-xs text-muted-foreground">{formatMonto(Math.round(c.margen * 100) / 100)}</span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{c.piezas ? formatMonto(Math.round((c.margen / c.piezas) * 100) / 100) : "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {!clientes.length && <p className="py-8 text-center text-sm text-muted-foreground">No hay órdenes en el periodo.</p>}
        </div>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Costos de compra
// ---------------------------------------------------------------------------

interface ProductoCosto {
  id: string;
  nombre: string;
  codigo: string | null;
  tipo_prenda: string;
}
interface VarianteCosto {
  id: string;
  talla: string | null;
  color: string | null;
  sku: string | null;
  precio: number | null;
}

function CostosCompra() {
  const [productos, setProductos] = useState<ProductoCosto[]>([]);
  /** clave: producto_id o producto_id:variante_id → costo */
  const [costos, setCostos] = useState<Map<string, number>>(new Map());
  const [busqueda, setBusqueda] = useState("");
  const [soloSinCosto, setSoloSinCosto] = useState(false);
  const [expandido, setExpandido] = useState<string | null>(null);
  const [cargando, setCargando] = useState(true);

  const cargar = useCallback(async () => {
    const [p, c] = await Promise.all([
      supabase.from("productos").select("id,nombre,codigo,tipo_prenda").order("nombre"),
      supabase.from("costos_compra").select("producto_id,variante_id,costo"),
    ]);
    setCargando(false);
    const error = p.error || c.error;
    if (error) return toast.error("No se cargaron los costos", { description: errorCosteo(error) });
    setProductos((p.data ?? []) as ProductoCosto[]);
    setCostos(new Map(((c.data ?? []) as any[]).map((x) => [x.variante_id ? `${x.producto_id}:${x.variante_id}` : x.producto_id, Number(x.costo)])));
  }, []);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  const guardar = async (productoId: string, varianteId: string | null, costo: number | null) => {
    try {
      await guardarCostoCompra(productoId, varianteId, costo);
      setCostos((m) => {
        const n = new Map(m);
        const clave = varianteId ? `${productoId}:${varianteId}` : productoId;
        if (costo == null) n.delete(clave);
        else n.set(clave, costo);
        return n;
      });
      toast.success("Costo guardado");
    } catch (e) {
      toast.error("No se guardó el costo", { description: (e as Error).message });
    }
  };

  const q = busqueda.trim().toLowerCase();
  const filas = productos.filter(
    (p) => (!q || p.nombre.toLowerCase().includes(q) || (p.codigo ?? "").toLowerCase().includes(q)) && (!soloSinCosto || !costos.has(p.id))
  );
  const conCosto = productos.filter((p) => costos.has(p.id)).length;

  if (cargando) return <p className="py-12 text-center text-muted-foreground">Cargando…</p>;

  return (
    <Card>
      <CardContent className="space-y-4 pt-6">
        <p className="text-sm text-muted-foreground">
          Lo que le cuesta a la empresa cada prenda, sin IVA. Se congela en cada partida al crear la orden; si una talla o
          color cuesta distinto, ábrelo y captura el de la variante. {conCosto} de {productos.length} productos tienen costo.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-52">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Nombre o código" className="pl-9" aria-label="Buscar producto" />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={soloSinCosto} onChange={(e) => setSoloSinCosto(e.target.checked)} />
            Solo sin costo
          </label>
        </div>
        <div className="divide-y divide-border rounded-lg border border-border">
          {filas.slice(0, 200).map((p) => (
            <div key={p.id}>
              <div className="flex items-center gap-3 px-3 py-2">
                <button type="button" onClick={() => setExpandido(expandido === p.id ? null : p.id)}
                  aria-expanded={expandido === p.id} aria-label={`Costos por variante de ${p.nombre}`}
                  className="text-muted-foreground hover:text-foreground">
                  <ChevronDown className={`w-4 h-4 transition-transform ${expandido === p.id ? "rotate-180" : ""}`} />
                </button>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{p.nombre}</p>
                  <p className="text-xs text-muted-foreground">{[p.codigo, p.tipo_prenda].filter(Boolean).join(" · ")}</p>
                </div>
                <CampoCosto valor={costos.get(p.id) ?? null} etiqueta={`Costo de ${p.nombre}`} onGuardar={(c) => guardar(p.id, null, c)} />
              </div>
              {expandido === p.id && (
                <VariantesCosto productoId={p.id} costoBase={costos.get(p.id) ?? null} costos={costos}
                  onGuardar={(v, c) => guardar(p.id, v, c)} />
              )}
            </div>
          ))}
          {filas.length > 200 && <p className="px-3 py-2 text-xs text-muted-foreground">Se muestran 200 de {filas.length}; afina la búsqueda.</p>}
          {!filas.length && <p className="px-3 py-6 text-center text-sm text-muted-foreground">Sin productos.</p>}
        </div>
      </CardContent>
    </Card>
  );
}

function VariantesCosto({ productoId, costoBase, costos, onGuardar }: {
  productoId: string; costoBase: number | null; costos: Map<string, number>; onGuardar: (varianteId: string, costo: number | null) => void;
}) {
  const [variantes, setVariantes] = useState<VarianteCosto[] | null>(null);
  useEffect(() => {
    void supabase.from("variantes_producto").select("id,talla,color,sku,precio").eq("producto_id", productoId).order("talla").order("color")
      .then(({ data, error }) => {
        if (error) toast.error("No se cargaron las variantes", { description: error.message });
        setVariantes((data ?? []) as VarianteCosto[]);
      });
  }, [productoId]);

  if (!variantes) return <p className="px-10 pb-3 text-xs text-muted-foreground">Cargando variantes…</p>;
  if (!variantes.length) return <p className="px-10 pb-3 text-xs text-muted-foreground">Sin variantes.</p>;
  return (
    <div className="max-h-72 overflow-y-auto bg-secondary/30 px-10 py-2">
      <p className="pb-2 text-xs text-muted-foreground">
        Vacío = usa el costo del producto{costoBase != null ? ` (${formatMonto(costoBase)})` : ""}.
      </p>
      {variantes.map((v) => (
        <div key={v.id} className="flex items-center gap-3 py-1">
          <p className="flex-1 text-sm">
            {[v.talla, v.color].filter(Boolean).join(" · ") || v.sku || "Variante"}
            {v.precio != null && <span className="ml-2 text-xs text-muted-foreground">precio {formatMonto(Number(v.precio))}</span>}
          </p>
          <CampoCosto valor={costos.get(`${productoId}:${v.id}`) ?? null} etiqueta={`Costo de la variante ${v.talla ?? ""} ${v.color ?? ""}`}
            placeholder={costoBase != null ? String(costoBase) : "—"} onGuardar={(c) => onGuardar(v.id, c)} />
        </div>
      ))}
    </div>
  );
}

function CampoCosto({ valor, etiqueta, placeholder = "Sin costo", onGuardar }: {
  valor: number | null; etiqueta: string; placeholder?: string; onGuardar: (c: number | null) => void;
}) {
  const [texto, setTexto] = useState(valor == null ? "" : String(valor));
  useEffect(() => setTexto(valor == null ? "" : String(valor)), [valor]);
  const n = texto.trim() === "" ? null : Number(texto);
  const invalido = n != null && (!Number.isFinite(n) || n < 0);
  const cambiado = n !== valor;
  return (
    <div className="flex items-center gap-1">
      <span className="text-sm text-muted-foreground">$</span>
      <Input type="number" min={0} step="0.01" inputMode="decimal" aria-label={etiqueta} aria-invalid={invalido || undefined}
        value={texto} placeholder={placeholder} onChange={(e) => setTexto(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && cambiado && !invalido) onGuardar(n); }}
        className="h-8 w-28 tabular-nums" />
      <Button size="icon" variant="ghost" className="h-8 w-8" disabled={!cambiado || invalido} onClick={() => onGuardar(n)} aria-label="Guardar costo">
        <Save className="w-4 h-4" />
      </Button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Parámetros
// ---------------------------------------------------------------------------

function Parametros({ onGuardado }: { onGuardado: () => void }) {
  const [p, setP] = useState<ParametrosProduccion | null>(null);
  const [factor, setFactor] = useState("");
  const [indirectos, setIndirectos] = useState("");
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    cargarParametrosProduccion()
      .then((x) => {
        setP(x);
        setFactor(String(x.factor_mano_obra));
        setIndirectos(String(x.indirectos_pct));
      })
      .catch((e) => toast.error("No se cargaron los parámetros", { description: e.message }));
  }, []);

  if (!p) return <p className="py-12 text-center text-muted-foreground">Cargando…</p>;

  const f = Number(factor);
  const ind = Number(indirectos);
  const valido = f >= 0.5 && f <= 3 && ind >= 0 && ind <= 100;

  const guardar = async (e: React.FormEvent) => {
    e.preventDefault();
    setGuardando(true);
    try {
      await guardarParametrosProduccion({ ...p, factor_mano_obra: f, indirectos_pct: ind });
      toast.success("Parámetros guardados");
      onGuardado();
    } catch (err) {
      toast.error("No se guardaron los parámetros", { description: (err as Error).message });
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Card>
      <CardContent className="pt-6">
        <form onSubmit={guardar} className="max-w-xl space-y-5">
          <div className="space-y-1.5">
            <Label htmlFor="pp-factor">Factor de mano de obra</Label>
            <Input id="pp-factor" type="number" step="0.0001" min={0.5} max={3} value={factor} onChange={(e) => setFactor(e.target.value)} className="w-36" />
            <p className="text-xs text-muted-foreground">
              Costo de un día de trabajo = salario diario × factor. 1.1667 (7 ÷ 6) suma el séptimo día pagado. Para cargar
              también aguinaldo y prima vacacional (cerca de +5 %) y las cuotas patronales de IMSS e INFONAVIT, súbelo
              según lo que la empresa paga realmente.
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pp-ind">Gastos indirectos (%)</Label>
            <Input id="pp-ind" type="number" step="0.1" min={0} max={100} value={indirectos} onChange={(e) => setIndirectos(e.target.value)} className="w-36" />
            <p className="text-xs text-muted-foreground">
              Se suma sobre mercancía + materiales + mano de obra para cubrir luz, renta, depreciación de máquinas, etc. 0 = no se carga.
            </p>
          </div>
          <Button type="submit" disabled={!valido || guardando}>
            <Save className="w-4 h-4" />
            {guardando ? "Guardando…" : "Guardar"}
          </Button>
          {p.updated_at && <p className="text-xs text-muted-foreground">Último cambio: {new Date(p.updated_at).toLocaleString("es-MX")}</p>}
        </form>
      </CardContent>
    </Card>
  );
}
