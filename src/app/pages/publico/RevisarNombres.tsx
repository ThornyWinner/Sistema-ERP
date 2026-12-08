/**
 * RevisarNombres.tsx — Página pública para que el cliente revise la ortografía de los
 * nombres y números que se estampan en sus prendas (ruta /revisar-nombres/:token, sin
 * iniciar sesión; pensada para celular). El token es el del seguimiento del pedido.
 *
 * Por cada prenda con nombre o número muestra la lista (talla, nombre, número, persona)
 * y dos botones: «Todo está correcto» o «Hay que corregir algo» con un texto. Se avisa
 * al vendedor y a Diseño (public.confirmar_estampado_publico en
 * sql/diseno_estampado_confirmacion.sql). Si después alguien cambia la lista, la prenda
 * vuelve a pedir confirmación.
 */
import { useCallback, useEffect, useState } from "react";
import { useParams } from "react-router";
import { AlertTriangle, CheckCircle2, Loader2, XCircle } from "lucide-react";
import PaginaPublica, { TarjetaPublica } from "../../components/PaginaPublica";
import ContactoAsesor from "../../components/ContactoAsesor";
import {
  cargarRevisionNombres,
  numerosRepetidos,
  responderRevisionNombres,
  type PrendaRevision,
  type RevisionNombres as Revision,
} from "../../lib/estampado";
import { formatFecha } from "../../lib/fechas";

const claseCampo =
  "w-full px-3 py-3 bg-input-background border border-border rounded-lg focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 text-base";

const CLAVE_QUIEN = "revisar-nombres:quien";

export default function RevisarNombres() {
  const { token = "" } = useParams();
  const [datos, setDatos] = useState<Revision | null>(null);
  const [estado, setEstado] = useState<"cargando" | "listo" | "no_existe" | "error">("cargando");
  const [quien, setQuien] = useState(() => {
    try {
      return localStorage.getItem(CLAVE_QUIEN) ?? "";
    } catch {
      return "";
    }
  });

  const cargar = useCallback(async () => {
    if (!/^[0-9a-f-]{36}$/i.test(token)) {
      setEstado("no_existe");
      return;
    }
    try {
      const d = await cargarRevisionNombres(token);
      setDatos(d);
      setEstado(d ? "listo" : "no_existe");
    } catch {
      setEstado("error");
    }
  }, [token]);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  useEffect(() => {
    document.title = datos ? `Revisa los nombres — ${datos.folio}` : "Revisa los nombres";
  }, [datos]);

  if (estado !== "listo" || !datos) {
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
              <h1 className="text-xl font-semibold">{estado === "error" ? "No pudimos abrir la página" : "Enlace no válido"}</h1>
              <p className="text-sm text-muted-foreground">
                {estado === "error"
                  ? "Revisa tu conexión e inténtalo de nuevo."
                  : "El pedido ya se cerró o el enlace no es correcto. Pide el enlace a la persona que te lo envió."}
              </p>
            </>
          )}
        </TarjetaPublica>
      </PaginaPublica>
    );
  }

  const prendas = datos.prendas.filter((p) => p.personas.length > 0);
  const guardarQuien = (v: string) => {
    setQuien(v);
    try {
      localStorage.setItem(CLAVE_QUIEN, v);
    } catch {
      /* sin almacenamiento local */
    }
  };

  return (
    <PaginaPublica empresa={datos.empresa}>
      <TarjetaPublica className="space-y-3">
        <p className="text-xs text-muted-foreground">
          Pedido {datos.folio}
          {datos.cliente ? ` · ${datos.cliente}` : ""}
        </p>
        <h1 className="text-xl sm:text-2xl font-semibold leading-tight">Revisa los nombres y números</h1>
        <p className="text-sm text-muted-foreground">
          Esto es exactamente lo que vamos a bordar o estampar en cada prenda. Revisa que cada nombre esté bien escrito (acentos,
          mayúsculas, apellidos) antes de que entre a producción.
        </p>
        <div>
          <label htmlFor="quien" className="block text-sm font-medium mb-1">
            Tu nombre
          </label>
          <input
            id="quien"
            value={quien}
            onChange={(e) => guardarQuien(e.target.value)}
            maxLength={120}
            autoComplete="name"
            className={claseCampo}
            placeholder="Quién revisa"
          />
        </div>
      </TarjetaPublica>

      {prendas.length === 0 ? (
        <TarjetaPublica className="text-center py-8 space-y-2">
          <CheckCircle2 className="w-9 h-9 mx-auto text-muted-foreground" />
          <h2 className="font-semibold">Todavía no hay nombres capturados</h2>
          <p className="text-sm text-muted-foreground">Cuando tu personal capture sus tallas y nombres, aparecerán aquí.</p>
        </TarjetaPublica>
      ) : (
        prendas.map((p) => (
          <PrendaCliente key={`${p.listaId}-${p.clave}`} token={token} prenda={p} quien={quien} onRespondido={cargar} />
        ))
      )}
      <ContactoAsesor tipo="pedido" token={token} nombre={datos.vendedor} referencia={`los nombres de mi pedido ${datos.folio}`} />
    </PaginaPublica>
  );
}

function PrendaCliente({
  token,
  prenda,
  quien,
  onRespondido,
}: {
  token: string;
  prenda: PrendaRevision;
  quien: string;
  onRespondido: () => Promise<void>;
}) {
  const [corrigiendo, setCorrigiendo] = useState(false);
  const [texto, setTexto] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const estado = prenda.estado;
  const repetidos = numerosRepetidos(prenda.personas.map((x) => ({ persona: x.persona, area: "", talla: x.talla, nombre: x.nombre ?? "", numero: x.numero ?? "" })));
  const faltan = prenda.personas.filter((x) => (prenda.estampaNombre && !x.nombre) || (prenda.estampaNumero && !x.numero)).length;

  const responder = async (correcto: boolean) => {
    setError(null);
    if (quien.trim().length < 2) {
      setError("Escribe tu nombre arriba antes de responder.");
      return;
    }
    if (!correcto && texto.trim().length < 3) {
      setError("Escribe qué hay que corregir.");
      return;
    }
    setEnviando(true);
    try {
      await responderRevisionNombres({ token, listaId: prenda.listaId, clave: prenda.clave, correcto, quien: quien.trim(), observacion: correcto ? undefined : texto.trim() });
      setTexto("");
      setCorrigiendo(false);
      await onRespondido();
    } catch (e) {
      setError((e as Error).message || "No se pudo enviar. Inténtalo de nuevo.");
    } finally {
      setEnviando(false);
    }
  };

  return (
    <TarjetaPublica className="space-y-4">
      <div>
        <h2 className="font-semibold">
          {prenda.nombre}
          {prenda.color && <span className="font-normal text-muted-foreground"> · {prenda.color}</span>}
        </h2>
        <p className="text-sm text-muted-foreground">{prenda.personas.length} prenda(s)</p>
      </div>

      {estado.estado === "confirmado" && (
        <p className="flex items-start gap-2 rounded-lg bg-status-completed-bg p-3 text-sm text-status-completed-text">
          <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
          <span>
            Confirmado{estado.confirmadoPor ? ` (${estado.confirmadoPor.replace(/^Cliente: /, "")})` : ""}
            {estado.confirmadoAt ? ` el ${formatFecha(estado.confirmadoAt, { day: "numeric", month: "long" })}` : ""}. ¡Gracias!
          </span>
        </p>
      )}
      {estado.estado === "observado" && (
        <p className="flex items-start gap-2 rounded-lg bg-status-pending-bg p-3 text-sm text-status-pending-text">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>
            Recibimos tu corrección: «{estado.observacion}». Cuando la hagamos, revisa otra vez y confirma.
          </span>
        </p>
      )}
      {estado.estado === "cambio" && (
        <p className="flex items-start gap-2 rounded-lg bg-status-pending-bg p-3 text-sm text-status-pending-text">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" /> La lista cambió desde que la confirmaste. Revísala de nuevo, por favor.
        </p>
      )}
      {(faltan > 0 || repetidos.size > 0) && (
        <p className="flex items-start gap-2 text-sm font-medium text-status-pending-text">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          {[faltan > 0 && `${faltan} persona(s) sin ${prenda.estampaNombre ? "nombre" : "número"}`, repetidos.size > 0 && `número repetido: ${[...repetidos].join(", ")}`]
            .filter(Boolean)
            .join(" · ")}
        </p>
      )}

      <ul className="divide-y divide-border rounded-lg border border-border">
        {prenda.personas.map((x, i) => (
          <li key={i} className="flex items-center gap-3 px-3 py-2.5">
            <span className="w-12 shrink-0 text-sm font-semibold">{x.talla}</span>
            <span className="min-w-0 flex-1">
              {prenda.estampaNombre && (
                <span className="block text-lg font-semibold tracking-wide break-words">
                  {x.nombre || <span className="text-sm text-status-pending-text">Sin nombre</span>}
                </span>
              )}
              <span className="block text-xs text-muted-foreground">{x.persona}</span>
            </span>
            {prenda.estampaNumero && (
              <span className={`shrink-0 text-2xl font-bold ${x.numero && repetidos.has(x.numero) ? "text-status-pending-text" : ""}`}>
                {x.numero || <span className="text-sm text-status-pending-text">Sin número</span>}
              </span>
            )}
          </li>
        ))}
      </ul>

      {estado.estado !== "confirmado" && (
        <div className="space-y-3">
          {corrigiendo && (
            <div>
              <label htmlFor={`corr-${prenda.listaId}-${prenda.clave}`} className="block text-sm font-medium mb-1">
                ¿Qué hay que corregir?
              </label>
              <textarea
                id={`corr-${prenda.listaId}-${prenda.clave}`}
                value={texto}
                onChange={(e) => setTexto(e.target.value)}
                rows={3}
                maxLength={1000}
                className={claseCampo}
                placeholder="Por ejemplo: «José Ramírez» lleva acento en la é; el número de Ana es 7, no 1."
              />
            </div>
          )}
          {error && (
            <p role="alert" className="text-sm text-red-600 dark:text-red-400">
              {error}
            </p>
          )}
          <div className="grid gap-2 sm:grid-cols-2">
            {!corrigiendo ? (
              <>
                <button
                  type="button"
                  disabled={enviando}
                  onClick={() => void responder(true)}
                  className="w-full px-5 py-4 bg-primary text-primary-foreground rounded-xl text-base font-semibold disabled:opacity-60"
                >
                  {enviando ? "Enviando…" : "Todo está correcto"}
                </button>
                <button
                  type="button"
                  disabled={enviando}
                  onClick={() => setCorrigiendo(true)}
                  className="w-full px-5 py-4 border border-border rounded-xl text-base font-semibold hover:bg-secondary disabled:opacity-60"
                >
                  Hay que corregir algo
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  disabled={enviando}
                  onClick={() => void responder(false)}
                  className="w-full px-5 py-4 bg-primary text-primary-foreground rounded-xl text-base font-semibold disabled:opacity-60"
                >
                  {enviando ? "Enviando…" : "Enviar corrección"}
                </button>
                <button
                  type="button"
                  disabled={enviando}
                  onClick={() => {
                    setCorrigiendo(false);
                    setError(null);
                  }}
                  className="w-full px-5 py-4 border border-border rounded-xl text-base font-semibold hover:bg-secondary disabled:opacity-60"
                >
                  Cancelar
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </TarjetaPublica>
  );
}
