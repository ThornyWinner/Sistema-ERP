/**
 * AprobacionDisenoCard.tsx — Sección "Aprobación del diseño" del detalle de la orden.
 *
 * Por cada producto que pasa por Diseño: última versión del boceto, su estado y la
 * respuesta del cliente, con el historial de versiones. Acciones:
 *  - Diseñador / admin primario: subir versión nueva.
 *  - Quien puede editar la orden (vendedor dueño, admin primario): enviar al cliente
 *    (WhatsApp/correo con enlace de 7 días, u hoja de aprobación impresa) y registrar
 *    su respuesta (aprobado, o cambios solicitados).
 *  - El mensaje lleva el enlace /aprobar-diseno/<token>: el cliente aprueba o pide
 *    cambios él mismo y la respuesta se registra sola (sql/aprobacion_enlace_revision.sql).
 *    Se muestra si ya abrió el enlace.
 *  - Si el cliente no responde en 48 h se marca en rojo (y el vendedor recibe aviso).
 *  - Logos de la biblioteca del cliente ligados al producto y ficha técnica en PDF
 *    (sql/diseno_biblioteca_fichas.sql).
 */
import { useState } from "react";
import { toast } from "sonner";
import {
  AlarmClock,
  CheckCircle2,
  CircleDollarSign,
  Columns2,
  FileQuestion,
  FileUp,
  FileText,
  History,
  Palette,
  Send,
  Shapes,
  Upload,
  UserRound,
  XCircle,
  ClipboardCheck,
  Shirt,
} from "lucide-react";
import { contextoChecklist } from "../../lib/checklistBoceto";
import type { Orden, ProductoOrden } from "../../data/modelo";
import { useAuth } from "../../context/AuthContext";
import { useErpData } from "../../context/ErpDataContext";
import SolicitudDisenoDialog, { type DatosSolicitud } from "./SolicitudDisenoDialog";
import { FALTANTES, useSolicitudesDiseno } from "../../lib/solicitudDiseno";
import { useDisenadores } from "../../lib/asignacionDiseno";
import { CONCEPTOS_DESARROLLO, agregarCargoDesarrollo, cargoPendiente } from "../../lib/logosCliente";
import { Card, CardContent, CardHeader, CardTitle } from "../Card";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";
import ContactarClienteDialog from "../ContactarClienteDialog";
import BocetoMiniatura from "./BocetoMiniatura";
import SubirBocetoDialog from "./SubirBocetoDialog";
import LogosProductoDialog from "./LogosProductoDialog";
import FichaTecnicaDialog from "./FichaTecnicaDialog";
import { estadoGrupoDiseno, gruposDisenoOrden, textoTallasGrupo } from "../../lib/grupoDiseno";
import { useLogosOrden } from "../../lib/logosCliente";
import { HORAS_SIN_RESPUESTA, horasEsperando, textoEspera } from "../../lib/estadisticasDiseno";
import { DIAS_ENLACE, prepararEnlaceAprobacion, useEnlacesAprobacion } from "../../lib/aprobacionPublica";
import { rutaParaCliente } from "../../lib/marcaAgua";
import { useCambiosEnVivo } from "../../lib/enVivo";
import {
  agregarCargoRondas,
  avisoSiguienteRonda,
  bonificarRondas,
  calcularRondas,
  pesos,
  useCargosRondas,
  useParametrosDiseno,
} from "../../lib/parametrosDiseno";
import { enlaceArchivosCliente, mensajePedirArchivos } from "../../lib/archivosCliente";
import { obtenerTokenSeguimiento } from "../../lib/seguimientoPublico";
import CompararVersionesDialog, { type DatosComparacion } from "./CompararVersionesDialog";
import { detallePartida, type PlantillaMensaje } from "../../lib/notaOrden";
import { NOMBRE_EMPRESA } from "../../lib/documentoVenta";
import { fechaISO, formatFecha, hoyISO } from "../../lib/fechas";
import { tiempoRelativo } from "../../lib/notificaciones";
import {
  CANALES,
  ESTADO_PROPUESTA,
  enlaceArchivo,
  faltaChecklist,
  esPdf,
  imprimirHojaAprobacion,
  marcarEnviada,
  responderPropuesta,
  textoRespuesta,
  usePropuestasDiseno,
  type CanalRespuesta,
  type MotivoRechazo,
  textoMotivo,
  type PropuestaDiseno,
} from "../../lib/disenos";
import MotivosRechazo from "./MotivosRechazo";
import CalificacionDiseno from "./CalificacionDiseno";
import EstampadoDialog from "./EstampadoDialog";
import { useOrdenesConEstampado, useOrdenesEstampadoSinConfirmar } from "../../lib/estampado";

interface Envio {
  propuesta: PropuestaDiseno;
  producto: ProductoOrden;
  url: string;
  /** Página para que el cliente apruebe él mismo (null si la BD aún no la tiene). */
  aprobacion: string | null;
}

function plantillasEnvio(orden: Orden, producto: ProductoOrden, p: PropuestaDiseno, url: string, aprobacion: string | null): PlantillaMensaje[] {
  const det = detallePartida(producto);
  const firma = `Quedamos a sus órdenes.\n${orden.vendedor}\n${NOMBRE_EMPRESA}`;
  return [
    {
      tipo: "boceto",
      titulo: "Boceto para aprobación",
      texto: [
        `Hola, buen día. Le saludamos de ${NOMBRE_EMPRESA}.`,
        "",
        `Le compartimos el diseño de su pedido ${orden.numero} para su revisión:`,
        `• ${producto.cantidad} × ${producto.nombre}${det ? ` (${det})` : ""}${p.version > 1 ? ` — versión ${p.version}` : ""}`,
        "",
        ...(aprobacion
          ? [
              "Revíselo y apruébelo (o pídanos cambios) desde aquí:",
              aprobacion,
              `(el enlace está disponible ${DIAS_ENLACE} días)`,
              "",
              "Por favor revise colores, logotipo, textos y ubicación antes de aprobar. En cuanto lo apruebe lo pasamos a producción.",
            ]
          : [
              `Ver diseño: ${url}`,
              "(el enlace está disponible 7 días)",
              "",
              "Por favor revise colores, logotipo, textos y ubicación. Si está de acuerdo, respóndanos «Aprobado» con su nombre para pasarlo a producción; si necesita algún ajuste, indíquenos qué cambiar.",
            ]),
        "",
        firma,
      ].join("\n"),
    },
  ];
}

export default function AprobacionDisenoCard({ orden, puedeEditar }: { orden: Orden; puedeEditar: boolean }) {
  const { user } = useAuth();
  const conDiseno = (orden.productos ?? []).filter((p) => p.talleres.includes("diseno"));
  const { porDetalle, disponible, recargar } = usePropuestasDiseno(orden.id, conDiseno.length > 0);
  // Un renglón por prenda: las tallas de la misma prenda y color comparten el diseño
  // (lib/grupoDiseno.ts). `producto` es la partida principal con las piezas del grupo.
  const grupos = gruposDisenoOrden(orden, (id) => (porDetalle.get(id)?.length ?? 0) > 0);
  const productos: ProductoOrden[] = grupos.map((g) => ({
    ...g.principal,
    cantidad: g.cantidad,
    progreso: { ...g.principal.progreso, diseno: estadoGrupoDiseno(g.miembros) },
  }));
  const tallasDe = new Map(grupos.map((g) => [g.principal.id, textoTallasGrupo(g.miembros)]));
  const puedeSubir = user?.rol === "admin_primario" || user?.rol === "disenador";
  const logosOrden = useLogosOrden(orden.id, productos.length > 0);
  const enlaces = useEnlacesAprobacion(orden.id, puedeEditar && productos.length > 0);
  const [logosDe, setLogosDe] = useState<ProductoOrden | null>(null);
  const [fichaDe, setFichaDe] = useState<ProductoOrden | null>(null);

  const [subiendo, setSubiendo] = useState<{ producto: ProductoOrden; ultima?: PropuestaDiseno } | null>(null);
  const [envio, setEnvio] = useState<Envio | null>(null);
  const [respondiendo, setRespondiendo] = useState<{ propuesta: PropuestaDiseno; producto: ProductoOrden } | null>(null);
  const [historial, setHistorial] = useState<Set<string>>(new Set());
  const { refresh } = useErpData();
  const solicitudes = useSolicitudesDiseno(orden.id, productos.length > 0);
  const { disenadores } = useDisenadores(productos.length > 0);
  const [solicitud, setSolicitud] = useState<DatosSolicitud | null>(null);
  const [cobrando, setCobrando] = useState<string | null>(null);
  /** Propuesta cuya copia con marca de agua se está generando. */
  const [generando, setGenerando] = useState<string | null>(null);
  const [comparar, setComparar] = useState<DatosComparacion | null>(null);
  /** Enlace para que el cliente suba sus archivos (mensaje abierto). */
  const [pedido, setPedido] = useState<string | null>(null);
  // Nombres y números de las listas de tallas: aquí el vendedor los revisa y registra que el
  // cliente los confirmó por otro medio (el tablero de Diseño no es para vendedores).
  const [verNombres, setVerNombres] = useState(false);
  const [recargaNombres, setRecargaNombres] = useState(0);
  const conEstampado = useOrdenesConEstampado(productos.length > 0).has(orden.id);
  const nombresSinConfirmar = useOrdenesEstampadoSinConfirmar(conEstampado, recargaNombres).has(orden.id);
  const [preparandoArchivos, setPreparandoArchivos] = useState(false);
  // Rondas de cambios: las que pasan de las incluidas se pueden cobrar o bonificar.
  const { parametros } = useParametrosDiseno();
  const cargosRondas = useCargosRondas(orden.id, productos.length > 0);
  const [bonificando, setBonificando] = useState<{ detalleId: string; nota: string } | null>(null);

  // En vivo: la respuesta del cliente o un boceto nuevo aparecen sin recargar la orden.
  useCambiosEnVivo(
    `diseno-orden-${orden.id}`,
    [
      { tabla: "propuestas_diseno", filtro: `orden_id=eq.${orden.id}` },
      { tabla: "solicitudes_diseno", filtro: `orden_id=eq.${orden.id}` },
    ],
    (tablas) => {
      if (tablas.has("propuestas_diseno")) {
        recargar();
        void cargosRondas.recargar();
        void enlaces.recargar();
      }
      if (tablas.has("solicitudes_diseno")) void solicitudes.recargar();
    },
    productos.length > 0
  );

  if (productos.length === 0 || !disponible) return null;

  // Cargos únicos de desarrollo (vectorizado / ponchado) de los logos ligados que aún no se cobran.
  const pendientesCobro = [
    ...new Map(
      productos.flatMap((p) => (logosOrden.porDetalle.get(p.id) ?? []).filter(cargoPendiente)).map((l) => [l.id, l] as const)
    ).values(),
  ];
  const cerrada = orden.estadoNombre === "Entregada" || orden.estadoNombre === "Cancelada";

  const rondasDe = (p: ProductoOrden) =>
    parametros && cargosRondas.disponible ? calcularRondas(porDetalle.get(p.id) ?? [], cargosRondas.porDetalle.get(p.id) ?? [], parametros) : null;
  const rondasPendientes = productos.map((p) => ({ p, r: rondasDe(p) })).filter((x) => (x.r?.pendientes ?? 0) > 0 && (x.r?.precio ?? 0) > 0);
  const cobrarRondas = async (detalleId: string) => {
    setCobrando(`rondas-${detalleId}`);
    try {
      await agregarCargoRondas(detalleId);
      toast.success("Cargo de ronda extra agregado; el total se recalculó");
      await Promise.all([cargosRondas.recargar(), refresh()]);
    } catch (err: any) {
      toast.error("No se pudo agregar el cargo", { description: err?.message });
    } finally {
      setCobrando(null);
    }
  };
  const confirmarBonificacion = async () => {
    if (!bonificando?.nota.trim()) return;
    setCobrando(`rondas-${bonificando.detalleId}`);
    try {
      await bonificarRondas(bonificando.detalleId, bonificando.nota);
      toast.success("Ronda extra bonificada");
      setBonificando(null);
      await cargosRondas.recargar();
    } catch (err: any) {
      toast.error("No se pudo bonificar", { description: err?.message });
    } finally {
      setCobrando(null);
    }
  };
  const cobrar = async (logoId: string) => {
    setCobrando(logoId);
    try {
      await agregarCargoDesarrollo(logoId, orden.id);
      toast.success("Cargo agregado a la orden; el total se recalculó");
      await Promise.all([logosOrden.recargar(), refresh()]);
    } catch (err: any) {
      toast.error("No se pudo agregar el cargo", { description: err?.message });
    } finally {
      setCobrando(null);
    }
  };

  // Productos que esperan algo del cliente (solicitud con faltantes y Diseño sin terminar).
  const conFaltantes = productos.filter(
    (p) => p.progreso.diseno !== "completed" && (solicitudes.porDetalle.get(p.id)?.faltantes.length ?? 0) > 0
  );
  const pedirArchivos = async () => {
    setPreparandoArchivos(true);
    try {
      const token = await obtenerTokenSeguimiento(orden.id);
      if (!token) throw new Error("La orden no tiene enlace de seguimiento");
      setPedido(enlaceArchivosCliente(token));
    } catch (err: any) {
      toast.error("No se pudo preparar el enlace", { description: err?.message });
    } finally {
      setPreparandoArchivos(false);
    }
  };

  // Al cliente solo le llega la copia con marca de agua (o el PDF original).
  const enlacesCliente = async (propuesta: PropuestaDiseno, ruta: string) =>
    Promise.all([enlaceArchivo(ruta), prepararEnlaceAprobacion(propuesta, ruta)]);

  const abrirEnvio = async (propuesta: PropuestaDiseno, producto: ProductoOrden) => {
    setGenerando(propuesta.id);
    try {
      let url: string;
      let aprobacion: string | null;
      try {
        const ruta = await rutaParaCliente(propuesta, orden.numero);
        [url, aprobacion] = await enlacesCliente(propuesta, ruta);
      } catch (err: any) {
        // Sin sql/diseno_marca_agua_vivo.sql la BD no acepta la copia marcada: se manda el original.
        if (!/row-level security|Enlace de archivo inválido/i.test(err?.message ?? "")) throw err;
        console.warn("Marca de agua no disponible; se envía el boceto original.", err);
        [url, aprobacion] = await enlacesCliente(propuesta, propuesta.archivoPath);
      }
      setEnvio({ propuesta, producto, url, aprobacion });
      void enlaces.recargar();
    } catch (err: any) {
      toast.error("No se pudo generar el enlace del boceto", { description: err?.message });
    } finally {
      setGenerando(null);
    }
  };

  const hojaAprobacion = (e: Envio) =>
    imprimirHojaAprobacion({
      folio: orden.numero,
      cliente: orden.cliente,
      producto: e.producto.nombre,
      cantidad: e.producto.cantidad,
      detalle: detallePartida(e.producto),
      version: e.propuesta.version,
      urlArchivo: e.url,
      pdf: esPdf(e.propuesta),
      notas: e.propuesta.notas,
      vendedor: orden.vendedor,
    });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Palette className="w-5 h-5 text-primary" /> Aprobación del diseño
          {conEstampado && productos[0] && (
            <Button
              size="sm"
              variant="outline"
              className={`ml-auto gap-2 ${nombresSinConfirmar ? "border-status-pending-text/50 text-status-pending-text" : ""}`}
              title={nombresSinConfirmar ? "El cliente aún no confirma la ortografía" : undefined}
              onClick={() => setVerNombres(true)}
            >
              <Shirt className="w-4 h-4" /> Nombres y números
              {nombresSinConfirmar && <span className="font-semibold">· sin confirmar</span>}
            </Button>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {puedeEditar && !cerrada && conFaltantes.length > 0 && (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-secondary/40 p-3">
            <p className="flex-1 min-w-[220px] text-sm">
              <FileQuestion className="mr-1 inline w-4 h-4 text-status-pending-text" />
              Diseño espera archivos del cliente en {conFaltantes.length} producto(s). Mándale el enlace para que los suba él mismo.
            </p>
            <Button size="sm" variant="outline" className="gap-2" disabled={preparandoArchivos} onClick={() => void pedirArchivos()}>
              <FileUp className="w-4 h-4" /> {preparandoArchivos ? "Preparando…" : "Pedir archivos al cliente"}
            </Button>
          </div>
        )}
        {pendientesCobro.length > 0 && (
          <div className="rounded-lg border border-status-pending-bg bg-status-pending-bg/40 p-3 space-y-2">
            <p className="flex items-center gap-2 text-sm font-medium text-status-pending-text">
              <CircleDollarSign className="w-4 h-4" /> Cargo único de desarrollo pendiente de cobro
            </p>
            {pendientesCobro.map((l) => (
              <div key={l.id} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="flex-1 min-w-[200px]">
                  {CONCEPTOS_DESARROLLO[l.conceptoDesarrollo ?? "vectorizado"]} del logo «{l.nombre}»: $
                  {(l.cargoDesarrollo ?? 0).toLocaleString("es-MX", { minimumFractionDigits: 2 })} + IVA
                </span>
                {puedeEditar && !cerrada && (
                  <Button size="sm" variant="outline" disabled={!!cobrando} onClick={() => cobrar(l.id)}>
                    {cobrando === l.id ? "Agregando…" : "Agregar a esta orden"}
                  </Button>
                )}
              </div>
            ))}
            <p className="text-xs text-muted-foreground">
              Se cobra una sola vez: al repetir el pedido, el sistema recuerda que ya se pagó.
            </p>
          </div>
        )}
        {rondasPendientes.length > 0 && (
          <div className="rounded-lg border border-status-pending-bg bg-status-pending-bg/40 p-3 space-y-2">
            <p className="flex items-center gap-2 text-sm font-medium text-status-pending-text">
              <CircleDollarSign className="w-4 h-4" /> Rondas extra de cambios por cobrar
            </p>
            {rondasPendientes.map(({ p, r }) => (
              <div key={p.id} className="space-y-2">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="flex-1 min-w-[200px]">
                    {p.nombre}: el cliente va en la ronda {r!.cambios} de cambios (incluye {r!.incluidas}).{" "}
                    {r!.pendientes} × {pesos(r!.precio)} + IVA
                  </span>
                  {puedeEditar && !cerrada && (
                    <Button size="sm" variant="outline" disabled={!!cobrando} onClick={() => void cobrarRondas(p.id)}>
                      {cobrando === `rondas-${p.id}` ? "Agregando…" : "Agregar a esta orden"}
                    </Button>
                  )}
                  {user?.rol === "admin_primario" && bonificando?.detalleId !== p.id && (
                    <Button size="sm" variant="ghost" disabled={!!cobrando} onClick={() => setBonificando({ detalleId: p.id, nota: "" })}>
                      Bonificar
                    </Button>
                  )}
                </div>
                {bonificando?.detalleId === p.id && (
                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      autoFocus
                      value={bonificando.nota}
                      maxLength={300}
                      onChange={(e) => setBonificando({ ...bonificando, nota: e.target.value })}
                      placeholder="Motivo (p. ej. el error fue nuestro)"
                      className="flex-1 min-w-[200px]"
                      aria-label="Motivo de la bonificación"
                    />
                    <Button size="sm" disabled={!bonificando.nota.trim() || !!cobrando} onClick={() => void confirmarBonificacion()}>
                      No cobrar
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setBonificando(null)}>
                      Cancelar
                    </Button>
                  </div>
                )}
              </div>
            ))}
            <p className="text-xs text-muted-foreground">
              Cada producto incluye {parametros?.rondasIncluidas} ronda(s) de cambios; desde la siguiente se cobra cada ronda.
            </p>
          </div>
        )}
        {productos.map((producto) => {
          const versiones = porDetalle.get(producto.id) ?? [];
          const ultima = versiones[0];
          const pendiente = ultima && (ultima.estado === "por_enviar" || ultima.estado === "enviada");
          const espera = ultima?.estado === "enviada" ? horasEsperando(ultima.enviadaAt) : null;
          const atrasado = espera !== null && espera >= HORAS_SIN_RESPUESTA;
          const ligados = logosOrden.porDetalle.get(producto.id) ?? [];
          const enlace = ultima ? enlaces.porPropuesta.get(ultima.id) : undefined;
          const verHistorial = historial.has(producto.id);
          const sol = solicitudes.porDetalle.get(producto.id);
          const asignado = producto.responsables?.diseno;
          const nombreAsignado = asignado ? disenadores.find((d) => d.id === asignado)?.nombre : undefined;
          return (
            <div key={producto.id} className="rounded-lg border border-border p-4 space-y-3">
              <div className="flex flex-wrap items-start gap-4">
                {ultima ? (
                  <BocetoMiniatura propuesta={ultima} className="h-24 w-24" />
                ) : (
                  <div className="h-24 w-24 shrink-0 rounded-md border border-dashed border-border flex items-center justify-center text-xs text-muted-foreground text-center p-2">
                    Sin boceto
                  </div>
                )}
                <div className="flex-1 min-w-[200px] space-y-1.5">
                  <p className="font-medium">
                    {producto.cantidad} × {producto.nombre}
                  </p>
                  {tallasDe.get(producto.id) && <p className="text-xs text-muted-foreground">Tallas: {tallasDe.get(producto.id)}</p>}
                  {asignado && (
                    <p className="flex items-center gap-1 text-xs text-muted-foreground">
                      <UserRound className="w-3 h-3" /> Diseña: {nombreAsignado ?? "diseñador asignado"}
                    </p>
                  )}
                  {solicitudes.disponible && producto.progreso.diseno !== "completed" && (
                    <p className={`flex items-start gap-1 text-xs ${sol?.faltantes.length ? "text-status-pending-text font-medium" : "text-muted-foreground"}`}>
                      <FileQuestion className="w-3 h-3 mt-0.5 shrink-0" />
                      {!sol
                        ? "Falta la solicitud de diseño: anota qué pidió el cliente y sube sus archivos."
                        : sol.faltantes.length
                        ? `Esperando del cliente: ${sol.faltantes.map((f) => FALTANTES[f].toLowerCase()).join(", ")}`
                        : "Solicitud completa: Diseño tiene lo necesario."}
                    </p>
                  )}
                  {ultima ? (
                    <>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${ESTADO_PROPUESTA[ultima.estado].clase}`}>
                          {ESTADO_PROPUESTA[ultima.estado].texto}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          Versión {ultima.version} · subida {tiempoRelativo(ultima.subidaAt)}
                          {ultima.enviadaAt && ultima.estado === "enviada" && ` · enviada ${tiempoRelativo(ultima.enviadaAt)}`}
                        </span>
                      </div>
                      {ultima.estado === "aprobada" && <CalificacionDiseno propuesta={ultima} />}
                      {atrasado && (
                        <p className="flex items-center gap-1 text-sm font-medium text-status-pending-text">
                          <AlarmClock className="w-4 h-4" /> El cliente no ha respondido en {textoEspera(espera!)}: llámale o reenvíaselo.
                        </p>
                      )}
                      {ultima.estado === "enviada" && enlace && (
                        <p className="text-xs text-muted-foreground">
                          {enlace.abiertoAt
                            ? `El cliente abrió el enlace ${tiempoRelativo(enlace.abiertoAt)}${enlace.vecesAbierto > 1 ? ` (${enlace.vecesAbierto} veces)` : ""}`
                            : "El cliente aún no abre el enlace de aprobación"}
                          {new Date(enlace.urlExpira) < new Date() && " · el enlace venció: reenvíalo"}
                        </p>
                      )}
                      {textoRespuesta(ultima) && <p className="text-sm">{textoRespuesta(ultima)}</p>}
                      {ultima.respuestaMotivos.length > 0 && (
                        <p className="text-xs font-medium">Motivo: {ultima.respuestaMotivos.map(textoMotivo).join(", ")}</p>
                      )}
                      {ultima.respuestaComentarios && (
                        <p className="text-sm text-muted-foreground whitespace-pre-line">“{ultima.respuestaComentarios}”</p>
                      )}
                      {ultima.notas && <p className="text-xs text-muted-foreground">Notas de Diseño: {ultima.notas}</p>}
                      {faltaChecklist(ultima) && (
                        <p className="flex items-start gap-1 text-sm font-medium text-status-pending-text">
                          <ClipboardCheck className="w-4 h-4 mt-0.5 shrink-0" />
                          Diseño aún no llena el checklist de esta versión; todavía no se puede enviar ni registrar la respuesta.
                        </p>
                      )}
                    </>
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      Diseño aún no sube el boceto. Producción no avanza de Diseño sin la aprobación del cliente.
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {puedeEditar && pendiente && (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        className="gap-2"
                        disabled={generando === ultima.id || faltaChecklist(ultima)}
                        onClick={() => abrirEnvio(ultima, producto)}
                      >
                        <Send className="w-4 h-4" />
                        {generando === ultima.id
                          ? "Preparando boceto…"
                          : ultima.estado === "enviada"
                          ? "Reenviar"
                          : "Enviar al cliente"}
                      </Button>
                      <Button
                        size="sm"
                        className="gap-2"
                        disabled={faltaChecklist(ultima)}
                        onClick={() => setRespondiendo({ propuesta: ultima, producto })}
                      >
                        <CheckCircle2 className="w-4 h-4" /> Registrar respuesta
                      </Button>
                    </>
                  )}
                  {puedeSubir && (
                    <Button size="sm" variant="outline" className="gap-2" onClick={() => setSubiendo({ producto, ultima })}>
                      <Upload className="w-4 h-4" /> {ultima ? "Nueva versión" : "Subir boceto"}
                    </Button>
                  )}
                  {solicitudes.disponible && (
                    <Button
                      size="sm"
                      variant={!sol && puedeEditar && producto.progreso.diseno !== "completed" ? "outline" : "ghost"}
                      className="gap-2"
                      onClick={() =>
                        setSolicitud({
                          ordenId: orden.id,
                          detalleId: producto.id,
                          titulo: `${orden.numero} · ${producto.cantidad} × ${producto.nombre} · ${orden.cliente}`,
                          solicitud: sol,
                          editable: (puedeEditar || puedeSubir) && !cerrada,
                        })
                      }
                    >
                      <FileQuestion className="w-4 h-4" /> Solicitud
                    </Button>
                  )}
                  {logosOrden.disponible && (
                    <Button size="sm" variant="ghost" className="gap-2" onClick={() => setLogosDe(producto)}>
                      <Shapes className="w-4 h-4" /> Logos{ligados.length ? ` (${ligados.length})` : ""}
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" className="gap-2" onClick={() => setFichaDe(producto)}>
                    <FileText className="w-4 h-4" /> Ficha técnica
                  </Button>
                  {versiones.length > 1 && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="gap-2"
                      onClick={() =>
                        setHistorial((prev) => {
                          const s = new Set(prev);
                          if (s.has(producto.id)) s.delete(producto.id);
                          else s.add(producto.id);
                          return s;
                        })
                      }
                    >
                      <History className="w-4 h-4" /> {verHistorial ? "Ocultar" : `${versiones.length - 1} anterior(es)`}
                    </Button>
                  )}
                  {versiones.length > 1 && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="gap-2"
                      onClick={() => setComparar({ titulo: `${orden.numero} · ${producto.nombre} · ${orden.cliente}`, versiones })}
                    >
                      <Columns2 className="w-4 h-4" /> Comparar versiones
                    </Button>
                  )}
                </div>
              </div>
              {verHistorial && (
                <div className="space-y-2 border-t border-border pt-3">
                  {versiones.slice(1).map((v) => (
                    <div key={v.id} className="flex items-start gap-3">
                      <BocetoMiniatura propuesta={v} className="h-14 w-14" />
                      <div className="text-sm">
                        <p>
                          Versión {v.version} ·{" "}
                          <span className="text-muted-foreground">{ESTADO_PROPUESTA[v.estado].texto}</span>
                        </p>
                        {textoRespuesta(v) && <p className="text-xs text-muted-foreground">{textoRespuesta(v)}</p>}
                        {v.respuestaComentarios && <p className="text-xs text-muted-foreground">“{v.respuestaComentarios}”</p>}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </CardContent>

      <EstampadoDialog
        datos={verNombres && productos[0] ? { orden, producto: productos[0] } : null}
        onClose={() => {
          setVerNombres(false);
          setRecargaNombres((n) => n + 1);
        }}
      />

      <SubirBocetoDialog
        destino={
          subiendo
            ? {
                ordenId: orden.id,
                detalleId: subiendo.producto.id,
                titulo: `${orden.numero} · ${subiendo.producto.cantidad} × ${subiendo.producto.nombre}`,
                versionNueva: (subiendo.ultima?.version ?? 0) + 1,
                cambiosPedidos: subiendo.ultima?.estado === "rechazada" ? subiendo.ultima.respuestaComentarios : null,
                checklist: contextoChecklist(subiendo.producto, logosOrden.porDetalle.get(subiendo.producto.id) ?? []),
              }
            : null
        }
        onClose={() => setSubiendo(null)}
        onSubido={() => {
          setSubiendo(null);
          recargar();
        }}
      />

      {pedido && (
        <ContactarClienteDialog
          open={!!pedido}
          onClose={() => setPedido(null)}
          cliente={orden.cliente}
          telefono={orden.clienteTelefono}
          email={orden.clienteEmail}
          plantillas={[
            {
              tipo: "archivos_diseno",
              titulo: "Pedir archivos para el diseño",
              texto: mensajePedirArchivos({
                folio: orden.numero,
                vendedor: orden.vendedor,
                enlace: pedido,
                productos: conFaltantes.map((p) => ({ nombre: p.nombre, faltantes: solicitudes.porDetalle.get(p.id)?.faltantes ?? [] })),
              }),
            },
          ]}
          folio={`Diseño ${orden.numero}`}
        />
      )}

      {envio && (
        <ContactarClienteDialog
          open={!!envio}
          onClose={() => setEnvio(null)}
          cliente={orden.cliente}
          telefono={orden.clienteTelefono}
          email={orden.clienteEmail}
          plantillas={plantillasEnvio(orden, envio.producto, envio.propuesta, envio.url, envio.aprobacion)}
          folio={`Diseño ${orden.numero}`}
          onGuardarPdf={() => hojaAprobacion(envio)}
          textoPdf="Hoja de aprobación (imprimir)"
          onEnviado={() => {
            marcarEnviada(envio.propuesta.id, "mensaje")
              .then(recargar)
              .catch((err) => toast.error("No se pudo marcar como enviado", { description: err?.message }));
          }}
        />
      )}

      <LogosProductoDialog
        datos={
          logosDe
            ? {
                orden,
                producto: logosDe,
                ligados: logosOrden.porDetalle.get(logosDe.id) ?? [],
                aprobada: (porDetalle.get(logosDe.id) ?? []).find((v) => v.estado === "aprobada"),
                editaLogos: puedeSubir,
                puedeLigar: puedeSubir || puedeEditar,
                puedeSubirBoceto: puedeSubir && logosDe.progreso.diseno !== "completed",
                puedeCobrar: puedeEditar && !cerrada,
              }
            : null
        }
        onClose={() => setLogosDe(null)}
        onCambio={() => {
          void logosOrden.recargar();
          recargar();
          // Un cargo de desarrollo cambia las partidas y el total de la orden.
          void refresh();
        }}
      />

      <CompararVersionesDialog datos={comparar} onClose={() => setComparar(null)} />

      <SolicitudDisenoDialog
        datos={solicitud}
        onClose={() => setSolicitud(null)}
        onGuardado={() => {
          setSolicitud(null);
          void solicitudes.recargar();
        }}
      />

      <FichaTecnicaDialog
        datos={
          fichaDe
            ? {
                orden,
                producto: fichaDe,
                versiones: porDetalle.get(fichaDe.id) ?? [],
                logos: logosOrden.porDetalle.get(fichaDe.id) ?? [],
                editable: puedeSubir,
              }
            : null
        }
        onClose={() => setFichaDe(null)}
      />

      <RespuestaDialog
        datos={respondiendo}
        clienteDefecto={orden.cliente}
        avisoRonda={
          respondiendo && parametros
            ? avisoSiguienteRonda((porDetalle.get(respondiendo.producto.id) ?? []).filter((v) => v.estado === "rechazada").length, parametros)
            : null
        }
        onClose={() => setRespondiendo(null)}
        onGuardado={() => {
          setRespondiendo(null);
          recargar();
          void cargosRondas.recargar();
        }}
      />
    </Card>
  );
}

/** Registrar lo que respondió el cliente sobre una versión del boceto. */
function RespuestaDialog({
  datos,
  clienteDefecto,
  avisoRonda,
  onClose,
  onGuardado,
}: {
  datos: { propuesta: PropuestaDiseno; producto: ProductoOrden } | null;
  clienteDefecto: string;
  /** Qué ronda de cambios sería y si tiene costo. */
  avisoRonda: { texto: string; conCargo: boolean } | null;
  onClose: () => void;
  onGuardado: () => void;
}) {
  const [aprobada, setAprobada] = useState(true);
  const [quien, setQuien] = useState("");
  const [canal, setCanal] = useState<CanalRespuesta>("whatsapp");
  const [fecha, setFecha] = useState(hoyISO());
  const [comentarios, setComentarios] = useState("");
  const [motivos, setMotivos] = useState<MotivoRechazo[]>([]);
  const [guardando, setGuardando] = useState(false);
  const [abiertoPara, setAbiertoPara] = useState<string | null>(null);

  // Reinicia el formulario cada vez que se abre para otra propuesta.
  if (datos && abiertoPara !== datos.propuesta.id) {
    setAbiertoPara(datos.propuesta.id);
    setAprobada(true);
    setQuien("");
    setCanal("whatsapp");
    setFecha(hoyISO());
    setComentarios("");
    setMotivos([]);
  }

  // Día (hora local) en que se subió el boceto: la respuesta no puede ser anterior.
  const minimo = datos ? fechaISO(new Date(datos.propuesta.subidaAt)) : undefined;
  const error = aprobada && !quien.trim()
    ? "Indica quién aprobó por parte del cliente."
    : !aprobada && motivos.length === 0
    ? "Elige el motivo de los cambios (uno o varios)."
    : !aprobada && !comentarios.trim()
    ? "Describe los cambios que pidió el cliente."
    : !fecha
    ? "Indica la fecha."
    : null;

  const guardar = async () => {
    if (!datos || error) return;
    setGuardando(true);
    try {
      await responderPropuesta(datos.propuesta.id, { aprobada, quien, canal, fecha, comentarios, motivos });
      toast.success(aprobada ? "Diseño aprobado" : "Cambios registrados", {
        description: aprobada ? "Diseño ya puede terminar este producto." : "Se avisó a Diseño para que suba una versión nueva.",
      });
      onGuardado();
    } catch (err: any) {
      toast.error("No se pudo registrar la respuesta", { description: err?.message });
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Dialog open={!!datos} onOpenChange={(o) => !o && !guardando && onClose()}>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Respuesta del cliente · versión {datos?.propuesta.version}</DialogTitle>
          <DialogDescription>
            {datos && `${datos.producto.cantidad} × ${datos.producto.nombre}. Queda registrado con fecha como constancia.`}
          </DialogDescription>
        </DialogHeader>
        {datos && (
          <div className="space-y-4">
            <div className="flex gap-3 items-start">
              <BocetoMiniatura propuesta={datos.propuesta} className="h-20 w-20" />
              <div className="flex flex-1 gap-2">
                <Button
                  type="button"
                  variant={aprobada ? "default" : "outline"}
                  className="flex-1 gap-2"
                  onClick={() => setAprobada(true)}
                >
                  <CheckCircle2 className="w-4 h-4" /> Aprobó
                </Button>
                <Button
                  type="button"
                  variant={!aprobada ? "destructive" : "outline"}
                  className="flex-1 gap-2"
                  onClick={() => setAprobada(false)}
                >
                  <XCircle className="w-4 h-4" /> Pidió cambios
                </Button>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="resp-quien">{aprobada ? "¿Quién aprobó?" : "¿Quién respondió? (opcional)"}</Label>
                <Input
                  id="resp-quien"
                  value={quien}
                  maxLength={120}
                  onChange={(e) => setQuien(e.target.value)}
                  placeholder={`Nombre (de ${clienteDefecto})`}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="resp-fecha">Fecha</Label>
                <Input id="resp-fecha" type="date" value={fecha} min={minimo} max={hoyISO()} onChange={(e) => setFecha(e.target.value)} />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="resp-canal">¿Por qué medio?</Label>
              <select
                id="resp-canal"
                value={canal}
                onChange={(e) => setCanal(e.target.value as CanalRespuesta)}
                className="h-9 w-full rounded-md border border-border bg-card px-3 text-sm"
              >
                {CANALES.filter((c) => c.valor !== "enlace").map((c) => (
                  <option key={c.valor} value={c.valor}>
                    {c.texto}
                  </option>
                ))}
              </select>
            </div>
            {!aprobada && <MotivosRechazo valor={motivos} onChange={setMotivos} etiqueta="¿Qué no le convenció?" />}
            <div className="space-y-1.5">
              <Label htmlFor="resp-comentarios">{aprobada ? "Comentarios (opcional)" : "Cambios que pidió"}</Label>
              <textarea
                id="resp-comentarios"
                value={comentarios}
                maxLength={2000}
                rows={3}
                onChange={(e) => setComentarios(e.target.value)}
                placeholder={aprobada ? "Aprobó por WhatsApp a las 10:30…" : "Logo 2 cm más grande, cambiar azul por marino…"}
                className="w-full rounded-md border border-border bg-secondary px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
              />
            </div>
            {!aprobada && avisoRonda && (
              <p
                className={`rounded-lg px-3 py-2 text-sm ${
                  avisoRonda.conCargo ? "bg-status-pending-bg text-status-pending-text" : "bg-secondary text-muted-foreground"
                }`}
              >
                {avisoRonda.texto}
                {avisoRonda.conCargo ? " Al registrarla podrás agregar el cargo a la orden." : ""}
              </p>
            )}
            {error && <p className="text-sm text-muted-foreground">{error}</p>}
            <p className="text-xs text-muted-foreground">
              Subido el {formatFecha(minimo)}. Si el cliente aprobó por WhatsApp, conserva el
              chat como respaldo.
            </p>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={guardando}>
            Cancelar
          </Button>
          <Button onClick={guardar} disabled={!!error || guardando}>
            {guardando ? "Guardando…" : "Registrar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
