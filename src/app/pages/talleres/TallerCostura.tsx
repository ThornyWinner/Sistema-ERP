/**
 * TallerCostura.tsx — Tablero de supervisión del taller de Costura (ruta /talleres/costura).
 *
 * Muestra los productos cuyo flujo incluye "costura" agrupados por su estado en este
 * taller, con las piezas reportadas en la tableta y quién las hizo. El estado lo mueve
 * la tableta; solo el administrador primario puede Iniciar / Completar para corregir.
 * También muestra los archivos finales de Diseño marcados para Costura y la ficha técnica.
 */
import TallerKanban from "../../components/TallerKanban";
import { useErpData } from "../../context/ErpDataContext";
import { useOrdenesTaller } from "../../hooks/useOrdenesTaller";
import { useSupervisionTaller } from "../../components/SupervisionTaller";
import { useFichaTaller } from "../../components/disenos/useFichaTaller";
import type { TallerEstado } from "../../data/modelo";

export default function TallerCostura() {
  const { actualizarProgresoTaller } = useErpData();
  // Solo órdenes activas: las canceladas no aparecen en el tablero.
  const ordenes = useOrdenesTaller();
  const supervision = useSupervisionTaller("costura");
  const ficha = useFichaTaller();

  // Una tarjeta por cada producto (de cualquier orden) que pasa por Costura.
  const ordenesTaller = ordenes.flatMap((orden) =>
    orden.productos
      .filter((producto) => producto.talleres.includes("costura"))
      .map((producto) => ({
        // Id compuesto "ordenId::productoId".
        id: `${orden.id}::${producto.id}`,
        numero: `${orden.numero} - ${producto.nombre}`,
        cliente: orden.cliente,
        producto: producto.nombre,
        cantidad: producto.cantidad,
        fechaEntrega: orden.fechaEntrega,
        estado: producto.progreso.costura || "pending",
        avance: supervision.avanceDe(producto),
        detalles: ficha.boton(orden, producto, "costura"),
      }))
  );

  // Extrae el id del producto y guarda el nuevo estado de Costura.
  const handleChangeEstado = (itemId: string, nuevoEstado: TallerEstado) => {
    const [, productoId] = itemId.split("::");
    void actualizarProgresoTaller(productoId, "costura", nuevoEstado);
  };

  return (
    <>
      <TallerKanban
        titulo="Taller de Costura"
        descripcion="Ensamblaje y confección de prendas"
        ordenes={ordenesTaller}
        onChangeEstado={supervision.puedeCambiar ? handleChangeEstado : undefined}
        encabezado={supervision.aviso}
      />
      {ficha.dialogo}
    </>
  );
}
