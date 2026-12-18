/**
 * ConversacionPartida.tsx — Hilo de mensajes de un producto (mejora #6; lib/conversacion.ts).
 *
 *  - ConversacionPartidaDialog: los mensajes (en vivo), a quién mencionar y un adjunto.
 *    Al abrirse marca todo como leído.
 *  - BotonConversacion: abre el hilo y muestra cuántos mensajes hay sin leer (y si me
 *    mencionaron).
 *  - useConversacionDeUrl: abre el hilo que pide el enlace del aviso (?conversacion=<partida>).
 */
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { toast } from "sonner";
import { AtSign, Download, FileText, MessageSquare, Paperclip, Send, X } from "lucide-react";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../ui/dialog";
import { useCambiosEnVivo } from "../../lib/enVivo";
import type { Orden, ProductoOrden } from "../../data/modelo";
import {
  ADJUNTO_ACCEPT,
  hiloDe,
  useMensajesSinLeer,
  ROL_CORTO,
  cargarMensajes,
  cargarParticipantes,
  enlaceAdjunto,
  enviarMensaje,
  esImagenAdjunto,
  marcarLeidos,
  validarAdjunto,
  type MensajePartida,
  type ParticipantePartida,
  type SinLeerPartida,
} from "../../lib/conversacion";

export interface DestinoConversacion {
  ordenId: string;
  detalleId: string;
  /** «ORD-2026-000052 · Chaleco con logo en espalda». */
  titulo: string;
}

const hora = (iso: string) => {
  const d = new Date(iso);
  const hoy = new Date();
  const mismoDia = d.toDateString() === hoy.toDateString();
  return d.toLocaleString("es-MX", mismoDia ? { hour: "2-digit", minute: "2-digit" } : { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
};

function Adjunto({ m }: { m: MensajePartida }) {
  const [url, setUrl] = useState<string | null>(null);
  const imagen = esImagenAdjunto(m);
  useEffect(() => {
    if (!imagen || !m.adjuntoPath) return;
    let vigente = true;
    enlaceAdjunto(m.adjuntoPath)
      .then((u) => vigente && setUrl(u))
      .catch(() => undefined);
    return () => {
      vigente = false;
    };
  }, [imagen, m.adjuntoPath]);

  const descargar = async () => {
    try {
      window.open(await enlaceAdjunto(m.adjuntoPath!, m.adjuntoNombre ?? undefined), "_blank", "noopener");
    } catch (err: any) {
      toast.error("No se pudo abrir el archivo", { description: err?.message });
    }
  };

  if (imagen && url)
    return (
      <a href={url} target="_blank" rel="noopener noreferrer" className="mt-1 block">
        <img src={url} alt={m.adjuntoNombre ?? "Imagen adjunta"} className="max-h-48 max-w-full rounded-md border border-border bg-white object-contain" />
      </a>
    );
  return (
    <button type="button" onClick={() => void descargar()} className="mt-1 inline-flex max-w-full items-center gap-1.5 rounded-md border border-border bg-background px-2 py-1 text-xs hover:bg-secondary">
      <FileText className="w-3.5 h-3.5 shrink-0" />
      <span className="truncate">{m.adjuntoNombre ?? "Archivo"}</span>
      <Download className="w-3.5 h-3.5 shrink-0" />
    </button>
  );
}

export function ConversacionPartidaDialog({
  destino,
  onClose,
  onLeido,
}: {
  destino: DestinoConversacion | null;
  onClose: () => void;
  /** Tras marcar como leído (para refrescar las insignias). */
  onLeido?: () => void;
}) {
  const [mensajes, setMensajes] = useState<MensajePartida[] | null>(null);
  const [participantes, setParticipantes] = useState<ParticipantePartida[]>([]);
  const [texto, setTexto] = useState("");
  const [menciones, setMenciones] = useState<string[]>([]);
  const [adjunto, setAdjunto] = useState<File | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fin = useRef<HTMLDivElement>(null);
  const archivoRef = useRef<HTMLInputElement>(null);
  const detalleId = destino?.detalleId ?? null;

  const recargar = async (marcar = true) => {
    if (!detalleId) return;
    try {
      setMensajes(await cargarMensajes(detalleId));
      setError(null);
      if (marcar) {
        await marcarLeidos(detalleId);
        onLeido?.();
      }
    } catch (err: any) {
      setError(err?.message ?? "No se pudo cargar la conversación");
    }
  };

  useEffect(() => {
    setMensajes(null);
    setTexto("");
    setMenciones([]);
    setAdjunto(null);
    setError(null);
    if (!detalleId) return;
    void recargar();
    cargarParticipantes(detalleId)
      .then(setParticipantes)
      .catch(() => setParticipantes([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detalleId]);

  useCambiosEnVivo(
    "conversacion-partida",
    detalleId ? [{ tabla: "mensajes_partida", filtro: `orden_detalle_id=eq.${detalleId}` }] : [],
    () => void recargar(),
    !!detalleId
  );

  useEffect(() => {
    fin.current?.scrollIntoView({ block: "end" });
  }, [mensajes?.length]);

  const enviar = async () => {
    if (!destino || enviando || (!texto.trim() && !adjunto)) return;
    setEnviando(true);
    try {
      await enviarMensaje({ ordenId: destino.ordenId, detalleId: destino.detalleId, texto, menciones, adjunto });
      setTexto("");
      setMenciones([]);
      setAdjunto(null);
      if (archivoRef.current) archivoRef.current.value = "";
      await recargar(false);
    } catch (err: any) {
      toast.error("No se pudo enviar el mensaje", { description: err?.message });
    } finally {
      setEnviando(false);
    }
  };

  const alternar = (id: string) => setMenciones((m) => (m.includes(id) ? m.filter((x) => x !== id) : [...m, id]));

  return (
    <Dialog open={!!destino} onOpenChange={(o) => !o && !enviando && onClose()}>
      <DialogContent className="sm:max-w-xl max-h-[90vh] flex flex-col gap-3">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <MessageSquare className="w-5 h-5 text-primary" /> Conversación del producto
          </DialogTitle>
          <DialogDescription>{destino?.titulo}</DialogDescription>
        </DialogHeader>

        <div role="log" aria-live="polite" aria-label="Mensajes" className="min-h-40 flex-1 space-y-3 overflow-y-auto rounded-lg bg-secondary/50 p-3">
          {error && <p className="text-sm text-muted-foreground">{error}</p>}
          {!error && mensajes === null && <p className="text-sm text-muted-foreground">Cargando…</p>}
          {mensajes?.length === 0 && (
            <p className="text-sm text-muted-foreground">
              Aún no hay mensajes. Escribe aquí lo que antes iba por WhatsApp: dudas del cliente, cambios, avisos al taller…
            </p>
          )}
          {mensajes?.map((m) => (
            <div key={m.id} className={`flex ${m.mio ? "justify-end" : "justify-start"}`}>
              <div className={`max-w-[85%] rounded-lg px-3 py-2 text-sm ${m.mio ? "bg-primary/10" : "bg-background border border-border"}`}>
                <p className="text-xs text-muted-foreground">
                  <span className="font-medium text-foreground">{m.mio ? "Tú" : m.autorNombre}</span>
                  {m.autorRol && ROL_CORTO[m.autorRol] ? ` · ${ROL_CORTO[m.autorRol]}` : ""} · {hora(m.createdAt)}
                </p>
                {m.menciones.length > 0 && (
                  <p className="text-xs font-medium text-primary">{m.menciones.map((x) => `@${x.nombre.split(" ")[0]}`).join(" ")}</p>
                )}
                {m.texto && <p className="whitespace-pre-wrap break-words">{m.texto}</p>}
                {m.adjuntoPath && <Adjunto m={m} />}
              </div>
            </div>
          ))}
          <div ref={fin} />
        </div>

        <div className="space-y-2">
          {participantes.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Mencionar">
              <AtSign className="w-4 h-4 text-muted-foreground" aria-hidden />
              {participantes.map((p) => {
                const activo = menciones.includes(p.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={activo}
                    onClick={() => alternar(p.id)}
                    className={`rounded-full border px-2.5 py-1 text-xs ${
                      activo ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background hover:bg-secondary"
                    }`}
                    title={`Avisarle a ${p.nombre}`}
                  >
                    {p.nombre.split(" ").slice(0, 2).join(" ")}
                    <span className={activo ? "opacity-80" : "text-muted-foreground"}> · {ROL_CORTO[p.rol] ?? p.rol}</span>
                  </button>
                );
              })}
            </div>
          )}
          <textarea
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                void enviar();
              }
            }}
            rows={3}
            maxLength={2000}
            placeholder="Escribe un mensaje… (Ctrl + Enter para enviar)"
            aria-label="Mensaje"
            className="w-full rounded-md border border-border bg-secondary px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <input
                ref={archivoRef}
                type="file"
                accept={ADJUNTO_ACCEPT}
                className="hidden"
                id="conversacion-adjunto"
                onChange={(e) => {
                  const f = e.target.files?.[0] ?? null;
                  const err = f ? validarAdjunto(f) : null;
                  if (err) {
                    toast.error(err);
                    e.target.value = "";
                    return;
                  }
                  setAdjunto(f);
                }}
              />
              <Button type="button" variant="outline" size="sm" onClick={() => archivoRef.current?.click()} disabled={enviando}>
                <Paperclip className="w-4 h-4 mr-1.5" /> Adjuntar
              </Button>
              {adjunto && (
                <span className="inline-flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
                  <span className="truncate max-w-48">{adjunto.name}</span>
                  <button
                    type="button"
                    aria-label="Quitar adjunto"
                    onClick={() => {
                      setAdjunto(null);
                      if (archivoRef.current) archivoRef.current.value = "";
                    }}
                    className="rounded p-0.5 hover:bg-secondary"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </span>
              )}
            </div>
            <Button type="button" size="sm" onClick={() => void enviar()} disabled={enviando || (!texto.trim() && !adjunto)}>
              <Send className="w-4 h-4 mr-1.5" /> {enviando ? "Enviando…" : "Enviar"}
            </Button>
          </div>
          {menciones.length > 0 && (
            <p className="text-xs text-muted-foreground">Se le avisará a quien mencionaste aunque no siga este producto.</p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Botón «Conversación» con los mensajes sin leer. */
export function BotonConversacion({
  info,
  onClick,
  compacto = false,
}: {
  info?: SinLeerPartida;
  onClick: () => void;
  /** Solo el ícono (para tarjetas). */
  compacto?: boolean;
}) {
  const sinLeer = info?.sinLeer ?? 0;
  const total = info?.total ?? 0;
  const etiqueta = sinLeer
    ? `Conversación: ${sinLeer} mensaje${sinLeer === 1 ? "" : "s"} sin leer${info?.menciones ? ", te mencionaron" : ""}`
    : total
    ? `Conversación (${total} mensaje${total === 1 ? "" : "s"})`
    : "Conversación";
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      aria-label={etiqueta}
      title={etiqueta}
      className={`relative gap-1.5 ${compacto ? "h-8 px-2" : ""}`}
    >
      <MessageSquare className="w-4 h-4" />
      {!compacto && <span>Conversación{total && !sinLeer ? ` (${total})` : ""}</span>}
      {sinLeer > 0 && (
        <span
          className={`min-w-5 rounded-full px-1.5 text-xs font-semibold leading-5 text-white ${info?.menciones ? "bg-destructive" : "bg-primary"}`}
          aria-hidden
        >
          {info?.menciones ? "@" : ""}
          {sinLeer}
        </span>
      )}
    </Button>
  );
}

/**
 * Abre el hilo pedido en la URL (?conversacion=<partida>) cuando se encuentra su título,
 * y quita el parámetro para que no se vuelva a abrir.
 *
 * Se abre UNA vez por enlace: `resolver` es una función nueva en cada render y el
 * parámetro puede tardar en salir de la URL; sin el registro de `atendido`, al cerrar la
 * ventana se volvía a abrir (bucle al llegar desde la campana).
 */
export function useConversacionDeUrl(
  resolver: (detalleId: string) => DestinoConversacion | null,
  abrir: (d: DestinoConversacion) => void
) {
  const [params, setParams] = useSearchParams();
  const pedido = params.get("conversacion");
  const atendido = useRef<string | null>(null);
  useEffect(() => {
    if (!pedido) {
      atendido.current = null; // un enlace nuevo al mismo hilo vuelve a abrirlo
      return;
    }
    if (atendido.current === pedido) return;
    const d = resolver(pedido);
    if (!d) return; // aún no cargan las órdenes: se reintenta en el siguiente render
    atendido.current = pedido;
    abrir(d);
    setParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        p.delete("conversacion");
        return p;
      },
      { replace: true }
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pedido, resolver]);
}

/**
 * Todo lo de la conversación para una página con órdenes: `boton(orden, producto)` para
 * cada producto, `dialogo` para ponerlo una vez y la apertura desde el enlace del aviso.
 * Con `ordenId` solo cuenta los mensajes de esa orden.
 */
export function useConversacionPartidas(ordenes: Orden[], ordenId?: string | null, activo = true) {
  const sinLeer = useMensajesSinLeer(ordenId, activo);
  const [destino, setDestino] = useState<DestinoConversacion | null>(null);
  const conMensajes = (id: string) => (sinLeer.porDetalle.get(id)?.total ?? 0) > 0;
  const titulo = (orden: Orden, producto: ProductoOrden) => `${orden.numero} · ${producto.nombre}${producto.color ? ` · ${producto.color}` : ""}`;

  const abrir = (orden: Orden, producto: ProductoOrden) =>
    setDestino({ ordenId: orden.id, detalleId: hiloDe(orden, producto, conMensajes), titulo: titulo(orden, producto) });

  useConversacionDeUrl((detalleId) => {
    for (const o of ordenes) {
      const p = o.productos.find((x) => x.id === detalleId);
      if (p) return { ordenId: o.id, detalleId, titulo: titulo(o, p) };
    }
    return null;
  }, setDestino);

  const boton = (orden: Orden, producto: ProductoOrden, compacto = false) =>
    sinLeer.disponible ? (
      <BotonConversacion info={sinLeer.porDetalle.get(hiloDe(orden, producto, conMensajes))} onClick={() => abrir(orden, producto)} compacto={compacto} />
    ) : null;

  const dialogo = <ConversacionPartidaDialog destino={destino} onClose={() => setDestino(null)} onLeido={() => void sinLeer.recargar()} />;

  const info = (orden: Orden, producto: ProductoOrden) => sinLeer.porDetalle.get(hiloDe(orden, producto, conMensajes));

  return { boton, dialogo, abrir, info, disponible: sinLeer.disponible };
}
