/**
 * MovimientosMaterialDialog.tsx — Compra, conteo físico y kárdex de un material.
 *
 * - Compra: cantidad, costo unitario, proveedor y factura/remisión. Muestra antes de
 *   guardar cómo queda el precio promedio ponderado.
 * - Conteo físico: fija la existencia contada (con motivo) y deja la diferencia en el kárdex.
 * - Kárdex: últimos movimientos (compras, consumos por orden, devoluciones y ajustes).
 * Compra y conteo son solo del administrador primario; el kárdex lo ven todos los admins.
 */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ArrowDownToLine, ClipboardCheck, History } from "lucide-react";
import type { Material, Proveedor } from "../../data/modelo";
import { formatMonto } from "../../lib/pagos";
import { formatFecha } from "../../lib/fechas";
import {
  ajustarExistenciaMaterial,
  cargarKardex,
  precioPromedio,
  registrarEntradaMaterial,
  type MovimientoMaterial,
} from "../../lib/inventarioMaterial";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../ui/dialog";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";

export type PestanaMaterial = "compra" | "conteo" | "kardex";

type Props = {
  material: Material | null;
  pestana: PestanaMaterial;
  puedeEditar: boolean;
  proveedores: Proveedor[];
  onCerrar: () => void;
  onCambio: () => void;
};

const num = (v: string) => {
  const n = Number(v.replace(",", "."));
  return v.trim() !== "" && Number.isFinite(n) ? n : null;
};

export default function MovimientosMaterialDialog({ material, pestana, puedeEditar, proveedores, onCerrar, onCambio }: Props) {
  const [tab, setTab] = useState<PestanaMaterial>(pestana);
  useEffect(() => setTab(puedeEditar ? pestana : "kardex"), [pestana, material?.id, puedeEditar]);

  const pestanas: { id: PestanaMaterial; texto: string; icono: typeof History }[] = [
    ...(puedeEditar
      ? [
          { id: "compra" as const, texto: "Registrar compra", icono: ArrowDownToLine },
          { id: "conteo" as const, texto: "Conteo físico", icono: ClipboardCheck },
        ]
      : []),
    { id: "kardex", texto: "Kárdex", icono: History },
  ];

  return (
    <Dialog open={!!material} onOpenChange={(a) => !a && onCerrar()}>
      <DialogContent className="sm:max-w-3xl max-h-[90vh] overflow-y-auto">
        {material && (
          <>
            <DialogHeader>
              <DialogTitle>{material.nombre}</DialogTitle>
              <DialogDescription>
                Existencia: {material.stock.toLocaleString("es-MX")} {material.unidad} · Precio promedio{" "}
                {formatMonto(material.precio)} por {material.unidad}
              </DialogDescription>
            </DialogHeader>
            <div role="tablist" className="flex gap-1 border-b border-border">
              {pestanas.map((p) => (
                <button key={p.id} type="button" role="tab" aria-selected={tab === p.id} onClick={() => setTab(p.id)}
                  className={`-mb-px flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm ${
                    tab === p.id ? "border-primary font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"
                  }`}>
                  <p.icono className="w-4 h-4" />
                  {p.texto}
                </button>
              ))}
            </div>
            {tab === "compra" && <FormCompra material={material} proveedores={proveedores} onHecho={() => { onCambio(); setTab("kardex"); }} />}
            {tab === "conteo" && <FormConteo material={material} onHecho={() => { onCambio(); setTab("kardex"); }} />}
            {tab === "kardex" && <Kardex material={material} />}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function FormCompra({ material, proveedores, onHecho }: { material: Material; proveedores: Proveedor[]; onHecho: () => void }) {
  const [cantidad, setCantidad] = useState("");
  const [costo, setCosto] = useState(material.precio ? String(material.precio) : "");
  const [proveedorId, setProveedorId] = useState(material.proveedorId ?? "");
  const [referencia, setReferencia] = useState("");
  const [notas, setNotas] = useState("");
  const [guardando, setGuardando] = useState(false);

  const c = num(cantidad);
  const u = num(costo);
  const valido = c != null && c > 0 && u != null && u >= 0;
  const nuevoPrecio = valido ? precioPromedio(material.stock, material.precio, c!, u!) : null;

  const guardar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valido) return;
    setGuardando(true);
    try {
      const r = await registrarEntradaMaterial({ materialId: material.id, cantidad: c!, costoUnitario: u!, proveedorId, referencia, notas });
      toast.success("Compra registrada", {
        description: `Existencia: ${r.stock.toLocaleString("es-MX")} ${material.unidad} · precio ${formatMonto(r.precioAnterior)} → ${formatMonto(r.precio)}`,
      });
      onHecho();
    } catch (err) {
      toast.error("No se registró la compra", { description: (err as Error).message });
    } finally {
      setGuardando(false);
    }
  };

  return (
    <form onSubmit={guardar} className="grid gap-4 pt-2 sm:grid-cols-2">
      <div className="space-y-1.5">
        <Label htmlFor="mc-cant">Cantidad comprada ({material.unidad})</Label>
        <Input id="mc-cant" type="number" min="0" step="any" inputMode="decimal" value={cantidad} onChange={(e) => setCantidad(e.target.value)} required autoFocus />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="mc-costo">Costo por {material.unidad} (sin IVA)</Label>
        <Input id="mc-costo" type="number" min="0" step="any" inputMode="decimal" value={costo} onChange={(e) => setCosto(e.target.value)} required />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="mc-prov">Proveedor</Label>
        <select id="mc-prov" value={proveedorId} onChange={(e) => setProveedorId(e.target.value)}
          className="h-9 w-full rounded-md border border-input bg-input-background px-3 text-sm">
          <option value="">Sin proveedor</option>
          {proveedores.map((p) => (
            <option key={p.id} value={p.id}>{p.nombre}</option>
          ))}
        </select>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="mc-ref">Factura o remisión</Label>
        <Input id="mc-ref" value={referencia} onChange={(e) => setReferencia(e.target.value)} placeholder="Opcional" />
      </div>
      <div className="space-y-1.5 sm:col-span-2">
        <Label htmlFor="mc-notas">Notas</Label>
        <Input id="mc-notas" value={notas} onChange={(e) => setNotas(e.target.value)} placeholder="Opcional" />
      </div>
      <div className="sm:col-span-2 rounded-lg bg-secondary/60 px-4 py-3 text-sm">
        {nuevoPrecio == null ? (
          <span className="text-muted-foreground">Captura cantidad y costo para ver cómo queda el precio promedio.</span>
        ) : (
          <>
            Importe de la compra: <strong>{formatMonto(c! * u!)}</strong>. Existencia: {material.stock.toLocaleString("es-MX")} →{" "}
            <strong>{(material.stock + c!).toLocaleString("es-MX")} {material.unidad}</strong>. Precio promedio:{" "}
            {formatMonto(material.precio)} → <strong>{formatMonto(nuevoPrecio)}</strong>
          </>
        )}
      </div>
      <div className="sm:col-span-2 flex justify-end">
        <Button type="submit" disabled={!valido || guardando}>{guardando ? "Guardando…" : "Registrar compra"}</Button>
      </div>
    </form>
  );
}

function FormConteo({ material, onHecho }: { material: Material; onHecho: () => void }) {
  const [contado, setContado] = useState("");
  const [motivo, setMotivo] = useState("");
  const [guardando, setGuardando] = useState(false);
  const n = num(contado);
  const dif = n != null ? n - material.stock : null;
  const valido = n != null && n >= 0 && dif !== 0 && motivo.trim().length > 0;

  const guardar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valido) return;
    setGuardando(true);
    try {
      await ajustarExistenciaMaterial(material.id, n!, motivo);
      toast.success("Existencia ajustada");
      onHecho();
    } catch (err) {
      toast.error("No se ajustó la existencia", { description: (err as Error).message });
    } finally {
      setGuardando(false);
    }
  };

  return (
    <form onSubmit={guardar} className="grid gap-4 pt-2 sm:grid-cols-2">
      <div className="space-y-1.5">
        <Label htmlFor="mf-cont">Existencia contada ({material.unidad})</Label>
        <Input id="mf-cont" type="number" min="0" step="any" inputMode="decimal" value={contado} onChange={(e) => setContado(e.target.value)} required autoFocus />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="mf-mot">Motivo</Label>
        <Input id="mf-mot" value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Inventario mensual, merma, retazos…" required />
      </div>
      {dif != null && (
        <p className={`sm:col-span-2 rounded-lg px-4 py-3 text-sm ${dif < 0 ? "bg-status-pending-bg text-status-pending-text" : "bg-secondary/60"}`}>
          {dif === 0
            ? "Coincide con la existencia registrada: no hay nada que ajustar."
            : `${dif > 0 ? "Sobran" : "Faltan"} ${Math.abs(dif).toLocaleString("es-MX")} ${material.unidad} (${formatMonto(Math.abs(dif) * material.precio)} al precio promedio). El ajuste no se carga a ninguna orden.`}
        </p>
      )}
      <div className="sm:col-span-2 flex justify-end">
        <Button type="submit" disabled={!valido || guardando}>{guardando ? "Guardando…" : "Ajustar existencia"}</Button>
      </div>
    </form>
  );
}

const TIPO: Record<string, { texto: string; clase: string; signo: string }> = {
  entrada: { texto: "Entrada", clase: "text-status-completed", signo: "+" },
  salida: { texto: "Salida", clase: "text-status-pending", signo: "−" },
  ajuste: { texto: "Ajuste", clase: "text-muted-foreground", signo: "±" },
};

function Kardex({ material }: { material: Material }) {
  const [movs, setMovs] = useState<MovimientoMaterial[] | null>(null);
  useEffect(() => {
    let vivo = true;
    setMovs(null);
    cargarKardex(material.id)
      .then((m) => vivo && setMovs(m))
      .catch((e) => {
        if (vivo) setMovs([]);
        toast.error("No se cargó el kárdex", { description: (e as Error).message });
      });
    return () => {
      vivo = false;
    };
  }, [material.id, material.stock]);

  if (!movs) return <p className="py-8 text-center text-sm text-muted-foreground">Cargando…</p>;
  if (!movs.length) return <p className="py-8 text-center text-sm text-muted-foreground">Sin movimientos registrados.</p>;

  return (
    <div className="overflow-x-auto pt-2">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Fecha</TableHead>
            <TableHead>Movimiento</TableHead>
            <TableHead className="text-right">Cantidad</TableHead>
            <TableHead className="text-right">Existencia</TableHead>
            <TableHead className="text-right">Costo</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {movs.map((m) => {
            const t = TIPO[m.tipo] ?? { texto: m.tipo, clase: "", signo: "" };
            const signo = m.tipo === "ajuste" && m.stockAnterior != null && m.stockNuevo != null ? (m.stockNuevo >= m.stockAnterior ? "+" : "−") : t.signo;
            return (
              <TableRow key={m.id}>
                <TableCell className="whitespace-nowrap text-sm">
                  {formatFecha(m.fecha, { day: "numeric", month: "short", year: "numeric" })}
                  {m.usuario && <span className="block text-xs text-muted-foreground">{m.usuario}</span>}
                </TableCell>
                <TableCell className="text-sm">
                  <span className={`font-medium ${t.clase}`}>{t.texto}</span>
                  {m.folio && <span className="text-muted-foreground"> · {m.folio}</span>}
                  <span className="block text-xs text-muted-foreground">
                    {[m.proveedor, m.motivo].filter(Boolean).join(" · ")}
                  </span>
                </TableCell>
                <TableCell className={`text-right tabular-nums ${t.clase}`}>
                  {signo}{m.cantidad.toLocaleString("es-MX")}
                </TableCell>
                <TableCell className="text-right tabular-nums text-sm">
                  {m.stockAnterior != null && m.stockNuevo != null ? `${m.stockAnterior.toLocaleString("es-MX")} → ${m.stockNuevo.toLocaleString("es-MX")}` : "—"}
                </TableCell>
                <TableCell className="text-right tabular-nums text-sm">
                  {m.costoUnitario != null ? formatMonto(m.costoUnitario) : "—"}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      <p className="mt-2 text-xs text-muted-foreground">Últimos 100 movimientos, del más reciente al más antiguo.</p>
    </div>
  );
}
