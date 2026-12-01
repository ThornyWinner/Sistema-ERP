/**
 * ComplementosPago.tsx — Lista de complementos de pago (REP, CFDI tipo P), ruta
 * /facturacion/complementos. Equivale a CFDIs ▸ Complemento de Pago de CONTPAQi Vende.
 * Se timbran en CONTPAQi; al subir su XML se liga a la orden y baja el saldo de la factura.
 */
import ListaCfdis from "../../components/facturacion/ListaCfdis";

export default function ComplementosPago() {
  return <ListaCfdis tipo="P" titulo="Complementos de Pago" />;
}
