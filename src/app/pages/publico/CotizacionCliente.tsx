/**
 * CotizacionCliente.tsx — Página pública de una cotización (ruta /cotizacion/:token, sin
 * iniciar sesión; pensada para celular).
 *
 * El cliente ve los productos, precios, totales y vigencia, y responde:
 *  - "Acepto": con su nombre y la confirmación de precios y condiciones.
 *  - "Pedir cambios": con lo que hay que ajustar (cantidades, tallas, bordado…).
 *  - "No me interesa": con el motivo (opcional), para mejorar las siguientes.
 * La respuesta le llega al vendedor al momento. Todo lo valida
 * public.responder_cotizacion_publica (sql/herramientas_vendedor.sql).
 */
import { useCallback, useEffect, useState } from "react";
import { useParams } from "react-router";
import { CheckCircle2, Loader2, MessageSquareWarning, Printer, RefreshCw, ThumbsDown, XCircle } from "lucide-react";
import PaginaPublica, { TarjetaPublica } from "../../components/PaginaPublica";
import {
  cargarCotizacionPublica,
  responderCotizacionPublica,
  type CotizacionPublica,
  type PartidaPublica,
  type RespuestaCliente,
} from "../../lib/cotizaciones";
import { diasRestantes, formatFecha } from "../../lib/fechas";
import { formatMonto } from "../../lib/pagos";

const FECHA = { day: "numeric", month: "long", year: "numeric" } as const;

const claseCampo =
  "w-full px-3 py-3 bg-input-background border border-border rounded-lg focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 text-base";

const OPCIONES: { valor: RespuestaCliente; texto: string; icono: typeof CheckCircle2; activa: string }[] = [
  { valor: "aceptada", texto: "Acepto", icono: CheckCircle2, activa: "bg-status-completed text-white border-transparent" },
  { valor: "cambios", texto: "Pedir cambios", icono: MessageSquareWarning, activa: "bg-primary text-primary-foreground border-transparent" },
  { valor: "rechazada", texto: "No me interesa", icono: ThumbsDown, activa: "bg-secondary text-foreground border-foreground/30" },
];

function detalle(p: PartidaPublica): string {
  return [
    p.corte,
    p.manga && `Manga ${p.manga.toLowerCase()}`,
    p.talla && `Talla ${p.talla}`,
    p.color,
    p.marca,
    p.bordado && `Bordado: ${p.bordado}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

export default function CotizacionCliente() {
  const { token = "" } = useParams();
  const [c, setC] = useState<CotizacionPublica | null>(null);
  const [estado, setEstado] = useState<"cargando" | "listo" | "no_existe" | "error">("cargando");
  const [modo, setModo] = useState<RespuestaCliente | null>(null);
  const [nombre, setNombre] = useState("");
  const [comentario, setComentario] = useState("");
  const [confirmo, setConfirmo] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hecho, setHecho] = useState<{ tipo: RespuestaCliente; nombre: string } | null>(null);

  const cargar = useCallback(async () => {
    if (!/^[0-9a-f-]{36}$/i.test(token)) {
      setEstado("no_existe");
      return;
    }
    setEstado((e) => (e === "listo" ? e : "cargando"));
    try {
      const r = await cargarCotizacionPublica(token);
      setC(r);
      setEstado(r ? "listo" : "no_existe");
    } catch {
      setEstado("error");
    }
  }, [token]);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  useEffect(() => {
    document.title = c ? `Cotización ${c.folio}` : "Cotización";
  }, [c]);

  if (estado !== "listo" || !c) {
    return (
      <PaginaPublica>
        <TarjetaPublica className="text-center py-10 space-y-2">
          {estado === "cargando" ? (
            <p className="flex items-center justify-center gap-2 text-muted-foreground">
              <Loader2 className="w-5 h-5 animate-spin" /> Cargando la cotización…
            </p>
          ) : (
            <>
              <XCircle className="w-10 h-10 mx-auto text-muted-foreground" />
              <h1 className="text-xl font-semibold">{estado === "error" ? "No pudimos abrir la cotización" : "Enlace no válido"}</h1>
              <p className="text-sm text-muted-foreground">
                {estado === "error" ? "Revisa tu conexión e inténtalo de nuevo." : "Pide el enlace correcto a tu asesor de ventas."}
              </p>
              {estado === "error" && (
                <button type="button" onClick={() => void cargar()} className="mt-2 inline-flex items-center gap-2 text-primary">
                  <RefreshCw className="w-4 h-4" /> Reintentar
                </button>
              )}
            </>
          )}
        </TarjetaPublica>
      </PaginaPublica>
    );
  }

  const asesor = c.vendedor ? `tu asesor (${c.vendedor})` : "tu asesor de ventas";
  const dias = diasRestantes(c.vigencia);
  const piezas = c.partidas.reduce((a, p) => a + p.cantidad, 0);

  const enviar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modo) return;
    setError(null);
    if (nombre.trim().length < 2) return setError("Escribe tu nombre completo.");
    if (modo === "aceptada" && !confirmo) return setError("Confirma que estás de acuerdo con los precios y condiciones.");
    if (modo === "cambios" && !comentario.trim()) return setError("Cuéntanos qué cambios necesitas.");
    setEnviando(true);
    try {
      setHecho(await responderCotizacionPublica(token, { respuesta: modo, nombre, comentario }));
      await cargar();
    } catch (err) {
      setError((err as Error).message || "No se pudo enviar. Inténtalo de nuevo.");
    } finally {
      setEnviando(false);
    }
  };

  return (
    <PaginaPublica empresa={c.empresa}>
      <TarjetaPublica className="space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground truncate">{c.cliente}</p>
            <h1 className="text-xl sm:text-2xl font-semibold leading-tight">Cotización {c.folio}</h1>
          </div>
          <button
            type="button"
            onClick={() => window.print()}
            className="p-2 rounded-lg hover:bg-secondary text-muted-foreground print:hidden"
            aria-label="Imprimir o guardar en PDF"
            title="Imprimir o guardar en PDF"
          >
            <Printer className="w-5 h-5" />
          </button>
        </div>
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <dt className="text-xs text-muted-foreground">Fecha</dt>
            <dd>{formatFecha(c.fecha, FECHA)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Válida hasta</dt>
            <dd>
              {formatFecha(c.vigencia, FECHA)}
              {c.abierta && dias !== null && (
                <span className="block text-xs text-muted-foreground">
                  {dias === 0 ? "Vence hoy" : dias === 1 ? "Vence mañana" : `Quedan ${dias} días`}
                </span>
              )}
            </dd>
          </div>
        </dl>
      </TarjetaPublica>

      <TarjetaPublica className="space-y-3">
        <h2 className="font-semibold">
          Productos <span className="text-sm font-normal text-muted-foreground">· {piezas} pieza(s)</span>
        </h2>
        <ul className="divide-y divide-border">
          {c.partidas.map((p, i) => (
            <li key={i} className="flex items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
              <div className="min-w-0">
                <p className="text-sm font-medium">
                  {p.cantidad} × {p.nombre}
                </p>
                {detalle(p) && <p className="text-xs text-muted-foreground">{detalle(p)}</p>}
              </div>
              <div className="text-right whitespace-nowrap">
                <p className="text-sm font-medium">{formatMonto(p.cantidad * p.precioUnitario)}</p>
                <p className="text-xs text-muted-foreground">{formatMonto(p.precioUnitario)} c/u</p>
              </div>
            </li>
          ))}
        </ul>
        <dl className="border-t border-border pt-3 space-y-1 text-sm">
          <div className="flex justify-between">
            <dt className="text-muted-foreground">Subtotal</dt>
            <dd>{formatMonto(c.subtotal)}</dd>
          </div>
          {c.descuento > 0 && (
            <div className="flex justify-between">
              <dt className="text-muted-foreground">Descuento</dt>
              <dd>−{formatMonto(c.descuento)}</dd>
            </div>
          )}
          <div className="flex justify-between">
            <dt className="text-muted-foreground">IVA 16 %</dt>
            <dd>{formatMonto(c.iva)}</dd>
          </div>
          <div className="flex justify-between text-base font-semibold pt-1">
            <dt>Total</dt>
            <dd>{formatMonto(c.total)}</dd>
          </div>
        </dl>
        <p className="text-xs text-muted-foreground">Precios en pesos mexicanos. Los precios unitarios no incluyen IVA.</p>
        {c.notas && <p className="text-sm whitespace-pre-line rounded-lg bg-secondary p-3">{c.notas}</p>}
      </TarjetaPublica>

      {/* Respuesta */}
      <div className="print:hidden">
        {hecho ? (
          <TarjetaPublica className="text-center py-8 space-y-3" aria-live="polite">
            {hecho.tipo === "aceptada" ? (
              <CheckCircle2 className="w-12 h-12 mx-auto text-status-completed" />
            ) : hecho.tipo === "cambios" ? (
              <MessageSquareWarning className="w-12 h-12 mx-auto text-primary" />
            ) : (
              <ThumbsDown className="w-12 h-12 mx-auto text-muted-foreground" />
            )}
            <h2 className="text-lg font-semibold">
              {hecho.tipo === "aceptada"
                ? `¡Gracias, ${hecho.nombre}! Cotización aceptada`
                : hecho.tipo === "cambios"
                ? `Gracias, ${hecho.nombre}. Recibimos tus cambios`
                : `Gracias por avisarnos, ${hecho.nombre}`}
            </h2>
            <p className="text-sm text-muted-foreground">
              {hecho.tipo === "aceptada"
                ? `${asesor[0].toUpperCase() + asesor.slice(1)} te contactará para confirmar el anticipo y la fecha de entrega.`
                : hecho.tipo === "cambios"
                ? `${asesor[0].toUpperCase() + asesor.slice(1)} ajustará la cotización y te la volverá a enviar.`
                : "Tu comentario nos ayuda a mejorar. Aquí estamos para cuando nos necesites."}
            </p>
          </TarjetaPublica>
        ) : c.estado === "aceptada" || c.estado === "convertida" ? (
          <TarjetaPublica className="text-center py-6 space-y-2">
            <CheckCircle2 className="w-10 h-10 mx-auto text-status-completed" />
            <h2 className="font-semibold">{c.estado === "convertida" ? "Tu pedido ya está en proceso" : "Cotización aceptada"}</h2>
            <p className="text-sm text-muted-foreground">
              {c.respuesta?.tipo === "aceptada" && c.respuesta.nombre
                ? `La aceptó ${c.respuesta.nombre} el ${formatFecha(c.respuesta.fecha, { day: "numeric", month: "long" })}. `
                : ""}
              Para cualquier cambio, comunícate con {asesor}.
            </p>
          </TarjetaPublica>
        ) : c.estado === "rechazada" ? (
          <TarjetaPublica className="text-center py-6 space-y-2">
            <h2 className="font-semibold">Esta cotización se cerró</h2>
            <p className="text-sm text-muted-foreground">Si te interesa, pide a {asesor} una cotización nueva.</p>
          </TarjetaPublica>
        ) : c.vencida ? (
          <TarjetaPublica className="text-center py-6 space-y-2">
            <h2 className="font-semibold">Esta cotización venció</h2>
            <p className="text-sm text-muted-foreground">
              Era válida hasta el {formatFecha(c.vigencia, FECHA)}. Pide a {asesor} que te la actualice.
            </p>
          </TarjetaPublica>
        ) : (
          <TarjetaPublica className="space-y-4">
            {c.respuesta?.tipo === "cambios" && (
              <div className="rounded-lg bg-secondary p-3 text-sm space-y-1">
                <p className="font-medium">
                  {c.respuesta.atendida ? "Ya actualizamos la cotización con tus cambios" : "Estamos preparando tus cambios"}
                </p>
                {c.respuesta.comentario && <p className="text-muted-foreground whitespace-pre-line">“{c.respuesta.comentario}”</p>}
                <p className="text-muted-foreground">
                  {c.respuesta.atendida
                    ? "Revisa los productos y precios de arriba y responde de nuevo."
                    : "Si prefieres, también puedes aceptarla así como está."}
                </p>
              </div>
            )}
            <h2 className="font-semibold">¿Qué te parece la cotización?</h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {OPCIONES.map((o) => (
                <button
                  key={o.valor}
                  type="button"
                  aria-pressed={modo === o.valor}
                  onClick={() => {
                    setModo(o.valor);
                    setError(null);
                  }}
                  className={`flex items-center justify-center gap-2 py-3 rounded-lg border font-medium ${
                    modo === o.valor ? o.activa : "border-border"
                  }`}
                >
                  <o.icono className="w-5 h-5" /> {o.texto}
                </button>
              ))}
            </div>

            {modo && (
              <form onSubmit={enviar} className="space-y-4">
                <div className="space-y-1.5">
                  <label htmlFor="cot-nombre" className="text-sm font-medium">
                    Tu nombre
                  </label>
                  <input
                    id="cot-nombre"
                    value={nombre}
                    maxLength={120}
                    autoComplete="name"
                    onChange={(e) => setNombre(e.target.value)}
                    className={claseCampo}
                    placeholder="Nombre y apellido"
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="cot-comentario" className="text-sm font-medium">
                    {modo === "cambios"
                      ? "¿Qué cambiamos?"
                      : modo === "rechazada"
                      ? "¿Por qué? (opcional, nos ayuda a mejorar)"
                      : "Comentarios (opcional)"}
                  </label>
                  <textarea
                    id="cot-comentario"
                    rows={modo === "cambios" ? 4 : 2}
                    maxLength={2000}
                    value={comentario}
                    onChange={(e) => setComentario(e.target.value)}
                    className={claseCampo}
                    placeholder={
                      modo === "cambios"
                        ? "Agregar 10 camisas talla L, cambiar el color a gris, bordado en la espalda…"
                        : modo === "rechazada"
                        ? "Precio, tiempo de entrega, ya lo compramos en otro lado…"
                        : ""
                    }
                  />
                </div>
                {modo === "aceptada" && (
                  <label className="flex items-start gap-3 text-sm">
                    <input type="checkbox" checked={confirmo} onChange={(e) => setConfirmo(e.target.checked)} className="mt-1 h-5 w-5" />
                    <span>
                      Estoy de acuerdo con los productos, precios y condiciones de esta cotización. Entiendo que el pedido se confirma con
                      el anticipo y que la fecha de entrega me la confirmará {asesor}.
                    </span>
                  </label>
                )}
                {error && (
                  <p className="text-sm text-status-pending-text" role="alert">
                    {error}
                  </p>
                )}
                <button
                  type="submit"
                  disabled={enviando}
                  className="w-full py-3 rounded-lg bg-primary text-primary-foreground font-medium disabled:opacity-60 flex items-center justify-center gap-2"
                >
                  {enviando && <Loader2 className="w-4 h-4 animate-spin" />}
                  {modo === "aceptada" ? "Aceptar cotización" : modo === "cambios" ? "Enviar cambios" : "Enviar respuesta"}
                </button>
              </form>
            )}
          </TarjetaPublica>
        )}
      </div>

      <p className="text-center text-xs text-muted-foreground print:hidden">
        {c.vendedor ? `¿Dudas? Escríbele a ${c.vendedor}, tu asesor de ventas.` : "¿Dudas? Comunícate con tu asesor de ventas."}
      </p>
    </PaginaPublica>
  );
}
