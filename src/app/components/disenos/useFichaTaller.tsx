/**
 * useFichaTaller.tsx — Ficha técnica y logos en los tableros de Corte, Sublimación y
 * Bordado. Carga una sola vez los bocetos y logos que el taller puede ver (RLS) y da:
 *  - `boton(orden, producto)`: botón "Ficha técnica" para la tarjeta;
 *  - `logosDe(productoId)`: logos ligados al producto (p. ej. para descargar el ponchado);
 *  - `dialogo`: el diálogo, para ponerlo una vez en la página.
 */
import { useState } from "react";
import { FileText } from "lucide-react";
import FichaTecnicaDialog from "./FichaTecnicaDialog";
import { usePropuestasDiseno } from "../../lib/disenos";
import { useLogosOrden } from "../../lib/logosCliente";
import type { Orden, ProductoOrden } from "../../data/mockData";

export function useFichaTaller() {
  const { porDetalle } = usePropuestasDiseno();
  const logos = useLogosOrden();
  const [abierta, setAbierta] = useState<{ orden: Orden; producto: ProductoOrden } | null>(null);

  const logosDe = (productoId: string) => logos.porDetalle.get(productoId) ?? [];

  const boton = (orden: Orden, producto: ProductoOrden) => (
    <button
      type="button"
      onClick={() => setAbierta({ orden, producto })}
      className="w-full flex items-center justify-center gap-1 px-2 py-1.5 bg-secondary rounded text-xs font-medium hover:bg-secondary/70 transition-colors"
    >
      <FileText className="w-3 h-3" /> Ficha técnica
    </button>
  );

  const dialogo = (
    <FichaTecnicaDialog
      datos={
        abierta
          ? {
              ...abierta,
              versiones: porDetalle.get(abierta.producto.id) ?? [],
              logos: logosDe(abierta.producto.id),
              editable: false,
            }
          : null
      }
      onClose={() => setAbierta(null)}
    />
  );

  return { boton, logosDe, dialogo, logosDisponibles: logos.disponible };
}
