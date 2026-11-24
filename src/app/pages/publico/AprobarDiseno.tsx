/**
 * AprobarDiseno.tsx — Página pública para que el cliente apruebe el boceto de su pedido
 * o pida cambios (ruta /aprobar-diseno/:token, sin iniciar sesión; pensada para celular).
 *
 * Ve el boceto (tocándolo se abre en grande), el producto, piezas y tallas. Para aprobar
 * escribe su nombre y confirma que revisó colores, logotipo, textos y ubicación; para
 * pedir cambios escribe cuáles. La respuesta llega al vendedor y a Diseño al momento.
 * Si ya respondió, o hay una versión más nueva, la página lo dice. Todo lo valida
 * public.responder_propuesta_publica (sql/aprobacion_enlace_revision.sql).
 */
import { useCallback, useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { CheckCircle2, ExternalLink, FileText, Loader2, MessageSquareWarning, RefreshCw, XCircle } from "lucide-react";
import PaginaPublica, { TarjetaPublica } from "../../components/PaginaPublica";
import { cargarPropuestaPublica, responderPropuestaPublica, type PropuestaPublica } from "../../lib/aprobacionPublica";
import { formatFecha } from "../../lib/fechas";

const claseCampo =
  "w-full px-3 py-3 bg-input-background border border-border rounded-lg focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 text-base";

const REVISAR = [
  "Colores",
  "Logotipo y su tamaño",
  "Textos, nombres y ortografía",
  "Ubicación en la prenda",
];

export default function AprobarDiseno() {
  const { token = "" } = useParams();
  const navigate = useNavigate();
  const [p, setP] = useState<PropuestaPublica | null>(null);
  const [estado, setEstado] = useState<"cargando" | "listo" | "no_existe" | "error">("cargando");
  const [modo, setModo] = useState<"aprobar" | "cambios" | null>(null);
  const [nombre, setNombre] = useState("");
  const [comentarios, setComentarios] = useState("");
  const [confirmo, setConfirmo] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hecho, setHecho] = useState<{ estado: "aprobada" | "rechazada"; nombre: string } | null>(null);

  const cargar = useCallback(async () => {
    if (!/^[0-9a-f-]{36}$/i.test(token)) {
      setEstado("no_existe");
      return;
    }
    setEstado("cargando");
    try {
      const r = await cargarPropuestaPublica(token);
      setP(r);
      setEstado(r ? "listo" : "no_existe");
    } catch {
      setEstado("error");
    }
  }, [token]);

  useEffect(() => {
    setHecho(null);
    setModo(null);
    void cargar();
  }, [cargar]);

  useEffect(() => {
    document.title = p ? `Aprobación de diseño — ${p.folio}` : "Aprobación de diseño";
  }, [p]);

  if (estado !== "listo" || !p) {
    return (
      <PaginaPublica>
        <TarjetaPublica className="text-center py-10 space-y-2">
          {estado === "cargando" ? (
            <p className="flex items-center justify-center gap-2 text-muted-foreground">
              <Loader2 className="w-5 h-5 animate-spin" /> Cargando…
            </p>
          ) : (
            <>
              <XCircle className="w-10 h-10 mx-auto text-muted-foreground" />
              <h1 className="text-xl font-semibold">{estado === "error" ? "No pudimos abrir el diseño" : "Enlace no válido"}</h1>
              <p className="text-sm text-muted-foreground">
                {estado === "error" ? "Revisa tu conexión e inténtalo de nuevo." : "Pide el enlace correcto a tu vendedor."}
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

  const enviar = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (nombre.trim().length < 2) return setError("Escribe tu nombre completo.");
    if (modo === "aprobar" && !confirmo) return setError("Confirma que revisaste el diseño.");
    if (modo === "cambios" && !comentarios.trim()) return setError("Cuéntanos qué cambios necesitas.");
    setEnviando(true);
    try {
      setHecho(await responderPropuestaPublica(token, { aprobada: modo === "aprobar", nombre, comentarios }));
      await cargar();
    } catch (err) {
      setError((err as Error).message || "No se pudo enviar. Inténtalo de nuevo.");
    } finally {
      setEnviando(false);
    }
  };

  const vendedor = p.vendedor ? `tu vendedor (${p.vendedor})` : "tu vendedor";

  return (
    <PaginaPublica empresa={p.empresa}>
      <TarjetaPublica className="space-y-1">
        {p.cliente && <p className="text-xs text-muted-foreground">{p.cliente}</p>}
        <h1 className="text-xl sm:text-2xl font-semibold leading-tight">Diseño de tu pedido {p.folio}</h1>
        <p className="text-sm">
          {p.piezas} × {p.producto}
          {p.color ? ` · ${p.color}` : ""} · versión {p.version}
        </p>
        {p.tallas.length > 1 && (
          <p className="text-xs text-muted-foreground">Tallas: {p.tallas.map((t) => `${t.talla} ${t.piezas}`).join(" · ")}</p>
        )}
        {p.fechaEntrega && (
          <p className="text-xs text-muted-foreground">
            Entrega estimada: {formatFecha(p.fechaEntrega, { day: "numeric", month: "long", year: "numeric" })}
          </p>
        )}
      </TarjetaPublica>

      {/* Versión más nueva */}
      {p.hayNueva && (
        <TarjetaPublica className="space-y-3 border-primary/40">
          <p className="text-sm">Hay una versión más nueva de este diseño.</p>
          {p.nuevaToken ? (
            <button
              type="button"
              onClick={() => navigate(`/aprobar-diseno/${p.nuevaToken}`)}
              className="w-full py-3 rounded-lg bg-primary text-primary-foreground font-medium"
            >
              Ver la versión nueva
            </button>
          ) : (
            <p className="text-sm text-muted-foreground">{vendedor[0].toUpperCase() + vendedor.slice(1)} te la enviará en cuanto esté lista.</p>
          )}
        </TarjetaPublica>
      )}

      {/* Boceto */}
      <TarjetaPublica className="p-2 sm:p-3">
        {p.url ? (
          p.esPdf ? (
            <a href={p.url} target="_blank" rel="noreferrer" className="flex flex-col items-center gap-2 py-12 text-primary">
              <FileText className="w-10 h-10" />
              <span className="font-medium">Abrir el diseño (PDF)</span>
            </a>
          ) : (
            <a href={p.url} target="_blank" rel="noreferrer" className="block" title="Toca para verlo en grande">
              <img src={p.url} alt={`Diseño versión ${p.version}`} className="w-full max-h-[70vh] object-contain rounded-lg bg-white" />
              <span className="mt-2 flex items-center justify-center gap-1 text-xs text-muted-foreground">
                <ExternalLink className="w-3 h-3" /> Toca la imagen para verla en grande
              </span>
            </a>
          )
        ) : (
          <div className="py-12 text-center text-sm text-muted-foreground space-y-1">
            <XCircle className="w-8 h-8 mx-auto" />
            <p>
              {p.estado === "reemplazada"
                ? "Esta versión ya fue reemplazada."
                : p.vencido
                ? `La imagen ya no está disponible. Pide a ${vendedor} que te reenvíe el enlace.`
                : "La imagen no está disponible."}
            </p>
          </div>
        )}
      </TarjetaPublica>

      {/* Ya respondido / cancelado */}
      {hecho ? (
        <TarjetaPublica className="text-center py-8 space-y-3" aria-live="polite">
          {hecho.estado === "aprobada" ? (
            <CheckCircle2 className="w-12 h-12 mx-auto text-status-completed" />
          ) : (
            <MessageSquareWarning className="w-12 h-12 mx-auto text-primary" />
          )}
          <h2 className="text-lg font-semibold">
            {hecho.estado === "aprobada" ? `¡Gracias, ${hecho.nombre}! Diseño aprobado` : `Gracias, ${hecho.nombre}. Recibimos tus cambios`}
          </h2>
          <p className="text-sm text-muted-foreground">
            {hecho.estado === "aprobada"
              ? "Ya lo pasamos a producción. Te avisaremos cualquier novedad."
              : "Nuestro equipo de diseño preparará una versión nueva y te la enviaremos para que la revises."}
          </p>
        </TarjetaPublica>
      ) : !p.pendiente ? (
        <TarjetaPublica className="text-center py-6 space-y-2">
          {p.cancelada ? (
            <p className="text-sm text-muted-foreground">Este pedido está cancelado. Si es un error, comunícate con {vendedor}.</p>
          ) : p.estado === "aprobada" ? (
            <>
              <CheckCircle2 className="w-10 h-10 mx-auto text-status-completed" />
              <h2 className="font-semibold">Diseño aprobado</h2>
              <p className="text-sm text-muted-foreground">
                {p.respuesta?.quien ? `Lo aprobó ${p.respuesta.quien}` : "Ya está aprobado"}
                {p.respuesta?.fecha ? ` el ${formatFecha(p.respuesta.fecha, { day: "numeric", month: "long" })}` : ""}. Si necesitas un cambio,
                comunícate con {vendedor}.
              </p>
            </>
          ) : p.estado === "rechazada" ? (
            <>
              <MessageSquareWarning className="w-10 h-10 mx-auto text-primary" />
              <h2 className="font-semibold">Ya pediste cambios a esta versión</h2>
              {p.respuesta?.comentarios && <p className="text-sm whitespace-pre-line">“{p.respuesta.comentarios}”</p>}
              <p className="text-sm text-muted-foreground">Te enviaremos la versión corregida.</p>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">Esta versión ya no está disponible para aprobación.</p>
          )}
        </TarjetaPublica>
      ) : !p.url ? null : (
        <TarjetaPublica className="space-y-4">
          <div>
            <h2 className="font-semibold">Antes de responder, revisa:</h2>
            <ul className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-sm text-muted-foreground">
              {REVISAR.map((r) => (
                <li key={r}>• {r}</li>
              ))}
            </ul>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              aria-pressed={modo === "aprobar"}
              onClick={() => {
                setModo("aprobar");
                setError(null);
              }}
              className={`flex items-center justify-center gap-2 py-3 rounded-lg border font-medium ${
                modo === "aprobar" ? "bg-status-completed text-white border-transparent" : "border-border"
              }`}
            >
              <CheckCircle2 className="w-5 h-5" /> Aprobar
            </button>
            <button
              type="button"
              aria-pressed={modo === "cambios"}
              onClick={() => {
                setModo("cambios");
                setError(null);
              }}
              className={`flex items-center justify-center gap-2 py-3 rounded-lg border font-medium ${
                modo === "cambios" ? "bg-primary text-primary-foreground border-transparent" : "border-border"
              }`}
            >
              <MessageSquareWarning className="w-5 h-5" /> Pedir cambios
            </button>
          </div>

          {modo && (
            <form onSubmit={enviar} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="ap-nombre" className="text-sm font-medium">
                  Tu nombre
                </label>
                <input
                  id="ap-nombre"
                  value={nombre}
                  maxLength={120}
                  autoComplete="name"
                  onChange={(e) => setNombre(e.target.value)}
                  className={claseCampo}
                  placeholder="Nombre y apellido"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="ap-comentarios" className="text-sm font-medium">
                  {modo === "cambios" ? "¿Qué cambiamos?" : "Comentarios (opcional)"}
                </label>
                <textarea
                  id="ap-comentarios"
                  rows={modo === "cambios" ? 4 : 2}
                  maxLength={2000}
                  value={comentarios}
                  onChange={(e) => setComentarios(e.target.value)}
                  className={claseCampo}
                  placeholder={modo === "cambios" ? "Logo un poco más grande, azul más oscuro, corregir el teléfono…" : ""}
                />
              </div>
              {modo === "aprobar" && (
                <label className="flex items-start gap-3 text-sm">
                  <input type="checkbox" checked={confirmo} onChange={(e) => setConfirmo(e.target.checked)} className="mt-1 h-5 w-5" />
                  <span>
                    Revisé colores, logotipo, textos y ubicación, y apruebo el diseño para producción. Entiendo que cambios posteriores pueden
                    modificar el precio y la fecha de entrega.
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
                {modo === "aprobar" ? "Enviar aprobación" : "Enviar cambios"}
              </button>
            </form>
          )}
        </TarjetaPublica>
      )}
    </PaginaPublica>
  );
}
