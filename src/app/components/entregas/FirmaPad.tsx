/**
 * FirmaPad.tsx — Recuadro para firmar con el dedo (tableta/celular) o con el mouse.
 *
 * Devuelve la firma como PNG en base64 (fondo blanco, trazo negro) cada vez que se
 * termina un trazo, o null si se borra. El lienzo se dibuja al doble de resolución para
 * que la firma impresa no se vea pixeleada.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Eraser } from "lucide-react";
import { Button } from "../ui/button";

const ANCHO = 520;
const ALTO = 170;
const ESCALA = 2;

export default function FirmaPad({
  etiqueta,
  onCambio,
  id,
}: {
  /** Texto bajo la línea, p. ej. "Firma de quien entrega". */
  etiqueta: string;
  onCambio: (png: string | null) => void;
  id?: string;
}) {
  const lienzo = useRef<HTMLCanvasElement>(null);
  const dibujando = useRef(false);
  const ultimo = useRef<{ x: number; y: number } | null>(null);
  const [vacio, setVacio] = useState(true);

  const limpiar = useCallback(() => {
    const c = lienzo.current;
    if (!c) return;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, c.width, c.height);
    setVacio(true);
    onCambio(null);
  }, [onCambio]);

  useEffect(() => {
    const c = lienzo.current;
    if (!c) return;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#111111";
    ctx.lineWidth = 2.5 * ESCALA;
  }, []);

  const punto = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    const r = ev.currentTarget.getBoundingClientRect();
    return {
      x: ((ev.clientX - r.left) / r.width) * ev.currentTarget.width,
      y: ((ev.clientY - r.top) / r.height) * ev.currentTarget.height,
    };
  };

  const empezar = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    ev.preventDefault();
    ev.currentTarget.setPointerCapture(ev.pointerId);
    dibujando.current = true;
    ultimo.current = punto(ev);
    // Un toque sin mover deja un punto (p. ej. el punto de una "i").
    const ctx = ev.currentTarget.getContext("2d")!;
    ctx.beginPath();
    ctx.arc(ultimo.current.x, ultimo.current.y, 1.2 * ESCALA, 0, Math.PI * 2);
    ctx.fillStyle = "#111111";
    ctx.fill();
  };

  const mover = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dibujando.current || !ultimo.current) return;
    const p = punto(ev);
    const ctx = ev.currentTarget.getContext("2d")!;
    ctx.beginPath();
    ctx.moveTo(ultimo.current.x, ultimo.current.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    ultimo.current = p;
  };

  const terminar = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dibujando.current) return;
    dibujando.current = false;
    ultimo.current = null;
    setVacio(false);
    onCambio(ev.currentTarget.toDataURL("image/png"));
  };

  return (
    <div className="space-y-1">
      <div className="relative rounded-lg border-2 border-dashed border-border bg-white">
        <canvas
          ref={lienzo}
          id={id}
          width={ANCHO * ESCALA}
          height={ALTO * ESCALA}
          className="block h-[150px] w-full touch-none cursor-crosshair rounded-lg"
          onPointerDown={empezar}
          onPointerMove={mover}
          onPointerUp={terminar}
          onPointerCancel={terminar}
          role="img"
          aria-label={`${etiqueta}: dibuja tu firma con el dedo o el mouse`}
        />
        {vacio && (
          <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-gray-400">
            Firma aquí
          </span>
        )}
        <div className="pointer-events-none absolute inset-x-6 bottom-6 border-t border-gray-300" aria-hidden />
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">{etiqueta}</span>
        <Button type="button" variant="ghost" size="sm" onClick={limpiar} disabled={vacio}>
          <Eraser className="h-4 w-4" />
          Borrar
        </Button>
      </div>
    </div>
  );
}
