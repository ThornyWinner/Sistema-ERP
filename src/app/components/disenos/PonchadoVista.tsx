/**
 * PonchadoVista.tsx — Dibujo del recorrido de las puntadas de un ponchado (lectorPonchado.ts).
 *
 * Un trazo por bloque de color, con el color del hilo del catálogo cuando el logo lo
 * tiene capturado (en el orden de bordado) o con una paleta de respaldo. Los saltos no se
 * dibujan. Debajo, puntadas, colores, medidas y recortes. Fondo claro fijo para que los
 * hilos oscuros se vean también en modo oscuro.
 */
import { useMemo } from "react";
import type { DatosPonchado } from "../../lib/lectorPonchado";
import { resumenPonchado } from "../../lib/lectorPonchado";

const RESPALDO = ["#1f2937", "#dc2626", "#2563eb", "#16a34a", "#d97706", "#7c3aed", "#db2777", "#0891b2", "#65a30d", "#9a3412"];

export default function PonchadoVista({
  datos,
  colores,
  className = "",
  conResumen = true,
}: {
  datos: DatosPonchado;
  /** Color (#rrggbb) de cada paso de color, en orden; null = paleta de respaldo. */
  colores?: (string | null)[];
  className?: string;
  conResumen?: boolean;
}) {
  // Caja del dibujo con 3 % de margen; en décimas de mm.
  const { caja, caminos } = useMemo(() => {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const caminos = datos.trazos.map((bloque) =>
      bloque
        .map((trazo) =>
          trazo
            .map(([x, y], i) => {
              if (x < minX) minX = x;
              if (x > maxX) maxX = x;
              if (y < minY) minY = y;
              if (y > maxY) maxY = y;
              return `${i ? "L" : "M"}${x} ${y}`;
            })
            .join("")
        )
        .join("")
    );
    const w = Math.max(maxX - minX, 1);
    const h = Math.max(maxY - minY, 1);
    const m = Math.max(w, h) * 0.03;
    return { caja: `${minX - m} ${minY - m} ${w + 2 * m} ${h + 2 * m}`, caminos };
  }, [datos]);

  const grosor = useMemo(() => {
    // Hilo de ~0.4 mm (4 décimas), pero visible en diseños grandes.
    return Math.max(4, Math.max(datos.anchoMm, datos.altoMm) * 10 * 0.004);
  }, [datos]);

  return (
    <figure className={className}>
      <svg
        viewBox={caja}
        role="img"
        aria-label={`Recorrido del bordado: ${resumenPonchado(datos)}`}
        className="w-full h-full rounded-md border border-border bg-white"
        preserveAspectRatio="xMidYMid meet"
      >
        {caminos.map((d, i) => (
          <path
            key={i}
            d={d}
            fill="none"
            stroke={colores?.[i] || RESPALDO[i % RESPALDO.length]}
            strokeWidth={grosor}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        ))}
      </svg>
      {conResumen && (
        <figcaption className="mt-1 text-xs text-muted-foreground">
          {resumenPonchado(datos)}
          {datos.recortes > 0 ? ` · ${datos.recortes} recorte${datos.recortes === 1 ? "" : "s"}` : ""}
        </figcaption>
      )}
    </figure>
  );
}
