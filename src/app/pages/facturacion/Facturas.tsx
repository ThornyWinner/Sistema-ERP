/**
 * Facturas.tsx — Lista de facturas (CFDI de ingreso), ruta /facturacion/facturas.
 * Equivale a CFDIs ▸ Factura de CONTPAQi Vende. Se timbran en CONTPAQi; aquí se sube el XML.
 */
import ListaCfdis from "../../components/facturacion/ListaCfdis";

export default function Facturas() {
  return <ListaCfdis tipo="I" titulo="Facturas" />;
}
