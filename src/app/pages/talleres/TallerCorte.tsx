/**
 * TallerCorte.tsx — Tablero de supervisión del taller de Corte (ruta /talleres/corte).
 *
 * Muestra los productos cuyo flujo incluye "corte" agrupados por su estado en este
 * taller, con las piezas reportadas en la tableta y quién las hizo, más la ficha técnica
 * de Diseño (tela, tallas, indicaciones de corte). El estado lo mueve la tableta; solo
 * el administrador primario puede Iniciar / Completar para corregir.
 */
import TallerKanban from "../../components/TallerKanban";
import { useErpData } from "../../context/ErpDataContext";
import { useOrdenesTaller } from "../../hooks/useOrdenesTaller";
import { useFichaTaller } from "../../components/disenos/useFichaTaller";
import { useSupervisionTaller } from "../../components/SupervisionTaller";
import type { TallerEstado } from "../../data/modelo";

export default function TallerCorte() {
  const { actualizarProgresoTaller } = useErpData();
  // Solo órdenes activas: las canceladas no aparecen en el tablero.
  const ordenes = useOrdenesTaller();
  // Ficha técnica de Diseño (tela, tallas, indicaciones de corte).
  const ficha = useFichaTaller();
  const supervision = useSupervisionTaller("corte");

  // Una tarjeta por cada producto (de cualquier orden) que pasa por Corte.
  const ordenesTaller = ordenes.flatMap((orden) =>
    orden.productos
      .filter((producto) => producto.talleres.includes("corte"))
      .map((producto) => ({
        // Id compuesto "ordenId::productoId".
        id: `${orden.id}::${producto.id}`,
        numero: `${orden.numero} - ${producto.nombre}`,
        cliente: orden.cliente,
        producto: producto.nombre,
        cantidad: producto.cantidad,
        fechaEntrega: orden.fechaEntrega,
        estado: producto.progreso.corte || "pending",
        avance: supervision.avanceDe(producto),
        detalles: ficha.boton(orden, producto, "corte"),
      }))
  );

  // Extrae el id del producto y guarda el nuevo estado de Corte.
  const handleChangeEstado = (itemId: string, nuevoEstado: TallerEstado) => {
    const [, productoId] = itemId.split("::");
    void actualizarProgresoTaller(productoId, "corte", nuevoEstado);
  };

  return (
    <>
      <TallerKanban
        titulo="Taller de Corte"
        descripcion="Corte de piezas según patrones y especificaciones"
        ordenes={ordenesTaller}
        onChangeEstado={supervision.puedeCambiar ? handleChangeEstado : undefined}
        encabezado={supervision.aviso}
      />
      {ficha.dialogo}
    </>
  );
}
