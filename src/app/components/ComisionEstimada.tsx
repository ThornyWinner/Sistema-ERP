/**
 * ComisionEstimada.tsx — Cuánto gana el vendedor con lo que está capturando.
 *
 * La comisión es su % (propio del mes o el global, sql/metas_comisiones.sql) sobre lo
 * cobrado sin IVA: subtotal − descuento. Se paga conforme el cliente paga. También
 * muestra cuánto le quita el descuento, para pedir descuentos con cuidado.
 *  - ComisionEstimada: renglón junto al total.
 *  - comisionDe / textoDescuentoComision: para el aviso bajo el campo de descuento.
 */
import { Coins } from "lucide-react";
import type { Importes } from "../lib/impuestos";
import { formatMonto } from "../lib/pagos";

/** Comisión (y lo que quita el descuento) con el % dado. */
export function comisionDe(importes: Pick<Importes, "subtotal" | "descuento">, pct: number) {
  const base = Math.max(importes.subtotal - importes.descuento, 0);
  const r = (n: number) => Math.round(n * pct) / 100;
  return { base, comision: r(base), pierde: r(importes.descuento) };
}

/** "Te quita $45 de comisión" (vacío sin descuento o sin %). */
export function textoDescuentoComision(importes: Pick<Importes, "subtotal" | "descuento">, pct: number | null): string {
  if (pct === null || pct <= 0 || importes.descuento <= 0) return "";
  return `Te quita ${formatMonto(comisionDe(importes, pct).pierde)} de comisión.`;
}

export default function ComisionEstimada({
  importes,
  pct,
  cotizacion = false,
}: {
  importes: Pick<Importes, "subtotal" | "descuento">;
  pct: number | null;
  cotizacion?: boolean;
}) {
  if (pct === null || pct <= 0 || importes.subtotal <= 0) return null;
  const { comision, pierde } = comisionDe(importes, pct);
  return (
    <div className="flex items-start gap-3 rounded-lg px-4 py-3 bg-status-completed-bg text-status-completed-text" role="status">
      <Coins className="w-5 h-5 mt-0.5 shrink-0" aria-hidden />
      <div className="text-sm">
        <p>
          {cotizacion ? "Si se cierra, tu comisión sería" : "Tu comisión con esta orden"}:{" "}
          <strong className="text-base">{formatMonto(comision)}</strong>{" "}
          <span className="opacity-80">({pct} % de {formatMonto(importes.subtotal - importes.descuento)} sin IVA)</span>
        </p>
        <p className="text-xs opacity-80">
          {pierde > 0 && <>Sin el descuento serían {formatMonto(comision + pierde)}. </>}
          Se te paga conforme el cliente pague.
        </p>
      </div>
    </div>
  );
}
