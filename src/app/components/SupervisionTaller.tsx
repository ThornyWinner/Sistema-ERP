/**
 * SupervisionTaller.tsx — Lo común de los tableros de Sublimación, Corte, Costura y
 * Bordado ahora que el avance se reporta en la tableta del taller (/tableta).
 *
 *  - El tablero es de supervisión: muestra las piezas hechas y quién las hizo.
 *  - Solo el administrador primario mueve tarjetas (Iniciar / Completar) para corregir;
 *    el estado normal lo mueve la tableta al sumar piezas.
 *  - Aviso arriba del tablero con acceso a la tableta de ese taller.
 */
import { Link } from "react-router";
import { Tablet } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import type { ProductoOrden } from "../data/modelo";
import { NOMBRE_TALLER_TABLETA, useAportesTaller, type TallerTableta } from "../lib/reporteProduccion";
import type { AvanceTarjeta } from "./TallerKanban";

export function useSupervisionTaller(taller: TallerTableta) {
  const { user } = useAuth();
  const { aportes, recargar } = useAportesTaller(taller);
  const esAdminPrimario = user?.rol === "admin_primario";
  const esDelTaller = !!user && !user.rol.startsWith("admin") && user.rol !== "vendedor";

  /** Avance de un producto en este taller (sin datos si aún no está instalada la tableta). */
  const avanceDe = (producto: ProductoOrden): AvanceTarjeta | undefined => {
    const hechas = producto.piezasTaller?.[taller];
    if (hechas === undefined) return undefined;
    return { hechas, total: producto.cantidad, personas: aportes.get(producto.id) };
  };

  const aviso = (
    <div className="flex flex-col gap-3 rounded-lg border border-border bg-secondary/40 p-4 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-sm text-muted-foreground">
        {esDelTaller
          ? "Tu avance se registra en la tableta del taller: toca tu nombre, escribe tu PIN y anota tus piezas."
          : esAdminPrimario
          ? "El avance lo reporta cada persona en la tableta; el estado cambia solo al sumar piezas. Usa Iniciar / Completar solo para corregir."
          : "El avance lo reporta cada persona en la tableta del taller."}
      </p>
      {(esDelTaller || esAdminPrimario) && (
        <Link
          to={esAdminPrimario ? `/tableta?taller=${taller}` : "/tableta"}
          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
        >
          <Tablet className="h-4 w-4" /> Abrir tableta de {NOMBRE_TALLER_TABLETA[taller]}
        </Link>
      )}
    </div>
  );

  return { puedeCambiar: esAdminPrimario, avanceDe, aviso, recargarAportes: recargar };
}
