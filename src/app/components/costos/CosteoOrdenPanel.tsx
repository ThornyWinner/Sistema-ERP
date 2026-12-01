/**
 * CosteoOrdenPanel.tsx — Costo y margen real de una orden (solo admin primario).
 *
 * Muestra el resumen (venta sin IVA, costo por rubro, margen) y tres secciones:
 *  - Mercancía: costo unitario de cada partida (congelado al vender, estimado con el costo
 *    de compra vigente, o corregido a mano). Se edita en línea.
 *  - Materiales: consumos del kárdex cargados a la orden; registrar salida y devolver.
 *  - Mano de obra: lo que cada persona reportó en la tableta, con su parte del salario del día.
 *
 * Se usa en OrdenDetalle (tarjeta) y en la página Costos y márgenes (diálogo).
 */
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Boxes, Hammer, Package, Plus, RotateCcw, Save } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { formatMonto } from "../../lib/pagos";
import { formatFecha } from "../../lib/fechas";
import {
  cargarDetalleCosteo,
  claseMargen,
  devolverConsumoMaterial,
  formatPct,
  guardarCostoPartida,
  registrarConsumoMaterial,
  type DetalleCosteo,
} from "../../lib/costeo";
import { confirmar } from "../Confirmar";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";

interface MaterialOpcion {
  id: string;
  nombre: string;
  unidad: string;
  stock_actual: number;
  precio_unitario: number;
}

const CLASE_SELECT =
  "h-9 w-full rounded-md border border-input bg-input-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]";

const ORIGEN_TEXTO: Record<string, string> = {
  automatico: "Al vender",
  manual: "Corregido",
  estimado: "Costo vigente",
};

export default function CosteoOrdenPanel({ ordenId, onCambio }: { ordenId: string; onCambio?: () => void }) {
  const [detalle, setDetalle] = useState<DetalleCosteo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(true);

  const cargar = useCallback(async () => {
    try {
      setDetalle(await cargarDetalleCosteo(ordenId));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setCargando(false);
    }
  }, [ordenId]);

  useEffect(() => {
    setCargando(true);
    void cargar();
  }, [cargar]);

  const recargar = async () => {
    await cargar();
    onCambio?.();
  };

  if (cargando) return <p className="py-6 text-center text-sm text-muted-foreground">Calculando costos…</p>;
  if (error || !detalle) return <p className="py-6 text-center text-sm text-red-600 dark:text-red-400">{error ?? "Sin datos"}</p>;

  const r = detalle.resumen;
  if (!r) return <p className="py-6 text-center text-sm text-muted-foreground">Las órdenes canceladas no se costean.</p>;

  const rubros = [
    { texto: "Mercancía", valor: r.costo_mercancia },
    { texto: "Materiales", valor: r.costo_materiales },
    { texto: "Mano de obra", valor: r.costo_mano_obra },
    ...(r.indirectos > 0 ? [{ texto: `Indirectos (${detalle.parametros.indirectos_pct} %)`, valor: r.indirectos }] : []),
  ];

  return (
    <div className="space-y-6">
      {/* Resumen */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Dato titulo="Venta sin IVA" valor={formatMonto(r.venta)} />
        <Dato titulo="Costo total" valor={formatMonto(r.costo_total)} />
        <Dato titulo="Margen" valor={formatMonto(r.margen)} clase={claseMargen(r.margen_pct)} />
        <Dato titulo="Margen %" valor={formatPct(r.margen_pct)} clase={claseMargen(r.margen_pct)} />
      </div>

      <BarraRubros venta={r.venta} rubros={rubros} />

      {(r.partidas_sin_costo > 0 || r.costos_estimados > 0) && (
        <ul className="space-y-1 rounded-lg bg-status-in-progress-bg px-4 py-3 text-sm text-status-in-progress-text">
          {r.partidas_sin_costo > 0 && (
            <li>{r.partidas_sin_costo} partida(s) de reventa sin costo de compra: el margen sale más alto de lo real.</li>
          )}
          {r.costos_estimados > 0 && (
            <li>{r.costos_estimados} partida(s) usan el costo de compra vigente porque no tenían costo al venderse.</li>
          )}
        </ul>
      )}

      <SeccionMercancia detalle={detalle} onCambio={recargar} />
      <SeccionMateriales ordenId={ordenId} detalle={detalle} onCambio={recargar} />
      <SeccionManoObra detalle={detalle} />
    </div>
  );
}

function Dato({ titulo, valor, clase = "" }: { titulo: string; valor: string; clase?: string }) {
  return (
    <div className="rounded-lg border border-border p-3">
      <p className="text-xs text-muted-foreground">{titulo}</p>
      <p className={`text-lg tabular-nums ${clase}`}>{valor}</p>
    </div>
  );
}

const COLORES_RUBRO = ["bg-sky-500", "bg-amber-500", "bg-violet-500", "bg-slate-400"];

/** Barra apilada: qué parte de la venta se va en cada rubro y cuánto queda de margen. */
function BarraRubros({ venta, rubros }: { venta: number; rubros: { texto: string; valor: number }[] }) {
  if (venta <= 0) return null;
  const costo = rubros.reduce((a, x) => a + x.valor, 0);
  const base = Math.max(venta, costo);
  return (
    <div className="space-y-2">
      <div className="flex h-3 w-full overflow-hidden rounded-full bg-secondary" aria-hidden>
        {rubros.map((x, i) => (
          <div key={x.texto} className={COLORES_RUBRO[i]} style={{ width: `${(x.valor / base) * 100}%` }} />
        ))}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {rubros.map((x, i) => (
          <span key={x.texto} className="inline-flex items-center gap-1.5">
            <span className={`h-2 w-2 rounded-full ${COLORES_RUBRO[i]}`} />
            {x.texto}: <span className="tabular-nums text-foreground">{formatMonto(x.valor)}</span>
            <span className="tabular-nums">({formatPct(Math.round((x.valor * 1000) / venta) / 10)})</span>
          </span>
        ))}
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-secondary border border-border" />
          Margen
        </span>
      </div>
    </div>
  );
}

function Titulo({ icono: Icono, texto, total }: { icono: typeof Package; texto: string; total: number }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <Icono className="w-4 h-4 text-muted-foreground" />
        {texto}
      </h3>
      <span className="text-sm tabular-nums font-medium">{formatMonto(total)}</span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Mercancía
// ---------------------------------------------------------------------------

function SeccionMercancia({ detalle, onCambio }: { detalle: DetalleCosteo; onCambio: () => void }) {
  const [edicion, setEdicion] = useState<Record<string, string>>({});
  const [guardando, setGuardando] = useState<string | null>(null);

  const guardar = async (id: string, valor: number | null) => {
    setGuardando(id);
    try {
      await guardarCostoPartida(id, valor);
      setEdicion((e) => {
        const n = { ...e };
        delete n[id];
        return n;
      });
      toast.success(valor == null ? "Se volvió al costo de compra vigente" : "Costo guardado");
      onCambio();
    } catch (e) {
      toast.error("No se guardó el costo", { description: (e as Error).message });
    } finally {
      setGuardando(null);
    }
  };

  return (
    <section className="space-y-2">
      <Titulo icono={Package} texto="Mercancía (costo de compra de la prenda)" total={detalle.resumen?.costo_mercancia ?? 0} />
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Producto</TableHead>
              <TableHead className="text-right">Piezas</TableHead>
              <TableHead className="text-right">Precio</TableHead>
              <TableHead className="w-40">Costo unitario</TableHead>
              <TableHead className="text-right">Costo</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {detalle.partidas.map((p) => {
              const valor = edicion[p.id] ?? (p.costo_unitario == null ? "" : String(p.costo_unitario));
              const cambiado = edicion[p.id] !== undefined;
              const n = valor.trim() === "" ? null : Number(valor);
              const invalido = n != null && (!Number.isFinite(n) || n < 0);
              return (
                <TableRow key={p.id}>
                  <TableCell>
                    <p className="font-medium">{p.descripcion}</p>
                    <p className="text-xs text-muted-foreground">
                      {[p.detalle, p.tipo_produccion === "fabricacion" ? "Fabricación" : p.tipo_produccion === "comercializacion" ? "Comercialización" : p.tipo_produccion === "directa" ? "Venta directa" : null]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{p.cantidad}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatMonto(p.precio_unitario)}</TableCell>
                  <TableCell>
                    <div className="flex items-center gap-1">
                      <Input
                        type="number"
                        min={0}
                        step="0.01"
                        inputMode="decimal"
                        aria-label={`Costo unitario de ${p.descripcion}`}
                        aria-invalid={invalido || undefined}
                        value={valor}
                        placeholder={p.tipo_produccion === "fabricacion" ? "Sin prenda" : "Falta"}
                        onChange={(e) => setEdicion({ ...edicion, [p.id]: e.target.value })}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && cambiado && !invalido) void guardar(p.id, n);
                        }}
                        className="h-8 w-24 tabular-nums"
                      />
                      {cambiado ? (
                        <Button size="icon" variant="ghost" className="h-8 w-8" disabled={invalido || guardando === p.id}
                          onClick={() => guardar(p.id, n)} aria-label="Guardar costo">
                          <Save className="w-4 h-4" />
                        </Button>
                      ) : p.origen === "manual" ? (
                        <Button size="icon" variant="ghost" className="h-8 w-8" disabled={guardando === p.id}
                          onClick={() => guardar(p.id, null)} aria-label="Volver al costo de compra vigente" title="Volver al costo de compra vigente">
                          <RotateCcw className="w-4 h-4" />
                        </Button>
                      ) : null}
                    </div>
                    {p.origen && !cambiado && <p className="mt-0.5 text-[11px] text-muted-foreground">{ORIGEN_TEXTO[p.origen]}</p>}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {p.costo_unitario == null ? "—" : formatMonto(Math.round(p.cantidad * p.costo_unitario * 100) / 100)}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      <p className="text-xs text-muted-foreground">
        En fabricación desde tela deja el costo vacío: el costo sale de materiales y mano de obra. Si se borda una prenda
        comprada, captura lo que costó la prenda lisa.
      </p>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Materiales
// ---------------------------------------------------------------------------

function SeccionMateriales({ ordenId, detalle, onCambio }: { ordenId: string; detalle: DetalleCosteo; onCambio: () => void }) {
  const [abierto, setAbierto] = useState(false);
  const [materiales, setMateriales] = useState<MaterialOpcion[]>([]);
  const [materialId, setMaterialId] = useState("");
  const [cantidad, setCantidad] = useState("");
  const [notas, setNotas] = useState("");
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    if (!abierto || materiales.length) return;
    void supabase
      .from("materiales")
      .select("id,nombre,unidad,stock_actual,precio_unitario")
      .order("nombre")
      .then(({ data, error }) => {
        if (error) return toast.error("No se cargaron los materiales", { description: error.message });
        setMateriales(((data ?? []) as any[]).map((m) => ({ ...m, stock_actual: Number(m.stock_actual ?? 0), precio_unitario: Number(m.precio_unitario ?? 0) })));
      });
  }, [abierto, materiales.length]);

  const elegido = materiales.find((m) => m.id === materialId);
  const cant = Number(cantidad);
  const valido = !!elegido && cant > 0 && cant <= elegido.stock_actual;

  const registrar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valido) return;
    setGuardando(true);
    try {
      await registrarConsumoMaterial(ordenId, materialId, cant, notas.trim() || undefined);
      toast.success("Consumo registrado", { description: `Se descontaron ${cant} ${elegido!.unidad} de ${elegido!.nombre}.` });
      setMaterialId("");
      setCantidad("");
      setNotas("");
      setMateriales([]);
      setAbierto(false);
      onCambio();
    } catch (e) {
      toast.error("No se registró el consumo", { description: (e as Error).message });
    } finally {
      setGuardando(false);
    }
  };

  const devolver = async (id: string, pendiente: number, nombre: string, unidad: string) => {
    const ok = await confirmar({
      titulo: "Devolver al almacén",
      mensaje: `Regresan ${pendiente} ${unidad} de ${nombre} al inventario y dejan de cargarse a esta orden.`,
      confirmar: "Devolver",
    });
    if (!ok) return;
    try {
      await devolverConsumoMaterial(id);
      toast.success("Material devuelto al almacén");
      onCambio();
    } catch (e) {
      toast.error("No se devolvió el material", { description: (e as Error).message });
    }
  };

  return (
    <section className="space-y-2">
      <Titulo icono={Boxes} texto="Materiales consumidos" total={detalle.resumen?.costo_materiales ?? 0} />
      {detalle.materiales.length === 0 ? (
        <p className="text-sm text-muted-foreground">Aún no se ha cargado material a esta orden.</p>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Material</TableHead>
                <TableHead>Fecha</TableHead>
                <TableHead className="text-right">Cantidad</TableHead>
                <TableHead className="text-right">Costo unit.</TableHead>
                <TableHead className="text-right">Importe</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {detalle.materiales.map((m) => {
                const pendiente = m.cantidad - m.devuelto;
                return (
                  <TableRow key={m.id}>
                    <TableCell>
                      <p className="font-medium">{m.material}</p>
                      <p className="text-xs text-muted-foreground">
                        {m.tipo === "entrada" ? "Devolución al almacén" : m.motivo}
                        {m.usuario ? ` · ${m.usuario}` : ""}
                      </p>
                    </TableCell>
                    <TableCell className="text-sm">{formatFecha(m.fecha, { day: "numeric", month: "short" })}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {m.tipo === "entrada" ? "−" : ""}
                      {m.cantidad} {m.unidad}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{formatMonto(m.costo_unitario)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatMonto(m.importe)}</TableCell>
                    <TableCell className="text-right">
                      {m.tipo === "salida" && pendiente > 0 && (
                        <Button size="sm" variant="ghost" onClick={() => devolver(m.id, pendiente, m.material, m.unidad)}>
                          <RotateCcw className="w-4 h-4" />
                          Devolver
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      {abierto ? (
        <form onSubmit={registrar} className="grid gap-3 rounded-lg border border-border p-3 sm:grid-cols-[2fr_1fr_2fr_auto] sm:items-end">
          <div className="space-y-1.5">
            <Label htmlFor="cm-material">Material</Label>
            <select id="cm-material" className={CLASE_SELECT} value={materialId} onChange={(e) => setMaterialId(e.target.value)} required>
              <option value="" disabled>
                {materiales.length ? "Elige un material…" : "Cargando…"}
              </option>
              {materiales.map((m) => (
                <option key={m.id} value={m.id} disabled={m.stock_actual <= 0}>
                  {m.nombre} — {m.stock_actual} {m.unidad} · {formatMonto(m.precio_unitario)}/{m.unidad}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cm-cantidad">Cantidad{elegido ? ` (${elegido.unidad})` : ""}</Label>
            <Input id="cm-cantidad" type="number" min={0} step="0.01" inputMode="decimal" value={cantidad}
              onChange={(e) => setCantidad(e.target.value)} required
              aria-invalid={!!elegido && cant > elegido.stock_actual ? true : undefined} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cm-notas">Nota (opcional)</Label>
            <Input id="cm-notas" value={notas} onChange={(e) => setNotas(e.target.value)} placeholder="Corte de 40 camisas" />
          </div>
          <div className="flex gap-2">
            <Button type="button" variant="ghost" onClick={() => setAbierto(false)}>Cancelar</Button>
            <Button type="submit" disabled={!valido || guardando}>{guardando ? "Guardando…" : "Registrar"}</Button>
          </div>
          {elegido && cant > 0 && (
            <p className={`text-xs sm:col-span-4 ${cant > elegido.stock_actual ? "text-red-600 dark:text-red-400" : "text-muted-foreground"}`}>
              {cant > elegido.stock_actual
                ? `Solo hay ${elegido.stock_actual} ${elegido.unidad} en existencia.`
                : `Se cargan ${formatMonto(Math.round(cant * elegido.precio_unitario * 100) / 100)} a la orden y se descuentan del inventario.`}
            </p>
          )}
        </form>
      ) : (
        <Button variant="outline" size="sm" onClick={() => setAbierto(true)}>
          <Plus className="w-4 h-4" />
          Cargar material a la orden
        </Button>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Mano de obra
// ---------------------------------------------------------------------------

const NOMBRE_TALLER: Record<string, string> = {
  diseno: "Diseño", sublimacion: "Sublimación", corte: "Corte", costura: "Costura", bordado: "Bordado",
};

function SeccionManoObra({ detalle }: { detalle: DetalleCosteo }) {
  return (
    <section className="space-y-2">
      <Titulo icono={Hammer} texto="Mano de obra (reportes de la tableta)" total={detalle.resumen?.costo_mano_obra ?? 0} />
      {detalle.mano_obra.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nadie ha reportado piezas de esta orden en la tableta.</p>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Persona</TableHead>
                <TableHead>Fecha</TableHead>
                <TableHead className="text-right">Piezas de la orden</TableHead>
                <TableHead className="text-right">Costo del día</TableHead>
                <TableHead className="text-right">Parte de la orden</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {detalle.mano_obra.map((m, i) => (
                <TableRow key={`${m.empleado}-${m.fecha}-${i}`}>
                  <TableCell>
                    <p className="font-medium">{m.empleado}</p>
                    <p className="text-xs text-muted-foreground">{NOMBRE_TALLER[m.taller] ?? m.taller}</p>
                  </TableCell>
                  <TableCell className="text-sm">{formatFecha(m.fecha, { weekday: "short", day: "numeric", month: "short" })}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {m.piezas} <span className="text-muted-foreground">de {m.piezas_dia}</span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{formatMonto(m.costo_dia)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatMonto(m.importe)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        Costo del día = salario diario × {detalle.parametros.factor_mano_obra.toLocaleString("es-MX", { maximumFractionDigits: 4 })}
        {" "}(incluye el séptimo día). Se reparte entre todas las piezas que esa persona reportó ese día.
      </p>
    </section>
  );
}
