/**
 * BitacoraOrdenCard.tsx — Bitácora de entregas en el detalle de la orden: quién tiene el
 * pedido ahora, cada movimiento firmado (sede, quién entrega, quién recibe, piezas, firmas)
 * y las alertas (entregó alguien que no lo tenía registrado; llegaron menos piezas).
 */
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, ArrowRightLeft, FileText, MapPin, PackageCheck, Printer, Plus, UserRound } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "../Card";
import { Button } from "../ui/button";
import {
  cargarBitacora,
  detalleTalla,
  fechaHora,
  imprimirBitacora,
  imprimirMovimiento,
  type Bitacora,
  type Movimiento,
} from "../../lib/bitacoraEntregas";
import MovimientoDialog, { type PedidoMovimiento } from "./MovimientoDialog";

export default function BitacoraOrdenCard({
  ordenId,
  /** La orden ya no admite movimientos (cancelada o entregada). */
  cerrada,
  /** Al entregar todo al cliente (para recargar la orden). */
  onOrdenEntregada,
  /** Abre el diálogo directo en «Entrega al cliente» (botón Entregar del encabezado). */
  abrirEntrega,
  onEntregaAbierta,
}: {
  ordenId: string;
  cerrada: boolean;
  onOrdenEntregada: () => void;
  abrirEntrega?: boolean;
  onEntregaAbierta?: () => void;
}) {
  const [b, setB] = useState<Bitacora | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialogo, setDialogo] = useState<{ pedido: PedidoMovimiento; tipo: "traspaso" | "entrega_cliente" } | null>(null);

  const cargar = useCallback(async () => {
    try {
      setB(await cargarBitacora(ordenId));
      setError(null);
    } catch (err: any) {
      setError(err?.message ?? "No se pudo cargar la bitácora");
    }
  }, [ordenId]);

  useEffect(() => {
    cargar();
  }, [cargar]);

  const abrir = useCallback(
    (tipo: "traspaso" | "entrega_cliente") => {
      if (!b) return;
      setDialogo({ pedido: { orden_id: b.orden_id, folio: b.folio, cliente: b.cliente, custodia: b.custodia, partidas: b.partidas }, tipo });
    },
    [b]
  );

  useEffect(() => {
    if (abrirEntrega && b) {
      abrir("entrega_cliente");
      onEntregaAbierta?.();
    }
  }, [abrirEntrega, b, abrir, onEntregaAbierta]);

  const alertas = b?.movimientos.filter((m) => m.alerta_no_lo_tenia || m.faltantes.length).length ?? 0;

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
        <CardTitle className="flex items-center gap-2">
          <FileText className="h-5 w-5 text-primary" aria-hidden />
          Bitácora de entregas
          {alertas > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-status-in-progress-bg px-2 py-0.5 text-xs font-medium text-status-in-progress-text">
              <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
              {alertas} por revisar
            </span>
          )}
        </CardTitle>
        <div className="flex flex-wrap gap-2">
          {b && b.movimientos.length > 0 && (
            <Button variant="outline" size="sm" onClick={() => imprimirBitacora(b)}>
              <Printer className="h-4 w-4" />
              PDF de la bitácora
            </Button>
          )}
          {!cerrada && b && (
            <Button size="sm" onClick={() => abrir("traspaso")}>
              <Plus className="h-4 w-4" />
              Registrar entrega o recepción
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {error && <p className="text-sm text-destructive">{error}</p>}
        {!b && !error && <p className="text-sm text-muted-foreground">Cargando bitácora…</p>}

        {b && (
          <>
            {/* Quién lo tiene ahora */}
            <div className="flex flex-wrap items-center gap-x-6 gap-y-1 rounded-lg bg-secondary px-4 py-3 text-sm">
              {b.estado === "Entregada" ? (
                <span className="flex items-center gap-2 font-medium">
                  <PackageCheck className="h-4 w-4 text-status-completed" aria-hidden />
                  Entregada al cliente
                </span>
              ) : b.custodia ? (
                <>
                  <span className="flex items-center gap-2">
                    <UserRound className="h-4 w-4 text-primary" aria-hidden />
                    Lo tiene <strong>{b.custodia.empleado}</strong>
                  </span>
                  <span className="flex items-center gap-2 text-muted-foreground">
                    <MapPin className="h-4 w-4" aria-hidden />
                    {b.custodia.sede} · desde {fechaHora(b.custodia.desde)} · {b.custodia.piezas} pieza(s)
                  </span>
                </>
              ) : (
                <span className="text-muted-foreground">
                  Nadie ha registrado que tenga este pedido. Cuando el taller lo entregue a la sede, regístrenlo aquí con las
                  firmas de los dos.
                </span>
              )}
            </div>

            {b.movimientos.length > 0 && (
              <ol className="space-y-3">
                {[...b.movimientos].reverse().map((m) => (
                  <FilaMovimiento key={m.id} m={m} onImprimir={() => imprimirMovimiento(b, m)} />
                ))}
              </ol>
            )}
          </>
        )}
      </CardContent>

      <MovimientoDialog
        pedido={dialogo?.pedido ?? null}
        tipoInicial={dialogo?.tipo}
        onClose={() => setDialogo(null)}
        onRegistrado={({ ordenEntregada }) => {
          cargar();
          if (ordenEntregada) onOrdenEntregada();
        }}
      />
    </Card>
  );
}

function FilaMovimiento({ m, onImprimir }: { m: Movimiento; onImprimir: () => void }) {
  const Icono = m.tipo === "entrega_cliente" ? PackageCheck : ArrowRightLeft;
  return (
    <li className="rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-3">
          <Icono className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden />
          <div className="min-w-0">
            <p className="text-sm">
              <strong>{m.entrega}</strong> → <strong>{m.recibe}</strong>
              {m.recibe_es_cliente && <span className="text-muted-foreground"> (cliente)</span>}
            </p>
            <p className="text-xs text-muted-foreground">
              {m.numero}. {m.sede} · {fechaHora(m.fecha)} · {m.piezas} pieza(s)
              {m.registrado_por && ` · registró ${m.registrado_por}`}
            </p>
          </div>
        </div>
        <Button variant="ghost" size="sm" onClick={onImprimir}>
          <Printer className="h-4 w-4" />
          Formato
        </Button>
      </div>

      {(m.alerta_no_lo_tenia || m.faltantes.length > 0) && (
        <ul className="mt-2 space-y-1 rounded-md bg-status-in-progress-bg p-2 text-xs text-status-in-progress-text">
          {m.alerta_no_lo_tenia && m.quien_lo_tenia && (
            <li className="flex gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden />
              Lo entregó una persona distinta de quien lo tenía registrado ({m.quien_lo_tenia}).
            </li>
          )}
          {m.faltantes.map((f, i) => (
            <li key={i} className="flex gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden />
              Se recibieron {f.ahora} de {f.antes} pieza(s) de {f.producto}
              {f.talla ? ` talla ${f.talla}` : ""} respecto al paso anterior.
            </li>
          ))}
        </ul>
      )}

      <details className="mt-2 text-sm">
        <summary className="cursor-pointer text-xs text-primary">Ver piezas y firmas</summary>
        <ul className="mt-2 space-y-0.5 text-xs">
          {m.partidas.map((p, i) => (
            <li key={i}>
              {p.cantidad} × {p.producto}
              {detalleTalla(p) && <span className="text-muted-foreground"> · {detalleTalla(p)}</span>}
            </li>
          ))}
        </ul>
        {m.notas && <p className="mt-2 text-xs"><strong>Notas:</strong> {m.notas}</p>}
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          {(
            [
              [m.firma_entrega, `Entrega: ${m.entrega}`, m.entrega_verificacion],
              [m.firma_recibe, `Recibe: ${m.recibe}`, m.recibe_verificacion],
            ] as const
          ).map(([src, texto, ver]) => (
            <figure key={texto} className="rounded-md border border-border bg-white p-2">
              <img src={src} alt={`Firma. ${texto}`} className="h-16 w-full object-contain" />
              <figcaption className="mt-1 text-center text-xs text-gray-600">
                {texto}
                {ver && <span className="block text-[11px]">Confirmó con su {ver === "pin" ? "PIN" : "sesión"}</span>}
              </figcaption>
            </figure>
          ))}
        </div>
      </details>
    </li>
  );
}
