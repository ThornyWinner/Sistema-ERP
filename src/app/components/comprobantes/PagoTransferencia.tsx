/**
 * PagoTransferencia.tsx — Sección "Pagos" del enlace de seguimiento (/pedido/:token).
 *
 * Muestra total, pagado y saldo; con saldo pendiente, las cuentas para depositar (de
 * Configuración fiscal: la de pagos con factura y la de sin factura; si la orden ya dice
 * cuál, solo esa), el correo del vendedor para avisar del depósito (con copia) y el
 * formulario para subir el comprobante (foto o PDF, 5 MB). El abono se registra cuando el vendedor o administración lo
 * confirma; mientras, el cliente lo ve "En revisión" (o "Rechazado" con el motivo).
 */
import { useRef, useState } from "react";
import { CheckCircle2, Copy, FileUp, Landmark, Loader2, Mail, Paperclip, X } from "lucide-react";
import { TarjetaPublica } from "../PaginaPublica";
import { formatMonto } from "../../lib/pagos";
import { formatFecha, hoyISO } from "../../lib/fechas";
import type { CuentaDeposito, PagoSeguimiento, Seguimiento, UsoCuenta } from "../../lib/seguimientoPublico";
import {
  ESTADO_COMPROBANTE,
  USO_CUENTA,
  enviarComprobante,
  formatoClabe,
  formatoTarjeta,
  validarArchivoComprobante,
} from "../../lib/comprobantes";

const CLASE_CAMPO =
  "w-full px-3 py-3 bg-input-background border border-border rounded-lg focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 text-base";

export default function PagoTransferencia({
  token,
  datos,
  onEnviado,
}: {
  token: string;
  datos: Seguimiento;
  onEnviado: () => void;
}) {
  const [abierto, setAbierto] = useState(false);
  const [recienEnviado, setRecienEnviado] = useState(false);
  const pago = datos.pago;
  const enRevision = datos.comprobantes.filter((c) => c.estado === "pendiente");
  const saldoPorRevisar = Math.max(datos.saldo - enRevision.reduce((s, c) => s + c.monto, 0), 0);
  const puedeSubir = !!pago?.aceptaComprobantes && enRevision.length < 3;

  return (
    <TarjetaPublica className="space-y-4">
      <h2 className="font-semibold">Pagos</h2>
      <dl className="grid grid-cols-3 gap-2 text-sm">
        <div>
          <dt className="text-xs text-muted-foreground">Total</dt>
          <dd className="font-medium">{formatMonto(datos.total)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Pagado</dt>
          <dd className="font-medium">{formatMonto(datos.pagado)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Saldo</dt>
          <dd className={`font-medium ${datos.saldo > 0 ? "" : "text-status-completed-text"}`}>
            {datos.saldo > 0 ? formatMonto(datos.saldo) : "Liquidado"}
          </dd>
        </div>
      </dl>

      {pago && pago.cuentas.length > 0 && (
        <div className="space-y-3">
          <p className="flex items-center gap-2 text-sm font-medium">
            <Landmark className="w-4 h-4" aria-hidden /> Paga por transferencia o depósito
          </p>
          {pago.cuentas.length > 1 && (
            <p className="text-sm text-muted-foreground">Usa la cuenta que corresponda a si tu pedido lleva factura o no.</p>
          )}
          {pago.cuentas.map((c) => (
            <TarjetaCuenta key={c.uso} cuenta={c} folio={datos.folio} conEtiqueta={pago.cuentas.length > 1} />
          ))}
          <AvisoCorreo pago={pago} folio={datos.folio} />
        </div>
      )}

      {datos.comprobantes.length > 0 && (
        <div>
          <h3 className="text-sm font-medium mb-2">Comprobantes que enviaste</h3>
          <ul className="space-y-2">
            {datos.comprobantes.map((c, i) => (
              <li key={i} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 text-sm">
                <span>
                  {formatMonto(c.monto)} · pagado el {formatFecha(c.fechaPago)}
                  {c.estado === "rechazado" && c.motivo && (
                    <span className="block text-xs text-red-600 dark:text-red-400">Motivo: {c.motivo}</span>
                  )}
                  {c.estado === "pendiente" && (
                    <span className="block text-xs text-muted-foreground">Lo revisamos y lo sumamos a tus pagos.</span>
                  )}
                </span>
                <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${ESTADO_COMPROBANTE[c.estado].clase}`}>
                  {ESTADO_COMPROBANTE[c.estado].texto}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {recienEnviado && (
        <p role="status" className="flex items-start gap-2 rounded-lg bg-status-completed-bg text-status-completed-text p-3 text-sm">
          <CheckCircle2 className="w-5 h-5 shrink-0" aria-hidden />
          Recibimos tu comprobante. Lo revisamos y en cuanto lo confirmemos se sumará a tus pagos.
        </p>
      )}

      {pago?.aceptaComprobantes &&
        (!puedeSubir ? (
          <p className="text-sm text-muted-foreground">Tienes 3 comprobantes en revisión; en cuanto los confirmemos podrás subir otro.</p>
        ) : abierto ? (
          <FormularioComprobante
            token={token}
            cuentas={pago.cuentas}
            saldo={datos.saldo}
            montoSugerido={saldoPorRevisar || datos.saldo}
            onCancelar={() => setAbierto(false)}
            onEnviado={() => {
              setAbierto(false);
              setRecienEnviado(true);
              onEnviado();
            }}
          />
        ) : (
          <button
            type="button"
            onClick={() => {
              setRecienEnviado(false);
              setAbierto(true);
            }}
            className="w-full py-3 rounded-lg border border-primary text-primary font-medium flex items-center justify-center gap-2 hover:bg-primary/5"
          >
            <FileUp className="w-4 h-4" aria-hidden /> Ya pagué: subir comprobante
          </button>
        ))}
    </TarjetaPublica>
  );
}

function TarjetaCuenta({ cuenta: c, folio, conEtiqueta }: { cuenta: CuentaDeposito; folio: string; conEtiqueta: boolean }) {
  return (
    <div className="rounded-lg bg-secondary p-3 sm:p-4 space-y-2">
      {conEtiqueta && (
        <p className="text-sm font-semibold">
          {USO_CUENTA[c.uso].texto} <span className="font-normal text-muted-foreground">· {c.banco}</span>
        </p>
      )}
      <dl className="space-y-2 text-sm">
        {!conEtiqueta && <Dato etiqueta="Banco" valor={c.banco} />}
        <Dato etiqueta="A nombre de" valor={c.titular} />
        {c.rfc && <Dato etiqueta="RFC" valor={c.rfc} />}
        {c.clabe && <Dato etiqueta="CLABE (transferencia)" valor={formatoClabe(c.clabe)} copiar={c.clabe} grande />}
        {c.cuenta && <Dato etiqueta="Número de cuenta" valor={c.cuenta} copiar={c.cuenta} />}
        {c.tarjeta && <Dato etiqueta="Tarjeta (depósito en ventanilla o tienda)" valor={formatoTarjeta(c.tarjeta)} copiar={c.tarjeta} />}
        {c.concepto === "folio" && <Dato etiqueta="Concepto" valor={folio} copiar={folio} />}
      </dl>
      {c.concepto === "folio" && !c.nota && (
        <p className="text-xs text-muted-foreground">Pon el número de pedido en el concepto para ubicar tu pago más rápido.</p>
      )}
      {c.nota && <p className="text-xs font-medium text-status-pending-text bg-status-pending-bg rounded-md px-2 py-1.5">{c.nota}</p>}
    </div>
  );
}

/** Correo del vendedor (con copia) para avisar del depósito, además de subir el comprobante aquí. */
function AvisoCorreo({ pago, folio }: { pago: PagoSeguimiento; folio: string }) {
  if (!pago.correo && !pago.correoCopia) return null;
  const para = pago.correo ?? pago.correoCopia!;
  const copia = pago.correo ? pago.correoCopia : undefined;
  const asunto = encodeURIComponent(`Depósito del pedido ${folio}`);
  const href = `mailto:${para}?subject=${asunto}${copia ? `&cc=${encodeURIComponent(copia)}` : ""}`;
  return (
    <div className="rounded-lg border border-border p-3 text-sm space-y-2">
      <p>
        Sube tu comprobante aquí abajo o mándalo por correo a <span className="font-medium break-all">{para}</span>
        {copia && (
          <>
            {" "}con copia a <span className="font-medium break-all">{copia}</span>
          </>
        )}
        .
      </p>
      <a href={href} className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-border bg-card text-sm font-medium hover:bg-background">
        <Mail className="w-4 h-4" aria-hidden /> Escribir correo
      </a>
    </div>
  );
}

function Dato({ etiqueta, valor, copiar, grande }: { etiqueta: string; valor: string; copiar?: string; grande?: boolean }) {
  const [copiado, setCopiado] = useState(false);
  return (
    <div className="flex items-center justify-between gap-2">
      <div className="min-w-0">
        <dt className="text-xs text-muted-foreground">{etiqueta}</dt>
        <dd className={`${grande ? "text-base sm:text-lg font-semibold tracking-wide tabular-nums" : ""} break-words`}>{valor}</dd>
      </div>
      {copiar && (
        <button
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(copiar);
              setCopiado(true);
              setTimeout(() => setCopiado(false), 2000);
            } catch {
              /* sin portapapeles: el dato está a la vista */
            }
          }}
          className="shrink-0 inline-flex items-center gap-1 px-3 py-2 rounded-lg text-xs font-medium bg-card border border-border hover:bg-background"
          aria-label={`Copiar ${etiqueta}`}
        >
          {copiado ? <CheckCircle2 className="w-4 h-4 text-status-completed" aria-hidden /> : <Copy className="w-4 h-4" aria-hidden />}
          {copiado ? "Copiado" : "Copiar"}
        </button>
      )}
    </div>
  );
}

function FormularioComprobante({
  token,
  cuentas,
  saldo,
  montoSugerido,
  onCancelar,
  onEnviado,
}: {
  token: string;
  cuentas: CuentaDeposito[];
  saldo: number;
  montoSugerido: number;
  onCancelar: () => void;
  onEnviado: () => void;
}) {
  const inputArchivo = useRef<HTMLInputElement>(null);
  const [archivo, setArchivo] = useState<File | null>(null);
  const [monto, setMonto] = useState(String(montoSugerido));
  const [fecha, setFecha] = useState(hoyISO());
  const [referencia, setReferencia] = useState("");
  const [nombre, setNombre] = useState("");
  // Con una sola cuenta no se pregunta; con dos, el cliente dice a cuál depositó.
  const [cuenta, setCuenta] = useState<UsoCuenta | null>(cuentas.length === 1 ? cuentas[0].uso : null);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const elegir = (f: File | undefined) => {
    setError(null);
    if (!f) return;
    const problema = validarArchivoComprobante(f);
    if (problema) {
      setError(problema);
      setArchivo(null);
      if (inputArchivo.current) inputArchivo.current.value = "";
      return;
    }
    setArchivo(f);
  };

  const enviar = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const m = Math.round((parseFloat(monto) || 0) * 100) / 100;
    if (!archivo) return setError("Adjunta la foto o el PDF del comprobante.");
    if (m <= 0) return setError("Escribe el monto que pagaste.");
    if (m > saldo) return setError(`El monto no puede ser mayor que tu saldo (${formatMonto(saldo)}).`);
    if (!fecha || fecha > hoyISO()) return setError("Revisa la fecha del pago.");
    if (cuentas.length > 1 && !cuenta) return setError("Elige a qué cuenta depositaste.");
    setEnviando(true);
    try {
      await enviarComprobante(token, { archivo, monto: m, fecha, referencia, nombre, comentario: "", cuenta });
      onEnviado();
    } catch (err) {
      setError((err as Error).message || "No se pudo enviar. Inténtalo de nuevo.");
    } finally {
      setEnviando(false);
    }
  };

  return (
    <form onSubmit={enviar} className="space-y-4 border-t border-border pt-4">
      <div>
        <h3 className="font-medium">Sube tu comprobante</h3>
        <p className="text-sm text-muted-foreground">Una foto o captura de la transferencia, o el PDF del banco (máximo 5 MB).</p>
      </div>

      <div>
        <input
          ref={inputArchivo}
          id="cp-archivo"
          type="file"
          accept="image/jpeg,image/png,image/webp,application/pdf"
          className="sr-only"
          onChange={(e) => elegir(e.target.files?.[0])}
        />
        {archivo ? (
          <div className="flex items-center gap-2 rounded-lg border border-border px-3 py-3 text-sm">
            <Paperclip className="w-4 h-4 shrink-0" aria-hidden />
            <span className="flex-1 min-w-0 truncate">{archivo.name}</span>
            <button
              type="button"
              onClick={() => {
                setArchivo(null);
                if (inputArchivo.current) inputArchivo.current.value = "";
              }}
              className="p-1 rounded hover:bg-secondary"
              aria-label="Quitar archivo"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <label
            htmlFor="cp-archivo"
            className="flex flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-border px-3 py-6 text-sm cursor-pointer hover:bg-secondary"
          >
            <FileUp className="w-6 h-6 text-muted-foreground" aria-hidden />
            <span className="font-medium">Elegir foto o PDF</span>
          </label>
        )}
      </div>

      {cuentas.length > 1 && (
        <fieldset>
          <legend className="text-sm font-medium mb-1.5">¿A qué cuenta depositaste?</legend>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {cuentas.map((c) => (
              <label
                key={c.uso}
                className={`flex items-center gap-2 rounded-lg border px-3 py-3 text-sm cursor-pointer ${
                  cuenta === c.uso ? "border-primary bg-primary/5" : "border-border"
                }`}
              >
                <input type="radio" name="cp-cuenta" checked={cuenta === c.uso} onChange={() => setCuenta(c.uso)} className="w-4 h-4" />
                <span>
                  <span className="font-medium">{c.banco}</span>
                  <span className="block text-xs text-muted-foreground">{USO_CUENTA[c.uso].texto}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <label htmlFor="cp-monto" className="text-sm font-medium">
            Monto pagado
          </label>
          <input
            id="cp-monto"
            type="number"
            inputMode="decimal"
            min="0.01"
            step="0.01"
            max={saldo}
            required
            value={monto}
            onChange={(e) => setMonto(e.target.value)}
            className={CLASE_CAMPO}
          />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="cp-fecha" className="text-sm font-medium">
            Fecha del pago
          </label>
          <input
            id="cp-fecha"
            type="date"
            required
            max={hoyISO()}
            value={fecha}
            onChange={(e) => setFecha(e.target.value)}
            className={CLASE_CAMPO}
          />
        </div>
      </div>
      <div className="space-y-1.5">
        <label htmlFor="cp-ref" className="text-sm font-medium">
          Clave de rastreo o folio <span className="font-normal text-muted-foreground">(opcional)</span>
        </label>
        <input id="cp-ref" value={referencia} maxLength={100} onChange={(e) => setReferencia(e.target.value)} className={CLASE_CAMPO} />
      </div>
      <div className="space-y-1.5">
        <label htmlFor="cp-nombre" className="text-sm font-medium">
          Tu nombre <span className="font-normal text-muted-foreground">(opcional)</span>
        </label>
        <input
          id="cp-nombre"
          value={nombre}
          maxLength={120}
          autoComplete="name"
          onChange={(e) => setNombre(e.target.value)}
          className={CLASE_CAMPO}
        />
      </div>

      {error && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
      <div className="flex flex-col-reverse sm:flex-row gap-2">
        <button type="button" onClick={onCancelar} disabled={enviando} className="sm:flex-1 py-3 rounded-lg border border-border font-medium">
          Cancelar
        </button>
        <button
          type="submit"
          disabled={enviando}
          className="sm:flex-1 py-3 rounded-lg bg-primary text-primary-foreground font-medium disabled:opacity-60 flex items-center justify-center gap-2"
        >
          {enviando && <Loader2 className="w-4 h-4 animate-spin" />}
          Enviar comprobante
        </button>
      </div>
    </form>
  );
}
