/**
 * ComprobantesCard.tsx — Revisión de los comprobantes de pago que sube el cliente desde
 * su enlace de seguimiento (lib/comprobantes.ts).
 *
 *  - ComprobantesOrdenCard (default): en el detalle de la orden, si lleva factura (decide
 *    qué cuenta ve el cliente en su enlace: sql/cuentas_deposito.sql) y sus comprobantes.
 *  - ComprobantesPorRevisar: en Cobranza, los pendientes de todas las órdenes que el
 *    usuario puede ver.
 *
 * Confirmar registra el abono (con el monto, la fecha y el método que se confirmen);
 * rechazar pide un motivo, que el cliente ve en su enlace. Pueden hacerlo el vendedor de
 * la orden y el administrador primario (la BD lo vuelve a validar).
 */
import { useCallback, useEffect, useState } from "react";
import { useCambiosEnVivo } from "../../lib/enVivo";
import { Link } from "react-router";
import { toast } from "sonner";
import { Check, Eye, FileText, Image as ImageIcon, Loader2, ReceiptText, X } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "../Card";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { useAuth } from "../../context/AuthContext";
import { useErpData } from "../../context/ErpDataContext";
import { formatMonto } from "../../lib/pagos";
import { formatFecha, hoyISO } from "../../lib/fechas";
import { tiempoRelativo } from "../../lib/notificaciones";
import {
  ESTADO_COMPROBANTE,
  MOTIVOS_RECHAZO,
  USO_CUENTA,
  cargarComprobantes,
  cargarFacturaOrden,
  definirFacturaOrden,
  confirmarComprobante,
  rechazarComprobante,
  urlComprobante,
  type Comprobante,
} from "../../lib/comprobantes";

const METODOS = ["Transferencia", "Efectivo", "Cheque", "Tarjeta Débito", "Tarjeta Crédito"];
const CLASE_SELECT =
  "h-9 w-full rounded-md border border-input bg-input-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]";

/** Abre el archivo en otra pestaña (la pestaña se abre antes de pedir el enlace, para que el navegador no la bloquee). */
async function verArchivo(c: Comprobante) {
  const ventana = window.open("", "_blank");
  try {
    const url = await urlComprobante(c.archivo);
    if (ventana) ventana.location.href = url;
    else window.location.href = url;
  } catch (err) {
    ventana?.close();
    toast.error("No se pudo abrir el comprobante", { description: (err as Error).message });
  }
}

function usePuedeRevisar() {
  const { user } = useAuth();
  return (c: Comprobante) =>
    c.estado === "pendiente" &&
    (user?.rol === "admin_primario" || ((user?.rol === "vendedor" || user?.rol === "admin_secundario") && c.vendedorId === user?.id));
}

function FilaComprobante({
  c,
  mostrarOrden,
  puedeRevisar,
  onConfirmar,
  onRechazar,
}: {
  c: Comprobante;
  mostrarOrden?: boolean;
  puedeRevisar: boolean;
  onConfirmar: () => void;
  onRechazar: () => void;
}) {
  const Icono = c.tipoArchivo === "application/pdf" ? FileText : ImageIcon;
  return (
    <li className="flex flex-wrap items-center gap-3 py-3 first:pt-0 last:pb-0">
      <Icono className="w-5 h-5 text-muted-foreground shrink-0" aria-hidden />
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-medium">
          {formatMonto(c.monto)}
          {mostrarOrden && c.folio && (
            <>
              {" · "}
              <Link to={`/ordenes/${c.ordenId}`} className="text-primary hover:underline">
                {c.folio}
              </Link>
              {c.cliente && <span className="font-normal text-muted-foreground"> · {c.cliente}</span>}
            </>
          )}
        </p>
        <p className="text-xs text-muted-foreground">
          Pagó el {formatFecha(c.fechaPago)}
          {c.cuentaUso && ` · cuenta ${USO_CUENTA[c.cuentaUso].corto.toLowerCase()}`}
          {c.referencia && ` · ref. ${c.referencia}`}
          {c.nombre && ` · ${c.nombre}`} · subido {tiempoRelativo(c.createdAt)}
        </p>
        {c.estado === "rechazado" && c.motivoRechazo && (
          <p className="text-xs text-red-600 dark:text-red-400">Motivo: {c.motivoRechazo}</p>
        )}
      </div>
      <span className={`px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${ESTADO_COMPROBANTE[c.estado].clase}`}>
        {ESTADO_COMPROBANTE[c.estado].texto}
      </span>
      <div className="flex gap-1">
        <Button size="sm" variant="outline" onClick={() => void verArchivo(c)}>
          <Eye className="w-4 h-4" /> Ver
        </Button>
        {puedeRevisar && (
          <>
            <Button size="sm" onClick={onConfirmar}>
              <Check className="w-4 h-4" /> Confirmar
            </Button>
            <Button size="sm" variant="ghost" onClick={onRechazar} aria-label="Rechazar comprobante" title="Rechazar">
              <X className="w-4 h-4" />
            </Button>
          </>
        )}
      </div>
    </li>
  );
}

/** Diálogos de confirmar / rechazar compartidos por las dos tarjetas. */
function useRevision(onListo: () => void) {
  const { refresh } = useErpData();
  const [confirmando, setConfirmando] = useState<Comprobante | null>(null);
  const [rechazando, setRechazando] = useState<Comprobante | null>(null);
  const terminar = async () => {
    onListo();
    await refresh();
  };
  const dialogos = (
    <>
      <ConfirmarDialog comprobante={confirmando} onClose={() => setConfirmando(null)} onListo={terminar} />
      <RechazarDialog comprobante={rechazando} onClose={() => setRechazando(null)} onListo={onListo} />
    </>
  );
  return { setConfirmando, setRechazando, dialogos };
}

const OPCIONES_FACTURA: { valor: boolean | null; texto: string }[] = [
  { valor: true, texto: "Con factura" },
  { valor: false, texto: "Sin factura" },
  { valor: null, texto: "Sin definir" },
];

export default function ComprobantesOrdenCard({
  ordenId,
  conSaldo,
  puedeModificar,
}: {
  ordenId: string;
  /** Con saldo y no cancelada: el cliente ve las cuentas en su enlace. */
  conSaldo: boolean;
  puedeModificar: boolean;
}) {
  const [lista, setLista] = useState<Comprobante[]>([]);
  // undefined = cargando o falta aplicar sql/cuentas_deposito.sql.
  const [conFactura, setConFactura] = useState<boolean | null | undefined>(undefined);
  const [cambiando, setCambiando] = useState(false);
  const puedeRevisar = usePuedeRevisar();
  const cargar = useCallback(() => {
    cargarComprobantes(ordenId)
      .then(setLista)
      .catch(() => setLista([]));
  }, [ordenId]);
  // En vivo: lo que otros cambian se ve sin recargar (sql/sistema_en_vivo.sql).
  useCambiosEnVivo("comprobantes", [{ tabla: "comprobantes_pago" }], () => void cargar());
  useEffect(() => {
    cargar();
    cargarFacturaOrden(ordenId)
      .then(setConFactura)
      .catch(() => setConFactura(undefined));
  }, [cargar, ordenId]);
  const { setConfirmando, setRechazando, dialogos } = useRevision(cargar);

  const cambiarFactura = async (valor: boolean | null) => {
    if (valor === conFactura) return;
    setCambiando(true);
    try {
      await definirFacturaOrden(ordenId, valor);
      setConFactura(valor);
      toast.success(
        valor === null ? "El cliente verá las dos cuentas" : `El cliente verá la cuenta para pagos ${valor ? "con" : "sin"} factura`
      );
    } catch (err) {
      toast.error("No se pudo cambiar", { description: (err as Error).message });
    } finally {
      setCambiando(false);
    }
  };

  const mostrarCuenta = conSaldo && conFactura !== undefined;
  if (lista.length === 0 && !mostrarCuenta) return null;
  const pendientes = lista.filter((c) => c.estado === "pendiente").length;
  return (
    <Card className={pendientes ? "border-status-in-progress" : undefined}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ReceiptText className="w-5 h-5 text-primary" />
          Pagos del cliente por depósito
          {pendientes > 0 && (
            <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-status-in-progress-bg text-status-in-progress-text">
              {pendientes} por revisar
            </span>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {mostrarCuenta && (
          <div className="space-y-2">
            <p className="text-sm font-medium" id="factura-orden">
              ¿Lleva factura?{" "}
              <span className="font-normal text-muted-foreground">Decide qué cuenta ve el cliente en su enlace para depositar.</span>
            </p>
            <div role="radiogroup" aria-labelledby="factura-orden" className="inline-flex rounded-lg border border-border p-0.5">
              {OPCIONES_FACTURA.map((o) => (
                <button
                  key={String(o.valor)}
                  type="button"
                  role="radio"
                  aria-checked={conFactura === o.valor}
                  disabled={!puedeModificar || cambiando}
                  onClick={() => void cambiarFactura(o.valor)}
                  className={`px-3 py-1.5 rounded-md text-sm disabled:cursor-not-allowed ${
                    conFactura === o.valor ? "bg-primary text-primary-foreground" : "hover:bg-secondary disabled:hover:bg-transparent"
                  }`}
                >
                  {o.texto}
                </button>
              ))}
            </div>
            {conFactura === null && (
              <p className="text-xs text-muted-foreground">Sin definir, el cliente ve las dos cuentas y elige. Al pedir factura se marca sola.</p>
            )}
          </div>
        )}
        {lista.length > 0 && (
        <ul className="divide-y divide-border">
          {lista.map((c) => (
            <FilaComprobante
              key={c.id}
              c={c}
              puedeRevisar={puedeRevisar(c)}
              onConfirmar={() => setConfirmando(c)}
              onRechazar={() => setRechazando(c)}
            />
          ))}
        </ul>
        )}
        <p className="text-xs text-muted-foreground">
          {lista.length > 0
            ? "Los sube el cliente desde su enlace de seguimiento. Al confirmar se registra el abono; si lo rechazas, verá el motivo."
            : "Aún no hay comprobantes. El cliente los sube desde su enlace de seguimiento."}
        </p>
      </CardContent>
      {dialogos}
    </Card>
  );
}

/** Pendientes de todas las órdenes (Cobranza). No se muestra si no hay. */
export function ComprobantesPorRevisar() {
  const [lista, setLista] = useState<Comprobante[]>([]);
  const puedeRevisar = usePuedeRevisar();
  const cargar = useCallback(() => {
    cargarComprobantes()
      .then(setLista)
      .catch(() => setLista([]));
  }, []);
  // En vivo: lo que otros cambian se ve sin recargar (sql/sistema_en_vivo.sql).
  useCambiosEnVivo("comprobantes", [{ tabla: "comprobantes_pago" }], () => void cargar());
  useEffect(() => {
    cargar();
  }, [cargar]);
  const { setConfirmando, setRechazando, dialogos } = useRevision(cargar);

  if (lista.length === 0) return null;
  return (
    <Card className="border-status-in-progress">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ReceiptText className="w-5 h-5 text-primary" />
          Comprobantes por revisar ({lista.length})
        </CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="divide-y divide-border">
          {lista.map((c) => (
            <FilaComprobante
              key={c.id}
              c={c}
              mostrarOrden
              puedeRevisar={puedeRevisar(c)}
              onConfirmar={() => setConfirmando(c)}
              onRechazar={() => setRechazando(c)}
            />
          ))}
        </ul>
      </CardContent>
      {dialogos}
    </Card>
  );
}

function ConfirmarDialog({
  comprobante,
  onClose,
  onListo,
}: {
  comprobante: Comprobante | null;
  onClose: () => void;
  onListo: () => Promise<void>;
}) {
  const [monto, setMonto] = useState("");
  const [fecha, setFecha] = useState(hoyISO());
  const [metodo, setMetodo] = useState("Transferencia");
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    if (!comprobante) return;
    setMonto(String(comprobante.monto));
    setFecha(comprobante.fechaPago);
    setMetodo("Transferencia");
  }, [comprobante]);

  if (!comprobante) return null;
  const m = Math.round((parseFloat(monto) || 0) * 100) / 100;

  const guardar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (m <= 0) return toast.error("El monto debe ser mayor a cero");
    setGuardando(true);
    try {
      await confirmarComprobante(comprobante.id, m, fecha, metodo);
      toast.success("Abono registrado", { description: `${formatMonto(m)} del comprobante del cliente` });
      onClose();
      await onListo();
    } catch (err) {
      toast.error("No se pudo confirmar", { description: (err as Error).message });
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !guardando && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Confirmar pago</DialogTitle>
          <DialogDescription>
            Revisa que el depósito ya esté en la cuenta. Se registrará como abono{comprobante.folio ? ` de ${comprobante.folio}` : ""}.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={guardar} className="space-y-4">
          <Button type="button" variant="outline" className="w-full" onClick={() => void verArchivo(comprobante)}>
            <Eye className="w-4 h-4" /> Ver comprobante
          </Button>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="cc-monto">Monto recibido</Label>
              <Input id="cc-monto" type="number" inputMode="decimal" min="0.01" step="0.01" value={monto} onChange={(e) => setMonto(e.target.value)} required />
              {m !== comprobante.monto && m > 0 && (
                <p className="text-xs text-muted-foreground">El cliente indicó {formatMonto(comprobante.monto)}.</p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cc-fecha">Fecha</Label>
              <Input id="cc-fecha" type="date" max={hoyISO()} value={fecha} onChange={(e) => setFecha(e.target.value)} required />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cc-metodo">Método</Label>
            <select id="cc-metodo" value={metodo} onChange={(e) => setMetodo(e.target.value)} className={CLASE_SELECT}>
              {METODOS.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={guardando}>
              Cancelar
            </Button>
            <Button type="submit" disabled={guardando}>
              {guardando && <Loader2 className="animate-spin" />}
              Registrar abono
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RechazarDialog({
  comprobante,
  onClose,
  onListo,
}: {
  comprobante: Comprobante | null;
  onClose: () => void;
  onListo: () => void;
}) {
  const [motivo, setMotivo] = useState("");
  const [guardando, setGuardando] = useState(false);
  useEffect(() => {
    if (comprobante) setMotivo("");
  }, [comprobante]);
  if (!comprobante) return null;

  const guardar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!motivo.trim()) return toast.error("Escribe el motivo");
    setGuardando(true);
    try {
      await rechazarComprobante(comprobante.id, motivo);
      toast.success("Comprobante rechazado", { description: "El cliente verá el motivo en su enlace." });
      onClose();
      onListo();
    } catch (err) {
      toast.error("No se pudo rechazar", { description: (err as Error).message });
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !guardando && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Rechazar comprobante</DialogTitle>
          <DialogDescription>
            {formatMonto(comprobante.monto)} del {formatFecha(comprobante.fechaPago)}. El cliente verá el motivo en su enlace.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={guardar} className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {MOTIVOS_RECHAZO.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setMotivo(t)}
                className={`px-3 py-1.5 rounded-full text-xs border ${motivo === t ? "bg-primary text-primary-foreground border-transparent" : "border-border hover:bg-secondary"}`}
              >
                {t}
              </button>
            ))}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="rc-motivo">Motivo</Label>
            <textarea
              id="rc-motivo"
              rows={2}
              maxLength={300}
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              className="w-full rounded-md border border-input bg-input-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]"
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={guardando}>
              Cancelar
            </Button>
            <Button type="submit" variant="destructive" disabled={guardando}>
              {guardando && <Loader2 className="animate-spin" />}
              Rechazar
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
