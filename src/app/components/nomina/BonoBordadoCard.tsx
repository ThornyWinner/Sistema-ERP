/**
 * BonoBordadoCard.tsx — Bono de productividad de Bordado en la prenómina (lib/bonoBordado.ts).
 *
 * Muestra, para la semana de la prenómina, las piezas y puntadas que cada persona reportó
 * en la tableta de Bordado y el bono que le toca (puntadas ÷ 1,000 × tarifa). La tarifa
 * se edita aquí. «Sumar al ajuste» agrega el bono al ajuste de la persona (se ve y se
 * guarda con la semana como cualquier ajuste). No aparece si falta la migración.
 */
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Gauge, Plus } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "../Card";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { formatMonto } from "../../lib/pagos";
import { cargarBonoBordado, cargarTarifaBono, guardarTarifaBono, type BonoEmpleado } from "../../lib/bonoBordado";

export default function BonoBordadoCard({
  desde,
  hasta,
  bloqueado,
  onSumar,
}: {
  desde: string;
  hasta: string;
  /** Semana cerrada: no se puede sumar. */
  bloqueado: boolean;
  onSumar: (empleadoId: string, monto: number) => void;
}) {
  const [filas, setFilas] = useState<BonoEmpleado[] | null>(null);
  const [disponible, setDisponible] = useState(true);
  const [tarifa, setTarifa] = useState("");
  const [tarifaGuardada, setTarifaGuardada] = useState<number | null>(null);
  const [guardando, setGuardando] = useState(false);

  const cargar = useCallback(async () => {
    try {
      const [f, t] = await Promise.all([cargarBonoBordado(desde, hasta), cargarTarifaBono()]);
      if (f === null || t === null) {
        setDisponible(false);
        return;
      }
      setFilas(f);
      setTarifaGuardada(t);
      setTarifa(String(t));
    } catch (err: any) {
      toast.error("No se pudo calcular el bono de Bordado", { description: err?.message });
    }
  }, [desde, hasta]);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  if (!disponible || filas === null) return null;

  const t = Number(tarifa);
  const tarifaValida = tarifa.trim() !== "" && Number.isFinite(t) && t >= 0 && t <= 100;
  const cambioTarifa = tarifaValida && t !== tarifaGuardada;
  const sinPuntadas = filas.reduce((s, f) => s + f.piezasSinPuntadas, 0);

  const guardarTarifa = async () => {
    setGuardando(true);
    try {
      await guardarTarifaBono(t);
      toast.success("Tarifa del bono guardada");
      await cargar();
    } catch (err: any) {
      toast.error("No se pudo guardar la tarifa", { description: err?.message });
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Gauge className="w-5 h-5 text-primary" /> Bono de productividad (Bordado)
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-1">
            <Label htmlFor="bono-tarifa">Pesos por cada 1,000 puntadas</Label>
            <Input id="bono-tarifa" inputMode="decimal" className="w-32" value={tarifa} onChange={(e) => setTarifa(e.target.value)} />
          </div>
          <Button variant="outline" onClick={() => void guardarTarifa()} disabled={!cambioTarifa || guardando}>
            {guardando ? "Guardando…" : "Guardar tarifa"}
          </Button>
          {!tarifaValida && <p className="text-sm text-muted-foreground">Entre 0 y 100.</p>}
        </div>

        {filas.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nadie reportó piezas de Bordado en la tableta esta semana.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-muted-foreground border-b border-border">
                  <th className="py-2 pr-3 font-medium">Persona</th>
                  <th className="py-2 pr-3 font-medium text-right">Piezas</th>
                  <th className="py-2 pr-3 font-medium text-right">Puntadas</th>
                  <th className="py-2 pr-3 font-medium text-right">Bono</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody>
                {filas.map((f) => (
                  <tr key={f.empleadoId} className="border-b border-border last:border-0">
                    <td className="py-2 pr-3">
                      {f.empleado}
                      {f.piezasSinPuntadas > 0 && (
                        <span className="block text-xs text-status-pending-text">{f.piezasSinPuntadas} pieza(s) sin puntadas en el logo</span>
                      )}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">{f.piezas.toLocaleString("es-MX")}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{f.puntadas.toLocaleString("es-MX")}</td>
                    <td className="py-2 pr-3 text-right tabular-nums font-medium">{formatMonto(f.bono)}</td>
                    <td className="py-2 text-right">
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={bloqueado || f.bono <= 0}
                        title={bloqueado ? "La semana está cerrada" : f.bono <= 0 ? "Sin bono que sumar" : undefined}
                        onClick={() => {
                          onSumar(f.empleadoId, f.bono);
                          toast.success(`Se sumaron ${formatMonto(f.bono)} al ajuste de ${f.empleado}`);
                        }}
                      >
                        <Plus /> Sumar al ajuste
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="text-xs text-muted-foreground">
          Puntadas = piezas reportadas × puntadas de los logos de bordado del producto.
          {sinPuntadas > 0 && " Las piezas de productos cuyos logos no tienen puntadas no suman: captúralas en la biblioteca de logos."} Suma
          el bono una sola vez por semana; si te equivocas, corrige el ajuste a mano.
        </p>
      </CardContent>
    </Card>
  );
}
