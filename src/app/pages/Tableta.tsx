/**
 * Tableta.tsx — Reporte diario de producción en la tableta del taller (ruta /tableta).
 *
 * La tableta se deja con la sesión abierta con la cuenta del taller (rol sublimador,
 * cortador, costurera o bordador). Al final del día cada persona:
 *   1. Toca su nombre.
 *   2. Escribe su PIN de 4 números.
 *   3. Pone cuántas piezas terminó de cada trabajo (− / + / "Todas" o el teclado).
 *   4. Revisa y envía. La BD suma las piezas al avance del taller (sql/reporte_produccion.sql).
 *
 * Dos modos (talleres.modo_reporte, se cambia en Producción por persona):
 *  - sencillo  (Sublimación, Corte, Costura; personal de 50 años o más): letra muy
 *    grande, solo cantidades, sin escribir nada.
 *  - detallado (Bordado): además la máquina de cada trabajo, logos digitalizados y notas.
 *
 * El admin primario puede abrir la tableta de cualquier taller (?taller=costura) y
 * capturar a nombre de alguien sin su PIN (queda marcado como "captura").
 *
 * Sublimación, Corte y Bordado tienen en cada trabajo el botón «Error en el diseño»: se
 * elige qué está mal (mosaicos grandes) y el producto regresa a Diseño con el aviso
 * (sql/diseno_marcas_errores_tiempos.sql).
 *
 * Bordado (modo detallado) tiene además «Pieza dañada»: cuántas piezas, qué les pasó
 * (mosaicos grandes), la máquina y una nota; avisa al encargado y, si la prenda es del
 * cliente, al vendedor (sql/bordado_mejoras.sql, lib/mermas.ts).
 *
 * Mientras está abierta mantiene viva la sesión (no aplica el cierre por inactividad de
 * 30 min) y, si nadie la toca en 2 minutos, regresa a la lista de nombres.
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { useCambiosEnVivo } from "../lib/enVivo";
import { useNavigate, useSearchParams } from "react-router";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  Delete,
  Expand,
  Loader2,
  ShieldAlert,
  Lock,
  Minus,
  PenLine,
  Plus,
  RefreshCw,
  Trash2,
  UserRound,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { rutaInicio } from "../utils/permissions";
import { registrarActividadAhora } from "../hooks/useSesionInactividad";
import { NOMBRE_TALLER } from "../lib/avanceProduccion";
import { formatFecha } from "../lib/fechas";
import { CAUSAS_MERMA, reportarMerma, type CausaMerma } from "../lib/mermas";
import {
  NOMBRE_TALLER_ERROR,
  TIPOS_ERROR,
  erroresAbiertosDeTrabajos,
  reportarErrorDiseno,
  textoTipoError,
  type TallerErrorDiseno,
  type TipoErrorDiseno,
} from "../lib/erroresDiseno";
import {
  NOMBRE_TALLER_TABLETA,
  TALLERES_TABLETA,
  cargarTableta,
  entrarTableta,
  enviarReporte,
  faltan,
  mensajeError,
  textoAnterior,
  yaLlego,
  type DatosTableta,
  type PartidaEnvio,
  type PersonaTableta,
  type RenglonHoy,
  type TallerTableta,
  type TrabajoTableta,
} from "../lib/reporteProduccion";

/** Sin tocar la pantalla este tiempo, vuelve a la lista de nombres (borra el PIN). */
const INACTIVO_MS = 2 * 60 * 1000;
/** Después de enviar, regresa sola a la lista de nombres. */
const REGRESO_LISTO_MS = 12 * 1000;

type Paso = "personas" | "pin" | "trabajos" | "confirmar" | "listo";

interface Sesion {
  persona: PersonaTableta;
  /** null = captura del admin sin PIN. */
  pin: string | null;
  trabajos: TrabajoTableta[];
  hoy: RenglonHoy[];
  piezasSemana: number;
}

interface Digitalizacion {
  id: number;
  descripcion: string;
  cliente: string;
  cantidad: number;
}

interface ResultadoEnvio {
  piezas: number;
  hoy: RenglonHoy[];
  piezasSemana: number;
}

const nuevaClave = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) =>
        (Number(c) ^ (Math.random() * 16) >> (Number(c) / 4)).toString(16)
      );

const iniciales = (nombre: string) =>
  nombre
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("");

/** Color fijo por persona para reconocer su botón sin leer. */
const COLORES_PERSONA = [
  "bg-sky-600", "bg-emerald-600", "bg-amber-600", "bg-rose-600",
  "bg-violet-600", "bg-teal-600", "bg-orange-600", "bg-indigo-600",
];
const colorPersona = (id: string) =>
  COLORES_PERSONA[[...id].reduce((s, c) => s + c.charCodeAt(0), 0) % COLORES_PERSONA.length];

export default function Tableta() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const esAdmin = user?.rol === "admin_primario";
  // Las cuentas de taller entran a su Dashboard y vienen aquí al terminar el turno: pueden regresar.
  const conInicio = !!user && rutaInicio(user.rol) === "/";
  const tallerParam = (params.get("taller") as TallerTableta | null) ?? null;
  const tallerPedido = tallerParam && TALLERES_TABLETA.includes(tallerParam) ? tallerParam : null;

  const [datos, setDatos] = useState<DatosTableta | null>(null);
  const [cargando, setCargando] = useState(true);
  const [errorCarga, setErrorCarga] = useState<string | null>(null);

  const [paso, setPaso] = useState<Paso>("personas");
  const [persona, setPersona] = useState<PersonaTableta | null>(null);
  const [sesion, setSesion] = useState<Sesion | null>(null);
  const [cantidades, setCantidades] = useState<Record<string, number>>({});
  const [maquinas, setMaquinas] = useState<Record<string, string>>({});
  const [digitalizaciones, setDigitalizaciones] = useState<Digitalizacion[]>([]);
  const [notas, setNotas] = useState("");
  const [resultado, setResultado] = useState<ResultadoEnvio | null>(null);
  const claveRef = useRef<string | null>(null);
  // Errores de diseño ya reportados (abiertos) por trabajo, y el trabajo que se está reportando.
  const [errores, setErrores] = useState<Map<string, TipoErrorDiseno[]>>(new Map());
  const [reportando, setReportando] = useState<TrabajoTableta | null>(null);
  // Piezas dañadas reportadas en esta sesión por trabajo, y el trabajo que se está reportando.
  const [danadas, setDanadas] = useState<Map<string, number>>(new Map());
  const [danando, setDanando] = useState<TrabajoTableta | null>(null);

  const sencillo = datos?.taller.modo !== "detallado";

  const cargar = useCallback(async () => {
    if (esAdmin && !tallerPedido) {
      setCargando(false);
      return;
    }
    setCargando(true);
    setErrorCarga(null);
    try {
      setDatos(await cargarTableta(tallerPedido));
    } catch (e) {
      setErrorCarga(mensajeError(e));
    } finally {
      setCargando(false);
    }
  }, [esAdmin, tallerPedido]);

  // En vivo: lo que otros cambian se ve sin recargar (sql/sistema_en_vivo.sql).
  useCambiosEnVivo("tableta", [{ tabla: "produccion_taller" }, { tabla: "reportes_produccion" }, { tabla: "mermas_produccion" }, { tabla: "errores_diseno" }, { tabla: "archivos_produccion" }], () => void cargar(), paso === "personas");
  useEffect(() => {
    void cargar();
  }, [cargar]);

  // La tableta es un equipo fijo del taller: la sesión no debe cerrarse por inactividad.
  useEffect(() => {
    registrarActividadAhora();
    const t = window.setInterval(registrarActividadAhora, 60 * 1000);
    return () => window.clearInterval(t);
  }, []);

  const reiniciar = useCallback(() => {
    setPaso("personas");
    setPersona(null);
    setSesion(null);
    setCantidades({});
    setMaquinas({});
    setDigitalizaciones([]);
    setNotas("");
    setResultado(null);
    setErrores(new Map());
    setReportando(null);
    setDanadas(new Map());
    setDanando(null);
    claveRef.current = null;
    void cargar();
  }, [cargar]);

  // Sin tocar la pantalla 2 minutos (con alguien dentro), regresa al inicio.
  useEffect(() => {
    if (paso === "personas" || paso === "listo") return;
    let t = window.setTimeout(reiniciar, INACTIVO_MS);
    const reset = () => {
      window.clearTimeout(t);
      t = window.setTimeout(reiniciar, INACTIVO_MS);
    };
    const eventos = ["pointerdown", "keydown", "scroll", "touchstart"] as const;
    eventos.forEach((e) => window.addEventListener(e, reset, { passive: true }));
    return () => {
      window.clearTimeout(t);
      eventos.forEach((e) => window.removeEventListener(e, reset));
    };
  }, [paso, reiniciar]);

  useEffect(() => {
    if (paso !== "listo") return;
    const t = window.setTimeout(reiniciar, REGRESO_LISTO_MS);
    return () => window.clearTimeout(t);
  }, [paso, reiniciar]);

  const entrar = async (p: PersonaTableta, pin: string | null): Promise<string | null> => {
    if (!datos) return "Sin datos del taller";
    try {
      const r = await entrarTableta(datos.taller.nombre, p.id, pin);
      if (!r.ok) return r.error;
      setSesion({ persona: p, pin, trabajos: r.trabajos, hoy: r.hoy, piezasSemana: r.piezas_semana });
      setPaso("trabajos");
      void erroresAbiertosDeTrabajos(r.trabajos.map((t) => t.id)).then(setErrores);
      return null;
    } catch (e) {
      return mensajeError(e);
    }
  };

  const partidas = useMemo<PartidaEnvio[]>(() => {
    const piezas: PartidaEnvio[] = Object.entries(cantidades)
      .filter(([, n]) => n > 0)
      .map(([id, n]) => ({ tipo: "piezas", produccion_taller_id: id, cantidad: n, maquina_id: maquinas[id] ?? null }));
    const digit: PartidaEnvio[] = digitalizaciones
      .filter((d) => d.descripcion.trim() && d.cantidad > 0)
      .map((d) => ({ tipo: "digitalizacion", cantidad: d.cantidad, descripcion: d.descripcion.trim(), cliente: d.cliente.trim() || null }));
    return [...piezas, ...digit];
  }, [cantidades, maquinas, digitalizaciones]);

  const totalPiezas = Object.values(cantidades).reduce((s, n) => s + n, 0);

  // ----- Pantallas sin taller --------------------------------------------------------
  if (esAdmin && !tallerPedido) {
    return (
      <Marco titulo="Tableta del taller" onSalir={() => navigate("/")} textoSalir="Salir">
        <div className="max-w-3xl mx-auto px-6 py-10 space-y-6">
          <p className="text-lg text-muted-foreground">
            ¿De qué taller es esta tableta? En el taller, deja la sesión abierta con la cuenta del taller
            (p. ej. la cuenta de Costura) y abre esta misma página.
          </p>
          <div className="grid grid-cols-2 gap-4">
            {TALLERES_TABLETA.map((t) => (
              <button
                key={t}
                onClick={() => setParams({ taller: t })}
                className="h-28 rounded-2xl border-2 border-border bg-card text-2xl font-semibold hover:border-primary hover:bg-primary/5 transition-colors"
              >
                {NOMBRE_TALLER_TABLETA[t]}
              </button>
            ))}
          </div>
        </div>
      </Marco>
    );
  }

  if (cargando && !datos) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-background">
        <Loader2 className="w-12 h-12 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (errorCarga || !datos) {
    return (
      <Marco titulo="Tableta del taller" onSalir={() => navigate("/")} textoSalir="Salir">
        <div className="max-w-xl mx-auto px-6 py-16 text-center space-y-6">
          <p className="text-2xl">No se pudo abrir la tableta</p>
          <p className="text-lg text-muted-foreground">{errorCarga}</p>
          <BotonGrande onClick={() => void cargar()} className="bg-primary text-primary-foreground">
            <RefreshCw className="w-7 h-7" /> Intentar otra vez
          </BotonGrande>
        </div>
      </Marco>
    );
  }

  const nombreTaller = NOMBRE_TALLER_TABLETA[datos.taller.nombre];
  // Costura no reporta errores de diseño (no usa archivo).
  const tallerError = datos.taller.nombre === "costura" ? null : (datos.taller.nombre as TallerErrorDiseno);
  const fechaHoy = formatFecha(datos.hoy, { weekday: "long", day: "numeric", month: "long" });

  // ----- 1. ¿Quién eres? -------------------------------------------------------------
  if (paso === "personas") {
    return (
      <Marco
        titulo={nombreTaller}
        subtitulo={fechaHoy}
        onSalir={esAdmin ? () => setParams({}) : conInicio ? () => navigate("/") : undefined}
        textoSalir={esAdmin ? "Cambiar taller" : "Volver al inicio"}
        extra={<BotonPantallaCompleta />}
      >
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6">
          <h2 className="text-3xl sm:text-4xl font-bold text-center mb-8">Toca tu nombre</h2>
          {datos.personas.length === 0 ? (
            <p className="text-center text-xl text-muted-foreground">
              No hay personas dadas de alta en {nombreTaller}. El administrador las agrega en
              <strong> Producción por persona → Personal y PIN</strong>.
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {datos.personas.map((p) => (
                <button
                  key={p.id}
                  onClick={() => {
                    setPersona(p);
                    setPaso("pin");
                  }}
                  className="relative flex items-center gap-4 p-4 min-h-28 rounded-2xl border-2 border-border bg-card text-left hover:border-primary active:scale-[0.98] transition"
                >
                  <span className={`shrink-0 w-20 h-20 rounded-full ${colorPersona(p.id)} text-white flex items-center justify-center text-3xl font-bold`}>
                    {iniciales(p.nombre) || <UserRound className="w-10 h-10" />}
                  </span>
                  <span className="text-2xl font-semibold leading-tight">{p.nombre}</span>
                  {p.reporto_hoy && (
                    <span className="absolute top-2 right-2 flex items-center gap-1 rounded-full bg-status-completed-bg text-status-completed-text px-2 py-0.5 text-sm font-medium">
                      <Check className="w-4 h-4" /> Ya reportó hoy
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>
      </Marco>
    );
  }

  // ----- 2. PIN ----------------------------------------------------------------------
  if (paso === "pin" && persona) {
    return (
      <Marco titulo={nombreTaller} subtitulo={fechaHoy} onSalir={reiniciar} textoSalir="Regresar">
        <PantallaPin
          persona={persona}
          puedeCapturar={datos.puede_capturar}
          onEntrar={(pin) => entrar(persona, pin)}
        />
      </Marco>
    );
  }

  // ----- 3. Trabajos -----------------------------------------------------------------
  if (paso === "trabajos" && sesion) {
    return (
      <Marco
        titulo={sesion.persona.nombre}
        subtitulo={`${nombreTaller} · ${fechaHoy}`}
        onSalir={reiniciar}
        textoSalir="Salir"
        avisoCaptura={sesion.pin === null}
      >
        <PantallaTrabajos
          sencillo={sencillo}
          esBordado={datos.taller.nombre === "bordado"}
          sesion={sesion}
          maquinasTaller={datos.maquinas}
          cantidades={cantidades}
          setCantidad={(id, n) => setCantidades((c) => ({ ...c, [id]: n }))}
          maquinas={maquinas}
          setMaquina={(id, m) => setMaquinas((c) => ({ ...c, [id]: m }))}
          digitalizaciones={digitalizaciones}
          setDigitalizaciones={setDigitalizaciones}
          notas={notas}
          setNotas={setNotas}
          errores={errores}
          onReportarError={tallerError ? setReportando : undefined}
          danadas={danadas}
          onReportarDano={!sencillo && datos.taller.nombre === "bordado" ? setDanando : undefined}
        />
        {danando && (
          <ReportarPiezaDanada
            trabajo={danando}
            maquinasTaller={datos.maquinas}
            maquinaElegida={maquinas[danando.id]}
            onCerrar={() => setDanando(null)}
            onEnviar={async (cantidad, causa, maquina, descripcion) => {
              try {
                const r = await reportarMerma({
                  taller: datos.taller.nombre,
                  empleado: sesion.persona.id,
                  pin: sesion.pin,
                  trabajo: danando.id,
                  cantidad,
                  causa,
                  maquina,
                  descripcion,
                });
                if (!r.ok) return r.error;
                setDanadas((m) => new Map(m).set(danando.id, (m.get(danando.id) ?? 0) + cantidad));
                return null;
              } catch (e) {
                return mensajeError(e);
              }
            }}
          />
        )}
        {reportando && tallerError && (
          <ReportarErrorDiseno
            trabajo={reportando}
            taller={tallerError}
            sencillo={sencillo}
            yaReportados={errores.get(reportando.id) ?? []}
            onCerrar={() => setReportando(null)}
            onEnviar={async (tipo, descripcion) => {
              try {
                const r = await reportarErrorDiseno({
                  taller: tallerError,
                  empleado: sesion.persona.id,
                  pin: sesion.pin,
                  trabajo: reportando.id,
                  tipo,
                  descripcion,
                });
                if (!r.ok) return r.error;
                setErrores((m) => new Map(m).set(reportando.id, [...new Set([...(m.get(reportando.id) ?? []), tipo])]));
                return null;
              } catch (e) {
                return mensajeError(e);
              }
            }}
          />
        )}
        <BarraInferior>
          <BotonGrande
            disabled={partidas.length === 0}
            onClick={() => {
              claveRef.current ??= nuevaClave();
              setPaso("confirmar");
            }}
            className="w-full bg-emerald-600 text-white disabled:bg-muted disabled:text-muted-foreground"
          >
            {partidas.length === 0
              ? "Pon cuántas piezas terminaste"
              : `Revisar y enviar · ${totalPiezas} pieza${totalPiezas === 1 ? "" : "s"}${
                  digitalizaciones.some((d) => d.descripcion.trim()) ? " + logos" : ""
                }`}
          </BotonGrande>
        </BarraInferior>
      </Marco>
    );
  }

  // ----- 4. Confirmar ----------------------------------------------------------------
  if (paso === "confirmar" && sesion) {
    return (
      <Marco titulo={sesion.persona.nombre} subtitulo={`${nombreTaller} · ${fechaHoy}`} avisoCaptura={sesion.pin === null}>
        <PantallaConfirmar
          sesion={sesion}
          partidas={partidas}
          notas={notas}
          maquinasTaller={datos.maquinas}
          onCorregir={() => setPaso("trabajos")}
          onEnviar={async () => {
            try {
              const r = await enviarReporte({
                taller: datos.taller.nombre,
                empleado: sesion.persona.id,
                pin: sesion.pin,
                clave: claveRef.current ?? nuevaClave(),
                partidas,
                notas: notas.trim() || null,
              });
              if (!r.ok) return r.error;
              setResultado({ piezas: totalPiezas, hoy: r.hoy, piezasSemana: r.piezas_semana });
              setPaso("listo");
              return null;
            } catch (e) {
              // Si falló por datos (no por red), una nueva clave permite reenviar corregido.
              const msg = mensajeError(e);
              if (!/internet/.test(msg)) claveRef.current = nuevaClave();
              return msg;
            }
          }}
        />
      </Marco>
    );
  }

  // ----- 5. Listo --------------------------------------------------------------------
  if (paso === "listo" && sesion && resultado) {
    const piezasHoy = resultado.hoy.filter((r) => r.tipo === "piezas").reduce((s, r) => s + r.cantidad, 0);
    return (
      <Marco titulo={nombreTaller} subtitulo={fechaHoy}>
        <div className="max-w-2xl mx-auto px-6 py-12 text-center space-y-6">
          <CheckCircle2 className="w-32 h-32 mx-auto text-emerald-600" />
          <p className="text-4xl sm:text-5xl font-bold">¡Listo, gracias {sesion.persona.nombre.split(" ")[0]}!</p>
          <p className="text-2xl text-muted-foreground">Tu reporte quedó guardado.</p>
          <div className="grid grid-cols-2 gap-4 pt-4">
            <div className="rounded-2xl bg-card border border-border p-5">
              <p className="text-5xl font-bold tabular-nums">{piezasHoy}</p>
              <p className="text-xl text-muted-foreground mt-1">piezas hoy</p>
            </div>
            <div className="rounded-2xl bg-card border border-border p-5">
              <p className="text-5xl font-bold tabular-nums">{resultado.piezasSemana}</p>
              <p className="text-xl text-muted-foreground mt-1">en la semana</p>
            </div>
          </div>
          <BotonGrande onClick={reiniciar} className="w-full bg-primary text-primary-foreground">
            Terminar
          </BotonGrande>
        </div>
      </Marco>
    );
  }

  return null;
}

// =====================================================================================
// Piezas de pantalla
// =====================================================================================

function Marco({
  titulo,
  subtitulo,
  onSalir,
  textoSalir,
  extra,
  avisoCaptura,
  children,
}: {
  titulo: string;
  subtitulo?: string;
  onSalir?: () => void;
  textoSalir?: string;
  extra?: ReactNode;
  avisoCaptura?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="min-h-dvh bg-background text-foreground flex flex-col select-none">
      <header className="sticky top-0 z-20 bg-card/95 backdrop-blur border-b border-border">
        <div className="flex items-center gap-3 px-4 sm:px-6 h-20">
          {onSalir && (
            <button
              onClick={onSalir}
              className="flex items-center gap-2 h-14 px-4 rounded-xl border-2 border-border text-xl font-medium hover:bg-muted"
            >
              <ArrowLeft className="w-6 h-6" /> {textoSalir}
            </button>
          )}
          <div className="min-w-0 flex-1">
            <p className="text-2xl sm:text-3xl font-bold truncate">{titulo}</p>
            {subtitulo && <p className="text-base sm:text-lg text-muted-foreground truncate first-letter:uppercase">{subtitulo}</p>}
          </div>
          {extra}
        </div>
        {avisoCaptura && (
          <p className="bg-status-in-progress-bg text-status-in-progress-text text-center text-sm py-1">
            Captura del administrador a nombre de esta persona (sin PIN)
          </p>
        )}
      </header>
      <main className="flex-1">{children}</main>
    </div>
  );
}

function BotonGrande({
  children,
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { children: ReactNode }) {
  return (
    <button
      {...props}
      className={`inline-flex items-center justify-center gap-3 min-h-16 px-6 rounded-2xl text-2xl font-semibold active:scale-[0.98] transition disabled:active:scale-100 ${className}`}
    >
      {children}
    </button>
  );
}

function BarraInferior({ children }: { children: ReactNode }) {
  return (
    <div className="sticky bottom-0 z-20 bg-card/95 backdrop-blur border-t border-border px-4 sm:px-6 py-3">
      <div className="max-w-4xl mx-auto">{children}</div>
    </div>
  );
}

function BotonPantallaCompleta() {
  if (typeof document === "undefined" || !document.documentElement.requestFullscreen) return null;
  return (
    <button
      onClick={() => {
        if (document.fullscreenElement) void document.exitFullscreen();
        else void document.documentElement.requestFullscreen().catch(() => undefined);
      }}
      className="h-12 w-12 flex items-center justify-center rounded-xl border border-border text-muted-foreground hover:bg-muted"
      aria-label="Pantalla completa"
      title="Pantalla completa"
    >
      <Expand className="w-6 h-6" />
    </button>
  );
}

/** Teclado numérico grande (PIN y cantidades). */
function Teclado({ onTecla, onBorrar, deshabilitado }: { onTecla: (d: string) => void; onBorrar: () => void; deshabilitado?: boolean }) {
  const tecla = "h-20 sm:h-24 rounded-2xl bg-card border-2 border-border text-4xl font-semibold active:bg-muted disabled:opacity-40";
  return (
    <div className="grid grid-cols-3 gap-3 w-full max-w-sm mx-auto">
      {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
        <button key={d} className={tecla} disabled={deshabilitado} onClick={() => onTecla(d)}>
          {d}
        </button>
      ))}
      <span />
      <button className={tecla} disabled={deshabilitado} onClick={() => onTecla("0")}>
        0
      </button>
      <button className={`${tecla} flex items-center justify-center`} disabled={deshabilitado} onClick={onBorrar} aria-label="Borrar">
        <Delete className="w-9 h-9" />
      </button>
    </div>
  );
}

/**
 * Permite usar el teclado físico (fila de números o teclado numérico) además de los
 * botones en pantalla: números, Retroceso/Supr para borrar, Enter y Esc.
 */
function useTeclasNumericas(
  manejadores: { onDigito: (d: string) => void; onBorrar: () => void; onEnter?: () => void; onEscape?: () => void },
  activo = true
) {
  const ref = useRef(manejadores);
  ref.current = manejadores;
  useEffect(() => {
    if (!activo) return;
    const alPresionar = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      const destino = e.target as HTMLElement | null;
      if (destino && (destino.tagName === "INPUT" || destino.tagName === "TEXTAREA" || destino.isContentEditable)) return;
      const h = ref.current;
      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        h.onDigito(e.key);
      } else if (e.key === "Backspace" || e.key === "Delete") {
        e.preventDefault();
        h.onBorrar();
      } else if (e.key === "Enter" && h.onEnter) {
        e.preventDefault();
        h.onEnter();
      } else if (e.key === "Escape" && h.onEscape) {
        e.preventDefault();
        h.onEscape();
      }
    };
    window.addEventListener("keydown", alPresionar);
    return () => window.removeEventListener("keydown", alPresionar);
  }, [activo]);
}

function PantallaPin({
  persona,
  puedeCapturar,
  onEntrar,
}: {
  persona: PersonaTableta;
  puedeCapturar: boolean;
  onEntrar: (pin: string | null) => Promise<string | null>;
}) {
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [revisando, setRevisando] = useState(false);

  const probar = async (valor: string | null) => {
    setRevisando(true);
    setError(null);
    const e = await onEntrar(valor);
    setRevisando(false);
    if (e) {
      setError(e);
      setPin("");
    }
  };

  const agregar = (d: string) => {
    if (revisando || pin.length >= 4) return;
    const nuevo = pin + d;
    setPin(nuevo);
    setError(null);
    if (nuevo.length === 4) void probar(nuevo);
  };

  const borrar = () => {
    if (!revisando) setPin((p) => p.slice(0, -1));
  };

  useTeclasNumericas(
    { onDigito: agregar, onBorrar: borrar, onEscape: () => !revisando && setPin("") },
    persona.tiene_pin || puedeCapturar
  );

  return (
    <div className="max-w-md mx-auto px-6 py-8 space-y-8 text-center">
      <div className="flex flex-col items-center gap-3">
        <span className={`w-24 h-24 rounded-full ${colorPersona(persona.id)} text-white flex items-center justify-center text-4xl font-bold`}>
          {iniciales(persona.nombre)}
        </span>
        <p className="text-3xl font-bold">{persona.nombre}</p>
        <p className="text-2xl text-muted-foreground">Escribe tu PIN</p>
      </div>

      {!persona.tiene_pin && !puedeCapturar ? (
        <p className="text-xl rounded-2xl bg-status-in-progress-bg text-status-in-progress-text p-5">
          Todavía no tienes PIN. Pídeselo al encargado.
        </p>
      ) : (
        <>
          <div className="flex justify-center gap-4" aria-label={`${pin.length} de 4 números`}>
            {[0, 1, 2, 3].map((i) => (
              <span
                key={i}
                className={`w-8 h-8 rounded-full border-4 ${i < pin.length ? "bg-foreground border-foreground" : "border-muted-foreground/40"}`}
              />
            ))}
          </div>
          <div className="min-h-16 flex items-center justify-center">
            {revisando ? (
              <Loader2 className="w-10 h-10 animate-spin text-muted-foreground" />
            ) : error ? (
              <p className="text-xl font-medium text-status-pending" role="alert">{error}</p>
            ) : null}
          </div>
          <Teclado onTecla={agregar} onBorrar={borrar} deshabilitado={revisando} />
          <p className="hidden sm:block text-base text-muted-foreground">También puedes escribirlo con el teclado.</p>
        </>
      )}

      {puedeCapturar && (
        <button
          onClick={() => void probar(null)}
          disabled={revisando}
          className="text-base text-muted-foreground underline underline-offset-4"
        >
          Capturar a su nombre sin PIN (administrador)
        </button>
      )}
    </div>
  );
}

/** Ventana con teclado para escribir una cantidad de golpe (p. ej. 26 gorras). */
function TecladoCantidad({
  trabajo,
  inicial,
  onListo,
  onCerrar,
}: {
  trabajo: TrabajoTableta;
  inicial: number;
  onListo: (n: number) => void;
  onCerrar: () => void;
}) {
  const max = faltan(trabajo);
  const [valor, setValor] = useState(inicial > 0 ? String(inicial) : "");
  const n = Number(valor || 0);
  const excede = n > max;
  const agregarDigito = (d: string) => setValor((v) => (v.length >= 4 ? v : v === "0" ? d : v + d));
  const borrarDigito = () => setValor((v) => v.slice(0, -1));
  useTeclasNumericas({
    onDigito: agregarDigito,
    onBorrar: borrarDigito,
    onEnter: () => !excede && onListo(n),
    onEscape: onCerrar,
  });
  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center" onClick={onCerrar}>
      <div className="bg-background w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl p-6 space-y-5" onClick={(e) => e.stopPropagation()}>
        <div className="text-center">
          <p className="text-2xl font-bold">{trabajo.cliente}</p>
          <p className="text-lg text-muted-foreground">{trabajo.producto} · faltan {max}</p>
        </div>
        <p className={`text-center text-6xl font-bold tabular-nums ${excede ? "text-status-pending" : ""}`}>{valor || "0"}</p>
        {excede && <p className="text-center text-lg text-status-pending">Solo faltan {max}</p>}
        <Teclado onTecla={agregarDigito} onBorrar={borrarDigito} />
        <div className="grid grid-cols-2 gap-3">
          <BotonGrande onClick={onCerrar} className="border-2 border-border">Cancelar</BotonGrande>
          <BotonGrande disabled={excede} onClick={() => onListo(n)} className="bg-primary text-primary-foreground disabled:opacity-40">
            Listo
          </BotonGrande>
        </div>
      </div>
    </div>
  );
}

function TarjetaTrabajo({
  trabajo,
  sencillo,
  cantidad,
  setCantidad,
  maquinasTaller,
  maquina,
  setMaquina,
  onTeclado,
  errorReportado,
  onReportarError,
  danadas,
  onReportarDano,
}: {
  trabajo: TrabajoTableta;
  sencillo: boolean;
  cantidad: number;
  setCantidad: (n: number) => void;
  maquinasTaller: { id: string; nombre: string; cabezas: number | null }[];
  maquina: string | undefined;
  setMaquina: (id: string) => void;
  onTeclado: () => void;
  /** Tipos de error de diseño ya reportados y sin resolver. */
  errorReportado?: TipoErrorDiseno[];
  onReportarError?: () => void;
  /** Piezas dañadas ya reportadas en esta sesión. */
  danadas?: number;
  onReportarDano?: () => void;
}) {
  const max = faltan(trabajo);
  const anterior = textoAnterior(trabajo, NOMBRE_TALLER);
  const bloqueado = trabajo.requiere_muestra;
  const activo = cantidad > 0;
  const detalle = [trabajo.producto, trabajo.talla && `Talla ${trabajo.talla}`, trabajo.color].filter(Boolean).join(" · ");
  const btn = sencillo ? "w-20 h-20" : "w-16 h-16";

  return (
    <div
      className={`rounded-2xl border-2 bg-card p-4 sm:p-5 transition-colors ${
        activo ? "border-emerald-600 bg-emerald-50/60 dark:bg-emerald-950/30" : "border-border"
      } ${bloqueado ? "opacity-70" : ""}`}
    >
      <div className="flex gap-4">
        {trabajo.imagen_url && (
          <img
            src={trabajo.imagen_url}
            alt=""
            className={`${sencillo ? "w-24 h-24" : "w-20 h-20"} shrink-0 rounded-xl object-cover bg-muted`}
            loading="lazy"
          />
        )}
        <div className="min-w-0 flex-1">
          <p className={`${sencillo ? "text-3xl" : "text-2xl"} font-bold uppercase leading-tight break-words`}>{trabajo.cliente}</p>
          <p className={`${sencillo ? "text-2xl" : "text-xl"} leading-snug mt-1`}>{detalle}</p>
          {trabajo.aplicacion && <p className={`${sencillo ? "text-xl" : "text-lg"} text-muted-foreground`}>{trabajo.aplicacion}</p>}
          {!sencillo && (
            <p className="text-base text-muted-foreground mt-1">
              {trabajo.folio}
              {trabajo.fecha_entrega && ` · entrega ${formatFecha(trabajo.fecha_entrega, { day: "numeric", month: "short" })}`}
              {anterior && ` · ${anterior}`}
            </p>
          )}
        </div>
      </div>

      {bloqueado ? (
        <p className="mt-4 flex items-center gap-3 rounded-xl bg-status-in-progress-bg text-status-in-progress-text p-3 text-lg">
          <Lock className="w-6 h-6 shrink-0" /> Espera el visto bueno del cliente a la muestra de bordado.
        </p>
      ) : (
        <>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <p className={`${sencillo ? "text-2xl" : "text-xl"} mr-auto`}>
              Faltan <strong className="tabular-nums">{max}</strong>
              {trabajo.hechas > 0 && <span className="text-muted-foreground"> de {trabajo.cantidad}</span>}
            </p>
            <button
              className={`${btn} rounded-2xl border-2 border-border flex items-center justify-center disabled:opacity-30 active:bg-muted`}
              disabled={cantidad <= 0}
              onClick={() => setCantidad(cantidad - 1)}
              aria-label="Una menos"
            >
              <Minus className="w-9 h-9" />
            </button>
            <button
              onClick={onTeclado}
              className={`${sencillo ? "min-w-24 h-20 text-5xl" : "min-w-20 h-16 text-4xl"} px-2 rounded-2xl border-2 border-dashed border-border font-bold tabular-nums`}
              aria-label="Escribir cantidad"
            >
              {cantidad}
            </button>
            <button
              className={`${btn} rounded-2xl border-2 border-border flex items-center justify-center disabled:opacity-30 active:bg-muted`}
              disabled={cantidad >= max}
              onClick={() => setCantidad(cantidad + 1)}
              aria-label="Una más"
            >
              <Plus className="w-9 h-9" />
            </button>
            <button
              className={`${sencillo ? "h-20 text-2xl" : "h-16 text-xl"} px-5 rounded-2xl font-semibold border-2 ${
                cantidad === max ? "bg-emerald-600 border-emerald-600 text-white" : "border-emerald-600 text-emerald-700 dark:text-emerald-400"
              }`}
              onClick={() => setCantidad(cantidad === max ? 0 : max)}
            >
              {cantidad === max ? "Todas ✓" : `Todas (${max})`}
            </button>
          </div>

          {errorReportado && errorReportado.length > 0 && (
            <p className={`mt-4 flex items-center gap-3 rounded-xl bg-status-pending-bg text-status-pending-text p-3 ${sencillo ? "text-xl" : "text-lg"}`}>
              <AlertTriangle className="w-6 h-6 shrink-0" />
              Ya se avisó a Diseño: {errorReportado.map(textoTipoError).join(", ").toLowerCase()}. Espera el archivo corregido.
            </p>
          )}

          {!sencillo && activo && maquinasTaller.length > 1 && (
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <span className="text-lg text-muted-foreground mr-1">Máquina:</span>
              {maquinasTaller.map((m) => (
                <button
                  key={m.id}
                  onClick={() => setMaquina(m.id)}
                  className={`h-12 px-4 rounded-xl border-2 text-lg font-medium ${
                    maquina === m.id ? "bg-primary border-primary text-primary-foreground" : "border-border"
                  }`}
                >
                  {m.cabezas ? `${m.cabezas} cab.` : m.nombre}
                </button>
              ))}
            </div>
          )}
        </>
      )}

      {!!danadas && (
        <p className="mt-4 flex items-center gap-3 rounded-xl bg-status-in-progress-bg text-status-in-progress-text p-3 text-lg">
          <ShieldAlert className="w-6 h-6 shrink-0" /> Reportaste {danadas} pieza{danadas === 1 ? "" : "s"} dañada{danadas === 1 ? "" : "s"}.
        </p>
      )}

      {(onReportarError || onReportarDano) && (
        <div className={`mt-4 grid gap-3 ${onReportarError && onReportarDano ? "grid-cols-2" : "grid-cols-1"}`}>
          {onReportarDano && (
            <button
              type="button"
              onClick={onReportarDano}
              className="h-14 text-xl w-full flex items-center justify-center gap-3 rounded-2xl border-2 border-amber-300 text-amber-800 dark:border-amber-800 dark:text-amber-400 font-semibold active:bg-amber-50 dark:active:bg-amber-950/40"
            >
              <ShieldAlert className="w-7 h-7" /> Pieza dañada
            </button>
          )}
          {onReportarError && (
            <button
              type="button"
              onClick={onReportarError}
              className={`w-full flex items-center justify-center gap-3 rounded-2xl border-2 border-red-300 text-red-700 dark:border-red-800 dark:text-red-400 font-semibold active:bg-red-50 dark:active:bg-red-950/40 ${
                sencillo ? "h-16 text-2xl" : "h-14 text-xl"
              }`}
            >
              <AlertTriangle className="w-7 h-7" /> Error en el diseño
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** Pantalla para reportar piezas dañadas en Bordado (con su causa y máquina). */
function ReportarPiezaDanada({
  trabajo,
  maquinasTaller,
  maquinaElegida,
  onCerrar,
  onEnviar,
}: {
  trabajo: TrabajoTableta;
  maquinasTaller: { id: string; nombre: string; cabezas: number | null }[];
  maquinaElegida?: string;
  onCerrar: () => void;
  onEnviar: (cantidad: number, causa: CausaMerma, maquina: string | null, descripcion: string | null) => Promise<string | null>;
}) {
  const [cantidad, setCantidad] = useState(1);
  const [causa, setCausa] = useState<CausaMerma | null>(null);
  const [maquina, setMaquina] = useState<string | null>(maquinaElegida ?? (maquinasTaller.length === 1 ? maquinasTaller[0].id : null));
  const [nota, setNota] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [listo, setListo] = useState(false);
  const faltaNota = causa === "otro" && !nota.trim();

  const enviar = async () => {
    if (!causa || faltaNota) return;
    setEnviando(true);
    setError(null);
    const e = await onEnviar(cantidad, causa, maquina, nota.trim() || null);
    setEnviando(false);
    if (e) setError(e);
    else setListo(true);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center" onClick={enviando ? undefined : onCerrar}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="pieza-danada-titulo"
        className="bg-background w-full sm:max-w-2xl max-h-[95dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl p-6 space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        {listo ? (
          <div className="text-center space-y-5 py-4">
            <CheckCircle2 className="w-24 h-24 mx-auto text-emerald-600" />
            <p className="text-3xl font-bold">Listo, quedó reportado</p>
            <p className="text-xl text-muted-foreground">Ya se avisó al encargado. Aparta las piezas dañadas.</p>
            <BotonGrande onClick={onCerrar} className="w-full bg-primary text-primary-foreground">
              Entendido
            </BotonGrande>
          </div>
        ) : (
          <>
            <div>
              <p id="pieza-danada-titulo" className="text-2xl font-bold flex items-center gap-3">
                <ShieldAlert className="w-8 h-8 text-amber-600 shrink-0" /> ¿Qué le pasó a la pieza?
              </p>
              <p className="text-lg text-muted-foreground mt-1">
                {trabajo.cliente} · {trabajo.producto}
                {trabajo.folio ? ` · ${trabajo.folio}` : ""}
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              {CAUSAS_MERMA.map((c) => (
                <button
                  key={c.causa}
                  type="button"
                  aria-pressed={causa === c.causa}
                  onClick={() => setCausa(c.causa)}
                  className={`min-h-20 rounded-2xl border-2 p-3 text-left transition ${
                    causa === c.causa ? "border-amber-600 bg-amber-50 dark:bg-amber-950/40" : "border-border bg-card"
                  }`}
                >
                  <span className="block font-bold text-xl">{c.texto}</span>
                  <span className="block text-base text-muted-foreground">{c.ayuda}</span>
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-xl font-semibold mr-auto">¿Cuántas piezas?</span>
              <button
                type="button"
                className="w-16 h-16 rounded-2xl border-2 border-border flex items-center justify-center disabled:opacity-30"
                disabled={cantidad <= 1}
                onClick={() => setCantidad(cantidad - 1)}
                aria-label="Una menos"
              >
                <Minus className="w-9 h-9" />
              </button>
              <span className="min-w-16 text-center text-4xl font-bold tabular-nums" aria-live="polite">
                {cantidad}
              </span>
              <button
                type="button"
                className="w-16 h-16 rounded-2xl border-2 border-border flex items-center justify-center disabled:opacity-30"
                disabled={cantidad >= Math.max(trabajo.cantidad, 1)}
                onClick={() => setCantidad(cantidad + 1)}
                aria-label="Una más"
              >
                <Plus className="w-9 h-9" />
              </button>
            </div>
            {maquinasTaller.length > 1 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-lg text-muted-foreground mr-1">Máquina:</span>
                {maquinasTaller.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setMaquina(maquina === m.id ? null : m.id)}
                    className={`h-12 px-4 rounded-xl border-2 text-lg font-medium ${
                      maquina === m.id ? "bg-primary border-primary text-primary-foreground" : "border-border"
                    }`}
                  >
                    {m.cabezas ? `${m.cabezas} cab.` : m.nombre}
                  </button>
                ))}
              </div>
            )}
            <div className="space-y-2">
              <label htmlFor="pieza-danada-nota" className="text-xl font-semibold">
                Nota {causa === "otro" ? "(escribe qué pasó)" : "(opcional)"}
              </label>
              <textarea
                id="pieza-danada-nota"
                rows={2}
                maxLength={500}
                value={nota}
                onChange={(e) => setNota(e.target.value)}
                placeholder="Ej. la cabeza 4 rompió la aguja y perforó la playera"
                className="w-full rounded-2xl border-2 border-border bg-card px-4 py-3 text-lg outline-none focus:border-primary select-text"
              />
            </div>
            {error && <p className="text-xl text-status-pending-text" role="alert">{error}</p>}
            <div className="grid grid-cols-2 gap-3">
              <BotonGrande onClick={onCerrar} disabled={enviando} className="border-2 border-border">
                Cancelar
              </BotonGrande>
              <BotonGrande
                onClick={() => void enviar()}
                disabled={!causa || faltaNota || enviando}
                className="bg-amber-600 text-white disabled:bg-muted disabled:text-muted-foreground"
              >
                {enviando ? <Loader2 className="w-7 h-7 animate-spin" /> : "Reportar"}
              </BotonGrande>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** Pantalla para avisar a Diseño que el archivo trae un error. */
function ReportarErrorDiseno({
  trabajo,
  taller,
  sencillo,
  yaReportados,
  onCerrar,
  onEnviar,
}: {
  trabajo: TrabajoTableta;
  taller: TallerErrorDiseno;
  sencillo: boolean;
  yaReportados: TipoErrorDiseno[];
  onCerrar: () => void;
  onEnviar: (tipo: TipoErrorDiseno, descripcion: string | null) => Promise<string | null>;
}) {
  const [tipo, setTipo] = useState<TipoErrorDiseno | null>(null);
  const [nota, setNota] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [listo, setListo] = useState(false);
  const tipos = TIPOS_ERROR.filter((t) => t.talleres.includes(taller));
  const faltaNota = tipo === "otro" && !nota.trim();

  const enviar = async () => {
    if (!tipo || faltaNota) return;
    setEnviando(true);
    setError(null);
    const e = await onEnviar(tipo, nota.trim() || null);
    setEnviando(false);
    if (e) setError(e);
    else setListo(true);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center" onClick={enviando ? undefined : onCerrar}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="error-diseno-titulo"
        className="bg-background w-full sm:max-w-2xl max-h-[95dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl p-6 space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        {listo ? (
          <div className="text-center space-y-5 py-4">
            <CheckCircle2 className="w-24 h-24 mx-auto text-emerald-600" />
            <p className="text-3xl font-bold">Listo, ya se avisó a Diseño</p>
            <p className="text-xl text-muted-foreground">El producto regresó a Diseño. Aparta este trabajo hasta que llegue el archivo corregido.</p>
            <BotonGrande onClick={onCerrar} className="w-full bg-primary text-primary-foreground">
              Entendido
            </BotonGrande>
          </div>
        ) : (
          <>
            <div>
              <p id="error-diseno-titulo" className={`${sencillo ? "text-3xl" : "text-2xl"} font-bold flex items-center gap-3`}>
                <AlertTriangle className="w-8 h-8 text-red-600 shrink-0" /> ¿Qué está mal en el diseño?
              </p>
              <p className="text-lg text-muted-foreground mt-1">
                {trabajo.cliente} · {trabajo.producto}
                {trabajo.folio ? ` · ${trabajo.folio}` : ""}
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              {tipos.map((t) => {
                const ya = yaReportados.includes(t.tipo);
                return (
                  <button
                    key={t.tipo}
                    type="button"
                    disabled={ya}
                    aria-pressed={tipo === t.tipo}
                    onClick={() => setTipo(t.tipo)}
                    className={`min-h-24 rounded-2xl border-2 p-3 text-left transition disabled:opacity-50 ${
                      tipo === t.tipo ? "border-red-600 bg-red-50 dark:bg-red-950/40" : "border-border bg-card"
                    }`}
                  >
                    <span className={`block font-bold ${sencillo ? "text-2xl" : "text-xl"}`}>{t.texto}</span>
                    <span className="block text-base text-muted-foreground">{ya ? "Ya reportado" : t.ayuda}</span>
                  </button>
                );
              })}
            </div>
            <div className="space-y-2">
              <label htmlFor="error-diseno-nota" className="text-xl font-semibold">
                Nota {tipo === "otro" ? "(escribe qué pasa)" : "(opcional)"}
              </label>
              <textarea
                id="error-diseno-nota"
                rows={2}
                maxLength={500}
                value={nota}
                onChange={(e) => setNota(e.target.value)}
                placeholder="Ej. el logo mide 8 cm y el molde pide 10"
                className="w-full rounded-2xl border-2 border-border bg-card px-4 py-3 text-lg outline-none focus:border-primary select-text"
              />
            </div>
            {error && <p className="text-xl text-status-pending-text" role="alert">{error}</p>}
            <p className="text-base text-muted-foreground">Se avisa a Diseño ({NOMBRE_TALLER_ERROR[taller]} reporta) y el producto regresa a corregirse.</p>
            <div className="grid grid-cols-2 gap-3">
              <BotonGrande onClick={onCerrar} disabled={enviando} className="border-2 border-border">
                Cancelar
              </BotonGrande>
              <BotonGrande
                onClick={() => void enviar()}
                disabled={!tipo || faltaNota || enviando}
                className="bg-red-600 text-white disabled:bg-muted disabled:text-muted-foreground"
              >
                {enviando ? <Loader2 className="w-7 h-7 animate-spin" /> : "Avisar a Diseño"}
              </BotonGrande>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function PantallaTrabajos({
  sencillo,
  esBordado,
  sesion,
  maquinasTaller,
  cantidades,
  setCantidad,
  maquinas,
  setMaquina,
  digitalizaciones,
  setDigitalizaciones,
  notas,
  setNotas,
  errores,
  onReportarError,
  danadas,
  onReportarDano,
}: {
  sencillo: boolean;
  esBordado: boolean;
  sesion: Sesion;
  maquinasTaller: { id: string; nombre: string; cabezas: number | null }[];
  cantidades: Record<string, number>;
  setCantidad: (id: string, n: number) => void;
  maquinas: Record<string, string>;
  setMaquina: (id: string, m: string) => void;
  digitalizaciones: Digitalizacion[];
  setDigitalizaciones: Dispatch<SetStateAction<Digitalizacion[]>>;
  notas: string;
  setNotas: (s: string) => void;
  errores: Map<string, TipoErrorDiseno[]>;
  onReportarError?: (t: TrabajoTableta) => void;
  danadas: Map<string, number>;
  onReportarDano?: (t: TrabajoTableta) => void;
}) {
  const [teclado, setTeclado] = useState<TrabajoTableta | null>(null);
  const [verNoLlegan, setVerNoLlegan] = useState(false);

  const listos = sesion.trabajos.filter((t) => yaLlego(t) || (cantidades[t.id] ?? 0) > 0);
  const noLlegan = sesion.trabajos.filter((t) => !listos.includes(t));

  const tarjeta = (t: TrabajoTableta) => (
    <TarjetaTrabajo
      key={t.id}
      trabajo={t}
      sencillo={sencillo}
      cantidad={cantidades[t.id] ?? 0}
      setCantidad={(n) => setCantidad(t.id, Math.max(0, Math.min(n, faltan(t))))}
      maquinasTaller={maquinasTaller}
      maquina={maquinas[t.id]}
      setMaquina={(m) => setMaquina(t.id, m)}
      onTeclado={() => setTeclado(t)}
      errorReportado={errores.get(t.id)}
      onReportarError={onReportarError ? () => onReportarError(t) : undefined}
      danadas={danadas.get(t.id)}
      onReportarDano={onReportarDano ? () => onReportarDano(t) : undefined}
    />
  );

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-6 space-y-5">
      <h2 className={`${sencillo ? "text-3xl sm:text-4xl" : "text-2xl sm:text-3xl"} font-bold`}>¿Qué terminaste hoy?</h2>

      {sesion.hoy.length > 0 && <YaReportado hoy={sesion.hoy} sencillo={sencillo} />}

      {sesion.trabajos.length === 0 ? (
        <p className="text-2xl text-muted-foreground py-10 text-center">No hay trabajos pendientes en este taller.</p>
      ) : (
        <>
          {listos.length === 0 && (
            <p className="text-xl text-muted-foreground">Todavía no llega ningún trabajo de los talleres anteriores.</p>
          )}
          <div className="space-y-4">{listos.map(tarjeta)}</div>

          {noLlegan.length > 0 && (
            <div className="space-y-4">
              <button
                onClick={() => setVerNoLlegan((v) => !v)}
                className="w-full flex items-center justify-between gap-3 rounded-2xl border-2 border-dashed border-border px-5 min-h-16 text-xl text-muted-foreground"
              >
                <span>Todavía no llegan ({noLlegan.length})</span>
                <ChevronDown className={`w-7 h-7 transition-transform ${verNoLlegan ? "rotate-180" : ""}`} />
              </button>
              {verNoLlegan && noLlegan.map(tarjeta)}
            </div>
          )}
        </>
      )}

      {!sencillo && esBordado && (
        <SeccionDigitalizaciones digitalizaciones={digitalizaciones} setDigitalizaciones={setDigitalizaciones} />
      )}

      {!sencillo && (
        <div className="space-y-2">
          <label htmlFor="tableta-notas" className="flex items-center gap-2 text-xl font-semibold">
            <PenLine className="w-6 h-6" /> Notas (opcional)
          </label>
          <textarea
            id="tableta-notas"
            rows={2}
            maxLength={500}
            value={notas}
            onChange={(e) => setNotas(e.target.value)}
            placeholder="Ej. se rompió la aguja de la cabeza 3, faltó hilo rojo…"
            className="w-full rounded-2xl border-2 border-border bg-card px-4 py-3 text-lg outline-none focus:border-primary select-text"
          />
        </div>
      )}

      {teclado && (
        <TecladoCantidad
          trabajo={teclado}
          inicial={cantidades[teclado.id] ?? 0}
          onCerrar={() => setTeclado(null)}
          onListo={(n) => {
            setCantidad(teclado.id, n);
            setTeclado(null);
          }}
        />
      )}
    </div>
  );
}

function YaReportado({ hoy, sencillo }: { hoy: RenglonHoy[]; sencillo: boolean }) {
  const [abierto, setAbierto] = useState(false);
  const piezas = hoy.filter((r) => r.tipo === "piezas").reduce((s, r) => s + r.cantidad, 0);
  return (
    <div className="rounded-2xl bg-status-completed-bg text-status-completed-text">
      <button onClick={() => setAbierto((a) => !a)} className={`w-full flex items-center gap-3 px-5 min-h-16 ${sencillo ? "text-2xl" : "text-xl"}`}>
        <CheckCircle2 className="w-7 h-7 shrink-0" />
        <span className="flex-1 text-left">Hoy ya reportaste {piezas} pieza{piezas === 1 ? "" : "s"}</span>
        <ChevronDown className={`w-7 h-7 transition-transform ${abierto ? "rotate-180" : ""}`} />
      </button>
      {abierto && (
        <ul className="px-5 pb-4 space-y-1 text-lg">
          {hoy.map((r, i) => (
            <li key={i}>
              {r.hora} · <strong>{r.cliente ?? "—"}</strong> · {r.cantidad}{" "}
              {r.tipo === "digitalizacion" ? "logo(s) digitalizado(s)" : "pza"} · {r.descripcion}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function SeccionDigitalizaciones({
  digitalizaciones,
  setDigitalizaciones,
}: {
  digitalizaciones: Digitalizacion[];
  setDigitalizaciones: Dispatch<SetStateAction<Digitalizacion[]>>;
}) {
  const actualizar = (id: number, cambio: Partial<Digitalizacion>) =>
    setDigitalizaciones((ds) => ds.map((d) => (d.id === id ? { ...d, ...cambio } : d)));
  const campo = "h-14 rounded-xl border-2 border-border bg-background px-4 text-lg outline-none focus:border-primary select-text";
  return (
    <div className="rounded-2xl border-2 border-border bg-card p-4 sm:p-5 space-y-4">
      <p className="text-2xl font-bold">Logos digitalizados</p>
      {digitalizaciones.map((d) => (
        <div key={d.id} className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto_auto] gap-3 items-center">
          <input className={campo} placeholder="Cliente (ej. Stampida)" value={d.cliente} maxLength={200}
            onChange={(e) => actualizar(d.id, { cliente: e.target.value })} />
          <input className={campo} placeholder="¿Qué logo? (ej. logo espalda)" value={d.descripcion} maxLength={300}
            onChange={(e) => actualizar(d.id, { descripcion: e.target.value })} />
          <div className="flex items-center gap-2">
            <button className="w-14 h-14 rounded-xl border-2 border-border flex items-center justify-center disabled:opacity-30"
              disabled={d.cantidad <= 1} onClick={() => actualizar(d.id, { cantidad: d.cantidad - 1 })} aria-label="Uno menos">
              <Minus className="w-7 h-7" />
            </button>
            <span className="w-12 text-center text-3xl font-bold tabular-nums">{d.cantidad}</span>
            <button className="w-14 h-14 rounded-xl border-2 border-border flex items-center justify-center"
              onClick={() => actualizar(d.id, { cantidad: Math.min(d.cantidad + 1, 50) })} aria-label="Uno más">
              <Plus className="w-7 h-7" />
            </button>
          </div>
          <button className="h-14 w-14 rounded-xl flex items-center justify-center text-status-pending hover:bg-muted"
            onClick={() => setDigitalizaciones((ds) => ds.filter((x) => x.id !== d.id))} aria-label="Quitar">
            <Trash2 className="w-7 h-7" />
          </button>
        </div>
      ))}
      <button
        onClick={() => setDigitalizaciones((ds) => [...ds, { id: Date.now(), descripcion: "", cliente: "", cantidad: 1 }])}
        className="flex items-center gap-2 h-14 px-5 rounded-xl border-2 border-dashed border-border text-xl font-medium"
      >
        <Plus className="w-6 h-6" /> Digitalicé un logo
      </button>
    </div>
  );
}

function PantallaConfirmar({
  sesion,
  partidas,
  notas,
  maquinasTaller,
  onCorregir,
  onEnviar,
}: {
  sesion: Sesion;
  partidas: PartidaEnvio[];
  notas: string;
  maquinasTaller: { id: string; nombre: string }[];
  onCorregir: () => void;
  onEnviar: () => Promise<string | null>;
}) {
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trabajos = new Map(sesion.trabajos.map((t) => [t.id, t]));
  const nombreMaquina = new Map(maquinasTaller.map((m) => [m.id, m.nombre]));

  return (
    <>
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-6 space-y-5">
        <h2 className="text-3xl sm:text-4xl font-bold">¿Está bien?</h2>
        <ul className="rounded-2xl border-2 border-border bg-card divide-y divide-border">
          {partidas.map((p, i) => {
            if (p.tipo === "digitalizacion") {
              return (
                <li key={i} className="p-5">
                  <p className="text-2xl font-bold uppercase">{p.cliente ?? "Digitalización"}</p>
                  <p className="text-2xl">{p.cantidad} · logo digitalizado · {p.descripcion}</p>
                </li>
              );
            }
            const t = trabajos.get(p.produccion_taller_id);
            return (
              <li key={i} className="p-5">
                <p className="text-2xl font-bold uppercase">{t?.cliente}</p>
                <p className="text-2xl">
                  <strong className="tabular-nums">{p.cantidad}</strong> · {t?.producto}
                  {t?.aplicacion ? ` · ${t.aplicacion}` : ""}
                </p>
                {p.maquina_id && <p className="text-lg text-muted-foreground">{nombreMaquina.get(p.maquina_id)}</p>}
              </li>
            );
          })}
        </ul>
        {notas.trim() && <p className="text-lg text-muted-foreground">Notas: {notas.trim()}</p>}
        {error && (
          <p className="rounded-2xl bg-status-pending-bg text-status-pending-text p-4 text-xl" role="alert">
            {error}
          </p>
        )}
      </div>
      <BarraInferior>
        <div className="grid grid-cols-[auto_1fr] gap-3">
          <BotonGrande onClick={onCorregir} disabled={enviando} className="border-2 border-border">
            Corregir
          </BotonGrande>
          <BotonGrande
            disabled={enviando}
            className="bg-emerald-600 text-white disabled:opacity-60"
            onClick={async () => {
              setEnviando(true);
              setError(null);
              const e = await onEnviar();
              if (e) {
                setError(e);
                setEnviando(false);
              }
            }}
          >
            {enviando ? <Loader2 className="w-8 h-8 animate-spin" /> : <Check className="w-8 h-8" />}
            Sí, enviar
          </BotonGrande>
        </div>
      </BarraInferior>
    </>
  );
}
