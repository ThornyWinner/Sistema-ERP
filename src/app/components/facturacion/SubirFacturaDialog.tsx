/**
 * SubirFacturaDialog.tsx — Sube a la orden el XML timbrado en CONTPAQi y su PDF.
 *
 * Lee el XML en el navegador (lib/cfdiXml.ts), muestra lo que se va a guardar y avisa si
 * algo no cuadra con la orden: RFC del receptor distinto al que pidió el vendedor, total
 * distinto al de la orden, el XML ya estaba en otra orden, o es de otra empresa (esto
 * último bloquea). Al guardar, la solicitud de factura pasa a "Facturada" y se avisa al
 * vendedor (sql/facturas_xml_orden.sql).
 *
 * Desde la orden llega `ordenId`; desde Facturación se puede buscar la orden por folio
 * (o dejarla sin orden, p. ej. una factura global).
 */
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, FileCode2, FileText, Loader2, Search, Upload, X } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { TIPO_COMPROBANTE, type CfdiXml } from "../../lib/cfdiXml";
import { cfdiPorUuid, leerArchivoXml, registrarFacturaXml, rfcEmisor } from "../../lib/facturasOrden";
import { solicitudAbiertaDeOrden } from "../../lib/solicitudesFactura";
import { formatFechaHora, formatMoneda } from "../../lib/facturacion";
import { describirSat, FORMAS_PAGO, USOS_CFDI } from "../../lib/sat";

interface OrdenDestino {
  id: string;
  folio: string;
  total: number;
  cliente: string | null;
  rfcCliente: string | null;
  rfcSolicitud: string | null;
}

async function cargarOrden(id: string): Promise<OrdenDestino | null> {
  const [{ data }, solicitud] = await Promise.all([
    supabase.from("ordenes").select("id,folio,total,clientes(razon_social,rfc)").eq("id", id).maybeSingle(),
    solicitudAbiertaDeOrden(id),
  ]);
  if (!data) return null;
  const o = data as any;
  return {
    id: o.id,
    folio: o.folio,
    total: Number(o.total),
    cliente: o.clientes?.razon_social ?? null,
    rfcCliente: o.clientes?.rfc ?? null,
    rfcSolicitud: solicitud?.rfc ?? null,
  };
}

function ElegirArchivo({
  etiqueta,
  ayuda,
  acepta,
  archivo,
  onElegir,
  icono: Icono,
  id,
}: {
  etiqueta: string;
  ayuda: string;
  acepta: string;
  archivo: File | null;
  onElegir: (f: File | null) => void;
  icono: typeof FileText;
  id: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{etiqueta}</Label>
      <div className="flex items-center gap-3 rounded-lg border border-dashed border-border p-3">
        <Icono className="w-8 h-8 shrink-0 text-muted-foreground" aria-hidden />
        <div className="min-w-0 flex-1">
          {archivo ? (
            <p className="truncate text-sm font-medium" title={archivo.name}>
              {archivo.name}
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">{ayuda}</p>
          )}
        </div>
        {archivo && (
          <Button type="button" variant="ghost" size="icon" onClick={() => onElegir(null)} aria-label={`Quitar ${etiqueta}`}>
            <X />
          </Button>
        )}
        <Button type="button" variant="outline" size="sm" onClick={() => ref.current?.click()}>
          {archivo ? "Cambiar" : "Elegir archivo"}
        </Button>
        <input
          ref={ref}
          id={id}
          type="file"
          accept={acepta}
          className="sr-only"
          onChange={(e) => {
            onElegir(e.target.files?.[0] ?? null);
            e.target.value = "";
          }}
        />
      </div>
    </div>
  );
}

export default function SubirFacturaDialog({
  open,
  ordenId,
  permitirElegirOrden,
  onClose,
  onSubida,
}: {
  open: boolean;
  /** Orden a la que se sube (desde la orden o desde una solicitud). */
  ordenId?: string | null;
  /** Desde Facturación: buscar la orden por folio (opcional). */
  permitirElegirOrden?: boolean;
  onClose: () => void;
  onSubida: () => void;
}) {
  const [xml, setXml] = useState<File | null>(null);
  const [pdf, setPdf] = useState<File | null>(null);
  const [cfdi, setCfdi] = useState<CfdiXml | null>(null);
  const [errorXml, setErrorXml] = useState<string | null>(null);
  const [previo, setPrevio] = useState<Awaited<ReturnType<typeof cfdiPorUuid>>>(null);
  const [emisor, setEmisor] = useState<string | null>(null);
  const [orden, setOrden] = useState<OrdenDestino | null>(null);
  const [busqueda, setBusqueda] = useState("");
  const [resultados, setResultados] = useState<{ id: string; folio: string; cliente: string | null }[] | null>(null);
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    if (!open) return;
    setXml(null);
    setPdf(null);
    setCfdi(null);
    setErrorXml(null);
    setPrevio(null);
    setBusqueda("");
    setResultados(null);
    setOrden(null);
    void rfcEmisor().then(setEmisor);
    if (ordenId) void cargarOrden(ordenId).then(setOrden);
  }, [open, ordenId]);

  const elegirXml = async (f: File | null) => {
    setXml(f);
    setCfdi(null);
    setErrorXml(null);
    setPrevio(null);
    if (!f) return;
    try {
      const leido = await leerArchivoXml(f);
      setCfdi(leido);
      setPrevio(await cfdiPorUuid(leido.uuid));
    } catch (err: any) {
      setErrorXml(err?.message ?? "No se pudo leer el XML");
    }
  };

  const buscarOrden = async () => {
    const q = busqueda.trim().replace(/[,()*%\\]/g, "");
    if (!q) return;
    const { data, error } = await supabase
      .from("ordenes")
      .select("id,folio,clientes(razon_social)")
      .ilike("folio", `%${q}`)
      .order("created_at", { ascending: false })
      .limit(6);
    if (error) return toast.error(error.message);
    const lista = ((data ?? []) as any[]).map((o) => ({ id: o.id, folio: o.folio, cliente: o.clientes?.razon_social ?? null }));
    setResultados(lista);
    if (lista.length === 1) {
      setOrden(await cargarOrden(lista[0].id));
      setResultados(null);
    }
  };

  // ----- avisos
  const deOtraEmpresa = !!cfdi && !!emisor && cfdi.emisor_rfc !== emisor;
  const avisos: string[] = [];
  if (cfdi && !deOtraEmpresa) {
    if (previo?.origen === "erp") avisos.push("Ese folio fiscal ya es de una factura del ERP; no se puede volver a subir.");
    if (previo?.orden_id && orden && previo.orden_id !== orden.id)
      avisos.push(`Este XML ya estaba en la orden ${previo.ordenes?.folio ?? ""}: se moverá a la orden ${orden.folio}.`);
    if (previo?.orden_id && !orden && cfdi.tipo !== "P")
      avisos.push(`Este XML ya está en la orden ${previo.ordenes?.folio ?? ""}; se actualizará ahí.`);
    if (previo && !previo.orden_id && !orden && cfdi.tipo !== "P") avisos.push("Ya estaba registrado sin orden: se actualizarán sus datos y archivos.");
    if (previo?.estado === "cancelado") avisos.push("CONTPAQi reporta este CFDI como cancelado.");
    if (orden && cfdi.tipo === "I") {
      const rfcEsperado = orden.rfcSolicitud ?? orden.rfcCliente;
      if (rfcEsperado && rfcEsperado !== cfdi.receptor_rfc)
        avisos.push(
          `El RFC del receptor (${cfdi.receptor_rfc}) no es el ${orden.rfcSolicitud ? "que pidió el vendedor" : "del cliente de la orden"} (${rfcEsperado}).`
        );
      if (Math.abs(cfdi.total - orden.total) > 0.5)
        avisos.push(`El total de la factura (${formatMoneda(cfdi.total)}) no es el de la orden (${formatMoneda(orden.total)}).`);
    }
    if (!orden && cfdi.tipo === "P" && !previo?.orden_id)
      avisos.push("Sin orden elegida: el complemento se liga a la orden de la factura que paga (si ya está subida).");
  }
  const bloqueado = !cfdi || deOtraEmpresa || previo?.origen === "erp";

  const guardar = async () => {
    if (!cfdi || !xml || bloqueado) return;
    setGuardando(true);
    try {
      const r = await registrarFacturaXml({ cfdi, xml, pdf, ordenId: orden?.id ?? null, existia: !!previo });
      toast.success(`${TIPO_COMPROBANTE[cfdi.tipo]} ${cfdi.serie ?? ""}${cfdi.folio ? `-${cfdi.folio}` : ""} guardada`, {
        description: r.orden_id
          ? cfdi.tipo === "I"
            ? "Quedó en la orden y se avisó al vendedor."
            : "Quedó en la orden."
          : "Quedó en Facturación, sin orden.",
      });
      onSubida();
    } catch (err: any) {
      toast.error("No se pudo guardar la factura", { description: err?.message });
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => !v && !guardando && onClose()}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Subir factura timbrada</DialogTitle>
          <DialogDescription>
            {orden
              ? `Orden ${orden.folio}${orden.cliente ? ` · ${orden.cliente}` : ""}`
              : "El XML y el PDF que genera CONTPAQi al timbrar."}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {permitirElegirOrden && !ordenId && (
            <div className="space-y-1.5">
              <Label htmlFor="subir-orden">Orden (opcional)</Label>
              {orden ? (
                <div className="flex items-center justify-between gap-3 rounded-lg bg-secondary px-3 py-2 text-sm">
                  <span>
                    <span className="font-medium">{orden.folio}</span>
                    {orden.cliente ? ` · ${orden.cliente}` : ""} · {formatMoneda(orden.total)}
                  </span>
                  <Button type="button" variant="ghost" size="sm" onClick={() => setOrden(null)}>
                    Quitar
                  </Button>
                </div>
              ) : (
                <>
                  <div className="flex gap-2">
                    <Input
                      id="subir-orden"
                      value={busqueda}
                      onChange={(e) => setBusqueda(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), void buscarOrden())}
                      placeholder="Folio de la orden, p. ej. 20 o ORD-2026-000020"
                    />
                    <Button type="button" variant="outline" onClick={buscarOrden} disabled={!busqueda.trim()}>
                      <Search /> Buscar
                    </Button>
                  </div>
                  {resultados && resultados.length === 0 && <p className="text-xs text-muted-foreground">No hay órdenes con ese folio.</p>}
                  {resultados && resultados.length > 1 && (
                    <ul className="rounded-lg border border-border divide-y divide-border">
                      {resultados.map((o) => (
                        <li key={o.id}>
                          <button
                            type="button"
                            className="w-full px-3 py-2 text-left text-sm hover:bg-secondary"
                            onClick={async () => {
                              setOrden(await cargarOrden(o.id));
                              setResultados(null);
                            }}
                          >
                            <span className="font-medium">{o.folio}</span>
                            {o.cliente ? ` · ${o.cliente}` : ""}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="text-xs text-muted-foreground">
                    Déjala vacía para facturas sin orden (p. ej. la factura global). Un complemento de pago toma la orden
                    de la factura que paga.
                  </p>
                </>
              )}
            </div>
          )}

          <ElegirArchivo
            id="subir-xml"
            etiqueta="XML timbrado *"
            ayuda="El archivo .xml de la factura, nota de crédito o complemento de pago"
            acepta=".xml,text/xml,application/xml"
            archivo={xml}
            onElegir={elegirXml}
            icono={FileCode2}
          />
          <ElegirArchivo
            id="subir-pdf"
            etiqueta="PDF (recomendado)"
            ayuda="La representación impresa: es lo que normalmente pide el cliente"
            acepta=".pdf,application/pdf"
            archivo={pdf}
            onElegir={setPdf}
            icono={FileText}
          />

          {errorXml && (
            <p className="flex items-start gap-2 rounded-lg bg-status-pending-bg p-3 text-sm text-status-pending-text">
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" /> {errorXml}
            </p>
          )}

          {cfdi && (
            <div className="rounded-lg border border-border p-4 space-y-3 text-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="font-semibold">
                  {TIPO_COMPROBANTE[cfdi.tipo]} {cfdi.serie ?? ""}
                  {cfdi.folio ? `-${cfdi.folio}` : ""}
                </p>
                <p className="text-lg font-semibold tabular-nums">{formatMoneda(cfdi.total, cfdi.moneda)}</p>
              </div>
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2">
                <div>
                  <dt className="text-xs text-muted-foreground">Receptor</dt>
                  <dd>
                    {cfdi.receptor_nombre ?? "—"} · <span className="font-mono">{cfdi.receptor_rfc}</span>
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">{cfdi.tipo === "P" ? "Fecha del pago" : "Fecha"}</dt>
                  <dd>{formatFechaHora(cfdi.tipo === "P" ? cfdi.fecha_pago : cfdi.fecha)}</dd>
                </div>
                {cfdi.tipo !== "P" ? (
                  <>
                    <div>
                      <dt className="text-xs text-muted-foreground">Método · forma de pago</dt>
                      <dd>
                        {cfdi.metodo_pago ?? "—"} · {describirSat(FORMAS_PAGO, cfdi.forma_pago) || "—"}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">Uso del CFDI · partidas</dt>
                      <dd>
                        {describirSat(USOS_CFDI, cfdi.uso_cfdi) || "—"} · {cfdi.conceptos.length}
                      </dd>
                    </div>
                  </>
                ) : (
                  <div className="sm:col-span-2">
                    <dt className="text-xs text-muted-foreground">Facturas que paga</dt>
                    <dd>
                      {cfdi.documentos
                        .map((d) => `${d.serie ?? ""}${d.folio ? `-${d.folio}` : d.factura_uuid.slice(0, 8)}: ${formatMoneda(d.importe_pagado)}`)
                        .join(" · ") || "—"}
                    </dd>
                  </div>
                )}
                <div className="sm:col-span-2">
                  <dt className="text-xs text-muted-foreground">Folio fiscal</dt>
                  <dd className="font-mono text-xs break-all">{cfdi.uuid.toUpperCase()}</dd>
                </div>
              </dl>
            </div>
          )}

          {deOtraEmpresa && (
            <p className="flex items-start gap-2 rounded-lg bg-status-pending-bg p-3 text-sm text-status-pending-text">
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
              Este XML lo emitió {cfdi?.emisor_nombre ?? ""} ({cfdi?.emisor_rfc}), no la empresa ({emisor}). Revisa que sea
              el archivo correcto.
            </p>
          )}
          {avisos.length > 0 && (
            <ul className="space-y-1.5 rounded-lg bg-status-in-progress-bg p-3 text-sm text-status-in-progress-text">
              {avisos.map((a) => (
                <li key={a} className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" /> {a}
                </li>
              ))}
            </ul>
          )}
          {cfdi && !pdf && !previo?.pdf_path && !bloqueado && (
            <p className="text-xs text-muted-foreground">
              Sin PDF, el vendedor solo podrá descargar el XML. Puedes agregar el PDF después desde la orden.
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={guardando}>
            Cancelar
          </Button>
          <Button onClick={guardar} disabled={bloqueado || guardando}>
            {guardando ? <Loader2 className="animate-spin" /> : <Upload />}
            {orden ? "Guardar en la orden" : "Guardar factura"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
