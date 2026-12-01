/**
 * cfdiXml.ts — Lee el XML de un CFDI timbrado (3.3 o 4.0) en el navegador.
 *
 * El timbrado se hace en CONTPAQi; el ERP solo guarda el XML y su PDF en la orden.
 * De aquí sale lo que se registra con public.registrar_cfdi_xml (sql/facturas_xml_orden.sql):
 * datos del comprobante, receptor, conceptos, CFDI relacionados y, en los complementos
 * de pago (REP), las facturas que liquidan.
 *
 * Se lee por el nombre de los nodos sin su prefijo (cfdi:, pago10:, pago20:…), así
 * funciona con CFDI 3.3 y 4.0 y con Pagos 1.0 y 2.0.
 */

export type TipoXml = "I" | "E" | "T" | "P";

export interface ConceptoXml {
  sku: string | null;
  descripcion: string;
  clave_prod_serv: string;
  clave_unidad: string;
  unidad: string | null;
  cantidad: number;
  valor_unitario: number;
  descuento: number;
  importe: number;
  objeto_imp: string;
  tasa_iva: number;
  iva: number;
}

export interface DocumentoPagoXml {
  factura_uuid: string;
  serie: string | null;
  folio: string | null;
  parcialidad: number;
  saldo_anterior: number;
  importe_pagado: number;
  saldo_insoluto: number;
}

export interface CfdiXml {
  version: string;
  tipo: TipoXml;
  serie: string | null;
  folio: string | null;
  fecha: string;
  fecha_timbrado: string | null;
  uuid: string;
  emisor_rfc: string;
  emisor_nombre: string | null;
  regimen_emisor: string | null;
  lugar_expedicion: string | null;
  receptor_rfc: string;
  receptor_nombre: string | null;
  receptor_regimen: string | null;
  receptor_cp: string | null;
  uso_cfdi: string | null;
  metodo_pago: string | null;
  forma_pago: string | null;
  moneda: string;
  tipo_cambio: number;
  condiciones_pago: string | null;
  exportacion: string | null;
  es_global: boolean;
  global_periodicidad: string | null;
  global_meses: string | null;
  global_anio: number | null;
  subtotal: number;
  descuento: number;
  iva: number;
  total: number;
  fecha_pago: string | null;
  conceptos: ConceptoXml[];
  relacionados: { tipo_relacion: string; uuid: string }[];
  documentos: DocumentoPagoXml[];
}

export const TIPO_COMPROBANTE: Record<TipoXml, string> = {
  I: "Factura",
  E: "Nota de crédito",
  T: "Traslado",
  P: "Complemento de pago",
};

/** Nombre del nodo sin prefijo ("cfdi:Concepto" → "Concepto"). */
const local = (el: Element | null | undefined) => (el ? (el.localName || el.tagName).split(":").pop() : undefined);
const hijos = (el: Element | null | undefined, nombre: string): Element[] =>
  el ? Array.from(el.children).filter((h) => local(h) === nombre) : [];
const hijo = (el: Element | null | undefined, nombre: string): Element | null => hijos(el, nombre)[0] ?? null;
const todos = (el: Element | Document, nombre: string): Element[] =>
  Array.from(el.querySelectorAll("*")).filter((h) => local(h) === nombre);

const txt = (el: Element | null | undefined, attr: string): string | null => {
  const v = el?.getAttribute(attr);
  return v == null || v.trim() === "" ? null : v.trim();
};
const num = (el: Element | null | undefined, attr: string): number => {
  const v = Number(el?.getAttribute(attr));
  return Number.isFinite(v) ? v : 0;
};
const redondear = (n: number) => Math.round(n * 100) / 100;

/** Fechas del CFDI: hora local sin zona. Saltillo está en UTC−6 todo el año. */
const conZona = (f: string | null) => (f ? (/[zZ]|[+-]\d\d:\d\d$/.test(f) ? f : `${f}-06:00`) : null);

/** IVA trasladado (impuesto 002) de un nodo Impuestos. */
function ivaDe(impuestos: Element | null): { tasa: number; importe: number } {
  let tasa = 0;
  let importe = 0;
  for (const t of hijos(hijo(impuestos, "Traslados"), "Traslado")) {
    if (txt(t, "Impuesto") !== "002") continue;
    tasa = Math.max(tasa, num(t, "TasaOCuota"));
    importe += num(t, "Importe");
  }
  return { tasa, importe: redondear(importe) };
}

/**
 * Lee un XML de CFDI timbrado. Lanza un Error con un mensaje para el usuario si no es
 * un CFDI, no está timbrado o es de un tipo que no se maneja (nómina).
 */
export function leerCfdiXml(texto: string): CfdiXml {
  const doc = new DOMParser().parseFromString(texto.replace(/^\uFEFF/, ""), "application/xml");
  if (doc.getElementsByTagName("parsererror").length > 0) {
    throw new Error("El archivo no es un XML válido.");
  }
  const comp = doc.documentElement;
  if (!comp || local(comp) !== "Comprobante") {
    throw new Error("El XML no es un CFDI (no tiene el nodo Comprobante).");
  }
  const tipo = (txt(comp, "TipoDeComprobante") ?? "").toUpperCase();
  if (tipo === "N") throw new Error("Es un recibo de nómina: aquí solo se suben facturas, notas de crédito y complementos de pago.");
  if (!["I", "E", "T", "P"].includes(tipo)) throw new Error(`Tipo de comprobante desconocido: ${tipo || "(vacío)"}.`);

  const timbre = todos(doc, "TimbreFiscalDigital")[0];
  const uuid = txt(timbre, "UUID");
  if (!timbre || !uuid) {
    throw new Error("El XML no está timbrado (no tiene el Timbre Fiscal Digital). Súbelo después de timbrarlo en CONTPAQi.");
  }

  const emisor = hijo(comp, "Emisor");
  const receptor = hijo(comp, "Receptor");
  const global = hijo(comp, "InformacionGlobal");

  const conceptos: ConceptoXml[] = hijos(hijo(comp, "Conceptos"), "Concepto").map((c) => {
    const iva = ivaDe(hijo(c, "Impuestos"));
    return {
      sku: txt(c, "NoIdentificacion"),
      descripcion: txt(c, "Descripcion") ?? "",
      clave_prod_serv: txt(c, "ClaveProdServ") ?? "",
      clave_unidad: txt(c, "ClaveUnidad") ?? "",
      unidad: txt(c, "Unidad"),
      cantidad: num(c, "Cantidad"),
      valor_unitario: num(c, "ValorUnitario"),
      descuento: num(c, "Descuento"),
      importe: num(c, "Importe"),
      // En 3.3 no existe ObjetoImp: con IVA trasladado equivale a 02.
      objeto_imp: txt(c, "ObjetoImp") ?? (iva.importe > 0 ? "02" : "01"),
      tasa_iva: iva.tasa,
      iva: iva.importe,
    };
  });

  // IVA del comprobante: nodo Impuestos directo del Comprobante (o suma de conceptos).
  const ivaComprobante = ivaDe(hijo(comp, "Impuestos"));
  const iva = ivaComprobante.importe || redondear(conceptos.reduce((s, c) => s + c.iva, 0));

  // 4.0: varios nodos CfdiRelacionados, cada uno con su TipoRelacion; 3.3: uno solo.
  const relacionados = hijos(comp, "CfdiRelacionados").flatMap((g) =>
    hijos(g, "CfdiRelacionado")
      .map((r) => ({ tipo_relacion: txt(g, "TipoRelacion") ?? "", uuid: (txt(r, "UUID") ?? "").toLowerCase() }))
      .filter((r) => r.uuid)
  );

  // Complemento de pago: uno o varios Pago, cada uno con sus DoctoRelacionado.
  const pagos = todos(doc, "Pago").filter((p) => local(p.parentElement) === "Pagos");
  const documentos: DocumentoPagoXml[] = pagos.flatMap((p) =>
    hijos(p, "DoctoRelacionado").map((d) => ({
      factura_uuid: (txt(d, "IdDocumento") ?? "").toLowerCase(),
      serie: txt(d, "Serie"),
      folio: txt(d, "Folio"),
      parcialidad: num(d, "NumParcialidad") || 1,
      saldo_anterior: num(d, "ImpSaldoAnt"),
      importe_pagado: num(d, "ImpPagado"),
      saldo_insoluto: num(d, "ImpSaldoInsoluto"),
    }))
  );
  const totalPagos = todos(doc, "Totales").find((t) => local(t.parentElement) === "Pagos");
  const montoPagos = totalPagos ? num(totalPagos, "MontoTotalPagos") : redondear(pagos.reduce((s, p) => s + num(p, "Monto"), 0));

  return {
    version: txt(comp, "Version") ?? txt(comp, "version") ?? "",
    tipo: tipo as TipoXml,
    serie: txt(comp, "Serie"),
    folio: txt(comp, "Folio"),
    fecha: conZona(txt(comp, "Fecha")) ?? new Date().toISOString(),
    fecha_timbrado: conZona(txt(timbre, "FechaTimbrado")),
    uuid: uuid.toLowerCase(),
    emisor_rfc: (txt(emisor, "Rfc") ?? "").toUpperCase(),
    emisor_nombre: txt(emisor, "Nombre"),
    regimen_emisor: txt(emisor, "RegimenFiscal"),
    lugar_expedicion: txt(comp, "LugarExpedicion"),
    receptor_rfc: (txt(receptor, "Rfc") ?? "").toUpperCase(),
    receptor_nombre: txt(receptor, "Nombre"),
    receptor_regimen: txt(receptor, "RegimenFiscalReceptor"),
    receptor_cp: txt(receptor, "DomicilioFiscalReceptor"),
    uso_cfdi: txt(receptor, "UsoCFDI"),
    metodo_pago: txt(comp, "MetodoPago"),
    forma_pago: tipo === "P" ? txt(pagos[0], "FormaDePagoP") : txt(comp, "FormaPago"),
    moneda: (tipo === "P" ? txt(pagos[0], "MonedaP") : txt(comp, "Moneda")) ?? "MXN",
    tipo_cambio: num(comp, "TipoCambio") || 1,
    condiciones_pago: txt(comp, "CondicionesDePago"),
    exportacion: txt(comp, "Exportacion"),
    es_global: !!global,
    global_periodicidad: txt(global, "Periodicidad"),
    global_meses: txt(global, "Meses"),
    global_anio: global ? num(global, "Año") || null : null,
    subtotal: num(comp, "SubTotal"),
    descuento: num(comp, "Descuento"),
    iva: tipo === "P" ? 0 : iva,
    // En el REP el Total del comprobante es 0: se registra lo pagado.
    total: tipo === "P" ? montoPagos : num(comp, "Total"),
    fecha_pago: tipo === "P" ? conZona(txt(pagos[0], "FechaPago")) : null,
    conceptos: tipo === "P" ? [] : conceptos,
    relacionados,
    documentos,
  };
}
