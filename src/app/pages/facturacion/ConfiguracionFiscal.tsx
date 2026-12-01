/**
 * ConfiguracionFiscal.tsx — Datos del emisor (ruta /facturacion/configuracion).
 *
 * Las facturas se timbran en CONTPAQi (series, folios y certificados viven allá). El ERP
 * usa el RFC del emisor para comprobar que cada XML que se sube sea de la empresa
 * (sql/facturas_xml_orden.sql). Solo el administrador principal edita.
 *
 * También guarda las cuentas para depósito (sql/cuentas_deposito.sql): una para pagos con
 * factura y otra para pagos sin factura, y el correo que va en copia de los avisos de
 * depósito (el principal es el del vendedor de la orden). El cliente las ve en su enlace
 * de seguimiento cuando tiene saldo, junto con el botón para subir su comprobante.
 */
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Building2, FileCode2, Landmark, Loader2, Save, ShieldCheck } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../context/AuthContext";
import { Card, CardContent, CardHeader, CardTitle } from "../../components/Card";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { CP_REGEX, REGIMENES_FISCALES, RFC_REGEX, etiquetaSat } from "../../lib/sat";
import {
  USO_CUENTA,
  bancoDeClabe,
  cargarCorreoCopia,
  cargarCuentasDeposito,
  clabeValida,
  formatoClabe,
  guardarCorreoCopia,
  guardarCuentaDeposito,
  validarCuentaDeposito,
  type CuentaDepositoEditable,
} from "../../lib/comprobantes";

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
  // null = aún no se aplica sql/cuentas_deposito.sql.
  const [cuentas, setCuentas] = useState<CuentaDepositoEditable[] | null>(null);
  const [correoCopia, setCorreoCopia] = useState("");
  const [guardandoCorreo, setGuardandoCorreo] = useState(false);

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
    const lista = await cargarCuentasDeposito();
    setCuentas(lista);
    if (lista) setCorreoCopia(await cargarCorreoCopia());
  }, []);

  const guardarCopia = async () => {
    const correo = correoCopia.trim();
    if (correo && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(correo)) return toast.error("El correo no es válido");
    setGuardandoCorreo(true);
    try {
      await guardarCorreoCopia(correo);
      toast.success(correo ? "Correo de copia guardado" : "Se quitó el correo de copia");
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setGuardandoCorreo(false);
    }
  };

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

      {cuentas && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Landmark className="w-5 h-5" /> Cuentas para depósito
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
              {cuentas.map((c) => (
                <CuentaForm
                  key={c.uso}
                  inicial={c}
                  editable={editable}
                  onGuardada={(n) => setCuentas((l) => l?.map((x) => (x.uso === n.uso ? n : x)) ?? null)}
                />
              ))}
            </div>
            <fieldset disabled={!editable || guardandoCorreo} className="space-y-1.5 max-w-xl">
              <Label htmlFor="cta-copia">Copia de los avisos de depósito</Label>
              <div className="flex gap-2">
                <Input
                  id="cta-copia"
                  type="email"
                  value={correoCopia}
                  maxLength={160}
                  placeholder="correo@ejemplo.com"
                  onChange={(e) => setCorreoCopia(e.target.value)}
                />
                {editable && (
                  <Button variant="outline" onClick={guardarCopia}>
                    <Save /> Guardar
                  </Button>
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                El cliente manda su aviso de depósito al correo del vendedor de su pedido (el de su usuario), con copia a este.
              </p>
            </fieldset>
            <p className="flex items-start gap-2 text-xs text-muted-foreground">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              El cliente ve estas cuentas en su enlace de seguimiento mientras tenga saldo: solo la que corresponde si la orden
              dice con o sin factura, o las dos si no está definido. Ahí mismo sube su comprobante, y el abono se registra solo
              cuando el vendedor o tú lo confirman.
            </p>
          </CardContent>
        </Card>
      )}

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

/** Una de las dos cuentas (con factura / sin factura). */
function CuentaForm({
  inicial,
  editable,
  onGuardada,
}: {
  inicial: CuentaDepositoEditable;
  editable: boolean;
  onGuardada: (c: CuentaDepositoEditable) => void;
}) {
  const [c, setC] = useState(inicial);
  const [guardando, setGuardando] = useState(false);
  const id = (campo: string) => `cta-${c.uso}-${campo}`;
  const clabe = c.clabe.replace(/\D/g, "");

  const guardar = async () => {
    const problema = validarCuentaDeposito(c);
    if (problema) return toast.error(problema);
    setGuardando(true);
    try {
      await guardarCuentaDeposito(c);
      const n = {
        ...c,
        banco: (c.banco.trim() || bancoDeClabe(clabe) || "").toUpperCase(),
        titular: c.titular.trim().toUpperCase(),
        guardada: true,
      };
      setC(n);
      onGuardada(n);
      toast.success(`Cuenta para ${USO_CUENTA[c.uso].texto.toLowerCase()} guardada`);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setGuardando(false);
    }
  };

  return (
    <fieldset disabled={!editable || guardando} className="rounded-lg border border-border p-4 space-y-3">
      <legend className="px-1 font-medium">{USO_CUENTA[c.uso].texto}</legend>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor={id("banco")}>Banco</Label>
          <Input
            id={id("banco")}
            value={c.banco}
            maxLength={60}
            placeholder={bancoDeClabe(clabe) ?? "Inbursa, BanCoppel…"}
            onChange={(e) => setC({ ...c, banco: e.target.value })}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={id("titular")}>A nombre de</Label>
          <Input id={id("titular")} value={c.titular} maxLength={150} onChange={(e) => setC({ ...c, titular: e.target.value })} />
        </div>
        <div className="md:col-span-2 space-y-1.5">
          <Label htmlFor={id("clabe")}>CLABE interbancaria (18 dígitos)</Label>
          <Input
            id={id("clabe")}
            value={c.clabe}
            inputMode="numeric"
            maxLength={22}
            onChange={(e) => setC({ ...c, clabe: e.target.value.replace(/[^\d ]/g, "") })}
            aria-describedby={id("clabe-ayuda")}
          />
          <p id={id("clabe-ayuda")} className="text-xs text-muted-foreground">
            {clabe.length === 0
              ? "Opcional si das número de cuenta o tarjeta."
              : clabe.length === 18
                ? clabeValida(clabe)
                  ? `Así la verá el cliente: ${formatoClabe(clabe)}`
                  : "El dígito verificador no coincide: revisa la CLABE."
                : `${clabe.length} de 18 dígitos`}
          </p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={id("cuenta")}>Número de cuenta</Label>
          <Input
            id={id("cuenta")}
            value={c.numeroCuenta}
            inputMode="numeric"
            maxLength={24}
            onChange={(e) => setC({ ...c, numeroCuenta: e.target.value.replace(/[^\d ]/g, "") })}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={id("tarjeta")}>Tarjeta (para depósitos)</Label>
          <Input
            id={id("tarjeta")}
            value={c.tarjeta}
            inputMode="numeric"
            maxLength={19}
            onChange={(e) => setC({ ...c, tarjeta: e.target.value.replace(/[^\d ]/g, "") })}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={id("rfc")}>
            RFC del titular <span className="font-normal text-muted-foreground">(opcional)</span>
          </Label>
          <Input id={id("rfc")} value={c.rfc} maxLength={13} onChange={(e) => setC({ ...c, rfc: e.target.value.toUpperCase().trim() })} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={id("concepto")}>Qué poner en el concepto</Label>
          <select
            id={id("concepto")}
            value={c.concepto}
            onChange={(e) => setC({ ...c, concepto: e.target.value as "folio" | "nombre" })}
            className={CLASE_SELECT}
          >
            <option value="folio">El número de pedido</option>
            <option value="nombre">Solo el nombre del cliente</option>
          </select>
        </div>
        <div className="md:col-span-2 space-y-1.5">
          <Label htmlFor={id("nota")}>
            Indicación para el cliente <span className="font-normal text-muted-foreground">(opcional)</span>
          </Label>
          <textarea
            id={id("nota")}
            rows={2}
            maxLength={300}
            value={c.nota}
            onChange={(e) => setC({ ...c, nota: e.target.value })}
            className="w-full rounded-md border border-input bg-input-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]"
          />
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={c.activa} onChange={(e) => setC({ ...c, activa: e.target.checked })} className="w-4 h-4" />
          Mostrarla al cliente
        </label>
        {editable && (
          <Button onClick={guardar}>
            {guardando ? <Loader2 className="animate-spin" /> : <Save />} {c.guardada ? "Guardar cambios" : "Guardar cuenta"}
          </Button>
        )}
      </div>
    </fieldset>
  );
}
