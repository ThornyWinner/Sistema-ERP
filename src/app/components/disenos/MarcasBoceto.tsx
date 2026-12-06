/**
 * MarcasBoceto.tsx — Imagen del boceto con puntos numerados encima.
 *
 * - Con `onAgregar` (página pública de aprobación) cada toque sobre la imagen agrega un
 *   punto donde se tocó; x/y van de 0 a 1 respecto a la imagen, así sirven igual en la
 *   copia con marca de agua y en el original (misma proporción).
 * - Sin `onAgregar` (Diseño) solo muestra los puntos que dejó el cliente.
 *
 * El contenedor se ajusta al tamaño de la imagen (w-fit) para que los porcentajes
 * caigan exactamente sobre ella.
 */
import type { MouseEvent } from "react";
import type { MarcaBoceto } from "../../lib/disenos";

interface Props {
  src: string;
  alt: string;
  marcas: MarcaBoceto[];
  onAgregar?: (x: number, y: number) => void;
  /** Índice del punto resaltado (el que se está escribiendo o se señaló en la lista). */
  activa?: number | null;
  onElegir?: (i: number) => void;
  /** Clases de la imagen (alto máximo). */
  claseImagen?: string;
}

export default function MarcasBoceto({ src, alt, marcas, onAgregar, activa = null, onElegir, claseImagen = "max-h-[70vh]" }: Props) {
  const tocar = (e: MouseEvent<HTMLImageElement>) => {
    if (!onAgregar) return;
    const r = e.currentTarget.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    const y = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
    onAgregar(Math.round(x * 10000) / 10000, Math.round(y * 10000) / 10000);
  };

  return (
    <div className="relative mx-auto w-fit max-w-full">
      <img
        src={src}
        alt={alt}
        draggable={false}
        onContextMenu={(e) => e.preventDefault()}
        onClick={tocar}
        className={`block max-w-full rounded-lg bg-white select-none ${claseImagen} ${onAgregar ? "cursor-crosshair" : ""}`}
      />
      {marcas.map((m, i) => (
        <button
          key={i}
          type="button"
          onClick={() => onElegir?.(i)}
          tabIndex={onElegir ? 0 : -1}
          aria-label={`Marca ${i + 1}${m.texto ? `: ${m.texto}` : ""}`}
          title={m.texto || `Marca ${i + 1}`}
          style={{ left: `${m.x * 100}%`, top: `${m.y * 100}%` }}
          className={`absolute flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full text-sm font-bold text-white shadow-md ring-2 ring-white transition-transform ${
            activa === i ? "scale-125 bg-red-600" : "bg-primary"
          } ${onElegir ? "" : "pointer-events-none"}`}
        >
          {i + 1}
        </button>
      ))}
    </div>
  );
}

/** Lista numerada de las marcas (solo lectura), para ponerla junto a la imagen. */
export function ListaMarcas({ marcas, activa, onElegir }: { marcas: MarcaBoceto[]; activa?: number | null; onElegir?: (i: number) => void }) {
  if (!marcas.length) return null;
  return (
    <ol className="space-y-1.5 text-sm">
      {marcas.map((m, i) => (
        <li key={i}>
          <button
            type="button"
            onClick={() => onElegir?.(i)}
            className={`flex w-full items-start gap-2 rounded-md px-1.5 py-1 text-left ${activa === i ? "bg-secondary" : "hover:bg-secondary/60"}`}
          >
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">
              {i + 1}
            </span>
            <span>{m.texto}</span>
          </button>
        </li>
      ))}
    </ol>
  );
}
