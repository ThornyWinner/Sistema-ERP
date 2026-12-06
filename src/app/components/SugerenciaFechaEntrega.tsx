/**
 * SugerenciaFechaEntrega.tsx — Debajo de "Fecha de entrega" en la orden nueva: la fecha
 * que permite la carga actual de los talleres por los que pasan sus productos, con el
 * cálculo por taller y un botón para usarla. Avisa si la fecha elegida es más temprana.
 * Si la partida trae las puntadas de la calculadora, Bordado las usa para su tiempo.
 */
import { useState } from "react";
import { AlertTriangle, ChevronDown, Sparkles } from "lucide-react";
import type { Taller } from "../data/modelo";
import { formatFecha } from "../lib/fechas";
import { NOMBRE_TALLER, TEXTO_FUENTE, textoDias, useSugerenciaEntrega } from "../lib/cargaTalleres";

export interface ProductoParaFecha {
  tipoProduccion: "directa" | "fabricacion" | "comercializacion";
  talleres: Taller[];
  cantidad: number;
  bordadoPuntadas?: number;
}

export default function SugerenciaFechaEntrega({
  productos,
  fechaElegida,
  onUsar,
}: {
  productos: ProductoParaFecha[];
  fechaElegida: string;
  onUsar: (fecha: string) => void;
}) {
  const partidas = productos.map((p) => ({
    talleres: p.tipoProduccion === "directa" ? [] : p.talleres,
    cantidad: Number(p.cantidad) || 0,
    puntadas: p.bordadoPuntadas ?? null,
  }));
  const { sugerencia, error, cargando } = useSugerenciaEntrega(partidas, true);
  const [verCalculo, setVerCalculo] = useState(false);

  if (error) return <p className="mt-1.5 text-xs text-muted-foreground">No se pudo sugerir una fecha: {error}</p>;
  if (!sugerencia) {
    return cargando ? <p className="mt-1.5 text-xs text-muted-foreground">Calculando la carga de los talleres…</p> : null;
  }

  const antes = !!fechaElegida && fechaElegida < sugerencia.fecha;
  const sinDatos = sugerencia.talleres.filter((t) => t.sin_datos);

  return (
    <div className="mt-1.5 space-y-1.5 text-xs" aria-live="polite">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Sparkles className="w-3.5 h-3.5 text-primary" aria-hidden />
        <span>
          Sugerida por la carga de los talleres:{" "}
          <strong className="text-foreground">{formatFecha(sugerencia.fecha, { weekday: "short", day: "numeric", month: "short" })}</strong>
          <span className="text-muted-foreground"> ({sugerencia.dias_habiles} días hábiles)</span>
        </span>
        {fechaElegida !== sugerencia.fecha && (
          <button type="button" onClick={() => onUsar(sugerencia.fecha)} className="font-medium text-primary hover:underline">
            Usar esta fecha
          </button>
        )}
        <button type="button" onClick={() => setVerCalculo((v) => !v)} aria-expanded={verCalculo}
          className="inline-flex items-center gap-0.5 text-muted-foreground hover:text-foreground">
          Ver cálculo
          <ChevronDown className={`w-3 h-3 transition-transform ${verCalculo ? "rotate-180" : ""}`} />
        </button>
      </div>

      {antes && (
        <p className="flex items-start gap-1.5 text-amber-600 dark:text-amber-400">
          <AlertTriangle className="mt-px w-3.5 h-3.5 shrink-0" aria-hidden />
          La fecha elegida es antes de lo que permite la carga actual; para cumplirla habría que adelantar esta orden.
        </p>
      )}

      {verCalculo && (
        <div className="rounded-md bg-secondary/60 p-2.5 space-y-1">
          {sugerencia.talleres.map((t) => (
            <p key={t.taller} className="tabular-nums">
              <strong>{NOMBRE_TALLER[t.taller] ?? t.taller}</strong>:{" "}
              {t.sin_datos ? (
                <span className="text-amber-600 dark:text-amber-400">sin capacidad conocida, se supone 1 día</span>
              ) : (
                <>
                  {t.unidad === "horas"
                    ? `${t.nuevas} h de máquina a ${t.capacidad} h por día`
                    : `${t.nuevas} ${t.unidad} a ${t.capacidad} por día`}
                  {t.dias_cola
                    ? `, detrás de ${t.pendiente}${t.unidad === "horas" ? " h" : ""} en cola (${textoDias(t.dias_cola)})`
                    : ", sin cola"}
                  <span className="text-muted-foreground">
                    {" "}· del día {t.inicio.toLocaleString("es-MX")} al {t.fin.toLocaleString("es-MX")}
                    {t.fuente ? ` · capacidad por ${TEXTO_FUENTE[t.fuente]}` : ""}
                  </span>
                </>
              )}
            </p>
          ))}
          <p className="text-muted-foreground">
            Producción: {textoDias(sugerencia.dias_produccion)} + {sugerencia.colchon} de colchón. No cuenta domingos ni días inhábiles.
          </p>
          {sinDatos.length > 0 && (
            <p className="text-muted-foreground">
              El administrador puede fijar la capacidad de {sinDatos.map((t) => NOMBRE_TALLER[t.taller] ?? t.taller).join(", ")} en
              Producción → Carga de talleres.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
