/**
 * SelectorHilos.tsx — Ayuda para capturar colores de hilo desde el catálogo.
 *
 * Debajo de un campo de texto libre ("Madeira 1147 Rojo, Isacord 0015 Blanco"):
 *  - una lista para agregar un hilo del catálogo (con su muestra de color);
 *  - las muestras de los hilos reconocidos, marcando los agotados o con existencia baja.
 * Sin la migración (o sin hilos en el catálogo) no muestra nada.
 */
import { AlertTriangle } from "lucide-react";
import { ESTADO_HILO, buscarHilo, textoHilo, type Hilo } from "../../lib/hilos";
import { aLista } from "../../lib/logosCliente";

export function MuestraHilo({ hex, className = "h-3 w-3" }: { hex: string | null; className?: string }) {
  return (
    <span
      aria-hidden
      className={`inline-block shrink-0 rounded-full border border-border ${className}`}
      style={{ background: hex ?? "transparent" }}
    />
  );
}

interface Props {
  /** Texto actual, separado por comas o renglones. */
  valor: string;
  onChange: (valor: string) => void;
  catalogo: Hilo[];
  disabled?: boolean;
  id?: string;
}

export default function SelectorHilos({ valor, onChange, catalogo, disabled, id }: Props) {
  if (!catalogo.length) return null;
  const actuales = aLista(valor);
  const reconocidos = actuales.map((t) => ({ texto: t, hilo: buscarHilo(t, catalogo) }));
  const activos = catalogo.filter((h) => h.activo);

  const agregar = (hiloId: string) => {
    const h = catalogo.find((x) => x.id === hiloId);
    if (!h) return;
    const t = textoHilo(h);
    if (actuales.some((a) => buscarHilo(a, catalogo)?.id === h.id)) return;
    onChange([...actuales, t].join(", "));
  };

  return (
    <div className="space-y-1.5">
      {!disabled && (
        <select
          id={id}
          value=""
          onChange={(e) => agregar(e.target.value)}
          className="w-full rounded-md border border-border bg-secondary px-2 py-1.5 text-xs"
          aria-label="Agregar hilo del catálogo"
        >
          <option value="">+ Agregar hilo del catálogo…</option>
          {activos.map((h) => (
            <option key={h.id} value={h.id}>
              {textoHilo(h)}
              {h.estado === "agotado" ? " — AGOTADO" : h.estado === "bajo" ? " — existencia baja" : ""}
            </option>
          ))}
        </select>
      )}
      {reconocidos.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {reconocidos.map(({ texto, hilo }, i) => (
            <span
              key={`${texto}-${i}`}
              title={hilo ? ESTADO_HILO[hilo.estado].texto : "No está en el catálogo"}
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs ${
                hilo && (hilo.estado === "agotado" || hilo.estado === "bajo") ? ESTADO_HILO[hilo.estado].clase : "bg-secondary text-muted-foreground"
              }`}
            >
              <MuestraHilo hex={hilo?.hex ?? null} />
              {texto}
              {hilo && (hilo.estado === "agotado" || hilo.estado === "bajo") && (
                <>
                  <AlertTriangle className="w-3 h-3" />
                  <span className="font-medium">{hilo.estado === "agotado" ? "agotado" : "bajo"}</span>
                </>
              )}
              {!hilo && <span className="italic">(fuera de catálogo)</span>}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
