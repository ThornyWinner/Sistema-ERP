/**
 * TallerSublimacion.tsx — Tablero de supervisión del taller de Sublimación
 * (ruta /talleres/sublimacion).
 *
 * Muestra los productos cuyo flujo incluye "sublimacion" agrupados por su estado en
 * este taller, con las piezas reportadas en la tableta y quién las hizo, más la ficha
 * técnica de Diseño (colores, medidas e indicaciones). El estado lo mueve la tableta;
 * solo el administrador primario puede Iniciar / Completar para corregir.
 */
import TallerKanban from "../../components/TallerKanban";
import { useErpData } from "../../context/ErpDataContext";
import { useOrdenesTaller } from "../../hooks/useOrdenesTaller";
import { useFichaTaller } from "../../components/disenos/useFichaTaller";
import { useSupervisionTaller } from "../../components/SupervisionTaller";
import type { TallerEstado } from "../../data/modelo";

export default function TallerSublimacion() {
  const { actualizarProgresoTaller } = useErpData();
  // Solo órdenes activas: las canceladas no aparecen en el tablero.
  const ordenes = useOrdenesTaller();
  // Ficha técnica de Diseño (colores, medidas e indicaciones de sublimación).
  const ficha = useFichaTaller();
  const supervision = useSupervisionTaller("sublimacion");

  // Una tarjeta por cada producto (de cualquier orden) que pasa por Sublimación.
  const ordenesTaller = ordenes.flatMap((orden) =>
    orden.productos
      .filter((producto) => producto.talleres.includes("sublimacion"))
      .map((producto) => ({
        // Id compuesto "ordenId::productoId".
        id: `${orden.id}::${producto.id}`,
        numero: `${orden.numero} - ${producto.nombre}`,
        cliente: orden.cliente,
        producto: producto.nombre,
        cantidad: producto.cantidad,
        fechaEntrega: orden.fechaEntrega,
        estado: producto.progreso.sublimacion || "pending",
        avance: supervision.avanceDe(producto),
        detalles: ficha.boton(orden, producto, "sublimacion"),
      }))
  );

  // Extrae el id del producto y guarda el nuevo estado de Sublimación.
  const handleChangeEstado = (itemId: string, nuevoEstado: TallerEstado) => {
    const [, productoId] = itemId.split("::");
    void actualizarProgresoTaller(productoId, "sublimacion", nuevoEstado);
  };

  return (
    <>
      <TallerKanban
        titulo="Taller de Sublimación"
        descripcion="Proceso de sublimación de telas y materiales"
        ordenes={ordenesTaller}
        onChangeEstado={supervision.puedeCambiar ? handleChangeEstado : undefined}
        encabezado={supervision.aviso}
      />
      {ficha.dialogo}
    </>
  );
}
