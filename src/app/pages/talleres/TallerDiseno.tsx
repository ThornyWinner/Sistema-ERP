/**
 * TallerDiseno.tsx — Tablero del taller de Diseño (ruta /talleres/diseno).
 *
 * Muestra todos los productos de las órdenes cuyo flujo incluye "diseno", acomodados
 * por el SIGUIENTE PASO que le toca a cada uno (no solo por pendiente/en proceso), para
 * que el diseñador vea de un vistazo qué hacer:
 *
 *   1. Falta información   → el cliente debe mandar logo, textos o colores (solicitud).
 *   2. Por diseñar         → sin boceto, o el cliente pidió cambios: subir versión.
 *   3. Con el cliente      → boceto por enviar o enviado: lo maneja el vendedor.
 *   4. Preparar producción → aprobado: revisión técnica, archivos finales y completar.
 *   Terminados             → abajo, plegados.
 *
 * Vista «Por diseñador»: una columna por diseñador (y «Sin asignar») con su carga —
 * productos, piezas, urgentes, en qué paso va cada uno y horas del cronómetro—. Quien
 * puede asignar arrastra la tarjeta a otra columna para reasignarla (en celular o con
 * teclado se usa el selector de la tarjeta).
 *
 * Cada tarjeta trae una sola acción principal (el paso que sigue), el estado en una
 * frase, avisos cortos (logo en baja, hilo agotado, cobro pendiente) y las herramientas
 * secundarias (solicitud, logos, ficha, archivos finales, comparar, nombres y números).
 *
 * Reglas que valida la BD (el tablero solo las explica):
 *  - No se completa Diseño sin boceto aprobado (sql/aprobacion_disenos.sql), sin la
 *    revisión técnica (sql/aprobacion_enlace_revision.sql) ni sin el archivo final de
 *    Sublimación, Corte y Bordado (sql/diseno_archivos_estampado.sql; en Bordado vale un
 *    logo ligado con ponchado). El admin primario puede saltarlo.
 *  - Bocetos sin respuesta en 48 h: el vendedor recibe aviso.
 * Se actualiza en vivo (sql/diseno_marca_agua_vivo.sql). Al subir el primer boceto, el
 * producto pasa solo a «en proceso». El administrador secundario solo consulta.
 */
import { useMemo, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import { toast } from "sonner";
import {
  AlarmClock,
  AlertTriangle,
  BarChart3,
  Calculator,
  FileStack,
  Repeat,
  Settings2,
  CheckCircle2,
  ChevronDown,
  Circle,
  CircleDollarSign,
  ClipboardCheck,
  Columns2,
  FileCheck2,
  FileQuestion,
  FileText,
  ImagePlus,
  Library,
  Lock,
  MapPin,
  PackageCheck,
  Pause,
  Play,
  Timer,
  PenTool,
  Search,
  Send,
  Shapes,
  Shirt,
  Upload,
  UserRound,
  X,
  type LucideIcon,
  MessageSquare,
  Images,
} from "lucide-react";
import { useConversacionPartidas } from "../../components/disenos/ConversacionPartida";
import { ElegirBaseDialog, type DestinoBase } from "../../components/disenos/GaleriaTrabajos";
import BocetoMiniatura from "../../components/disenos/BocetoMiniatura";
import SubirBocetoDialog from "../../components/disenos/SubirBocetoDialog";
import LogosProductoDialog, { type DatosLogosProducto } from "../../components/disenos/LogosProductoDialog";
import FichaTecnicaDialog, { type DatosFicha } from "../../components/disenos/FichaTecnicaDialog";
import RevisionDisenoDialog, { type DatosRevision } from "../../components/disenos/RevisionDisenoDialog";
import SolicitudDisenoDialog, { type DatosSolicitud } from "../../components/disenos/SolicitudDisenoDialog";
import CompararVersionesDialog, { type DatosComparacion } from "../../components/disenos/CompararVersionesDialog";
import ArchivosProduccionDialog from "../../components/disenos/ArchivosProduccionDialog";
import EstampadoDialog from "../../components/disenos/EstampadoDialog";
import CalculadoraBordadoDialog, { type DatosCalculadora } from "../../components/disenos/CalculadoraBordadoDialog";
import AjustesDisenoDialog from "../../components/disenos/AjustesDisenoDialog";
import PlantillasProductoDialog, { type DatosPlantillasProducto } from "../../components/disenos/PlantillasProductoDialog";
import VerMarcasDialog, { type DatosMarcas } from "../../components/disenos/VerMarcasDialog";
import MaquetaDialog, { type DatosMaqueta } from "../../components/disenos/MaquetaDialog";
import ErroresTallerDialog from "../../components/disenos/ErroresTallerDialog";
import { NOMBRE_TALLER_ERROR, textoTipoError, useErroresDiseno } from "../../lib/erroresDiseno";
import {
  HORAS_AVISO_CRONOMETRO,
  iniciarTiempoDiseno,
  pausarTiempoDiseno,
  textoDuracion,
  useReloj,
  useTiemposDiseno,
} from "../../lib/tiemposDiseno";
import { calcularRondas, useCargosRondas, useParametrosDiseno } from "../../lib/parametrosDiseno";
import { plantillasDe, usePlantillas } from "../../lib/plantillas";
import { UBICACIONES } from "../../lib/logosCliente";
import { useRevisiones } from "../../lib/revisionDiseno";
import { useErpData } from "../../context/ErpDataContext";
import { useOrdenesTaller } from "../../hooks/useOrdenesTaller";
import { useAuth } from "../../context/AuthContext";
import { textoRespuesta, usePropuestasDiseno, type PropuestaDiseno } from "../../lib/disenos";
import { cargoPendiente, useLogosOrden } from "../../lib/logosCliente";
import { HORAS_SIN_RESPUESTA, horasEsperando, textoEspera } from "../../lib/estadisticasDiseno";
import { FALTANTES, useSolicitudesDiseno } from "../../lib/solicitudDiseno";
import { SEMAFORO, asignarDisenador, diasParaEntrega, semaforoEntrega, useDisenadores } from "../../lib/asignacionDiseno";
import { textoProblemasHilo, useCatalogoHilos } from "../../lib/hilos";
import { useCambiosEnVivo, useIdTallerDiseno } from "../../lib/enVivo";
import {
  TALLERES_CON_ARCHIVO_FINAL,
  talleresSinArchivoFinal,
  textoTalleres,
  useArchivosProduccion,
} from "../../lib/archivosProduccion";
import { useOrdenesConEstampado, useOrdenesEstampadoSinConfirmar } from "../../lib/estampado";
import type { Orden, ProductoOrden } from "../../data/modelo";
import { estadoGrupoDiseno, gruposDisenoOrden, primeroConDatos, textoTallasGrupo, todosDelGrupo } from "../../lib/grupoDiseno";
import { contextoChecklist, type ContextoChecklist } from "../../lib/checklistBoceto";
import { ChecklistBocetoDialog } from "../../components/disenos/ChecklistBoceto";
import { faltaChecklist, textoMotivo } from "../../lib/disenos";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../components/ui/dialog";
import { Button } from "../../components/ui/button";

interface Destino {
  ordenId: string;
  detalleId: string;
  titulo: string;
  ultima?: PropuestaDiseno;
  /** Producto aún sin empezar: al subir el boceto pasa a «en proceso». */
  sinEmpezar: boolean;
  /** Casillas del checklist antes de enviar (sql/diseno_checklist_boceto.sql). */
  checklist: ContextoChecklist;
}

/** Filtro por diseñador: todos, los míos, sin asignar o un id. */
type Filtro = "todos" | "mios" | "sin_asignar" | string;

type Etapa = "info" | "disenar" | "cliente" | "produccion" | "terminado";

const CARRILES: { etapa: Exclude<Etapa, "terminado">; titulo: string; ayuda: string; icono: LucideIcon; acento: string; vacio: string }[] = [
  {
    etapa: "info",
    titulo: "Falta información",
    ayuda: "El cliente debe mandar logo, textos o colores",
    icono: FileQuestion,
    acento: "border-t-muted-foreground/50",
    vacio: "Nada detenido por el cliente.",
  },
  {
    etapa: "disenar",
    titulo: "Por diseñar",
    ayuda: "Sube el boceto o los cambios que pidió el cliente",
    icono: PenTool,
    acento: "border-t-status-pending",
    vacio: "No hay bocetos por hacer.",
  },
  {
    etapa: "cliente",
    titulo: "Con el cliente",
    ayuda: "El vendedor lo envía y registra la respuesta",
    icono: Send,
    acento: "border-t-status-in-progress",
    vacio: "Ningún boceto esperando respuesta.",
  },
  {
    etapa: "produccion",
    titulo: "Preparar para producción",
    ayuda: "Revisión técnica, archivos finales y completar",
    icono: PackageCheck,
    acento: "border-t-status-completed",
    vacio: "Ningún diseño aprobado por preparar.",
  },
];

const sinAcentos = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

const botonHerramienta =
  "inline-flex min-h-8 items-center gap-1.5 rounded-md border border-border px-2.5 py-1 text-xs font-medium text-foreground hover:bg-secondary transition-colors";
const botonPrincipal =
  "w-full inline-flex min-h-10 items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold transition-colors disabled:opacity-60";

export default function TallerDiseno() {
  const { user } = useAuth();
  const { actualizarProgresoTaller, refresh } = useErpData();
  // Solo órdenes activas: las canceladas no aparecen en el tablero.
  const ordenes = useOrdenesTaller();
  // Conversación interna de cada producto (mejora #6).
  const conversacion = useConversacionPartidas(ordenes);
  const { porDetalle, disponible, recargar } = usePropuestasDiseno();
  const logosOrden = useLogosOrden();
  const revisiones = useRevisiones();
  const archivosFinales = useArchivosProduccion();
  const conEstampado = useOrdenesConEstampado();
  // Nombres y números que el cliente aún no confirma (sql/diseno_estampado_confirmacion.sql).
  const [recargaNombres, setRecargaNombres] = useState(0);
  const nombresSinConfirmar = useOrdenesEstampadoSinConfirmar(true, recargaNombres);
  const solicitudes = useSolicitudesDiseno();
  const { disenadores, disponible: asignacionDisponible } = useDisenadores();
  const hilos = useCatalogoHilos();
  const { parametros } = useParametrosDiseno();
  const cargosRondas = useCargosRondas();
  const plantillas = usePlantillas();
  const erroresTaller = useErroresDiseno();

  const [finales, setFinales] = useState<{ orden: Orden; producto: ProductoOrden } | null>(null);
  const [estampado, setEstampado] = useState<{ orden: Orden; producto: ProductoOrden } | null>(null);
  const [revision, setRevision] = useState<DatosRevision | null>(null);
  const [destino, setDestino] = useState<Destino | null>(null);
  const [logos, setLogos] = useState<{ orden: Orden; producto: ProductoOrden } | null>(null);
  const [ficha, setFicha] = useState<{ orden: Orden; producto: ProductoOrden } | null>(null);
  const [solicitud, setSolicitud] = useState<DatosSolicitud | null>(null);
  const [comparar, setComparar] = useState<DatosComparacion | null>(null);
  // «Partir de un diseño anterior» (galería de trabajos aprobados, sql/diseno_galeria.sql).
  const [base, setBase] = useState<DestinoBase | null>(null);
  const [busqueda, setBusqueda] = useState(() => new URLSearchParams(window.location.search).get("buscar") ?? "");
  const [verTerminados, setVerTerminados] = useState(false);
  const [completando, setCompletando] = useState<string | null>(null);
  const [calculadora, setCalculadora] = useState<DatosCalculadora | null>(null);
  const [ajustes, setAjustes] = useState(false);
  const [verPlantillas, setVerPlantillas] = useState<DatosPlantillasProducto | null>(null);
  const [verMarcas, setVerMarcas] = useState<DatosMarcas | null>(null);
  /** Completar Diseño cuando el cliente aún no confirma los nombres y números: se pregunta antes. */
  const [completarSinNombres, setCompletarSinNombres] = useState<{ orden: Orden; producto: ProductoOrden; miembros: ProductoOrden[] } | null>(null);
  const [llenarChecklist, setLlenarChecklist] = useState<{ propuestaId: string; version: number; titulo: string; contexto: ContextoChecklist } | null>(null);
  const [maqueta, setMaqueta] = useState<(DatosMaqueta & { sinEmpezar: boolean }) | null>(null);
  const [verErrores, setVerErrores] = useState<{ titulo: string; ids: string[] } | null>(null);
  const [cronometrando, setCronometrando] = useState(false);

  // ?filtro=mios | sin_asignar (desde el inicio del diseñador) abre el tablero ya filtrado.
  const [params] = useSearchParams();
  const [filtro, setFiltro] = useState<Filtro>(() => {
    const f = params.get("filtro");
    return f === "mios" || f === "sin_asignar" ? f : "todos";
  });

  // El administrador secundario solo puede consultar.
  const isReadOnly = user?.rol === "admin_secundario";
  const puedeSubir = (user?.rol === "admin_primario" || user?.rol === "disenador") && !isReadOnly;
  // Vista del tablero: por paso (carriles) o por diseñador (reparto de trabajo).
  const [vista, setVista] = useState<"pasos" | "disenadores">(() =>
    localStorage.getItem("diseno:vista") === "disenadores" ? "disenadores" : "pasos"
  );
  const cambiarVista = (v: "pasos" | "disenadores") => {
    setVista(v);
    localStorage.setItem("diseno:vista", v);
  };
  const [arrastrando, setArrastrando] = useState<string | null>(null);
  const [sobreColumna, setSobreColumna] = useState<string | null>(null);
  const nombreDisenador = useMemo(() => new Map(disenadores.map((d) => [d.id, d.nombre])), [disenadores]);

  // En vivo: bocetos, respuestas del cliente, solicitudes, revisión, logos, archivos
  // finales, asignación y avance de Diseño se ven sin recargar la página.
  const idDiseno = useIdTallerDiseno();
  const enVivo = useCambiosEnVivo(
    "tablero-diseno",
    [
      { tabla: "propuestas_diseno" },
      { tabla: "solicitudes_diseno" },
      { tabla: "revisiones_diseno" },
      { tabla: "orden_detalle_logos" },
      { tabla: "archivos_produccion" },
      { tabla: "errores_diseno" },
      { tabla: "tiempos_diseno" },
      ...(idDiseno ? [{ tabla: "produccion_taller", filtro: `taller_id=eq.${idDiseno}` }] : []),
    ],
    (tablas) => {
      if (tablas.has("propuestas_diseno")) {
        void recargar();
        void cargosRondas.recargar();
      }
      if (tablas.has("solicitudes_diseno")) void solicitudes.recargar();
      if (tablas.has("revisiones_diseno")) void revisiones.recargar();
      if (tablas.has("orden_detalle_logos")) void logosOrden.recargar();
      if (tablas.has("archivos_produccion")) void archivosFinales.recargar();
      if (tablas.has("errores_diseno")) void erroresTaller.recargar();
      if (tablas.has("tiempos_diseno")) void tiempos.recargar();
      if (tablas.has("produccion_taller")) void refresh({ silencioso: true });
    }
  );

  // Trabajos de Diseño, por fecha de entrega (los que no tienen fecha al final). Las tallas
  // de la misma prenda y color son UNA tarjeta (lib/grupoDiseno.ts): `producto` es la
  // partida principal (donde se guarda el trabajo) con las piezas de todo el grupo.
  const productosDiseno = useMemo(
    () =>
      ordenes
        .flatMap((orden) =>
          gruposDisenoOrden(orden, (id) => (porDetalle.get(id)?.length ?? 0) > 0).map((g) => ({
            orden,
            producto: { ...g.principal, cantidad: g.cantidad } as ProductoOrden,
            miembros: g.miembros,
            ids: [g.principal.id, ...g.miembros.filter((m) => m.id !== g.principal.id).map((m) => m.id)],
          }))
        )
        .sort((a, b) => (a.orden.fechaEntrega || "9999").localeCompare(b.orden.fechaEntrega || "9999")),
    [ordenes, porDetalle]
  );
  const idsDe = (detalleId: string) => productosDiseno.find((x) => x.producto.id === detalleId)?.ids ?? [detalleId];
  /** Con el primer boceto, las tallas del grupo que no habían empezado pasan a «en proceso». */
  const empezarGrupo = async (detalleId: string) => {
    const miembros = productosDiseno.find((x) => x.producto.id === detalleId)?.miembros ?? [];
    for (const m of miembros.filter((x) => (x.progreso.diseno || "pending") === "pending"))
      await actualizarProgresoTaller(m.id, "diseno", "in-progress").catch(() => undefined);
  };

  // Cronómetro: solo Diseño y los administradores (el resumen es de los productos sin terminar).
  const usaCronometro = user?.rol === "admin_primario" || user?.rol === "admin_secundario" || user?.rol === "disenador";
  const idsSinTerminar = useMemo(
    () => productosDiseno.filter(({ miembros }) => estadoGrupoDiseno(miembros) !== "completed").map(({ producto }) => producto.id),
    [productosDiseno]
  );
  const tiempos = useTiemposDiseno(idsSinTerminar, user?.id, usaCronometro);
  const conCronometro = usaCronometro && tiempos.disponible;

  const iniciarCronometro = async (detalleId: string) => {
    setCronometrando(true);
    try {
      await iniciarTiempoDiseno(detalleId);
      await tiempos.recargar();
    } catch (err: any) {
      toast.error("No se pudo iniciar el cronómetro", { description: err?.message });
    } finally {
      setCronometrando(false);
    }
  };
  const pausarCronometro = async () => {
    setCronometrando(true);
    try {
      const min = await pausarTiempoDiseno();
      toast.success(`Cronómetro en pausa · ${textoDuracion(min)} en este tramo`);
      await tiempos.recargar();
    } catch (err: any) {
      toast.error("No se pudo pausar", { description: err?.message });
    } finally {
      setCronometrando(false);
    }
  };

  // Carga de trabajo: productos sin terminar por diseñador (para los filtros).
  const carga = useMemo(() => {
    const m = new Map<string, { activos: number; urgentes: number }>();
    for (const { orden, producto, miembros } of productosDiseno) {
      if (estadoGrupoDiseno(miembros) === "completed") continue;
      const clave = producto.responsables?.diseno ?? "sin_asignar";
      const c = m.get(clave) ?? { activos: 0, urgentes: 0 };
      c.activos++;
      const s = semaforoEntrega(orden.fechaEntrega);
      if (s === "rojo" || s === "vencido") c.urgentes++;
      m.set(clave, c);
    }
    return m;
  }, [productosDiseno]);

  const pasaFiltro = (p: ProductoOrden) => {
    const asignado = p.responsables?.diseno;
    if (filtro === "todos") return true;
    if (filtro === "mios") return !!user?.id && asignado === user.id;
    if (filtro === "sin_asignar") return !asignado;
    return asignado === filtro;
  };
  const textoBuscado = sinAcentos(busqueda.trim());
  const pasaBusqueda = (orden: Orden, producto: ProductoOrden) =>
    !textoBuscado || sinAcentos(`${orden.numero} ${orden.cliente} ${producto.nombre}`).includes(textoBuscado);

  // Asignar y completar aplican a todas las tallas del grupo.
  const asignar = async (ids: string[], usuarioId: string) => {
    try {
      for (const id of ids) await asignarDisenador(id, usuarioId || null);
      toast.success(usuarioId ? `Asignado a ${nombreDisenador.get(usuarioId) ?? "diseñador"}` : "Asignación quitada");
      await refresh();
    } catch (err: any) {
      toast.error("No se pudo asignar", { description: err?.message });
    }
  };

  const completar = async (orden: Orden, producto: ProductoOrden, miembros: ProductoOrden[], aunSinNombres = false) => {
    if (nombresSinConfirmar.has(orden.id) && !aunSinNombres) {
      setCompletarSinNombres({ orden, producto, miembros });
      return;
    }
    setCompletando(producto.id);
    try {
      // La partida principal primero (si una regla falla, falla en la que tiene el trabajo).
      const pendientes = miembros
        .filter((m) => (m.progreso.diseno || "pending") !== "completed")
        .sort((a, b) => Number(b.id === producto.id) - Number(a.id === producto.id));
      for (const m of pendientes) await actualizarProgresoTaller(m.id, "diseno", "completed");
      toast.success("Diseño completado", {
        description: `${orden.numero} · ${producto.nombre}${miembros.length > 1 ? ` (${miembros.length} tallas)` : ""} pasa al siguiente taller.`,
      });
    } catch (err: any) {
      toast.error("No se pudo completar", { description: err?.message });
    } finally {
      setCompletando(null);
    }
  };

  // ---------------------------------------------------------------- datos de cada tarjeta
  const items = productosDiseno
    .filter(({ orden, producto }) => pasaFiltro(producto) && pasaBusqueda(orden, producto))
    .map(({ orden, producto, miembros, ids }) => {
      const versiones = porDetalle.get(producto.id) ?? [];
      const ultima = versiones[0];
      const estado = estadoGrupoDiseno(miembros);
      const aprobado = ultima?.estado === "aprobada";
      const ligados = primeroConDatos(logosOrden.porDetalle, ids);
      const espera = ultima?.estado === "enviada" ? horasEsperando(ultima.enviadaAt) : null;
      const atrasado = espera !== null && espera >= HORAS_SIN_RESPUESTA;
      // Revisión técnica vigente = de la versión aprobada actual y completa.
      const rev = revisiones.porDetalle.get(producto.id);
      const revisado = aprobado && !!rev?.completa && rev.propuestaId === ultima?.id;
      const sol = ids.map((id) => solicitudes.porDetalle.get(id)).find(Boolean);
      const faltan = sol?.faltantes ?? [];
      const archivos = todosDelGrupo(archivosFinales.porDetalle, ids);
      const sinFinal = archivosFinales.disponible
        ? talleresSinArchivoFinal(producto.talleres, archivos, todosDelGrupo(logosOrden.porDetalle, ids))
        : [];
      const pideFinal = TALLERES_CON_ARCHIVO_FINAL.some((t) => producto.talleres.includes(t));
      const etapa: Etapa =
        estado === "completed"
          ? "terminado"
          : estado === "pending" && faltan.length > 0
            ? "info"
            : !ultima || ultima.estado === "rechazada" || ultima.estado === "reemplazada"
              ? "disenar"
              : aprobado
                ? "produccion"
                : "cliente";
      return {
        orden,
        producto,
        miembros,
        ids,
        tallas: textoTallasGrupo(miembros),
        versiones,
        ultima,
        estado,
        etapa,
        aprobado,
        revisado,
        espera,
        atrasado,
        sol,
        faltan,
        ligados,
        archivos,
        sinFinal,
        pideFinal,
        asignado: producto.responsables?.diseno,
        semaforo: semaforoEntrega(orden.fechaEntrega),
        problemasHilo: hilos.problemas([...ligados.flatMap((l) => l.hilos), ...(producto.personalizacion?.coloresHilo ?? [])]),
        cobroPendiente: ligados.some(cargoPendiente),
        rondas: parametros && cargosRondas.disponible ? calcularRondas(versiones, cargosRondas.porDetalle.get(producto.id) ?? [], parametros) : null,
        plantillasPrenda: plantillas.disponible ? plantillasDe(plantillas.vigentes, producto.tipoPrenda) : [],
        // Errores que reportó un taller desde la tableta (abiertos) y su historial reciente.
        errores: erroresTaller.disponible && estado !== "completed" ? ids.flatMap((id) => erroresTaller.abiertos(id)) : [],
        historialErrores: todosDelGrupo(erroresTaller.porDetalle, ids),
        tiempo: tiempos.porDetalle.get(producto.id),
      };
    });
  type Item = (typeof items)[number];

  const porEtapa = (e: Etapa) => items.filter((i) => i.etapa === e);
  const terminados = porEtapa("terminado");
  const sinRespuesta = items.filter((i) => i.atrasado && i.etapa === "cliente").length;

  // ---------------------------------------------------------------- piezas de la tarjeta
  const tituloDe = (i: Item) => `${i.orden.numero} · ${i.producto.cantidad} × ${i.producto.nombre} · ${i.orden.cliente}`;

  const abrirSubir = (i: Item) =>
    setDestino({
      ordenId: i.orden.id,
      detalleId: i.producto.id,
      titulo: tituloDe(i),
      ultima: i.ultima,
      sinEmpezar: i.estado === "pending",
      checklist: contextoChecklist(i.producto, i.ligados),
    });
  const abrirSolicitud = (i: Item) =>
    setSolicitud({ ordenId: i.orden.id, detalleId: i.producto.id, titulo: tituloDe(i), solicitud: i.sol, editable: puedeSubir });
  const abrirErrores = (i: Item) => setVerErrores({ titulo: tituloDe(i), ids: i.ids });
  const abrirMaqueta = (i: Item) =>
    setMaqueta({
      ordenId: i.orden.id,
      detalleId: i.producto.id,
      titulo: tituloDe(i),
      producto: i.producto.nombre,
      tipoPrenda: i.producto.tipoPrenda,
      color: i.producto.color,
      versionNueva: (i.ultima?.version ?? 0) + 1,
      logos: i.ligados,
      puedeSubir: puedeSubir && i.etapa !== "terminado",
      sinEmpezar: i.estado === "pending",
    });
  const abrirRevision = (i: Item) =>
    setRevision({ detalleId: i.producto.id, titulo: `${i.orden.numero} · ${i.producto.nombre} · ${i.orden.cliente}`, editable: puedeSubir });

  /** La situación del producto en una frase (lo primero que se lee después del nombre). */
  const situacion = (i: Item) => {
    const caja = (clase: string, contenido: ReactNode) => <div className={`rounded-lg px-3 py-2 text-sm ${clase}`}>{contenido}</div>;
    switch (i.etapa) {
      case "info":
        return caja(
          "bg-secondary text-foreground",
          <>
            <p className="font-medium">Falta del cliente:</p>
            <p className="text-muted-foreground">{i.faltan.map((f) => FALTANTES[f].toLowerCase()).join(" · ")}</p>
            <p className="mt-1 text-xs text-muted-foreground">El vendedor puede mandarle el enlace para subirlo; se quita solo de aquí.</p>
          </>
        );
      case "disenar":
        if (i.ultima?.estado === "rechazada")
          return caja(
            "bg-status-pending-bg text-status-pending-text",
            <>
              <p className="font-medium">El cliente pidió cambios a la v{i.ultima.version}</p>
              {i.ultima.respuestaMotivos.length > 0 && (
                <p className="mt-0.5 text-xs font-semibold">Motivo: {i.ultima.respuestaMotivos.map(textoMotivo).join(", ")}</p>
              )}
              {i.ultima.respuestaComentarios && <p className="mt-0.5 whitespace-pre-line">“{i.ultima.respuestaComentarios}”</p>}
              {i.ultima.respuestaMarcas.length > 0 && (
                <button
                  type="button"
                  onClick={() => i.ultima && setVerMarcas({ titulo: tituloDe(i), propuesta: i.ultima })}
                  className="mt-1.5 inline-flex items-center gap-1.5 rounded-md bg-background/70 px-2 py-1 text-xs font-medium text-foreground hover:bg-background"
                >
                  <MapPin className="h-3.5 w-3.5" /> Ver {i.ultima.respuestaMarcas.length} marca(s) sobre el boceto
                </button>
              )}
            </>
          );
        return caja("bg-secondary text-muted-foreground", i.estado === "pending" ? "Nuevo · todavía sin boceto" : "En proceso · todavía sin boceto");
      case "cliente":
        if (i.ultima && faltaChecklist(i.ultima)) {
          const ultima = i.ultima;
          return caja(
            "bg-status-pending-bg text-status-pending-text",
            <>
              <p className="font-medium">v{ultima.version} sin checklist: el vendedor no la puede enviar.</p>
              {puedeSubir && (
                <button
                  type="button"
                  onClick={() =>
                    setLlenarChecklist({ propuestaId: ultima.id, version: ultima.version, titulo: tituloDe(i), contexto: contextoChecklist(i.producto, i.ligados) })
                  }
                  className="mt-1.5 inline-flex items-center gap-1.5 rounded-md bg-background/70 px-2 py-1 text-xs font-medium text-foreground hover:bg-background"
                >
                  <ClipboardCheck className="h-3.5 w-3.5" /> Llenar checklist
                </button>
              )}
            </>
          );
        }
        if (i.ultima?.estado === "por_enviar")
          return caja("bg-secondary text-foreground", <>v{i.ultima.version} lista. <span className="text-muted-foreground">Falta que el vendedor la envíe.</span></>);
        return caja(
          i.atrasado ? "bg-status-pending-bg text-status-pending-text" : "bg-status-in-progress-bg text-status-in-progress-text",
          <p className="flex items-start gap-1.5">
            <AlarmClock className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              v{i.ultima?.version} enviada hace {textoEspera(i.espera ?? 0)}.{" "}
              {i.atrasado ? "Sin respuesta: ya se avisó al vendedor." : "Esperando respuesta."}
            </span>
          </p>
        );
      case "produccion":
        return null;
      default:
        return caja("bg-status-completed-bg text-status-completed-text", "Diseño terminado");
    }
  };

  /** Pasos que faltan para completar (solo con el diseño aprobado). */
  const pasosProduccion = (i: Item) => {
    const pasos: { listo: boolean; texto: string; accion?: () => void }[] = [
      { listo: true, texto: `Aprobado por el cliente (v${i.ultima?.version})` },
    ];
    if (i.errores.length)
      pasos.push({
        listo: false,
        texto: `Corregir error que reportó ${[...new Set(i.errores.map((e) => NOMBRE_TALLER_ERROR[e.taller]))].join(" y ")}`,
        accion: () => abrirErrores(i),
      });
    if (revisiones.disponible) pasos.push({ listo: i.revisado, texto: "Revisión técnica del archivo", accion: () => abrirRevision(i) });
    if (archivosFinales.disponible && i.pideFinal)
      pasos.push({
        listo: i.sinFinal.length === 0,
        texto: i.sinFinal.length ? `Archivo final para ${textoTalleres(i.sinFinal)}` : "Archivos finales para los talleres",
        accion: () => setFinales({ orden: i.orden, producto: i.producto }),
      });
    return pasos;
  };

  /** El botón grande: lo que toca hacer ahora. */
  const accionPrincipal = (i: Item) => {
    if (isReadOnly)
      return (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Lock className="h-3.5 w-3.5" /> Solo lectura
        </p>
      );
    if (i.etapa === "info")
      return (
        <button type="button" onClick={() => abrirSolicitud(i)} className={`${botonPrincipal} border border-border hover:bg-secondary`}>
          <FileQuestion className="h-4 w-4" /> Ver qué pidió el cliente
        </button>
      );
    if (i.etapa === "disenar" && puedeSubir)
      return (
        <button type="button" onClick={() => abrirSubir(i)} className={`${botonPrincipal} bg-primary text-primary-foreground hover:bg-primary/90`}>
          <Upload className="h-4 w-4" />
          {i.ultima ? `Subir v${i.ultima.version + 1} con los cambios` : "Subir boceto"}
        </button>
      );
    if (i.etapa === "produccion") {
      const pendiente = pasosProduccion(i).find((p) => !p.listo);
      if (pendiente && puedeSubir)
        return (
          <button type="button" onClick={pendiente.accion} className={`${botonPrincipal} bg-primary text-primary-foreground hover:bg-primary/90`}>
            {pendiente.texto.startsWith("Corregir") ? (
              <AlertTriangle className="h-4 w-4" />
            ) : pendiente.texto.startsWith("Revisión") ? (
              <ClipboardCheck className="h-4 w-4" />
            ) : (
              <FileCheck2 className="h-4 w-4" />
            )}
            {pendiente.texto.startsWith("Corregir")
              ? "Corregir error del taller"
              : pendiente.texto.startsWith("Revisión")
                ? "Hacer revisión técnica"
                : "Subir archivo final"}
          </button>
        );
      if (!pendiente)
        return (
          <button
            type="button"
            disabled={completando === i.producto.id}
            onClick={() => void completar(i.orden, i.producto, i.miembros)}
            className={`${botonPrincipal} bg-status-completed text-white hover:opacity-90 dark:bg-emerald-600`}
          >
            <CheckCircle2 className="h-4 w-4" />
            {completando === i.producto.id ? "Completando…" : "Completar Diseño"}
          </button>
        );
    }
    return null;
  };

  /** Herramientas secundarias, con texto (sin íconos sueltos). */
  const herramientas = (i: Item) => (
    <div className="flex flex-wrap gap-1.5">
      {solicitudes.disponible && i.etapa !== "info" && (
        <button type="button" className={botonHerramienta} onClick={() => abrirSolicitud(i)}>
          <FileQuestion className="h-3.5 w-3.5" /> Solicitud
        </button>
      )}
      {logosOrden.disponible && (
        <button type="button" className={botonHerramienta} onClick={() => setLogos({ orden: i.orden, producto: i.producto })}>
          <Shapes className="h-3.5 w-3.5" /> Logos{i.ligados.length ? ` (${i.ligados.length})` : ""}
        </button>
      )}
      <button type="button" className={botonHerramienta} onClick={() => setFicha({ orden: i.orden, producto: i.producto })}>
        <FileText className="h-3.5 w-3.5" /> Ficha
      </button>
      {archivosFinales.disponible && (i.etapa === "produccion" || i.etapa === "terminado" || i.archivos.length > 0) && (
        <button type="button" className={botonHerramienta} onClick={() => setFinales({ orden: i.orden, producto: i.producto })}>
          <FileCheck2 className="h-3.5 w-3.5" /> Archivos finales{i.archivos.length ? ` (${i.archivos.length})` : ""}
        </button>
      )}
      {i.versiones.length >= 2 && (
        <button
          type="button"
          className={botonHerramienta}
          onClick={() => setComparar({ titulo: `${i.orden.numero} · ${i.producto.nombre} · ${i.orden.cliente}`, versiones: i.versiones })}
        >
          <Columns2 className="h-3.5 w-3.5" /> Comparar versiones
        </button>
      )}
      {conversacion.disponible &&
        (() => {
          const c = conversacion.info(i.orden, i.producto);
          const sinLeer = c?.sinLeer ?? 0;
          return (
            <button
              type="button"
              className={`${botonHerramienta} ${sinLeer ? "border-primary/50 text-primary" : ""}`}
              onClick={() => conversacion.abrir(i.orden, i.producto)}
              title={sinLeer ? `${sinLeer} mensaje${sinLeer === 1 ? "" : "s"} sin leer${c?.menciones ? " (te mencionaron)" : ""}` : undefined}
            >
              <MessageSquare className="h-3.5 w-3.5" /> Conversación
              {sinLeer ? (
                <span className="font-semibold">
                  · {c?.menciones ? "@" : ""}
                  {sinLeer} sin leer
                </span>
              ) : c?.total ? (
                ` (${c.total})`
              ) : (
                ""
              )}
            </button>
          );
        })()}
      {(i.etapa === "info" || i.etapa === "disenar") && (
        <button
          type="button"
          className={botonHerramienta}
          title="Copiar un diseño aprobado como referencia de este producto"
          onClick={() =>
            setBase({ ordenId: i.orden.id, detalleId: i.producto.id, clienteId: i.orden.clienteId, titulo: tituloDe(i) })
          }
        >
          <Images className="h-3.5 w-3.5" /> Partir de un diseño anterior
        </button>
      )}
      {conEstampado.has(i.orden.id) && (
        <button
          type="button"
          className={`${botonHerramienta} ${nombresSinConfirmar.has(i.orden.id) ? "border-status-pending-text/50 text-status-pending-text" : ""}`}
          title={nombresSinConfirmar.has(i.orden.id) ? "El cliente aún no confirma la ortografía" : undefined}
          onClick={() => setEstampado({ orden: i.orden, producto: i.producto })}
        >
          <Shirt className="h-3.5 w-3.5" /> Nombres y números
          {nombresSinConfirmar.has(i.orden.id) && <span className="font-semibold">· sin confirmar</span>}
        </button>
      )}
      {plantillas.disponible && i.etapa !== "terminado" && (
        <button
          type="button"
          className={botonHerramienta}
          onClick={() =>
            setVerPlantillas({ titulo: tituloDe(i), tipoPrenda: i.producto.tipoPrenda, plantillas: i.plantillasPrenda })
          }
        >
          <FileStack className="h-3.5 w-3.5" /> Plantillas{i.plantillasPrenda.length ? ` (${i.plantillasPrenda.length})` : ""}
        </button>
      )}
      {i.producto.talleres.includes("bordado") && i.etapa !== "terminado" && (
        <button
          type="button"
          className={botonHerramienta}
          onClick={() =>
            setCalculadora({
              titulo: tituloDe(i),
              cantidad: i.producto.cantidad,
              ubicaciones: i.ligados
                .filter((l) => l.tecnica === "bordado")
                .map((l) => ({
                  nombre: l.ubicacion ? UBICACIONES[l.ubicacion] : l.nombre,
                  puntadas: l.puntadas ?? l.puntadasEstimadas,
                  estimado: !l.puntadas && !!l.puntadasEstimadas,
                })),
            })
          }
        >
          <Calculator className="h-3.5 w-3.5" /> Calcular bordado
        </button>
      )}
      {i.etapa !== "terminado" && i.etapa !== "info" && (
        <button type="button" className={botonHerramienta} onClick={() => abrirMaqueta(i)}>
          <Shirt className="h-3.5 w-3.5" /> Maqueta
        </button>
      )}
      {i.historialErrores.length > 0 && i.errores.length === 0 && (
        <button type="button" className={botonHerramienta} onClick={() => abrirErrores(i)}>
          <AlertTriangle className="h-3.5 w-3.5" /> Errores del taller ({i.historialErrores.length})
        </button>
      )}
      {puedeSubir && (i.etapa === "cliente" || i.etapa === "produccion") && (
        <button type="button" className={botonHerramienta} onClick={() => abrirSubir(i)}>
          <ImagePlus className="h-3.5 w-3.5" /> Nueva versión
        </button>
      )}
    </div>
  );

  const avisos = (i: Item) => {
    const lista: { icono: LucideIcon; texto: string; fuerte?: boolean }[] = [];
    if (i.rondas && i.rondas.extra > 0 && i.etapa !== "terminado")
      lista.push({
        icono: Repeat,
        texto: `Ronda ${i.rondas.cambios} de cambios (incluye ${i.rondas.incluidas})${
          i.rondas.pendientes > 0 ? " · el vendedor puede cobrar la extra" : " · extra ya cobrada o bonificada"
        }`,
        fuerte: i.rondas.pendientes > 0,
      });
    if (i.sol?.calidadLogo === "baja" && i.etapa !== "terminado") lista.push({ icono: AlertTriangle, texto: "Logo en baja resolución: hay que vectorizarlo" });
    if (i.problemasHilo.length > 0 && i.etapa !== "terminado")
      lista.push({ icono: AlertTriangle, texto: `Hilo: ${textoProblemasHilo(i.problemasHilo)}`, fuerte: true });
    if (i.cobroPendiente) lista.push({ icono: CircleDollarSign, texto: "Cargo de desarrollo por cobrar (vendedor)" });
    if (solicitudes.disponible && !i.sol && i.etapa !== "terminado") lista.push({ icono: FileQuestion, texto: "El vendedor no llenó la solicitud" });
    if (!lista.length) return null;
    return (
      <ul className="space-y-1">
        {lista.map((a) => (
          <li key={a.texto} className={`flex items-start gap-1.5 text-xs ${a.fuerte ? "font-medium text-status-pending-text" : "text-muted-foreground"}`}>
            <a.icono className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {a.texto}
          </li>
        ))}
      </ul>
    );
  };

  const asignacion = (i: Item) => {
    if (!asignacionDisponible) return null;
    const editable = puedeSubir && i.etapa !== "terminado";
    return (
      <div className="flex items-center gap-2 border-t border-border pt-2.5 text-xs">
        <UserRound className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
        {editable ? (
          <select
            aria-label={`Diseñador de ${i.orden.numero}`}
            value={i.asignado ?? ""}
            onChange={(e) => void asignar(i.ids, e.target.value)}
            className={`min-h-8 flex-1 rounded-md border border-border bg-transparent px-2 text-xs ${i.asignado ? "" : "text-status-pending-text"}`}
          >
            <option value="">Sin asignar</option>
            {disenadores.map((d) => (
              <option key={d.id} value={d.id}>
                {d.nombre}
              </option>
            ))}
          </select>
        ) : (
          <span className="text-muted-foreground">{i.asignado ? nombreDisenador.get(i.asignado) ?? "Asignado" : "Sin asignar"}</span>
        )}
      </div>
    );
  };

  /** Aviso rojo: un taller reportó que el archivo trae un error. */
  const errorTaller = (i: Item) => {
    if (!i.errores.length) return null;
    return (
      <div className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
        <p className="flex items-center gap-1.5 font-semibold">
          <AlertTriangle className="h-4 w-4 shrink-0" /> Regresó del taller con error
        </p>
        <ul className="mt-1 space-y-0.5">
          {i.errores.map((e) => (
            <li key={e.id}>
              {NOMBRE_TALLER_ERROR[e.taller]}: {textoTipoError(e.tipo).toLowerCase()}
              {e.descripcion ? ` — “${e.descripcion}”` : ""}
            </li>
          ))}
        </ul>
        {i.etapa !== "produccion" && (
          <button type="button" onClick={() => abrirErrores(i)} className="mt-1.5 text-xs font-medium underline">
            Ver y marcar como corregido
          </button>
        )}
      </div>
    );
  };

  /** Cronómetro del producto: iniciar / pausar y tiempo acumulado. */
  const cronometro = (i: Item) => {
    if (!conCronometro || i.etapa === "terminado" || i.etapa === "info") return null;
    const mioAqui = tiempos.mio?.detalleId === i.producto.id ? tiempos.mio : null;
    const otro = !mioAqui && i.tiempo?.abiertoUsuario ? (i.tiempo.abiertoUsuario === user?.id ? "tú" : nombreDisenador.get(i.tiempo.abiertoUsuario) ?? "otro diseñador") : null;
    const total = i.tiempo?.minutos ?? 0;
    const puede = puedeSubir && (user?.rol === "disenador" || user?.rol === "admin_primario");
    return (
      <div className={`flex items-center gap-2 rounded-md px-2 py-1 text-xs ${mioAqui ? "bg-primary/10 text-primary" : "text-muted-foreground"}`}>
        <Timer className="h-3.5 w-3.5 shrink-0" aria-hidden />
        {mioAqui ? (
          <RelojCronometro inicio={mioAqui.inicio} total={total} />
        ) : (
          <span className="min-w-0 flex-1 truncate">
            {total ? `${textoDuracion(total)} trabajados` : "Sin tiempo registrado"}
            {otro ? ` · corriendo (${otro})` : ""}
          </span>
        )}
        {puede && (
          <button
            type="button"
            disabled={cronometrando}
            onClick={() => void (mioAqui ? pausarCronometro() : iniciarCronometro(i.producto.id))}
            className={`ml-auto inline-flex min-h-7 items-center gap-1 rounded-md border px-2 font-medium disabled:opacity-60 ${
              mioAqui ? "border-primary bg-primary text-primary-foreground" : "border-border text-foreground hover:bg-secondary"
            }`}
          >
            {mioAqui ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            {mioAqui ? "Pausar" : "Iniciar"}
          </button>
        )}
      </div>
    );
  };

  // ---------------------------------------------------------------- vista por diseñador
  const soltarEn = (columna: string) => {
    const id = arrastrando;
    setArrastrando(null);
    setSobreColumna(null);
    if (!id) return;
    const i = items.find((x) => x.producto.id === id);
    const destino = columna === "sin_asignar" ? "" : columna;
    if (!i || (i.asignado ?? "") === destino) return;
    void asignar(i.ids, destino);
  };

  const porDisenador = () => {
    const activos = items.filter((i) => i.etapa !== "terminado");
    const columnas: { clave: string; titulo: string }[] = [
      { clave: "sin_asignar", titulo: "Sin asignar" },
      ...disenadores.map((d) => ({ clave: d.id, titulo: d.nombre })),
    ];
    // Asignados a alguien que ya no está activo en Diseño.
    for (const i of activos)
      if (i.asignado && !columnas.some((c) => c.clave === i.asignado))
        columnas.push({ clave: i.asignado, titulo: nombreDisenador.get(i.asignado) ?? "Otro (inactivo)" });

    return (
      <div className="-mx-4 flex gap-4 overflow-x-auto px-4 pb-2 sm:-mx-6 sm:px-6">
        {columnas.map((c) => {
          const lista = activos.filter((i) => (i.asignado ?? "sin_asignar") === c.clave);
          const piezas = lista.reduce((s, i) => s + i.producto.cantidad, 0);
          const urgentes = lista.filter((i) => i.semaforo === "vencido" || i.semaforo === "rojo").length;
          const minutos = lista.reduce((s, i) => s + (i.tiempo?.minutos ?? 0), 0);
          const pasos = CARRILES.map((k) => ({ k, n: lista.filter((i) => i.etapa === k.etapa).length })).filter((x) => x.n > 0);
          const resaltada = sobreColumna === c.clave && arrastrando;
          return (
            <section
              key={c.clave}
              aria-labelledby={`col-${c.clave}`}
              onDragOver={(e) => {
                if (!arrastrando) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                if (sobreColumna !== c.clave) setSobreColumna(c.clave);
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setSobreColumna(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                soltarEn(c.clave);
              }}
              className={`flex w-[85vw] max-w-sm shrink-0 flex-col rounded-xl border bg-secondary/30 sm:w-80 ${
                resaltada ? "border-primary ring-2 ring-primary/30" : "border-border"
              } ${c.clave === "sin_asignar" && lista.length > 0 ? "border-t-4 border-t-status-pending" : ""}`}
            >
              <header className="space-y-1.5 border-b border-border px-3 py-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 id={`col-${c.clave}`} className="flex min-w-0 items-center gap-2 text-base font-semibold">
                    <UserRound className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="truncate">{c.titulo}</span>
                  </h2>
                  <span className="rounded-full bg-secondary px-2 py-0.5 text-sm font-medium tabular-nums">{lista.length}</span>
                </div>
                <p className="text-xs text-muted-foreground">
                  {piezas} pzas
                  {conCronometro && ` · ${minutos ? textoDuracion(minutos) : "0 min"} trabajados`}
                  {urgentes > 0 && <span className="font-medium text-red-600 dark:text-red-400"> · {urgentes} urgente(s)</span>}
                </p>
                {pasos.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {pasos.map(({ k, n }) => (
                      <span key={k.etapa} className="inline-flex items-center gap-1 rounded-full bg-background px-2 py-0.5 text-[11px] text-muted-foreground">
                        <k.icono className="h-3 w-3" aria-hidden /> {k.titulo} {n}
                      </span>
                    ))}
                  </div>
                )}
              </header>
              <div className="flex-1 space-y-3 overflow-y-auto p-3 xl:max-h-[calc(100vh-16rem)]">
                {lista.map((i) => (
                  <div
                    key={i.producto.id}
                    draggable={puedeSubir}
                    onDragStart={(e) => {
                      e.dataTransfer.setData("text/plain", i.producto.id);
                      e.dataTransfer.effectAllowed = "move";
                      setArrastrando(i.producto.id);
                    }}
                    onDragEnd={() => {
                      setArrastrando(null);
                      setSobreColumna(null);
                    }}
                    className={`${puedeSubir ? "cursor-grab active:cursor-grabbing" : ""} ${arrastrando === i.producto.id ? "opacity-50" : ""}`}
                  >
                    {tarjeta(i)}
                  </div>
                ))}
                {lista.length === 0 && (
                  <p className="py-8 text-center text-sm text-muted-foreground">
                    {puedeSubir ? "Arrastra aquí una tarjeta para asignarla." : "Sin productos."}
                  </p>
                )}
              </div>
            </section>
          );
        })}
      </div>
    );
  };

  const tarjeta = (i: Item) => {
    const urgente = i.semaforo === "vencido" || i.semaforo === "rojo";
    const s = SEMAFORO[i.semaforo];
    return (
      <article
        key={i.producto.id}
        className={`rounded-xl border border-border bg-card p-3 shadow-sm space-y-3 ${urgente ? "border-l-4 border-l-red-500" : ""}`}
      >
        <div className="flex items-center justify-between gap-2">
          <Link to={`/talleres/diseno/orden/${i.orden.id}`} title="Ver la hoja de diseño de la orden" className="font-mono text-xs text-muted-foreground hover:text-foreground hover:underline">
            {i.orden.numero}
          </Link>
          <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ${s.clase}`}>
            <span className={`h-2 w-2 rounded-full ${s.punto}`} aria-hidden />
            {s.texto(diasParaEntrega(i.orden.fechaEntrega))}
          </span>
        </div>

        <div className="flex gap-3">
          {i.ultima ? (
            <BocetoMiniatura propuesta={i.ultima} className="h-16 w-16" />
          ) : (
            <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-md border border-dashed border-border text-muted-foreground" aria-hidden>
              <Shirt className="h-6 w-6" />
            </div>
          )}
          <div className="min-w-0">
            <h3 className="font-semibold leading-snug text-foreground">{i.producto.nombre}</h3>
            <p className="text-sm text-muted-foreground">
              {i.producto.cantidad} pzas · {i.orden.cliente}
            </p>
            {i.tallas && (
              <p className="text-xs text-muted-foreground" title={i.miembros.length > 1 ? `${i.miembros.length} partidas de la orden, un solo diseño` : undefined}>
                Tallas: {i.tallas}
              </p>
            )}
            {i.ultima && <p className="text-xs text-muted-foreground">Boceto v{i.ultima.version}</p>}
          </div>
        </div>

        {errorTaller(i)}
        {situacion(i)}

        {i.etapa === "produccion" && (
          <ol className="space-y-1">
            {pasosProduccion(i).map((p) => {
              const Icono = p.listo ? CheckCircle2 : Circle;
              const contenido = (
                <>
                  <Icono className={`h-4 w-4 shrink-0 ${p.listo ? "text-status-completed-text" : "text-muted-foreground"}`} />
                  <span className={p.listo ? "text-muted-foreground" : "font-medium text-foreground"}>{p.texto}</span>
                </>
              );
              return (
                <li key={p.texto}>
                  {p.accion ? (
                    <button type="button" onClick={p.accion} className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-sm hover:bg-secondary">
                      {contenido}
                    </button>
                  ) : (
                    <div className="flex items-center gap-2 px-1.5 py-1 text-sm">{contenido}</div>
                  )}
                </li>
              );
            })}
            {i.ultima && textoRespuesta(i.ultima) && <li className="px-1.5 text-xs text-muted-foreground">{textoRespuesta(i.ultima)}</li>}
          </ol>
        )}

        {avisos(i)}
        {accionPrincipal(i)}
        {cronometro(i)}
        {herramientas(i)}
        {asignacion(i)}
      </article>
    );
  };

  // ---------------------------------------------------------------- filtros
  const opcionesFiltro: { clave: Filtro; texto: string; c?: { activos: number; urgentes: number } }[] = [
    ...(user?.rol === "disenador" && user.id ? [{ clave: "mios", texto: "Mis diseños", c: carga.get(user.id) }] : []),
    { clave: "todos", texto: "Todos" },
    ...(user?.rol !== "disenador" ? disenadores.map((d) => ({ clave: d.id, texto: d.nombre, c: carga.get(d.id) })) : []),
    { clave: "sin_asignar", texto: "Sin asignar", c: carga.get("sin_asignar") },
  ];

  return (
    <div className="p-4 sm:p-6 space-y-5">
      {/* Título y accesos */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-3">
            Taller de Diseño
            {enVivo && (
              <span className="flex items-center gap-1.5 text-xs font-normal text-muted-foreground" title="El tablero se actualiza solo">
                <span className="h-2 w-2 animate-pulse rounded-full bg-status-completed-text" aria-hidden /> En vivo
              </span>
            )}
          </h1>
          <p className="mt-1 text-muted-foreground">Cada producto está en el paso que le toca. Lo más urgente va arriba.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to="/disenos/logos" className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm hover:bg-secondary">
            <Library className="h-4 w-4" /> Biblioteca de logos
          </Link>
          {plantillas.disponible && (
            <Link to="/disenos/plantillas" className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm hover:bg-secondary">
              <FileStack className="h-4 w-4" /> Plantillas
            </Link>
          )}
          <Link to="/disenos/estadisticas" className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm hover:bg-secondary">
            <BarChart3 className="h-4 w-4" /> Estadísticas
          </Link>
          {user?.rol === "admin_primario" && parametros && (
            <button type="button" onClick={() => setAjustes(true)} className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm hover:bg-secondary">
              <Settings2 className="h-4 w-4" /> Ajustes
            </button>
          )}
        </div>
      </div>

      {/* Búsqueda y filtro por diseñador */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <label className="relative block lg:w-80">
          <span className="sr-only">Buscar en el tablero</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
            placeholder="Buscar folio, cliente o producto"
            className="w-full rounded-lg border border-border bg-input-background py-2 pl-9 pr-9 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
          />
          {busqueda && (
            <button type="button" onClick={() => setBusqueda("")} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 hover:bg-secondary" aria-label="Limpiar búsqueda">
              <X className="h-4 w-4" />
            </button>
          )}
        </label>
        {asignacionDisponible && (
          <div className="inline-flex shrink-0 rounded-lg border border-border p-0.5" role="group" aria-label="Vista del tablero">
            {(
              [
                ["pasos", "Por paso"],
                ["disenadores", "Por diseñador"],
              ] as const
            ).map(([v, texto]) => (
              <button
                key={v}
                type="button"
                aria-pressed={vista === v}
                onClick={() => cambiarVista(v)}
                className={`min-h-8 rounded-md px-3 text-sm ${vista === v ? "bg-primary text-primary-foreground" : "hover:bg-secondary"}`}
              >
                {texto}
              </button>
            ))}
          </div>
        )}
        {asignacionDisponible && (
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filtrar por diseñador">
            {opcionesFiltro.map((o) => (
              <button
                key={o.clave}
                type="button"
                onClick={() => setFiltro(o.clave)}
                aria-pressed={filtro === o.clave}
                className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-sm transition-colors ${
                  filtro === o.clave ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-secondary"
                }`}
              >
                {o.texto}
                {o.c && o.c.activos > 0 && (
                  <span className={`rounded-full px-1.5 text-xs ${filtro === o.clave ? "bg-primary-foreground/20" : "bg-secondary"}`}>{o.c.activos}</span>
                )}
                {o.c && o.c.urgentes > 0 && (
                  <span className="h-2 w-2 rounded-full bg-red-500" title={`${o.c.urgentes} urgente(s)`} aria-label={`${o.c.urgentes} urgente(s)`} />
                )}
              </button>
            ))}
          </div>
        )}
      </div>

      {conCronometro && tiempos.mio && (
        <CronometroCorriendo
          inicio={tiempos.mio.inicio}
          titulo={(() => {
            const x = productosDiseno.find((p) => p.ids.includes(tiempos.mio?.detalleId ?? ""));
            return x ? `${x.orden.numero} · ${x.producto.nombre} · ${x.orden.cliente}` : "un producto";
          })()}
          pausando={cronometrando}
          onPausar={() => void pausarCronometro()}
        />
      )}

      {sinRespuesta > 0 && (
        <p className="flex items-center gap-2 rounded-lg bg-status-pending-bg px-3 py-2 text-sm text-status-pending-text">
          <AlarmClock className="h-4 w-4 shrink-0" />
          {sinRespuesta} boceto(s) llevan más de {HORAS_SIN_RESPUESTA} h sin respuesta del cliente; ya se avisó a su vendedor.
        </p>
      )}

      {!disponible && (
        <p className="rounded-lg bg-secondary px-3 py-2 text-sm text-muted-foreground">
          Falta ejecutar la migración de bocetos (sql/aprobacion_disenos.sql) para ver el avance del diseño.
        </p>
      )}

      {vista === "disenadores" && asignacionDisponible ? (
        porDisenador()
      ) : (
      /* Tablero: un carril por paso; se desliza de lado en pantallas angostas */
      <div className="-mx-4 flex snap-x gap-4 overflow-x-auto px-4 pb-2 sm:-mx-6 sm:px-6 xl:mx-0 xl:grid xl:grid-cols-4 xl:overflow-visible xl:px-0">
        {CARRILES.map((c, n) => {
          const lista = porEtapa(c.etapa);
          return (
            <section
              key={c.etapa}
              aria-labelledby={`carril-${c.etapa}`}
              className={`flex w-[85vw] max-w-sm shrink-0 snap-start flex-col rounded-xl border border-border border-t-4 bg-secondary/30 sm:w-80 xl:w-auto xl:max-w-none ${c.acento}`}
            >
              <header className="space-y-0.5 border-b border-border px-3 py-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 id={`carril-${c.etapa}`} className="flex items-center gap-2 text-base font-semibold">
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-secondary text-xs" aria-hidden>
                      {n + 1}
                    </span>
                    {c.titulo}
                  </h2>
                  <span className="rounded-full bg-secondary px-2 py-0.5 text-sm font-medium tabular-nums">{lista.length}</span>
                </div>
                <p className="flex items-center gap-1.5 pl-8 text-xs text-muted-foreground">
                  <c.icono className="h-3.5 w-3.5 shrink-0" aria-hidden /> {c.ayuda}
                </p>
              </header>
              <div className="flex-1 space-y-3 overflow-y-auto p-3 xl:max-h-[calc(100vh-16rem)]">
                {lista.map(tarjeta)}
                {lista.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">{c.vacio}</p>}
              </div>
            </section>
          );
        })}
      </div>
      )}

      {/* Terminados, plegados para no estorbar */}
      <section className="rounded-xl border border-border">
        <button
          type="button"
          onClick={() => setVerTerminados((v) => !v)}
          aria-expanded={verTerminados}
          className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left hover:bg-secondary/50"
        >
          <span className="flex items-center gap-2 font-semibold">
            <CheckCircle2 className="h-4 w-4 text-status-completed-text" /> Terminados
            <span className="rounded-full bg-secondary px-2 py-0.5 text-sm font-medium tabular-nums">{terminados.length}</span>
          </span>
          <ChevronDown className={`h-4 w-4 transition-transform ${verTerminados ? "rotate-180" : ""}`} />
        </button>
        {verTerminados && (
          <div className="grid gap-3 border-t border-border p-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {terminados.map((i) => (
              <article key={i.producto.id} className="flex gap-3 rounded-lg border border-border bg-card p-3">
                {i.ultima ? (
                  <BocetoMiniatura propuesta={i.ultima} className="h-14 w-14" />
                ) : (
                  <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-md border border-dashed border-border text-muted-foreground" aria-hidden>
                    <Shirt className="h-5 w-5" />
                  </div>
                )}
                <div className="min-w-0 flex-1 space-y-2">
                  <div>
                    <Link to={`/talleres/diseno/orden/${i.orden.id}`} title="Ver la hoja de diseño de la orden" className="font-mono text-xs text-muted-foreground hover:underline">
                      {i.orden.numero}
                    </Link>
                    <p className="truncate font-medium">{i.producto.nombre}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {i.producto.cantidad} pzas · {i.orden.cliente}
                      {i.asignado ? ` · ${nombreDisenador.get(i.asignado) ?? ""}` : ""}
                    </p>
                  </div>
                  {herramientas(i)}
                </div>
              </article>
            ))}
            {terminados.length === 0 && <p className="py-4 text-sm text-muted-foreground">Todavía no hay diseños terminados.</p>}
          </div>
        )}
      </section>

      <SubirBocetoDialog
        destino={
          destino
            ? {
                ordenId: destino.ordenId,
                detalleId: destino.detalleId,
                titulo: destino.titulo,
                versionNueva: (destino.ultima?.version ?? 0) + 1,
                cambiosPedidos: destino.ultima?.estado === "rechazada" ? destino.ultima.respuestaComentarios : null,
                checklist: destino.checklist,
              }
            : null
        }
        onClose={() => setDestino(null)}
        onSubido={() => {
          // Con el primer boceto el producto pasa solo a «en proceso».
          if (destino?.sinEmpezar) void empezarGrupo(destino.detalleId);
          setDestino(null);
          void recargar();
        }}
      />
      <LogosProductoDialog
        datos={
          logos
            ? ({
                ...logos,
                ligados: logosOrden.porDetalle.get(logos.producto.id) ?? [],
                aprobada: (porDetalle.get(logos.producto.id) ?? []).find((v) => v.estado === "aprobada"),
                editaLogos: puedeSubir,
                puedeLigar: puedeSubir,
                puedeSubirBoceto: puedeSubir && logos.producto.progreso.diseno !== "completed",
              } satisfies DatosLogosProducto)
            : null
        }
        onClose={() => setLogos(null)}
        onCambio={() => {
          void logosOrden.recargar();
          void recargar();
        }}
      />
      <FichaTecnicaDialog
        datos={
          ficha
            ? ({
                ...ficha,
                versiones: porDetalle.get(ficha.producto.id) ?? [],
                logos: logosOrden.porDetalle.get(ficha.producto.id) ?? [],
                editable: puedeSubir,
              } satisfies DatosFicha)
            : null
        }
        onClose={() => setFicha(null)}
      />
      <ArchivosProduccionDialog
        datos={finales ? { ...finales, archivos: todosDelGrupo(archivosFinales.porDetalle, idsDe(finales.producto.id)), editable: puedeSubir } : null}
        onClose={() => setFinales(null)}
        onCambio={() => void archivosFinales.recargar()}
      />
      <ChecklistBocetoDialog
        datos={llenarChecklist}
        onClose={() => setLlenarChecklist(null)}
        onGuardado={() => {
          setLlenarChecklist(null);
          void recargar();
        }}
      />
      <Dialog open={!!completarSinNombres} onOpenChange={(o) => !o && setCompletarSinNombres(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Nombres y números sin confirmar</DialogTitle>
            <DialogDescription>
              El cliente todavía no confirma cómo se escriben los nombres y números de {completarSinNombres?.orden.numero}. Si hay un
              error de ortografía, se estampará así.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCompletarSinNombres(null)}>
              Cancelar
            </Button>
            <Button
              onClick={() => {
                const c = completarSinNombres;
                setCompletarSinNombres(null);
                if (c) void completar(c.orden, c.producto, c.miembros, true);
              }}
            >
              Completar de todos modos
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <EstampadoDialog
        datos={estampado}
        onClose={() => {
          setEstampado(null);
          setRecargaNombres((n) => n + 1);
        }}
      />
      <CalculadoraBordadoDialog datos={calculadora} onClose={() => setCalculadora(null)} />
      {conversacion.dialogo}
      <ElegirBaseDialog destino={base} onClose={() => setBase(null)} />
      <AjustesDisenoDialog abierto={ajustes} onClose={() => setAjustes(false)} />
      <PlantillasProductoDialog datos={verPlantillas} onClose={() => setVerPlantillas(null)} />
      <CompararVersionesDialog datos={comparar} onClose={() => setComparar(null)} />
      <VerMarcasDialog datos={verMarcas} onClose={() => setVerMarcas(null)} />
      <MaquetaDialog
        datos={maqueta}
        onClose={() => setMaqueta(null)}
        onSubido={() => {
          if (maqueta?.sinEmpezar) void empezarGrupo(maqueta.detalleId);
          setMaqueta(null);
          void recargar();
        }}
      />
      <ErroresTallerDialog
        datos={
          verErrores
            ? {
                titulo: verErrores.titulo,
                errores: todosDelGrupo(erroresTaller.porDetalle, verErrores.ids),
                editable: puedeSubir,
                puedeDescartar: user?.rol === "admin_primario",
              }
            : null
        }
        onClose={() => setVerErrores(null)}
        onCambio={() => void erroresTaller.recargar()}
      />
      <RevisionDisenoDialog
        datos={revision}
        onClose={() => setRevision(null)}
        onGuardado={() => {
          setRevision(null);
          void revisiones.recargar();
        }}
      />
      <SolicitudDisenoDialog
        datos={solicitud}
        onClose={() => setSolicitud(null)}
        onGuardado={() => {
          setSolicitud(null);
          void solicitudes.recargar();
        }}
      />
    </div>
  );
}

/** Reloj del tramo actual y total acumulado. */
function RelojCronometro({ inicio, total }: { inicio: string; total: number }) {
  const reloj = useReloj(inicio);
  const horas = (Date.now() - new Date(inicio).getTime()) / 3600000;
  return (
    <span className="min-w-0 flex-1 truncate">
      <strong className="font-mono tabular-nums">{reloj}</strong>
      {total ? ` · total ${textoDuracion(total)}` : ""}
      {horas >= HORAS_AVISO_CRONOMETRO && <span className="ml-1 font-medium text-status-pending-text">¿Sigues aquí?</span>}
    </span>
  );
}

/** Franja arriba del tablero mientras mi cronómetro corre (para no olvidarlo). */
function CronometroCorriendo({ inicio, titulo, pausando, onPausar }: { inicio: string; titulo: string; pausando: boolean; onPausar: () => void }) {
  const reloj = useReloj(inicio);
  const largo = (Date.now() - new Date(inicio).getTime()) / 3600000 >= HORAS_AVISO_CRONOMETRO;
  return (
    <div
      className={`flex flex-wrap items-center gap-3 rounded-lg px-3 py-2 text-sm ${
        largo ? "bg-status-pending-bg text-status-pending-text" : "bg-primary/10 text-primary"
      }`}
      role="status"
    >
      <Timer className="h-4 w-4 shrink-0" />
      <span className="min-w-0 flex-1">
        Tu cronómetro corre en <strong>{titulo}</strong> · <span className="font-mono tabular-nums">{reloj}</span>
        {largo && ` — lleva más de ${HORAS_AVISO_CRONOMETRO} h, ¿se te olvidó pausarlo?`}
      </span>
      <button
        type="button"
        disabled={pausando}
        onClick={onPausar}
        className="inline-flex min-h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
      >
        <Pause className="h-3.5 w-3.5" /> Pausar
      </button>
    </div>
  );
}
