/**
 * TallerDiseno.tsx — Tablero Kanban del taller de Diseño (ruta /talleres/diseno).
 *
 * Muestra todos los productos de todas las órdenes cuyo flujo incluye "diseno",
 * repartidos por su estado en este taller. Los botones Iniciar/Completar actualizan
 * el avance en Supabase.
 *
 * Cada tarjeta muestra el boceto vigente y si el cliente ya lo aprobó
 * (sql/aprobacion_disenos.sql). El diseñador sube versiones nuevas desde aquí; el
 * vendedor se las manda al cliente y registra su respuesta desde la orden. La BD no
 * deja completar Diseño sin un boceto aprobado (el admin primario puede saltarlo).
 *
 * Además (sql/diseno_biblioteca_fichas.sql):
 *  - Logos: los de la biblioteca del cliente ligados al producto; si el pedido es una
 *    repetición, la vista guardada sirve como boceto sin volver a diseñar.
 *  - Ficha técnica en PDF para Corte, Sublimación y Bordado.
 *  - Bocetos que el cliente no responde en 48 h se marcan (y el vendedor recibe aviso).
 *  - Revisión técnica del archivo final (sql/aprobacion_enlace_revision.sql): con el
 *    diseño aprobado, el diseñador marca la lista (curvas, escala, espejo, ponchado…);
 *    la BD no deja completar Diseño sin ella.
 * Y (sql/diseno_organizacion.sql):
 *  - Solicitud de diseño: lo que pidió el cliente y los archivos que mandó. Mientras
 *    falte algo, el producto va en la columna «Esperando archivos del cliente».
 *  - Diseñador asignado, orden por fecha de entrega con semáforo y carga por diseñador.
 *  - Aviso si un hilo del logo o de la orden está agotado o bajo en inventario.
 * El administrador secundario solo consulta.
 */
import { useMemo, useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import {
  AlarmClock,
  AlertTriangle,
  BarChart3,
  CircleDollarSign,
  ClipboardCheck,
  FileQuestion,
  FileText,
  Library,
  Lock,
  Shapes,
  Upload,
  UserRound,
} from "lucide-react";
import TallerKanban from "../../components/TallerKanban";
import BocetoMiniatura from "../../components/disenos/BocetoMiniatura";
import SubirBocetoDialog from "../../components/disenos/SubirBocetoDialog";
import LogosProductoDialog, { type DatosLogosProducto } from "../../components/disenos/LogosProductoDialog";
import FichaTecnicaDialog, { type DatosFicha } from "../../components/disenos/FichaTecnicaDialog";
import RevisionDisenoDialog, { type DatosRevision } from "../../components/disenos/RevisionDisenoDialog";
import SolicitudDisenoDialog, { type DatosSolicitud } from "../../components/disenos/SolicitudDisenoDialog";
import { useRevisiones } from "../../lib/revisionDiseno";
import { useErpData } from "../../context/ErpDataContext";
import { useAuth } from "../../context/AuthContext";
import { ESTADO_PROPUESTA, textoRespuesta, usePropuestasDiseno, type PropuestaDiseno } from "../../lib/disenos";
import { cargoPendiente, useLogosOrden } from "../../lib/logosCliente";
import { HORAS_SIN_RESPUESTA, horasEsperando, textoEspera } from "../../lib/estadisticasDiseno";
import { CALIDADES, FALTANTES, useSolicitudesDiseno } from "../../lib/solicitudDiseno";
import { SEMAFORO, asignarDisenador, diasParaEntrega, semaforoEntrega, useDisenadores } from "../../lib/asignacionDiseno";
import { textoProblemasHilo, useCatalogoHilos } from "../../lib/hilos";
import type { Orden, ProductoOrden } from "../../data/mockData";

interface Destino {
  ordenId: string;
  detalleId: string;
  titulo: string;
  ultima?: PropuestaDiseno;
}

/** Filtro por diseñador: todos, los míos, sin asignar o un id. */
type Filtro = "todos" | "mios" | "sin_asignar" | string;

const botonTarjeta =
  "flex-1 flex items-center justify-center gap-1 px-2 py-1.5 bg-secondary rounded text-xs font-medium hover:bg-secondary/70 transition-colors";

export default function TallerDiseno() {
  const { user } = useAuth();
  const { ordenes, actualizarProgresoTaller, refresh } = useErpData();
  const { porDetalle, disponible, recargar } = usePropuestasDiseno();
  const logosOrden = useLogosOrden();
  const revisiones = useRevisiones();
  const solicitudes = useSolicitudesDiseno();
  const { disenadores, disponible: asignacionDisponible } = useDisenadores();
  const hilos = useCatalogoHilos();
  const [revision, setRevision] = useState<DatosRevision | null>(null);
  const [destino, setDestino] = useState<Destino | null>(null);
  const [logos, setLogos] = useState<{ orden: Orden; producto: ProductoOrden } | null>(null);
  const [ficha, setFicha] = useState<{ orden: Orden; producto: ProductoOrden } | null>(null);
  const [solicitud, setSolicitud] = useState<DatosSolicitud | null>(null);
  const [filtro, setFiltro] = useState<Filtro>("todos");

  // El administrador secundario solo puede consultar.
  const isReadOnly = user?.rol === "admin_secundario";
  const puedeSubir = user?.rol === "admin_primario" || user?.rol === "disenador";
  const nombreDisenador = useMemo(() => new Map(disenadores.map((d) => [d.id, d.nombre])), [disenadores]);

  // Productos que pasan por Diseño, por fecha de entrega (los que no tienen fecha al final).
  const productosDiseno = useMemo(
    () =>
      ordenes
        .flatMap((orden) => orden.productos.filter((p) => p.talleres.includes("diseno")).map((producto) => ({ orden, producto })))
        .sort((a, b) => (a.orden.fechaEntrega || "9999").localeCompare(b.orden.fechaEntrega || "9999")),
    [ordenes]
  );

  // Carga de trabajo: productos sin terminar por diseñador.
  const carga = useMemo(() => {
    const m = new Map<string, { pendientes: number; enProceso: number; urgentes: number }>();
    for (const { orden, producto } of productosDiseno) {
      const estado = producto.progreso.diseno || "pending";
      if (estado === "completed") continue;
      const clave = producto.responsables?.diseno ?? "sin_asignar";
      const c = m.get(clave) ?? { pendientes: 0, enProceso: 0, urgentes: 0 };
      if (estado === "in-progress") c.enProceso++;
      else c.pendientes++;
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

  const asignar = async (detalleId: string, usuarioId: string) => {
    try {
      await asignarDisenador(detalleId, usuarioId || null);
      toast.success(usuarioId ? `Asignado a ${nombreDisenador.get(usuarioId) ?? "diseñador"}` : "Asignación quitada");
      await refresh();
    } catch (err: any) {
      toast.error("No se pudo asignar", { description: err?.message });
    }
  };

  let sinRespuesta = 0;
  let esperandoArchivos = 0;

  // Convierte órdenes → tarjetas: una tarjeta por cada producto que pasa por Diseño.
  const ordenesTaller = productosDiseno
    .filter(({ producto }) => pasaFiltro(producto))
    .map(({ orden, producto }) => {
      const versiones = porDetalle.get(producto.id) ?? [];
      const ultima = versiones[0];
      const estado = producto.progreso.diseno || "pending";
      const aprobado = ultima?.estado === "aprobada";
      const ligados = logosOrden.porDetalle.get(producto.id) ?? [];
      const espera = ultima?.estado === "enviada" ? horasEsperando(ultima.enviadaAt) : null;
      const atrasado = espera !== null && espera >= HORAS_SIN_RESPUESTA;
      // Revisión técnica vigente = de la versión aprobada actual y completa.
      const rev = revisiones.porDetalle.get(producto.id);
      const revisado = aprobado && !!rev?.completa && rev.propuestaId === ultima?.id;
      const sol = solicitudes.porDetalle.get(producto.id);
      const faltan = sol?.faltantes ?? [];
      const esperaArchivos = estado === "pending" && faltan.length > 0;
      const asignado = producto.responsables?.diseno;
      const semaforo = semaforoEntrega(orden.fechaEntrega);
      const problemasHilo = hilos.problemas([...ligados.flatMap((l) => l.hilos), ...(producto.personalizacion?.coloresHilo ?? [])]);
      const cobroPendiente = ligados.some(cargoPendiente);
      if (atrasado && estado !== "completed") sinRespuesta++;
      if (esperaArchivos) esperandoArchivos++;
      return {
        // Id compuesto "ordenId::productoId" para identificar la tarjeta de forma única.
        id: `${orden.id}::${producto.id}`,
        numero: `${orden.numero} - ${producto.nombre}`,
        cliente: orden.cliente,
        producto: producto.nombre,
        cantidad: producto.cantidad,
        fechaEntrega: orden.fechaEntrega,
        // Estado del producto en este taller (pendiente si aún no tiene registro).
        estado,
        espera: esperaArchivos,
        // Contenido extra de la tarjeta: boceto vigente y aprobación del cliente.
        detalles: !disponible ? undefined : (
          <div className="space-y-2">
            {estado !== "completed" && (
              <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ${SEMAFORO[semaforo].clase}`}>
                <span className={`h-2 w-2 rounded-full ${SEMAFORO[semaforo].punto}`} aria-hidden />
                {SEMAFORO[semaforo].texto(diasParaEntrega(orden.fechaEntrega))}
              </span>
            )}

            {asignacionDisponible && (
              <div className="flex items-center gap-1.5 text-xs">
                <UserRound className="w-3 h-3 text-muted-foreground" />
                {puedeSubir && !isReadOnly && estado !== "completed" ? (
                  <select
                    aria-label="Diseñador asignado"
                    value={asignado ?? ""}
                    onChange={(e) => void asignar(producto.id, e.target.value)}
                    className="flex-1 rounded border border-border bg-secondary px-1.5 py-1 text-xs"
                  >
                    <option value="">Sin asignar</option>
                    {disenadores.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.nombre}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="text-muted-foreground">{asignado ? nombreDisenador.get(asignado) ?? "Asignado" : "Sin asignar"}</span>
                )}
              </div>
            )}

            {solicitudes.disponible && (
              <div className="space-y-1">
                {sol ? (
                  <>
                    {sol.calidadLogo && (
                      <p className={`text-xs ${sol.calidadLogo === "baja" ? "text-status-pending-text" : "text-muted-foreground"}`}>
                        Logo: {CALIDADES[sol.calidadLogo].texto}
                      </p>
                    )}
                    {faltan.length > 0 && (
                      <p className="flex items-start gap-1 text-xs text-status-pending-text">
                        <FileQuestion className="w-3 h-3 mt-0.5 shrink-0" />
                        Falta: {faltan.map((f) => FALTANTES[f].toLowerCase()).join(", ")}
                      </p>
                    )}
                  </>
                ) : (
                  estado !== "completed" && <p className="text-xs text-muted-foreground">Sin solicitud de diseño del vendedor</p>
                )}
              </div>
            )}

            <p className="text-xs text-muted-foreground">Diseño y aprobación del cliente:</p>
            <div className="flex items-start gap-3">
              {ultima && <BocetoMiniatura propuesta={ultima} className="h-14 w-14" />}
              <div className="min-w-0 space-y-1">
                {ultima ? (
                  <>
                    <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${ESTADO_PROPUESTA[ultima.estado].clase}`}>
                      v{ultima.version} · {ESTADO_PROPUESTA[ultima.estado].texto}
                    </span>
                    {espera !== null && (
                      <p className={`flex items-center gap-1 text-xs ${atrasado ? "text-status-pending-text font-medium" : "text-muted-foreground"}`}>
                        <AlarmClock className="w-3 h-3" />
                        {atrasado ? `Sin respuesta hace ${textoEspera(espera)}` : `Enviado hace ${textoEspera(espera)}`}
                      </p>
                    )}
                    {textoRespuesta(ultima) && <p className="text-xs text-muted-foreground">{textoRespuesta(ultima)}</p>}
                    {ultima.estado === "rechazada" && ultima.respuestaComentarios && (
                      <p className="text-xs text-status-pending-text whitespace-pre-line">“{ultima.respuestaComentarios}”</p>
                    )}
                  </>
                ) : (
                  <p className="text-xs text-muted-foreground">Sin boceto todavía</p>
                )}
              </div>
            </div>
            {logosOrden.disponible && (
              <p className="flex items-center gap-1 text-xs text-muted-foreground">
                <Shapes className="w-3 h-3" />
                {ligados.length ? `${ligados.length} logo(s): ${ligados.map((l) => l.nombre).join(", ")}` : "Sin logos de la biblioteca"}
              </p>
            )}
            {problemasHilo.length > 0 && estado !== "completed" && (
              <p className="flex items-start gap-1 text-xs font-medium text-status-pending-text">
                <AlertTriangle className="w-3 h-3 mt-0.5 shrink-0" />
                Hilo en inventario — {textoProblemasHilo(problemasHilo)}
              </p>
            )}
            {cobroPendiente && (
              <p className="flex items-center gap-1 text-xs text-muted-foreground">
                <CircleDollarSign className="w-3 h-3" /> Cargo de desarrollo pendiente de cobro (lo agrega el vendedor)
              </p>
            )}
            {isReadOnly ? (
              <div className="flex items-center gap-2 px-2 py-1.5 bg-neutral-100 dark:bg-muted rounded text-xs text-muted-foreground">
                <Lock className="w-3 h-3" />
                <span>Solo lectura</span>
              </div>
            ) : (
              <>
                {puedeSubir && estado !== "completed" && (
                  <button
                    type="button"
                    onClick={() =>
                      setDestino({
                        ordenId: orden.id,
                        detalleId: producto.id,
                        titulo: `${orden.numero} · ${producto.cantidad} × ${producto.nombre} · ${orden.cliente}`,
                        ultima,
                      })
                    }
                    className="w-full flex items-center justify-center gap-1 px-2 py-1.5 bg-secondary rounded text-xs font-medium hover:bg-secondary/70 transition-colors"
                  >
                    <Upload className="w-3 h-3" />
                    {ultima ? "Subir nueva versión" : "Subir boceto"}
                  </button>
                )}
                {estado === "in-progress" && !aprobado && (
                  <p className="flex items-center gap-1 text-xs text-muted-foreground">
                    <Lock className="w-3 h-3" /> Para completar, el cliente debe aprobar el boceto.
                  </p>
                )}
                {estado === "in-progress" && aprobado && revisiones.disponible && !revisado && (
                  <p className="flex items-center gap-1 text-xs text-muted-foreground">
                    <Lock className="w-3 h-3" /> Para completar, falta la revisión técnica del archivo final.
                  </p>
                )}
                {esperaArchivos && (
                  <p className="text-xs text-muted-foreground">
                    Cuando lleguen los archivos, desmarca los faltantes en la solicitud para pasarlo a Pendiente.
                  </p>
                )}
              </>
            )}
            <div className="flex gap-2">
              {solicitudes.disponible && (
                <button
                  type="button"
                  className={botonTarjeta}
                  onClick={() =>
                    setSolicitud({
                      ordenId: orden.id,
                      detalleId: producto.id,
                      titulo: `${orden.numero} · ${producto.cantidad} × ${producto.nombre} · ${orden.cliente}`,
                      solicitud: sol,
                      editable: puedeSubir && !isReadOnly,
                    })
                  }
                >
                  <FileQuestion className="w-3 h-3" /> Solicitud
                </button>
              )}
              {logosOrden.disponible && (
                <button type="button" className={botonTarjeta} onClick={() => setLogos({ orden, producto })}>
                  <Shapes className="w-3 h-3" /> Logos
                </button>
              )}
              <button type="button" className={botonTarjeta} onClick={() => setFicha({ orden, producto })}>
                <FileText className="w-3 h-3" /> Ficha
              </button>
            </div>
            {revisiones.disponible && aprobado && (
              <button
                type="button"
                onClick={() =>
                  setRevision({
                    detalleId: producto.id,
                    titulo: `${orden.numero} · ${producto.nombre} · ${orden.cliente}`,
                    editable: puedeSubir,
                  })
                }
                className={`w-full flex items-center justify-center gap-1 px-2 py-1.5 rounded text-xs font-medium transition-colors ${
                  revisado
                    ? "bg-status-completed-bg text-status-completed-text"
                    : "bg-status-in-progress-bg text-status-in-progress-text hover:opacity-90"
                }`}
              >
                <ClipboardCheck className="w-3 h-3" />
                {revisado ? "Revisión técnica completa" : "Revisión técnica pendiente"}
              </button>
            )}
          </div>
        ),
        ordenId: orden.id,
        productoId: producto.id,
      };
    });

  // Al pulsar Iniciar/Completar: extrae el id del producto (orden_detalle) del id
  // compuesto y guarda el nuevo estado de Diseño. La BD rechaza completar sin aprobación.
  const handleChangeEstado = async (itemId: string, nuevoEstado: any) => {
    const [, productoId] = itemId.split("::");
    try {
      await actualizarProgresoTaller(productoId, "diseno", nuevoEstado);
    } catch (err: any) {
      toast.error("No se pudo actualizar", { description: err?.message });
    }
  };

  const datosLogos: DatosLogosProducto | null = logos
    ? {
        ...logos,
        ligados: logosOrden.porDetalle.get(logos.producto.id) ?? [],
        aprobada: (porDetalle.get(logos.producto.id) ?? []).find((v) => v.estado === "aprobada"),
        editaLogos: puedeSubir,
        puedeLigar: puedeSubir,
        puedeSubirBoceto: puedeSubir && logos.producto.progreso.diseno !== "completed",
      }
    : null;

  const datosFicha: DatosFicha | null = ficha
    ? {
        ...ficha,
        versiones: porDetalle.get(ficha.producto.id) ?? [],
        logos: logosOrden.porDetalle.get(ficha.producto.id) ?? [],
        editable: puedeSubir,
      }
    : null;

  const chip = (clave: Filtro, texto: string, c?: { pendientes: number; enProceso: number; urgentes: number }) => (
    <button
      key={clave}
      type="button"
      onClick={() => setFiltro(filtro === clave ? "todos" : clave)}
      aria-pressed={filtro === clave}
      className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors ${
        filtro === clave ? "border-primary bg-primary/10" : "border-border hover:bg-secondary"
      }`}
    >
      <span className="font-medium">{texto}</span>
      {c && (
        <span className="text-xs text-muted-foreground">
          {c.pendientes + c.enProceso} activo(s){c.enProceso ? ` · ${c.enProceso} en proceso` : ""}
          {c.urgentes ? <span className="text-status-pending-text font-medium"> · {c.urgentes} urgente(s)</span> : null}
        </span>
      )}
    </button>
  );

  const encabezado = (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {sinRespuesta > 0 && (
          <span className="flex items-center gap-2 rounded-lg bg-status-pending-bg px-3 py-2 text-sm text-status-pending-text">
            <AlarmClock className="w-4 h-4" />
            {sinRespuesta} boceto(s) llevan más de {HORAS_SIN_RESPUESTA} h sin respuesta del cliente; ya se avisó a su vendedor.
          </span>
        )}
        {esperandoArchivos > 0 && (
          <span className="flex items-center gap-2 rounded-lg bg-secondary px-3 py-2 text-sm text-muted-foreground">
            <FileQuestion className="w-4 h-4" />
            {esperandoArchivos} producto(s) esperan archivos del cliente.
          </span>
        )}
        <div className="ml-auto flex gap-2">
          <Link to="/disenos/logos" className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm hover:bg-secondary">
            <Library className="w-4 h-4" /> Biblioteca de logos
          </Link>
          <Link to="/disenos/estadisticas" className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm hover:bg-secondary">
            <BarChart3 className="w-4 h-4" /> Estadísticas
          </Link>
        </div>
      </div>
      {asignacionDisponible && disenadores.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs text-muted-foreground">Carga de trabajo (clic para filtrar el tablero):</p>
          <div className="flex flex-wrap gap-2">
            {user?.rol === "disenador" && chip("mios", "Mis diseños", user.id ? carga.get(user.id) : undefined)}
            {disenadores
              .filter((d) => d.id !== user?.id || user?.rol !== "disenador")
              .map((d) => chip(d.id, d.nombre, carga.get(d.id) ?? { pendientes: 0, enProceso: 0, urgentes: 0 }))}
            {chip("sin_asignar", "Sin asignar", carga.get("sin_asignar") ?? { pendientes: 0, enProceso: 0, urgentes: 0 })}
          </div>
        </div>
      )}
    </div>
  );

  return (
    <>
      <TallerKanban
        titulo="Taller de Diseño"
        descripcion="Bocetos y aprobación del cliente antes de producción · ordenado por fecha de entrega"
        ordenes={ordenesTaller}
        onChangeEstado={isReadOnly ? undefined : handleChangeEstado}
        encabezado={encabezado}
        tituloEspera="Esperando archivos del cliente"
      />
      <SubirBocetoDialog
        destino={
          destino
            ? {
                ordenId: destino.ordenId,
                detalleId: destino.detalleId,
                titulo: destino.titulo,
                versionNueva: (destino.ultima?.version ?? 0) + 1,
                cambiosPedidos: destino.ultima?.estado === "rechazada" ? destino.ultima.respuestaComentarios : null,
              }
            : null
        }
        onClose={() => setDestino(null)}
        onSubido={() => {
          setDestino(null);
          recargar();
        }}
      />
      <LogosProductoDialog
        datos={datosLogos}
        onClose={() => setLogos(null)}
        onCambio={() => {
          void logosOrden.recargar();
          void recargar();
        }}
      />
      <FichaTecnicaDialog datos={datosFicha} onClose={() => setFicha(null)} />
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
    </>
  );
}
