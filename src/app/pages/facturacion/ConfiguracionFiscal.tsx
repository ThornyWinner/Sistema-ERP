/**
 * ConfiguracionFiscal.tsx — Datos del emisor (ruta /facturacion/configuracion).
 *
 * Las facturas se timbran en CONTPAQi (series, folios y certificados viven allá). El ERP
 * usa el RFC del emisor para comprobar que cada XML que se sube sea de la empresa
 * (sql/facturas_xml_orden.sql). Solo el administrador principal edita.
 */
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Building2, FileCode2, Loader2, Save, ShieldCheck } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../context/AuthContext";
import { Card, CardContent, CardHeader, CardTitle } from "../../components/Card";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { CP_REGEX, REGIMENES_FISCALES, RFC_REGEX, etiquetaSat } from "../../lib/sat";

interface Emisor {
  rfc: string;
  razon_social: string;
  nombre_comercial: string | null;
  regimen_fiscal: string;
  codigo_postal: string;
}

const CLASE_SELECT =
  "h-9 w-full rounded-md border border-input bg-input-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]";

export default function ConfiguracionFiscal() {
  const { user } = useAuth();
  const editable = user?.rol === "admin_primario";
  const [cargando, setCargando] = useState(true);
  const [emisor, setEmisor] = useState<Emisor | null>(null);
  const [guardando, setGuardando] = useState(false);

  const cargar = useCallback(async () => {
    setCargando(true);
    const { data, error } = await supabase
      .from("empresa_fiscal")
      .select("rfc,razon_social,nombre_comercial,regimen_fiscal,codigo_postal")
      .maybeSingle();
    setCargando(false);
    if (error) {
      toast.error(`No se pudo cargar la configuración: ${error.message}. ¿Ya se aplicó sql/facturacion.sql?`);
      return;
    }
    setEmisor(data as Emisor | null);
  }, []);

  useEffect(() => {
    cargar();
  }, [cargar]);

  const guardarEmisor = async () => {
    if (!emisor) return;
    if (!RFC_REGEX.test(emisor.rfc)) return toast.error("RFC del emisor no válido");
    if (!CP_REGEX.test(emisor.codigo_postal)) return toast.error("El código postal lleva 5 dígitos");
    if (!emisor.razon_social.trim()) return toast.error("La razón social es obligatoria");
    setGuardando(true);
    const { error } = await supabase
      .from("empresa_fiscal")
      .update({ ...emisor, razon_social: emisor.razon_social.trim().toUpperCase(), updated_at: new Date().toISOString() })
      .eq("id", true);
    setGuardando(false);
    if (error) toast.error(error.message);
    else toast.success("Datos del emisor guardados");
  };

  if (cargando) {
    return (
      <div className="p-6 flex items-center gap-3 text-muted-foreground">
        <Loader2 className="w-5 h-5 animate-spin" /> Cargando configuración…
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6">
      <div>
        <h1>Configuración de facturación</h1>
        <p className="text-muted-foreground mt-1">Datos fiscales de la empresa</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Building2 className="w-5 h-5" /> Datos del emisor
          </CardTitle>
        </CardHeader>
        <CardContent>
          {emisor ? (
            <fieldset disabled={!editable || guardando} className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label>RFC</Label>
                <Input value={emisor.rfc} onChange={(e) => setEmisor({ ...emisor, rfc: e.target.value.toUpperCase().trim() })} maxLength={13} />
              </div>
              <div className="space-y-1.5">
                <Label>Nombre comercial</Label>
                <Input value={emisor.nombre_comercial ?? ""} onChange={(e) => setEmisor({ ...emisor, nombre_comercial: e.target.value })} />
              </div>
              <div className="md:col-span-2 space-y-1.5">
                <Label>Nombre o razón social (como en la constancia de situación fiscal)</Label>
                <Input value={emisor.razon_social} onChange={(e) => setEmisor({ ...emisor, razon_social: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label>Régimen fiscal</Label>
                <select value={emisor.regimen_fiscal} onChange={(e) => setEmisor({ ...emisor, regimen_fiscal: e.target.value })} className={CLASE_SELECT}>
                  {REGIMENES_FISCALES.map((r) => (
                    <option key={r.clave} value={r.clave}>
                      {etiquetaSat(r)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label>Lugar de expedición (código postal)</Label>
                <Input
                  value={emisor.codigo_postal}
                  onChange={(e) => setEmisor({ ...emisor, codigo_postal: e.target.value.replace(/\D/g, "") })}
                  maxLength={5}
                  inputMode="numeric"
                />
              </div>
              {editable && (
                <div className="md:col-span-2 flex justify-end">
                  <Button onClick={guardarEmisor}>
                    <Save /> Guardar emisor
                  </Button>
                </div>
              )}
            </fieldset>
          ) : (
            <p className="text-muted-foreground">No hay datos del emisor.</p>
          )}
          <p className="mt-4 flex items-start gap-2 text-xs text-muted-foreground">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            Al subir un XML se comprueba que lo haya emitido este RFC, para no guardar por error facturas de otra empresa.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <FileCode2 className="w-5 h-5" /> Cómo se factura
          </CardTitle>
        </CardHeader>
        <CardContent>
          <ol className="list-decimal ml-5 space-y-1.5 text-sm">
            <li>El vendedor pide la factura desde la orden con los datos fiscales del cliente.</li>
            <li>
              En <span className="font-medium">Solicitudes de factura</span> copias esos datos y timbras la factura en
              CONTPAQi. Las series, los folios y los certificados de sello digital se manejan allá.
            </li>
            <li>
              Subes a la orden el XML y el PDF que genera CONTPAQi. La solicitud queda «Facturada», se avisa al vendedor y él
              descarga los archivos para mandárselos al cliente.
            </li>
            <li>
              Los complementos de pago y las notas de crédito se suben igual. Para actualizar cancelaciones y saldos de todo
              el historial, importa el CSV de CONTPAQi en Facturas o Complementos de pago.
            </li>
          </ol>
        </CardContent>
      </Card>
    </div>
  );
}
