/**
 * AprobarDiseno.tsx — Página pública para que el cliente apruebe el boceto de su pedido
 * o pida cambios (ruta /aprobar-diseno/:token, sin iniciar sesión; pensada para celular).
 *
 * Ve el boceto (tocándolo se abre en grande), el producto, piezas y tallas. Para aprobar
 * escribe su nombre y confirma que revisó colores, logotipo, textos y ubicación; para
 * pedir cambios escribe cuáles y, si quiere, toca la imagen para poner puntos numerados
 * justo donde va cada cambio (se guardan con la respuesta y Diseño los ve sobre el boceto).
 * La respuesta llega al vendedor y a Diseño al momento.
 * Si ya respondió, o hay una versión más nueva, la página lo dice. Todo lo valida
 * public.responder_propuesta_publica (sql/aprobacion_enlace_revision.sql).
 * Ya aprobado, puede calificar el diseño de 1 a 5 estrellas con un comentario opcional
 * (una vez, hasta 30 días después; sql/diseno_calificacion_cliente.sql).
 */
import { useCallback, useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { CheckCircle2, ExternalLink, FileText, Loader2, MapPin, MessageSquareWarning, RefreshCw, Star, Trash2, XCircle } from "lucide-react";
import PaginaPublica, { TarjetaPublica } from "../../components/PaginaPublica";
import ContactoAsesor from "../../components/ContactoAsesor";
import MarcasBoceto from "../../components/disenos/MarcasBoceto";
import { textoMarcas, type MarcaBoceto } from "../../lib/disenos";
import {
  calificarDisenoPublico,
  cargarCalificacionPublica,
  cargarPropuestaPublica,
  responderPropuestaPublica,
  type CalificacionPublica,
  type PropuestaPublica,
} from "../../lib/aprobacionPublica";
import { formatFecha } from "../../lib/fechas";
import { cargarRondasPublicas, pesos, type RondasPublicas } from "../../lib/parametrosDiseno";
import MotivosRechazo from "../../components/disenos/MotivosRechazo";
import type { MotivoRechazo } from "../../lib/disenos";

const claseCampo =
  "w-full px-3 py-3 bg-input-background border border-border rounded-lg focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 text-base";

const MAX_MARCAS = 15;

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
  const [motivos, setMotivos] = useState<MotivoRechazo[]>([]);
  const [confirmo, setConfirmo] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hecho, setHecho] = useState<{ estado: "aprobada" | "rechazada"; nombre: string } | null>(null);
  // Rondas de cambios incluidas (sql/diseno_rondas_bordado_plantillas.sql; si no existe, no se muestra).
  const [rondas, setRondas] = useState<RondasPublicas | null>(null);
  // Puntos sobre la imagen al pedir cambios.
  const [marcas, setMarcas] = useState<MarcaBoceto[]>([]);
  const [activa, setActiva] = useState<number | null>(null);
  // Calificación del diseño aprobado (si falta el script, no se muestra).
  const [calificacion, setCalificacion] = useState<CalificacionPublica | null>(null);

  const cargar = useCallback(async () => {
    if (!/^[0-9a-f-]{36}$/i.test(token)) {
      setEstado("no_existe");
      return;
    }
    setEstado("cargando");
    try {
      void cargarRondasPublicas(token).then(setRondas);
      void cargarCalificacionPublica(token).then(setCalificacion);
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
    setMarcas([]);
    setActiva(null);
    void cargar();
  }, [cargar]);

  // Al poner un punto, el cursor pasa a su renglón para escribir el cambio.
  useEffect(() => {
    if (activa === null) return;
    const campo = document.getElementById(`ap-marca-${activa}`) as HTMLInputElement | null;
    campo?.focus({ preventScroll: true });
    campo?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [activa]);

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
    const conMarcas = modo === "cambios" ? marcas : [];
    const sinTexto = conMarcas.findIndex((m) => !m.texto.trim());
    if (sinTexto >= 0) {
      setActiva(sinTexto);
      return setError(`Escribe qué cambiar en la marca ${sinTexto + 1} (o bórrala).`);
    }
    if (modo === "cambios" && motivos.length === 0) return setError("Elige qué no te convenció (puede ser más de una opción).");
    if (modo === "cambios" && !comentarios.trim() && conMarcas.length === 0) return setError("Cuéntanos qué cambios necesitas.");
    // Las marcas también van como lista numerada en el texto (lo lee el vendedor en la notificación).
    const texto = [comentarios.trim(), conMarcas.length ? `Marcas en el diseño:\n${textoMarcas(conMarcas)}` : ""].filter(Boolean).join("\n\n");
    if (texto.length > 2000) return setError("Los cambios son muy largos (máximo 2000 letras). Resume un poco.");
    setEnviando(true);
    try {
      setHecho(await responderPropuestaPublica(token, { aprobada: modo === "aprobar", nombre, comentarios: texto, marcas: conMarcas, motivos }));
      await cargar();
    } catch (err) {
      setError((err as Error).message || "No se pudo enviar. Inténtalo de nuevo.");
    } finally {
      setEnviando(false);
    }
  };

  const vendedor = p.vendedor ? `tu vendedor (${p.vendedor})` : "tu vendedor";
  const marcando = modo === "cambios" && !hecho && p.pendiente && !!p.url && !p.esPdf;
  const agregarMarca = (x: number, y: number) => {
    if (marcas.length >= MAX_MARCAS) return setError(`Máximo ${MAX_MARCAS} marcas. Escribe lo demás en el texto.`);
    setError(null);
    setMarcas((m) => [...m, { x, y, texto: "" }]);
    setActiva(marcas.length);
  };
  const quitarMarca = (i: number) => {
    setMarcas((m) => m.filter((_, j) => j !== i));
    setActiva(null);
  };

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
          ) : marcando ? (
            <div className="space-y-2">
              <p className="flex items-center justify-center gap-1.5 rounded-md bg-primary/10 px-2 py-1.5 text-center text-sm font-medium text-primary">
                <MapPin className="h-4 w-4 shrink-0" /> Toca la imagen donde quieras un cambio
              </p>
              <MarcasBoceto
                src={p.url}
                alt={`Diseño versión ${p.version}`}
                marcas={marcas}
                onAgregar={agregarMarca}
                activa={activa}
                onElegir={setActiva}
              />
            </div>
          ) : (
            <a href={p.url} target="_blank" rel="noreferrer" className="block" title="Toca para verlo en grande">
              <img
                src={p.url}
                alt={`Diseño versión ${p.version}`}
                draggable={false}
                onContextMenu={(e) => e.preventDefault()}
                className="w-full max-h-[70vh] object-contain rounded-lg bg-white select-none"
              />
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
              {marcando && (
                <div className="space-y-2">
                  <p className="text-sm font-medium">Marcas en el diseño</p>
                  {marcas.length === 0 ? (
                    <p className="rounded-lg border border-dashed border-border px-3 py-3 text-sm text-muted-foreground">
                      Opcional: toca la imagen de arriba para señalar exactamente dónde va cada cambio.
                    </p>
                  ) : (
                    <ol className="space-y-2">
                      {marcas.map((m, i) => (
                        <li key={i} className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setActiva(i)}
                            aria-label={`Ver marca ${i + 1}`}
                            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white ${
                              activa === i ? "bg-red-600" : "bg-primary"
                            }`}
                          >
                            {i + 1}
                          </button>
                          <input
                            id={`ap-marca-${i}`}
                            value={m.texto}
                            maxLength={300}
                            onFocus={() => setActiva(i)}
                            onChange={(e) => setMarcas((lista) => lista.map((x, j) => (j === i ? { ...x, texto: e.target.value } : x)))}
                            placeholder="¿Qué cambiamos aquí?"
                            aria-label={`Cambio de la marca ${i + 1}`}
                            className={`${claseCampo} py-2`}
                          />
                          <button
                            type="button"
                            onClick={() => quitarMarca(i)}
                            aria-label={`Borrar la marca ${i + 1}`}
                            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-secondary"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
              )}
              {modo === "cambios" && (
                <MotivosRechazo valor={motivos} onChange={setMotivos} grande etiqueta="¿Qué no te convenció? (elige uno o varios)" />
              )}
              <div className="space-y-1.5">
                <label htmlFor="ap-comentarios" className="text-sm font-medium">
                  {modo === "cambios" ? (marcas.length ? "¿Algo más? (opcional)" : "¿Qué cambiamos?") : "Comentarios (opcional)"}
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
              {modo === "cambios" && rondas && rondas.incluidas > 0 && (
                <p
                  className={`rounded-lg px-3 py-2 text-sm ${
                    rondas.siguienteConCargo ? "bg-status-pending-bg text-status-pending-text" : "bg-secondary text-muted-foreground"
                  }`}
                >
                  {rondas.siguienteConCargo
                    ? `Tu pedido incluye ${rondas.incluidas} ronda(s) de cambios y ya se usaron. Esta ronda tiene un costo de ${pesos(rondas.precio)} + IVA; tu asesor te lo confirmará.`
                    : `Tu pedido incluye ${rondas.incluidas} ronda(s) de cambios sin costo. Esta es la ${rondas.cambios + 1}.ª: escribe todos los cambios juntos.`}
                </p>
              )}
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
      {calificacion && (calificacion.puede || calificacion.estrellas) && (hecho?.estado === "aprobada" || p.estado === "aprobada") && (
        <CalificarDiseno token={token} calificacion={calificacion} onCalificado={setCalificacion} />
      )}
      <ContactoAsesor tipo="diseno" token={token} nombre={p.vendedor} referencia={`el diseño de mi pedido ${p.folio}`} />
    </PaginaPublica>
  );
}

const TEXTO_ESTRELLAS = ["", "Muy malo", "Malo", "Regular", "Bueno", "Excelente"];

/** Calificación de 1 a 5 estrellas con comentario opcional; se puede omitir. */
function CalificarDiseno({
  token,
  calificacion,
  onCalificado,
}: {
  token: string;
  calificacion: CalificacionPublica;
  onCalificado: (c: CalificacionPublica) => void;
}) {
  const [estrellas, setEstrellas] = useState(0);
  const [comentario, setComentario] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [omitido, setOmitido] = useState(false);

  if (calificacion.estrellas) {
    return (
      <TarjetaPublica className="text-center py-6 space-y-2" aria-live="polite">
        <p className="text-2xl tracking-widest text-amber-500" aria-label={`${calificacion.estrellas} de 5 estrellas`}>
          {"★".repeat(calificacion.estrellas)}
          <span className="text-muted-foreground/40">{"★".repeat(5 - calificacion.estrellas)}</span>
        </p>
        <p className="text-sm text-muted-foreground">Gracias por calificar el diseño. Tu opinión nos ayuda a mejorar.</p>
      </TarjetaPublica>
    );
  }
  if (omitido) return null;

  const enviar = async () => {
    if (!estrellas) return setError("Toca las estrellas para calificar.");
    setError(null);
    setEnviando(true);
    try {
      await calificarDisenoPublico(token, estrellas, comentario);
      onCalificado({ puede: false, estrellas, comentario: comentario.trim() || null });
    } catch (err) {
      setError((err as Error).message || "No se pudo enviar. Inténtalo de nuevo.");
    } finally {
      setEnviando(false);
    }
  };

  return (
    <TarjetaPublica className="space-y-4">
      <div>
        <h2 className="font-semibold">¿Cómo calificas el diseño?</h2>
        <p className="text-sm text-muted-foreground">Opcional. Nos ayuda a mejorar.</p>
      </div>
      <div className="flex flex-col items-center gap-1">
        <div role="radiogroup" aria-label="Calificación" className="flex gap-1">
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={estrellas === n}
              aria-label={`${n} ${n === 1 ? "estrella" : "estrellas"}: ${TEXTO_ESTRELLAS[n]}`}
              onClick={() => {
                setEstrellas(n);
                setError(null);
              }}
              className="flex h-12 w-12 items-center justify-center rounded-lg hover:bg-secondary"
            >
              <Star className={`h-9 w-9 ${n <= estrellas ? "fill-amber-400 text-amber-500" : "text-muted-foreground/50"}`} />
            </button>
          ))}
        </div>
        <p className="h-5 text-sm font-medium">{TEXTO_ESTRELLAS[estrellas]}</p>
      </div>
      {estrellas > 0 && (
        <div className="space-y-1.5">
          <label htmlFor="ap-calificacion" className="text-sm font-medium">
            {estrellas <= 3 ? "¿Qué podríamos mejorar? (opcional)" : "Comentario (opcional)"}
          </label>
          <textarea
            id="ap-calificacion"
            rows={2}
            maxLength={500}
            value={comentario}
            onChange={(e) => setComentario(e.target.value)}
            className={claseCampo}
          />
        </div>
      )}
      {error && (
        <p className="text-sm text-status-pending-text" role="alert">
          {error}
        </p>
      )}
      <div className="flex gap-3">
        <button
          type="button"
          onClick={() => setOmitido(true)}
          disabled={enviando}
          className="flex-1 py-3 rounded-lg border border-border font-medium text-muted-foreground"
        >
          Ahora no
        </button>
        <button
          type="button"
          onClick={() => void enviar()}
          disabled={enviando}
          className="flex-[2] py-3 rounded-lg bg-primary text-primary-foreground font-medium disabled:opacity-60 flex items-center justify-center gap-2"
        >
          {enviando && <Loader2 className="w-4 h-4 animate-spin" />}
          Enviar calificación
        </button>
      </div>
    </TarjetaPublica>
  );
}
