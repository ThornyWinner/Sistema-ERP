/**
 * useOrdenesTaller.ts — Órdenes que ven los tableros de los talleres (Diseño,
 * Sublimación, Corte, Costura, Bordado): solo las activas. Las canceladas no se
 * trabajan, así que no aparecen (la tableta del taller ya las excluye en la BD:
 * private.trabajos_tableta).
 */
import { useMemo } from "react";
import { useErpData } from "../context/ErpDataContext";

export function useOrdenesTaller() {
  const { ordenes } = useErpData();
  return useMemo(() => ordenes.filter((o) => o.estadoNombre !== "Cancelada"), [ordenes]);
}
