/**
 * DetalleCfdiDialog.tsx — Consulta de un CFDI timbrado en CONTPAQi: receptor, importes,
 * estado, folio fiscal, orden ligada y descarga del PDF y XML.
 *
 * Si se subió el XML (sql/facturas_xml_orden.sql) también muestra sus partidas o, en un
 * complemento de pago, las facturas que liquida. Lo importado solo del CSV de CONTPAQi no
 * trae partidas ni archivos.
 */
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { Copy, Download, Eye, FileCode2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "../../lib/supabase";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../ui/dialog";
import { FORMAS_PAGO, METODOS_PAGO, USOS_CFDI, describirSat } from "../../lib/sat";
import { ESTADO_CFDI, formatFechaHora, formatMoneda, serieFolio, type Cfdi } from "../../lib/facturacion";
import { descargarArchivoFactura, nombreArchivo, verPdfFactura } from "../../lib/facturasOrden";

const TIPO: Record<Cfdi["tipo_comprobante"], string> = {
  I: "Factura (Ingreso)",
  E: "Nota de crédito (Egreso)",
  T: "Traslado",
  P: "Complemento de pago (REP)",
};

interface Partida {
  numero: number;
  cantidad: number;
  descripcion: string;
  clave_prod_serv: string;
  valor_unitario: number;
  importe: number;
}
interface DocumentoPagado {
  factura_uuid: string | null;
  parcialidad: number;
  importe_pagado: number;
  saldo_insoluto: number;
  factura: { serie: string | null; folio: number | null } | null;
}

function Dato({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm break-words">{children || "—"}</dd>
    </div>
  );
}

export default function DetalleCfdiDialog({ cfdi, onClose }: { cfdi: Cfdi | null; onClose: () => void }) {
  const [partidas, setPartidas] = useState<Partida[]>([]);
  const [documentos, setDocumentos] = useState<DocumentoPagado[]>([]);

  useEffect(() => {
    setPartidas([]);
    setDocumentos([]);
    if (!cfdi) return;
    if (cfdi.tipo_comprobante === "P") {
      void supabase
        .from("cfdi_pago_documentos")
        .select("factura_uuid,parcialidad,importe_pagado,saldo_insoluto,factura:cfdis!cfdi_pago_documentos_factura_id_fkey(serie,folio)")
        .eq("cfdi_id", cfdi.id)
        .then(({ data }) => setDocumentos((data ?? []) as any));
    } else {
      void supabase
        .from("cfdi_conceptos")
        .select("numero,cantidad,descripcion,clave_prod_serv,valor_unitario,importe")
        .eq("cfdi_id", cfdi.id)
        .order("numero")
        .then(({ data }) => setPartidas((data ?? []) as any));
    }
  }, [cfdi]);

  const archivo = async (ext: "xml" | "pdf", ver = false) => {
    if (!cfdi) return;
    const path = ext === "xml" ? cfdi.xml_path : cfdi.pdf_path;
    if (!path) return;
    try {
      if (ver) await verPdfFactura(path);
      else await descargarArchivoFactura(path, nombreArchivo(cfdi, ext));
    } catch (err: any) {
      toast.error("No se pudo abrir el archivo", { description: err?.message });
    }
  };

  return (
    <Dialog open={!!cfdi} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
        {cfdi && (
          <>
            <DialogHeader>
              <DialogTitle>
                {TIPO[cfdi.tipo_comprobante]} {serieFolio(cfdi)}
              </DialogTitle>
              <DialogDescription>
                {cfdi.origen === "contpaqi"
                  ? cfdi.xml_path
                    ? "Timbrado en CONTPAQi; datos leídos del XML (solo consulta)."
                    : "Importado del CSV de CONTPAQi (solo consulta). Sube su XML para ver las partidas y guardar los archivos."
                  : "Borrador hecho en el ERP."}
              </DialogDescription>
            </DialogHeader>

            {(cfdi.pdf_path || cfdi.xml_path) && (
              <div className="flex flex-wrap gap-2">
                {cfdi.pdf_path && (
                  <>
                    <Button size="sm" variant="outline" onClick={() => archivo("pdf", true)}>
                      <Eye className="w-4 h-4" /> Ver PDF
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => archivo("pdf")}>
                      <Download className="w-4 h-4" /> PDF
                    </Button>
                  </>
                )}
                {cfdi.xml_path && (
                  <Button size="sm" variant="outline" onClick={() => archivo("xml")}>
                    <FileCode2 className="w-4 h-4" /> XML
                  </Button>
                )}
              </div>
            )}

            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Dato label="Receptor">
                <span className="block">{cfdi.receptor_rfc}</span>
                <span className="block text-muted-foreground">{cfdi.receptor_nombre}</span>
              </Dato>
              <Dato label="Estado">
                <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${ESTADO_CFDI[cfdi.estado].clase}`}>
                  {cfdi.estado_detalle ?? ESTADO_CFDI[cfdi.estado].label}
                </span>
              </Dato>
              <Dato label="Fecha de expedición">{formatFechaHora(cfdi.fecha)}</Dato>
              {cfdi.tipo_comprobante === "P" ? (
                <Dato label="Fecha del pago">{formatFechaHora(cfdi.fecha_pago)}</Dato>
              ) : (
                <Dato label="Método de pago">{describirSat(METODOS_PAGO, cfdi.metodo_pago)}</Dato>
              )}
              <Dato label="Forma de pago">{describirSat(FORMAS_PAGO, cfdi.forma_pago)}</Dato>
              <Dato label={cfdi.tipo_comprobante === "P" ? "Monto pagado" : "Total"}>{formatMoneda(cfdi.total, cfdi.moneda)}</Dato>
              {cfdi.tipo_comprobante === "I" && (
                <>
                  <Dato label="Saldo pendiente">{formatMoneda(cfdi.saldo, cfdi.moneda)}</Dato>
                  <Dato label="Fecha de vencimiento">
                    {cfdi.fecha_vencimiento ? new Date(`${cfdi.fecha_vencimiento}T12:00:00`).toLocaleDateString("es-MX") : ""}
                  </Dato>
                </>
              )}
              {cfdi.uso_cfdi && <Dato label="Uso del CFDI">{describirSat(USOS_CFDI, cfdi.uso_cfdi)}</Dato>}
              <Dato label="Orden">
                {cfdi.orden_id ? (
                  <Link to={`/ordenes/${cfdi.orden_id}`} className="text-primary hover:underline" onClick={onClose}>
                    {cfdi.ordenes?.folio ?? "Ver orden"}
                  </Link>
                ) : (
                  "Sin orden"
                )}
              </Dato>
              <div className="sm:col-span-2">
                <Dato label="Folio fiscal (UUID)">
                  {cfdi.uuid && (
                    <button
                      type="button"
                      className="inline-flex items-center gap-2 font-mono text-xs hover:text-primary"
                      onClick={() => {
                        navigator.clipboard?.writeText(cfdi.uuid!.toUpperCase());
                        toast.success("Folio fiscal copiado");
                      }}
                    >
                      {cfdi.uuid.toUpperCase()} <Copy className="w-3.5 h-3.5" />
                    </button>
                  )}
                </Dato>
              </div>
            </dl>

            {partidas.length > 0 && (
              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full text-sm">
                  <thead className="bg-secondary/60 text-xs text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2 text-left font-medium">Cant.</th>
                      <th className="px-3 py-2 text-left font-medium">Descripción</th>
                      <th className="px-3 py-2 text-right font-medium">P. unitario</th>
                      <th className="px-3 py-2 text-right font-medium">Importe</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {partidas.map((p) => (
                      <tr key={p.numero}>
                        <td className="px-3 py-2 tabular-nums">{Number(p.cantidad)}</td>
                        <td className="px-3 py-2">
                          {p.descripcion}
                          <span className="block text-xs text-muted-foreground">{p.clave_prod_serv}</span>
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">{formatMoneda(Number(p.valor_unitario), cfdi.moneda)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{formatMoneda(Number(p.importe), cfdi.moneda)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {documentos.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-xs text-muted-foreground">Facturas que paga</p>
                <ul className="divide-y divide-border rounded-lg border border-border text-sm">
                  {documentos.map((d, i) => (
                    <li key={i} className="flex flex-wrap justify-between gap-2 px-3 py-2">
                      <span>
                        {d.factura ? serieFolio(d.factura) : <span className="font-mono text-xs">{d.factura_uuid?.toUpperCase()}</span>}
                        <span className="text-muted-foreground"> · parcialidad {d.parcialidad}</span>
                      </span>
                      <span className="tabular-nums">
                        {formatMoneda(Number(d.importe_pagado))}
                        <span className="text-muted-foreground"> · queda {formatMoneda(Number(d.saldo_insoluto))}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
