/**
 * CosteoOrdenCard.tsx — Tarjeta plegable "Costo y margen" del detalle de la orden.
 * Solo la ve el administrador primario; el cálculo se pide hasta que se abre.
 */
import { useState } from "react";
import { ChevronDown, Calculator } from "lucide-react";
import { Card, CardContent } from "../Card";
import CosteoOrdenPanel from "./CosteoOrdenPanel";

export default function CosteoOrdenCard({ ordenId }: { ordenId: string }) {
  const [abierta, setAbierta] = useState(false);
  return (
    <Card>
      <button
        type="button"
        onClick={() => setAbierta((a) => !a)}
        aria-expanded={abierta}
        className="flex w-full items-center justify-between gap-3 px-6 py-4 text-left"
      >
        <span className="flex items-center gap-2">
          <Calculator className="w-5 h-5 text-muted-foreground" />
          <span className="font-semibold">Costo y margen</span>
          <span className="text-sm text-muted-foreground">Solo administrador primario</span>
        </span>
        <ChevronDown className={`w-5 h-5 text-muted-foreground transition-transform ${abierta ? "rotate-180" : ""}`} />
      </button>
      {abierta && (
        <CardContent className="pt-0">
          <CosteoOrdenPanel ordenId={ordenId} />
        </CardContent>
      )}
    </Card>
  );
}
