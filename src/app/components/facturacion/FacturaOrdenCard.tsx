/**
 * FacturaOrdenCard.tsx — Facturación de la orden (en OrdenDetalle).
 *
 * El timbrado se hace en CONTPAQi; aquí:
 *  - El vendedor pide la factura con los datos fiscales del cliente (SolicitarFacturaDialog)
 *    y ve en qué va: solicitada, facturada o rechazada con el motivo.
 *  - El admin primario copia esos datos para capturarlos en CONTPAQi y, ya timbrada,
 *    sube el XML y el PDF a la orden (SubirFacturaDialog). También notas de crédito y
 *    complementos de pago.
 *  - Quien ve la orden descarga el PDF y el XML para mandárselos al cliente.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useCambiosEnVivo } from "../../lib/enVivo";
import { toast } from "sonner";
import { ClipboardCopy, Download, Eye, FileCode2, FilePlus2, MoreHorizontal, ReceiptText, Unlink, Upload, X } from "lucide-react";
import type { Orden } from "../../data/modelo";
import { useAuth } from "../../context/AuthContext";
import { describirSat, FORMAS_PAGO, REGIMENES_FISCALES, USOS_CFDI } from "../../lib/sat";
import {
  ESTADO_SOLICITUD,
  cancelarSolicitud,
  cargarSolicitudes,
  solicitudAbierta,
  type SolicitudFactura,
} from "../../lib/solicitudesFactura";
import {
  adjuntarPdf,
  descargarArchivoFactura,
  facturasDeOrden,
  nombreArchivo,
  quitarDeOrden,
  verPdfFactura,
  type FacturaDeOrden,
} from "../../lib/facturasOrden";
import { TIPO_COMPROBANTE } from "../../lib/cfdiXml";
import { ESTADO_CFDI, formatMoneda, serieFolio } from "../../lib/facturacion";
import { Card, CardContent, CardHeader, CardTitle } from "../Card";
import { Button } from "../ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../ui/dropdown-menu";
import SolicitarFacturaDialog from "./SolicitarFacturaDialog";
import SubirFacturaDialog from "./SubirFacturaDialog";
import { confirmar } from "../Confirmar";

const fechaHora = (iso?: string) =>
  iso ? new Date(iso).toLocaleString("es-MX", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
const fecha = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleDateString("es-MX", { day: "numeric", month: "short", year: "numeric" }) : "";

/** Texto con los datos fiscales, para pegarlos al capturar la factura en CONTPAQi. */
export function datosParaCopiar(s: SolicitudFactura, folioOrden?: string) {
  return [
    `RFC: ${s.rfc}`,
    `Razón social: ${s.razonSocial}`,
    `Régimen fiscal: ${describirSat(REGIMENES_FISCALES, s.regimen)}`,
    `Código postal: ${s.cp}`,
    `Uso del CFDI: ${describirSat(USOS_CFDI, s.usoCfdi)}`,
    `Método de pago: ${s.metodoPago}`,
    `Forma de pago: ${describirSat(FORMAS_PAGO, s.formaPago)}`,
    s.email ? `Correo: ${s.email}` : null,
    folioOrden ?? s.ordenFolio ? `Orden: ${folioOrden ?? s.ordenFolio}` : null,
    s.notas ? `Notas: ${s.notas}` : null,
  ]
    .filter(Boolean)
    .join("\n");
}

export async function copiarDatos(s: SolicitudFactura, folioOrden?: string) {
  try {
    await navigator.clipboard.writeText(datosParaCopiar(s, folioOrden));
    toast.success("Datos fiscales copiados", { description: "Pégalos al capturar la factura en CONTPAQi." });
  } catch {
    toast.error("No se pudo copiar al portapapeles");
  }
}

export default function FacturaOrdenCard({ orden, puedeSolicitar }: { orden: Orden; puedeSolicitar: boolean }) {
  const { user } = useAuth();
  const esPrimario = user?.rol === "admin_primario";
  const [lista, setLista] = useState<SolicitudFactura[]>([]);
  const [facturas, setFacturas] = useState<FacturaDeOrden[]>([]);
  const [disponible, setDisponible] = useState(true);
  const [solicitando, setSolicitando] = useState(false);
  const [subiendo, setSubiendo] = useState(false);
  const pdfRef = useRef<HTMLInputElement>(null);
  const [pdfPara, setPdfPara] = useState<FacturaDeOrden | null>(null);

  const cargar = useCallback(async () => {
    const [s, f] = await Promise.allSettled([cargarSolicitudes(orden.id), facturasDeOrden(orden.id)]);
    if (s.status === "fulfilled") setLista(s.value);
    if (f.status === "fulfilled") setFacturas(f.value);
    // Sin sql/solicitudes_factura.sql ni sql/facturas_xml_orden.sql la tarjeta no se muestra.
    setDisponible(s.status === "fulfilled" || f.status === "fulfilled");
  }, [orden.id]);

  // En vivo: lo que otros cambian se ve sin recargar (sql/sistema_en_vivo.sql).
  useCambiosEnVivo("factura-orden", [{ tabla: "solicitudes_factura" }, { tabla: "cfdis" }], () => void cargar());
  useEffect(() => {
    void cargar();
  }, [cargar]);

  if (!disponible) return null;

  const actual = lista[0];
  const abierta = lista.find(solicitudAbierta);
  const facturada = facturas.some((f) => f.tipo_comprobante === "I" && f.estado === "vigente");
  const emitida = lista.find((s) => s.estado === "emitida");
  const cancelada = orden.estadoNombre === "Cancelada";
  const puedePedir = puedeSolicitar && !cancelada && !abierta && !emitida && !facturada && !!orden.clienteId;
  if (!actual && facturas.length === 0 && !puedePedir && !esPrimario) return null;

  const cancelar = async (s: SolicitudFactura) => {
    if (
      !(await confirmar({
        titulo: "¿Cancelar la solicitud de factura?",
        mensaje: "Administración ya no la verá como pendiente. Puedes pedirla otra vez.",
        confirmar: "Cancelar solicitud",
        cancelar: "Conservar",
        peligro: true,
      }))
    )
      return;
    try {
      await cancelarSolicitud(s.id);
      toast.success("Solicitud cancelada");
      await cargar();
    } catch (err: any) {
      toast.error("No se pudo cancelar", { description: err?.message });
    }
  };

  const descargar = async (f: FacturaDeOrden, ext: "xml" | "pdf") => {
    const path = ext === "xml" ? f.xml_path : f.pdf_path;
    if (!path) return;
    try {
      await descargarArchivoFactura(path, nombreArchivo(f, ext));
    } catch (err: any) {
      toast.error("No se pudo descargar", { description: err?.message });
    }
  };

  const verPdf = async (f: FacturaDeOrden) => {
    if (!f.pdf_path) return;
    try {
      await verPdfFactura(f.pdf_path);
    } catch (err: any) {
      toast.error("No se pudo abrir el PDF", { description: err?.message });
    }
  };

  const subirPdf = async (archivo: File) => {
    const f = pdfPara;
    setPdfPara(null);
    if (!f?.uuid) return;
    try {
      await adjuntarPdf(f.id, f.uuid, archivo);
      toast.success("PDF agregado");
      await cargar();
    } catch (err: any) {
      toast.error("No se pudo subir el PDF", { description: err?.message });
    }
  };

  const quitar = async (f: FacturaDeOrden) => {
    if (
      !(await confirmar({
        titulo: `¿Quitar ${TIPO_COMPROBANTE[f.tipo_comprobante].toLowerCase()} ${serieFolio(f)} de esta orden?`,
        mensaje:
          "Úsalo si se subió a la orden equivocada. Sigue en Facturación con sus archivos y la puedes volver a subir a la orden correcta." +
          (f.tipo_comprobante === "I" ? " La solicitud de factura vuelve a quedar pendiente." : ""),
        confirmar: "Quitar de la orden",
        peligro: true,
      }))
    )
      return;
    try {
      await quitarDeOrden(f.id);
      toast.success("Se quitó de la orden");
      await cargar();
    } catch (err: any) {
      toast.error("No se pudo quitar", { description: err?.message });
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
        <CardTitle className="flex items-center gap-2">
          <ReceiptText className="w-5 h-5 text-primary" />
          Factura
        </CardTitle>
        <div className="flex flex-wrap gap-2">
          {esPrimario && abierta && (
            <Button size="sm" variant="outline" onClick={() => copiarDatos(abierta, orden.numero)}>
              <ClipboardCopy className="w-4 h-4" />
              Copiar datos para CONTPAQi
            </Button>
          )}
          {esPrimario && (
            <Button size="sm" variant={abierta ? "default" : "outline"} onClick={() => setSubiendo(true)}>
              <Upload className="w-4 h-4" />
              Subir factura
            </Button>
          )}
          {puedePedir && (
            <Button size="sm" variant="outline" onClick={() => setSolicitando(true)}>
              <FilePlus2 className="w-4 h-4" />
              {actual?.estado === "rechazada" ? "Volver a solicitar" : "El cliente requiere factura"}
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {/* ------------------------------------------------ archivos */}
        {facturas.length > 0 && (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {facturas.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0 space-y-0.5">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">
                      {TIPO_COMPROBANTE[f.tipo_comprobante]} {serieFolio(f)}
                    </span>
                    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${ESTADO_CFDI[f.estado].clase}`}>
                      {ESTADO_CFDI[f.estado].label}
                    </span>
                  </p>
                  <p className="text-muted-foreground">
                    {fecha(f.tipo_comprobante === "P" ? f.fecha_pago : f.fecha)} · {formatMoneda(f.total, f.moneda)}
                    {f.tipo_comprobante === "I" && f.metodo_pago ? ` · ${f.metodo_pago}` : ""}
                    {f.tipo_comprobante === "I" && f.metodo_pago === "PPD" && f.estado === "vigente"
                      ? f.saldo > 0
                        ? ` · saldo ${formatMoneda(f.saldo, f.moneda)}`
                        : " · pagada"
                      : ""}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {f.pdf_path ? (
                    <>
                      <Button size="sm" variant="outline" onClick={() => verPdf(f)}>
                        <Eye className="w-4 h-4" /> Ver PDF
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => descargar(f, "pdf")}>
                        <Download className="w-4 h-4" /> PDF
                      </Button>
                    </>
                  ) : (
                    esPrimario && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setPdfPara(f);
                          pdfRef.current?.click();
                        }}
                      >
                        <Upload className="w-4 h-4" /> Agregar PDF
                      </Button>
                    )
                  )}
                  {f.xml_path && (
                    <Button size="sm" variant="outline" onClick={() => descargar(f, "xml")}>
                      <FileCode2 className="w-4 h-4" /> XML
                    </Button>
                  )}
                  {!f.xml_path && !f.pdf_path && (
                    <span className="text-xs text-muted-foreground">Sin archivos (importada del CSV de CONTPAQi)</span>
                  )}
                  {esPrimario && f.origen === "contpaqi" && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button size="icon" variant="ghost" aria-label="Más acciones">
                          <MoreHorizontal />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        {f.pdf_path && (
                          <DropdownMenuItem
                            onSelect={() => {
                              setPdfPara(f);
                              pdfRef.current?.click();
                            }}
                          >
                            <Upload className="w-4 h-4" /> Reemplazar PDF
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuItem onSelect={() => quitar(f)}>
                          <Unlink className="w-4 h-4" /> Quitar de esta orden
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        <input
          ref={pdfRef}
          type="file"
          accept=".pdf,application/pdf"
          className="sr-only"
          aria-hidden
          tabIndex={-1}
          onChange={(e) => {
            const archivo = e.target.files?.[0];
            e.target.value = "";
            if (archivo) void subirPdf(archivo);
            else setPdfPara(null);
          }}
        />

        {/* ------------------------------------------------ solicitud */}
        {!actual && facturas.length === 0 && (
          <p className="text-muted-foreground">
            {puedePedir
              ? "Si el cliente necesita factura, solicítala aquí con sus datos fiscales; administración la timbra y la sube a esta orden."
              : esPrimario
                ? "Sin factura. Cuando la timbres en CONTPAQi, sube aquí el XML y el PDF."
                : "Sin factura."}
          </p>
        )}
        {actual && (
          <div className={`space-y-2 ${facturas.length > 0 ? "border-t border-border pt-4" : ""}`}>
            <div className="flex flex-wrap items-center gap-2">
              <span className={`rounded-full px-3 py-1 text-xs font-medium ${ESTADO_SOLICITUD[actual.estado].clase}`}>
                {ESTADO_SOLICITUD[actual.estado].texto}
              </span>
              {actual.estado === "emitida" && (actual.cfdiFolio || actual.cfdiUuid) && (
                <span className="font-medium">{actual.cfdiFolio ?? actual.cfdiUuid}</span>
              )}
              <span className="text-xs text-muted-foreground">
                Pedida {fechaHora(actual.solicitadaAt)}
                {actual.solicitadaPor ? ` por ${actual.solicitadaPor}` : ""}
              </span>
            </div>
            <p>
              {actual.razonSocial} · <span className="font-mono">{actual.rfc}</span>
            </p>
            <p className="text-muted-foreground">
              {describirSat(USOS_CFDI, actual.usoCfdi)} · {actual.metodoPago} · {describirSat(FORMAS_PAGO, actual.formaPago)}
            </p>
            {actual.notas && <p className="rounded-md bg-secondary p-3 whitespace-pre-line">{actual.notas}</p>}
            {actual.estado === "rechazada" && actual.respuesta && (
              <p className="rounded-md bg-status-pending-bg p-3 text-status-pending-text whitespace-pre-line">
                Motivo: {actual.respuesta}
              </p>
            )}
            {actual.estado === "emitida" && actual.respuesta && !actual.cfdiId && (
              <p className="text-muted-foreground">Marcada como emitida sin archivo: {actual.respuesta}</p>
            )}
            {abierta && !esPrimario && (
              <p className="text-muted-foreground">Cuando administración la timbre, aquí aparecerán el PDF y el XML.</p>
            )}
            {actual.estado === "pendiente" && puedeSolicitar && (
              <Button size="sm" variant="ghost" onClick={() => cancelar(actual)}>
                <X className="w-4 h-4" />
                Cancelar solicitud
              </Button>
            )}
          </div>
        )}
        {!orden.clienteId && puedeSolicitar && !facturada && (
          <p className="text-muted-foreground">La orden no tiene cliente del catálogo: no se puede pedir factura.</p>
        )}
      </CardContent>
      <SolicitarFacturaDialog
        orden={orden}
        open={solicitando}
        onClose={() => setSolicitando(false)}
        onSolicitada={() => {
          setSolicitando(false);
          void cargar();
        }}
      />
      <SubirFacturaDialog
        open={subiendo}
        ordenId={orden.id}
        onClose={() => setSubiendo(false)}
        onSubida={() => {
          setSubiendo(false);
          void cargar();
        }}
      />
    </Card>
  );
}
