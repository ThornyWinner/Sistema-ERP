/**
 * CapturaTallas.tsx — Página pública para que cada empleado del cliente elija su talla
 * (ruta /captura-tallas/:token, sin iniciar sesión; pensada para celular).
 *
 * Escribe su nombre (y área, opcional) y toca su talla de cada prenda (o "No la uso").
 * Si vuelve a mandar el mismo nombre, se actualiza su respuesta. Al terminar puede
 * capturar a otra persona desde el mismo teléfono. Los datos van por
 * public.registrar_tallas_publica (sql/listas_tallas.sql), que valida todo.
 *
 * Si el vendedor precargó la lista con el padrón del cliente (sql/herramientas_vendedor.sql),
 * arriba aparece "Confirma tus tallas": la persona toca su nombre, se llenan las tallas
 * que tenía y solo las confirma o las cambia.
 *
 * Si una prenda lleva nombre o número estampado (sql/diseno_archivos_estampado.sql), al
 * elegir su talla aparece dónde escribirlos; son obligatorios para esa prenda.
 */
import { useCallback, useEffect, useState } from "react";
import { useParams } from "react-router";
import { CheckCircle2, History, Loader2, Search, Users, XCircle } from "lucide-react";
import PaginaPublica, { TarjetaPublica } from "../../components/PaginaPublica";
import ContactoAsesor from "../../components/ContactoAsesor";
import { cargarListaPublica, registrarTallasPublica, type ListaPublica } from "../../lib/listasTallas";
import { formatFecha } from "../../lib/fechas";

const claseCampo =
  "w-full px-3 py-3 bg-input-background border border-border rounded-lg focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 text-base";

export default function CapturaTallas() {
  const { token = "" } = useParams();
  const [lista, setLista] = useState<ListaPublica | null>(null);
  const [estado, setEstado] = useState<"cargando" | "listo" | "no_existe" | "error">("cargando");
  const [nombre, setNombre] = useState("");
  const [area, setArea] = useState("");
  const [notas, setNotas] = useState("");
  const [tallas, setTallas] = useState<Record<string, string>>({});
  const [estampado, setEstampado] = useState<Record<string, { nombre?: string; numero?: string }>>({});
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hecho, setHecho] = useState<{
    nombre: string;
    actualizado: boolean;
    tallas: Record<string, string>;
    estampado: Record<string, { nombre?: string; numero?: string }>;
  } | null>(null);
  const [verCapturados, setVerCapturados] = useState(false);
  /** Nombre de la persona precargada que está confirmando (null = captura nueva). */
  const [confirmando, setConfirmando] = useState<string | null>(null);
  const [filtroNombre, setFiltroNombre] = useState("");

  const cargar = useCallback(async () => {
    if (!/^[0-9a-f-]{36}$/i.test(token)) {
      setEstado("no_existe");
      return;
    }
    try {
      const l = await cargarListaPublica(token);
      setLista(l);
      setEstado(l ? "listo" : "no_existe");
    } catch {
      setEstado("error");
    }
  }, [token]);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  useEffect(() => {
    document.title = lista ? `Tallas — ${lista.titulo}` : "Captura de tallas";
  }, [lista]);

  if (estado !== "listo" || !lista) {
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
              <h1 className="text-xl font-semibold">{estado === "error" ? "No pudimos abrir la lista" : "Enlace no válido"}</h1>
              <p className="text-sm text-muted-foreground">
                {estado === "error"
                  ? "Revisa tu conexión e inténtalo de nuevo."
                  : "Pide el enlace correcto a la persona que te lo envió."}
              </p>
            </>
          )}
        </TarjetaPublica>
      </PaginaPublica>
    );
  }

  const yaCapturado = !!nombre.trim() && lista.capturados.some((c) => c.trim().toLowerCase() === nombre.trim().replace(/\s+/g, " ").toLowerCase());
  const elegidas = Object.values(tallas).filter(Boolean).length;
  const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
  const porConfirmar = lista.porConfirmar.filter((p) => !filtroNombre.trim() || norm(p.nombre).includes(norm(filtroNombre)));

  /** Llena el formulario con las tallas que la persona tenía en el padrón. */
  const elegirPrecargada = (p: ListaPublica["porConfirmar"][number]) => {
    const validas = Object.fromEntries(
      lista.productos.filter((x) => p.tallas[x.clave] && x.tallas.includes(p.tallas[x.clave])).map((x) => [x.clave, p.tallas[x.clave]])
    );
    setNombre(p.nombre);
    setArea(p.area ?? "");
    setTallas(validas);
    setEstampado(p.estampado ?? {});
    setConfirmando(p.nombre);
    setError(null);
    window.setTimeout(() => document.getElementById("form-tallas")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  };

  const enviar = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (nombre.trim().length < 2) {
      setError("Escribe tu nombre completo.");
      return;
    }
    if (elegidas === 0) {
      setError("Elige la talla de al menos una prenda.");
      return;
    }
    for (const p of lista.productos) {
      if (!tallas[p.clave]) continue;
      const e = estampado[p.clave] ?? {};
      if (p.estampaNombre && !e.nombre?.trim()) {
        setError(`Escribe el nombre que va en tu ${p.nombre}.`);
        return;
      }
      if (p.estampaNumero && !/^[0-9]{1,3}$/.test(e.numero?.trim() ?? "")) {
        setError(`Escribe tu número (1 a 3 dígitos) para ${p.nombre}.`);
        return;
      }
    }
    setEnviando(true);
    try {
      const r = await registrarTallasPublica(token, { nombre, area, tallas, notas, estampado });
      setHecho({ ...r, tallas, estampado });
      setConfirmando(null);
      setFiltroNombre("");
      await cargar();
    } catch (err) {
      setError((err as Error).message || "No se pudo guardar. Inténtalo de nuevo.");
    } finally {
      setEnviando(false);
    }
  };

  const otraPersona = () => {
    setHecho(null);
    setConfirmando(null);
    setNombre("");
    setArea("");
    setNotas("");
    setTallas({});
    setEstampado({});
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  return (
    <PaginaPublica empresa={lista.empresa}>
      <TarjetaPublica className="space-y-2">
        <p className="text-xs text-muted-foreground">{lista.cliente}</p>
        <h1 className="text-xl sm:text-2xl font-semibold leading-tight">{lista.titulo}</h1>
        {lista.instrucciones && <p className="text-sm whitespace-pre-line">{lista.instrucciones}</p>}
        {lista.cierra && lista.abierta && (
          <p className="text-sm text-muted-foreground">Fecha límite: {formatFecha(lista.cierra, { weekday: "long", day: "numeric", month: "long" })}</p>
        )}
        {lista.capturados.length > 0 && (
          <div className="pt-1">
            <button
              type="button"
              onClick={() => setVerCapturados((v) => !v)}
              className="flex items-center gap-1.5 text-sm text-primary"
              aria-expanded={verCapturados}
            >
              <Users className="w-4 h-4" />
              {lista.capturados.length} persona{lista.capturados.length === 1 ? "" : "s"} ya capturaron
            </button>
            {verCapturados && <p className="mt-2 text-xs text-muted-foreground">{lista.capturados.join(", ")}</p>}
          </div>
        )}
      </TarjetaPublica>

      {!lista.abierta ? (
        <TarjetaPublica className="text-center py-8 space-y-2">
          <XCircle className="w-9 h-9 mx-auto text-muted-foreground" />
          <h2 className="font-semibold">La lista ya se cerró</h2>
          <p className="text-sm text-muted-foreground">Si te faltó capturar o quieres cambiar tu talla, avisa a tu contacto.</p>
        </TarjetaPublica>
      ) : hecho ? (
        <TarjetaPublica className="text-center py-8 space-y-3" aria-live="polite">
          <CheckCircle2 className="w-12 h-12 mx-auto text-status-completed" />
          <h2 className="text-lg font-semibold">
            {hecho.actualizado ? "Actualizamos tus tallas" : "¡Listo!"}, {hecho.nombre}
          </h2>
          <ul className="text-sm space-y-1">
            {lista.productos
              .filter((p) => hecho.tallas[p.clave])
              .map((p) => (
                <li key={p.clave}>
                  {p.nombre}
                  {p.color ? ` (${p.color})` : ""}: <strong>{hecho.tallas[p.clave]}</strong>
                  {(hecho.estampado[p.clave]?.nombre || hecho.estampado[p.clave]?.numero) && (
                    <span className="text-muted-foreground">
                      {" "}
                      · {[hecho.estampado[p.clave]?.nombre, hecho.estampado[p.clave]?.numero && `#${hecho.estampado[p.clave]?.numero}`]
                        .filter(Boolean)
                        .join(" ")}
                    </span>
                  )}
                </li>
              ))}
          </ul>
          <button
            type="button"
            onClick={otraPersona}
            className="mt-2 w-full sm:w-auto px-5 py-3 bg-primary text-primary-foreground rounded-lg font-medium"
          >
            {lista.porConfirmar.length > 0 ? "Confirmar o capturar a otra persona" : "Capturar a otra persona"}
          </button>
        </TarjetaPublica>
      ) : (
        <>
        {lista.porConfirmar.length > 0 && !confirmando && (
          <TarjetaPublica className="space-y-3">
            <div>
              <h2 className="font-semibold flex items-center gap-2">
                <History className="w-5 h-5 text-primary" /> Confirma tus tallas
              </h2>
              <p className="text-sm text-muted-foreground mt-1">
                Ya tenemos las tallas de {lista.porConfirmar.length} persona{lista.porConfirmar.length === 1 ? "" : "s"} de pedidos
                anteriores. Si estás aquí, toca tu nombre: solo revisa y confirma (o cambia lo que haga falta).
              </p>
            </div>
            {lista.porConfirmar.length > 8 && (
              <div className="relative">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <input
                  value={filtroNombre}
                  onChange={(e) => setFiltroNombre(e.target.value)}
                  className={`${claseCampo} pl-9`}
                  placeholder="Busca tu nombre"
                  aria-label="Busca tu nombre"
                />
              </div>
            )}
            <div className="flex flex-wrap gap-2 max-h-72 overflow-y-auto">
              {porConfirmar.map((p) => (
                <button
                  key={p.nombre}
                  type="button"
                  onClick={() => elegirPrecargada(p)}
                  className="min-h-11 px-3 py-2 rounded-lg border border-border hover:bg-secondary text-left text-sm"
                >
                  <span className="font-medium">{p.nombre}</span>
                  {p.area && <span className="block text-xs text-muted-foreground">{p.area}</span>}
                </button>
              ))}
              {porConfirmar.length === 0 && <p className="text-sm text-muted-foreground">No encontramos ese nombre; captúrate abajo.</p>}
            </div>
            <p className="text-xs text-muted-foreground">¿No apareces? Llena tus datos abajo.</p>
          </TarjetaPublica>
        )}
        <form id="form-tallas" onSubmit={enviar} className="space-y-4 scroll-mt-4" noValidate>
          {confirmando && (
            <TarjetaPublica className="space-y-2 border-primary/40 bg-primary/5">
              <p className="font-semibold">Hola, {confirmando}: estas son las tallas que teníamos</p>
              <p className="text-sm text-muted-foreground">
                Si están bien, toca «Confirmar mis tallas». Si alguna cambió, tócala abajo antes de enviar.
              </p>
              <button type="button" onClick={otraPersona} className="text-sm text-primary">
                No soy yo
              </button>
            </TarjetaPublica>
          )}
          <TarjetaPublica className="space-y-3">
            <div>
              <label htmlFor="nombre" className="block text-sm font-medium mb-1">
                Nombre completo *
              </label>
              <input
                id="nombre"
                value={nombre}
                onChange={(e) => setNombre(e.target.value)}
                className={claseCampo}
                autoComplete="name"
                maxLength={120}
                required
              />
              {!confirmando &&
                (() => {
                  const previa = lista.porConfirmar.find((p) => norm(p.nombre) === norm(nombre.replace(/\s+/g, " ")));
                  return previa ? (
                    <button type="button" onClick={() => elegirPrecargada(previa)} className="mt-1 text-xs text-primary text-left">
                      Ya tenemos tus tallas de un pedido anterior: toca aquí para usarlas.
                    </button>
                  ) : null;
                })()}
              {yaCapturado && (
                <p className="mt-1 text-xs text-muted-foreground">
                  Ya hay tallas a este nombre; si envías, se reemplazan por las nuevas.
                </p>
              )}
            </div>
            <div>
              <label htmlFor="area" className="block text-sm font-medium mb-1">
                Área o puesto <span className="text-muted-foreground font-normal">(opcional)</span>
              </label>
              <input id="area" value={area} onChange={(e) => setArea(e.target.value)} className={claseCampo} maxLength={120} />
            </div>
          </TarjetaPublica>

          {lista.productos.map((p) => (
            <TarjetaPublica key={p.clave}>
              <fieldset>
                <legend className="font-semibold">
                  {p.nombre}
                  {p.color && <span className="font-normal text-muted-foreground"> · {p.color}</span>}
                </legend>
                <div className="mt-3 grid grid-cols-4 sm:grid-cols-6 gap-2">
                  {p.tallas.map((t) => {
                    const activa = tallas[p.clave] === t;
                    return (
                      <button
                        key={t}
                        type="button"
                        aria-pressed={activa}
                        onClick={() => setTallas({ ...tallas, [p.clave]: activa ? "" : t })}
                        className={`min-h-12 rounded-lg border text-base font-medium transition-colors ${
                          activa ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-secondary"
                        }`}
                      >
                        {t}
                      </button>
                    );
                  })}
                </div>
                {tallas[p.clave] && (p.estampaNombre || p.estampaNumero) && (
                  <div className="mt-3 grid grid-cols-3 gap-2">
                    {p.estampaNombre && (
                      <div className={p.estampaNumero ? "col-span-2" : "col-span-3"}>
                        <label htmlFor={`est-n-${p.clave}`} className="block text-sm font-medium mb-1">
                          Nombre en la prenda *
                        </label>
                        <input
                          id={`est-n-${p.clave}`}
                          value={estampado[p.clave]?.nombre ?? ""}
                          onChange={(e) => setEstampado({ ...estampado, [p.clave]: { ...estampado[p.clave], nombre: e.target.value } })}
                          className={claseCampo}
                          maxLength={20}
                          placeholder="Como quieres que aparezca"
                          autoCapitalize="characters"
                        />
                      </div>
                    )}
                    {p.estampaNumero && (
                      <div className={p.estampaNombre ? "" : "col-span-1"}>
                        <label htmlFor={`est-u-${p.clave}`} className="block text-sm font-medium mb-1">
                          Número *
                        </label>
                        <input
                          id={`est-u-${p.clave}`}
                          value={estampado[p.clave]?.numero ?? ""}
                          onChange={(e) =>
                            setEstampado({ ...estampado, [p.clave]: { ...estampado[p.clave], numero: e.target.value.replace(/\D/g, "").slice(0, 3) } })
                          }
                          className={claseCampo}
                          inputMode="numeric"
                          maxLength={3}
                          placeholder="00"
                        />
                      </div>
                    )}
                  </div>
                )}
                {!tallas[p.clave] && lista.productos.length > 1 && (
                  <p className="mt-2 text-xs text-muted-foreground">Si no usas esta prenda, déjala sin elegir.</p>
                )}
              </fieldset>
            </TarjetaPublica>
          ))}

          <TarjetaPublica>
            <label htmlFor="notas" className="block text-sm font-medium mb-1">
              Comentarios <span className="text-muted-foreground font-normal">(opcional)</span>
            </label>
            <input
              id="notas"
              value={notas}
              onChange={(e) => setNotas(e.target.value)}
              className={claseCampo}
              maxLength={300}
              placeholder="Ej: manga larga, más largo de lo normal…"
            />
          </TarjetaPublica>

          {error && (
            <p role="alert" className="text-sm text-red-600 dark:text-red-400 text-center">
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={enviando}
            className="w-full px-5 py-4 bg-primary text-primary-foreground rounded-xl text-base font-semibold disabled:opacity-60"
          >
            {enviando ? "Enviando…" : `${confirmando ? "Confirmar mis tallas" : "Enviar mis tallas"}${elegidas ? ` (${elegidas})` : ""}`}
          </button>
        </form>
        </>
      )}
      <ContactoAsesor tipo="tallas" token={token} referencia={`la lista de tallas «${lista.titulo}»`} />
    </PaginaPublica>
  );
}
