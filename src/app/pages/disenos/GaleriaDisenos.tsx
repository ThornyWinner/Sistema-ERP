/**
 * GaleriaDisenos.tsx — Galería de trabajos aprobados (ruta /disenos/galeria).
 *
 * El vendedor busca ejemplos por giro, técnica y prenda para enseñarlos al cliente;
 * Diseño los consulta y, desde la tarjeta del producto, parte de uno anterior.
 */
import { GaleriaTrabajos } from "../../components/disenos/GaleriaTrabajos";

export default function GaleriaDisenos() {
  return (
    <div className="p-6 space-y-6">
      <div>
        <h1>Galería de diseños</h1>
        <p className="text-muted-foreground mt-1">
          Los diseños que los clientes aprobaron, para enseñar ejemplos y partir de uno anterior. Respeta el permiso de cada
          cliente: los marcados como privados no se enseñan a otros.
        </p>
      </div>
      <GaleriaTrabajos />
    </div>
  );
}
