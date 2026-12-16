/**
 * Ordenes.tsx — Listado de órdenes de producción (ruta /ordenes).
 *
 * Funciones principales:
 *  - Tabla de órdenes en orden FIFO (la más antigua primero) con su turno en la cola,
 *    tipo de venta, cliente, productos, total y lo que falta por cobrar, fecha de
 *    entrega (con días restantes) y en qué taller va con su % de avance.
 *    Al hacer clic (o Enter) en una fila se abre el detalle (/ordenes/:id).
 *  - Filtro rápido por situación (Activas, Por entregar pronto, Con saldo, Terminadas,
 *    Todas) con su conteo; búsqueda por folio, cliente (nombre, teléfono o correo) o
 *    vendedor; filtro por vendedor (solo para quien ve órdenes de varios vendedores).
 *  - Los vendedores solo ven sus propias órdenes; el resto de roles ve todas.
 *  - Botones "Nueva Orden" (NuevaOrdenMultiProducto) y "Venta Rápida" (VentaRapidaDialog);
 *    ambos guardan la orden con crearOrden() de ErpDataContext. Con ?nueva=orden o
 *    ?nueva=rapida en la URL (accesos rápidos del Dashboard) se abre el diálogo directo.
 *  - Panel inferior: próximas entregas y entregas recientes.
 */
import { useEffect, useState } from "react";
import { useBusquedaUrl } from "../hooks/useBusquedaUrl";
import { Card, CardContent, CardHeader, CardTitle } from "../components/Card";
import StatusBadge from "../components/StatusBadge";
import OrdenCerradaBadge, { esOrdenCerrada } from "../components/OrdenCerradaBadge";
import NuevaOrdenMultiProducto from "../components/NuevaOrdenMultiProducto";
import VentaRapidaDialog from "../components/VentaRapidaDialog";
import FiltroChips from "../components/FiltroChips";
import { Orden } from "../data/modelo";
import { Search, Plus, Calendar, User, Zap, Phone, Mail, PackageOpen } from "lucide-react";
import { useNavigate, useSearchParams } from "react-router";
import { toast } from "sonner";
import { useAuth } from "../context/AuthContext";
import { useErpData } from "../context/ErpDataContext";
import { hasPermission } from "../utils/permissions";
import { supabase } from "../lib/supabase";
import { formatMonto, saldoPendiente } from "../lib/pagos";
import { avanceOrden, claseEtapa, textoEtapa } from "../lib/avanceProduccion";
import {
  claseDiasRestantes,
  diasRestantes as calcularDiasRestantes,
  formatFecha,
  parseFecha,
  textoDiasRestantes,
} from "../lib/fechas";

/** Situaciones del filtro rápido. */
type Situacion = "activas" | "pronto" | "saldo" | "terminadas" | "todas";

/** Días hacia adelante que cuentan como "entrega pronto". */
const DIAS_PRONTO = 7;

/** Cancelada: ya no se produce ni se entrega (su estado general se reporta como pendiente). */
const esCancelada = (o: Orden) => o.estadoNombre === "Cancelada";
/** Sigue en proceso: ni entregada ni cancelada. */
const enProceso = (o: Orden) => o.estado !== "completed" && !esCancelada(o);

const situacionDe: Record<Situacion, (o: Orden) => boolean> = {
  activas: enProceso,
  pronto: (o) => enProceso(o) && (calcularDiasRestantes(o.fechaEntrega) ?? Infinity) <= DIAS_PRONTO,
  saldo: (o) => o.estadoPago !== "cancelado" && !esCancelada(o) && saldoPendiente(o) > 0,
  terminadas: (o) => o.estado === "completed" || esCancelada(o),
  todas: () => true,
};

export default function Ordenes() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { user } = useAuth();
  const { ordenes, productos, crearOrden } = useErpData();
  // Filtros de la tabla.
  const [searchTerm, setSearchTerm] = useBusquedaUrl();
  const [situacion, setSituacion] = useState<Situacion>("activas");
  const [filterVendedor, setFilterVendedor] = useState<string>("all");
  // Visibilidad de los dos diálogos de creación.
  const [showNuevaOrden, setShowNuevaOrden] = useState(false);
  const [showVentaRapida, setShowVentaRapida] = useState(false);

  // Registrar órdenes (Nueva Orden y Venta Rápida): admin primario, admin secundario y
  // vendedores. La BD exige que la orden quede a nombre de quien la registra.
  const puedeCrear = !!user && hasPermission(user.rol, "/ordenes", "canCreate");

  // Accesos rápidos: /ordenes?nueva=orden | rapida abre el diálogo y limpia la URL.
  useEffect(() => {
    const nueva = params.get("nueva");
    if (!nueva) return;
    if (puedeCrear) {
      if (nueva === "rapida") setShowVentaRapida(true);
      else setShowNuevaOrden(true);
    }
    const resto = new URLSearchParams(params);
    resto.delete("nueva");
    setParams(resto, { replace: true });
  }, [params, setParams, puedeCrear]);

  // Filtrar órdenes según el rol del usuario
  const esVendedor = user?.rol === "vendedor";
  const ordenesVisibles = esVendedor ? ordenes.filter((o) => o.vendedorId === user.id) : ordenes;

  // Lista de vendedores (sin repetir y ordenada) para el filtro por vendedor.
  const vendedoresUnicos = Array.from(new Set(ordenesVisibles.map((o) => o.vendedor))).sort();

  // Órdenes que cumplen búsqueda + vendedor (antes del filtro rápido, para sus conteos).
  const termino = searchTerm.toLowerCase();
  const coincidentes = ordenesVisibles.filter((orden) => {
    const matchesSearch =
      orden.numero.toLowerCase().includes(termino) ||
      orden.cliente.toLowerCase().includes(termino) ||
      (orden.clienteTelefono ?? "").toLowerCase().includes(termino) ||
      (orden.clienteEmail ?? "").toLowerCase().includes(termino) ||
      orden.vendedor.toLowerCase().includes(termino);
    const matchesVendedor = filterVendedor === "all" || orden.vendedor === filterVendedor;
    return matchesSearch && matchesVendedor;
  });
  const conteo = (s: Situacion) => coincidentes.filter(situacionDe[s]).length;
  const filteredOrdenes = coincidentes.filter(situacionDe[situacion]);

  // Turno FIFO de cada orden en proceso: 1 = la más antigua, la siguiente en atenderse.
  // Lo calcula la BD sobre TODAS las órdenes (aquí un vendedor solo recibe las suyas,
  // así que contarlas en pantalla daría una cola por vendedor). Se vuelve a pedir
  // cuando cambian las órdenes (nueva, entregada, cancelada…).
  const [turnos, setTurnos] = useState<Map<string, number>>(new Map());
  useEffect(() => {
    let vigente = true;
    supabase.rpc("turnos_ordenes").then(({ data, error }) => {
      if (!vigente) return;
      if (error) {
        console.error("turnos_ordenes:", error.message);
        return;
      }
      setTurnos(new Map((data ?? []).map((t: { orden_id: string; turno: number }) => [t.orden_id, t.turno])));
    });
    return () => {
      vigente = false;
    };
  }, [ordenes]);

  // Órdenes visibles sin completar y con fecha de entrega válida, de la más
  // próxima a la más lejana (solo las 3 primeras).
  const proximasEntregas = ordenesVisibles
    .filter((o) => enProceso(o) && parseFecha(o.fechaEntrega))
    .sort(
      (a, b) =>
        parseFecha(a.fechaEntrega)!.getTime() - parseFecha(b.fechaEntrega)!.getTime()
    )
    .slice(0, 3);

  // Órdenes visibles ya entregadas y liquidadas, de la entrega más reciente a la más
  // antigua (solo las 3 primeras). Con la misma fecha (o sin fecha) va primero la que
  // se creó después; para eso se recorre la lista FIFO al revés antes de ordenar.
  const entregasRecientes = [...ordenesVisibles]
    .reverse()
    .filter(esOrdenCerrada)
    .sort(
      (a, b) =>
        (parseFecha(b.fechaEntrega)?.getTime() ?? 0) -
        (parseFecha(a.fechaEntrega)?.getTime() ?? 0)
    )
    .slice(0, 3);

  /**
   * Avance de la orden en %: pasos de taller completados / pasos de taller totales,
   * sumando todos sus productos. Sin productos o sin talleres se considera 100%.
   */
  const getProgresoTotal = (orden: Orden) => {
    if (!orden.productos || orden.productos.length === 0) return 100;

    const todosLosTalleres = orden.productos.flatMap((p) => p.talleres);
    if (todosLosTalleres.length === 0) return 100;

    const talleresCompletados = orden.productos.reduce((acc, producto) => {
      const completados = producto.talleres.filter(
        (t) => producto.progreso[t] === "completed"
      ).length;
      return acc + completados;
    }, 0);

    return Math.round((talleresCompletados / todosLosTalleres.length) * 100);
  };

  // Guarda la orden recibida de cualquiera de los dos diálogos y notifica el resultado
  // (en caso de éxito muestra el folio asignado por la base de datos). Devuelve si se
  // guardó, para que el diálogo siga abierto con lo capturado cuando falla.
  const handleNuevaOrden = async (nuevaOrden: Orden): Promise<boolean> => {
    try {
      const { folio } = await crearOrden(nuevaOrden);
      toast.success("Orden creada exitosamente", {
        description: `${folio} - ${nuevaOrden.cliente}`,
      });
      return true;
    } catch (err) {
      toast.error("No se pudo crear la orden", {
        description: (err as { message?: string })?.message || "Error desconocido",
        duration: 10000,
      });
      return false;
    }
  };

  // Texto legible del tipo de venta.
  const getTipoVentaLabel = (tipo: string) => {
    switch (tipo) {
      case "directa":
        return "Venta directa";
      case "fabricacion":
        return "Fabricación";
      case "comercializacion":
        return "Comercialización";
      case "mixta":
        return "Mixta";
      default:
        return tipo;
    }
  };

  const hayFiltros = !!searchTerm || filterVendedor !== "all" || situacion !== "todas";
  const th = "px-4 py-3 text-left text-xs font-medium text-muted-foreground uppercase tracking-wider whitespace-nowrap";

  return (
    <div className="p-6 space-y-6">
      {/* Encabezado: una sola acción principal (Nueva orden); Venta rápida es secundaria */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1>Órdenes de Producción</h1>
          <p className="text-muted-foreground mt-1">
            {esVendedor ? "Tus pedidos: en qué van, cuándo se entregan y cuánto falta por cobrar" : "Pedidos de todos los vendedores, en orden de llegada"}
          </p>
        </div>
        {puedeCrear && (
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => setShowVentaRapida(true)}
              title="Venta de mostrador: productos en existencia, sin pasar por talleres"
              className="flex items-center gap-2 px-4 py-2 rounded-lg border border-border bg-card hover:bg-secondary transition-colors font-medium"
            >
              <Zap className="w-4 h-4 text-orange-500" aria-hidden />
              Venta rápida
            </button>
            <button
              onClick={() => setShowNuevaOrden(true)}
              className="flex items-center gap-2 px-4 py-2 bg-primary text-primary-foreground rounded-lg hover:bg-primary/90 transition-colors font-medium"
            >
              <Plus className="w-4 h-4" aria-hidden />
              Nueva orden
            </button>
          </div>
        )}
      </div>

      {/* Filtros + tabla de órdenes */}
      <Card>
        <CardHeader className="space-y-3">
          <div className="flex flex-col md:flex-row gap-3">
            {/* Búsqueda por folio, cliente o vendedor */}
            <div className="flex-1 relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" aria-hidden />
              <input
                type="search"
                aria-label="Buscar órdenes"
                placeholder={esVendedor ? "Buscar por folio, cliente, teléfono o correo…" : "Buscar por folio, cliente, teléfono, correo o vendedor…"}
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-9 pr-4 py-2 bg-secondary rounded-lg border border-transparent focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
              />
            </div>
            {/* Filtro por vendedor: solo tiene sentido si se ven órdenes de varios */}
            {vendedoresUnicos.length > 1 && (
              <div className="flex items-center gap-2 md:w-64">
                <User className="w-4 h-4 text-muted-foreground" aria-hidden />
                <select
                  aria-label="Vendedor"
                  value={filterVendedor}
                  onChange={(e) => setFilterVendedor(e.target.value)}
                  className="flex-1 px-3 py-2 bg-secondary rounded-lg border border-transparent focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                >
                  <option value="all">Todos los vendedores</option>
                  {vendedoresUnicos.map((vendedor) => (
                    <option key={vendedor} value={vendedor}>
                      {vendedor}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
          <FiltroChips
            etiqueta="Situación de la orden"
            valor={situacion}
            onCambio={setSituacion}
            opciones={[
              { valor: "activas", texto: "En proceso", conteo: conteo("activas") },
              { valor: "pronto", texto: `Entregan en ${DIAS_PRONTO} días o vencidas`, conteo: conteo("pronto"), alerta: true },
              { valor: "saldo", texto: "Con saldo por cobrar", conteo: conteo("saldo") },
              { valor: "terminadas", texto: "Terminadas", conteo: conteo("terminadas") },
              { valor: "todas", texto: "Todas", conteo: coincidentes.length },
            ]}
          />
        </CardHeader>
        {/* Tabla de órdenes */}
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-secondary">
                <tr>
                  <th className={th}>Orden</th>
                  <th className={th}>Cliente</th>
                  <th className={th}>Productos</th>
                  <th className={`${th} text-right`}>Total / por cobrar</th>
                  <th className={th}>Entrega</th>
                  <th className={th}>Avance</th>
                </tr>
              </thead>
              {/* Cuerpo de la tabla: filas clicables que abren el detalle de la orden */}
              <tbody className="divide-y divide-border">
                {filteredOrdenes.map((orden) => {
                  const progreso = getProgresoTotal(orden);
                  // Días hasta la entrega (0 = hoy, negativo = vencida, null = sin fecha).
                  const diasRestantes = calcularDiasRestantes(orden.fechaEntrega);
                  // Suma de unidades de todos los productos de la orden.
                  const cantidadTotal = orden.productos?.reduce((acc, p) => acc + p.cantidad, 0) || 0;
                  const saldo = orden.estadoPago === "cancelado" ? 0 : saldoPendiente(orden);
                  const cerrada = esOrdenCerrada(orden);
                  const avance = avanceOrden(orden);
                  const abrir = () => navigate(`/ordenes/${orden.id}`);

                  return (
                    // Toda la fila es clicable (y con teclado) y abre el detalle de la orden.
                    <tr
                      key={orden.id}
                      onClick={abrir}
                      onKeyDown={(e) => e.key === "Enter" && abrir()}
                      tabIndex={0}
                      aria-label={`Abrir ${orden.numero}, ${orden.cliente}`}
                      className="hover:bg-secondary/50 transition-colors cursor-pointer focus-visible:outline-none focus-visible:bg-secondary/70"
                    >
                      {/* Folio + tipo de venta + turno en la cola + fecha de creación */}
                      <td className="px-4 py-3 align-top">
                        <p className="font-medium text-foreground whitespace-nowrap">{orden.numero}</p>
                        <p className="text-xs text-muted-foreground mt-0.5 whitespace-nowrap">
                          {getTipoVentaLabel(orden.tipoVenta)} · {formatFecha(orden.fechaCreacion)}
                        </p>
                        {turnos.has(orden.id) && (
                          <span
                            className="mt-1 inline-flex items-center px-1.5 py-0.5 rounded text-xs font-medium bg-secondary text-muted-foreground border border-border whitespace-nowrap"
                            title="Posición en la cola de atención (primero en llegar, primero en atenderse)"
                          >
                            Turno #{turnos.get(orden.id)}
                          </span>
                        )}
                      </td>
                      {/* Cliente + contacto (+ vendedor solo si se ven varios) */}
                      <td className="px-4 py-3 align-top">
                        <p className="font-medium text-foreground">{orden.cliente}</p>
                        <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                          {orden.clienteTelefono && (
                            <span className="inline-flex items-center gap-1 whitespace-nowrap">
                              <Phone className="w-3 h-3" aria-hidden />
                              {orden.clienteTelefono}
                            </span>
                          )}
                          {orden.clienteEmail && (
                            <span className="inline-flex items-center gap-1 break-all">
                              <Mail className="w-3 h-3 shrink-0" aria-hidden />
                              {orden.clienteEmail}
                            </span>
                          )}
                        </div>
                        {!esVendedor && (
                          <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                            <User className="w-3 h-3" aria-hidden /> {orden.vendedor}
                          </p>
                        )}
                      </td>
                      {/* Cantidad de productos + unidades totales */}
                      <td className="px-4 py-3 align-top whitespace-nowrap">
                        <p className="text-sm text-foreground">
                          {orden.productos?.length || 0} {(orden.productos?.length || 0) === 1 ? "producto" : "productos"}
                        </p>
                        <p className="text-xs text-muted-foreground">{cantidadTotal} piezas</p>
                      </td>
                      {/* Total y lo que falta por cobrar (lo que el vendedor necesita saber) */}
                      <td className="px-4 py-3 align-top text-right whitespace-nowrap">
                        <p className="font-semibold text-foreground tabular-nums">{formatMonto(orden.total || 0)}</p>
                        {orden.estadoPago === "cancelado" ? (
                          <p className="text-xs text-muted-foreground">Cancelada</p>
                        ) : saldo > 0 ? (
                          <p
                            className={`text-xs font-medium tabular-nums ${
                              orden.estadoPago === "anticipo" ? "text-status-in-progress-text" : "text-status-pending-text"
                            }`}
                          >
                            {orden.estadoPago === "anticipo" ? `Debe ${formatMonto(saldo)}` : "Sin anticipo"}
                          </p>
                        ) : (
                          <p className="text-xs font-medium text-status-completed-text">Pagada</p>
                        )}
                      </td>
                      {/* Fecha de entrega + días restantes, o el distintivo si ya se cerró */}
                      <td className="px-4 py-3 align-top whitespace-nowrap">
                        {cerrada ? (
                          <OrdenCerradaBadge orden={orden} size="sm" />
                        ) : esCancelada(orden) ? (
                          <p className="text-sm text-muted-foreground">Sin entrega (cancelada)</p>
                        ) : orden.estado === "completed" ? (
                          <p className="text-sm text-muted-foreground">Entregada {formatFecha(orden.fechaEntrega)}</p>
                        ) : (
                          <div className="flex items-start gap-2">
                            <Calendar className="w-4 h-4 mt-0.5 text-muted-foreground" aria-hidden />
                            <div>
                              <p className="text-sm text-foreground">{formatFecha(orden.fechaEntrega)}</p>
                              {/* En rojo si faltan 5 días o menos, o si ya venció */}
                              <p className={`text-xs ${claseDiasRestantes(diasRestantes)}`}>{textoDiasRestantes(diasRestantes)}</p>
                            </div>
                          </div>
                        )}
                      </td>
                      {/* En qué taller va + barra de avance (no aplica a venta directa) */}
                      <td className="px-4 py-3 align-top min-w-40">
                        {avance.etapa === "cancelada" ? (
                          <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ${claseEtapa(avance)}`}>
                            {textoEtapa(avance)}
                          </span>
                        ) : avance.sinTalleres || avance.etapa === "entregada" ? (
                          cerrada ? null : <StatusBadge status={orden.estado} size="sm" />
                        ) : (
                          <div className="space-y-1.5">
                            <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ${claseEtapa(avance)}`}>
                              {textoEtapa(avance)}
                            </span>
                            <div className="flex items-center gap-2">
                              <div
                                className="h-1.5 flex-1 rounded-full bg-secondary overflow-hidden"
                                role="progressbar"
                                aria-valuenow={progreso}
                                aria-valuemin={0}
                                aria-valuemax={100}
                                aria-label="Avance en talleres"
                              >
                                <div className="h-full rounded-full bg-primary" style={{ width: `${progreso}%` }} />
                              </div>
                              <span className="text-xs tabular-nums text-muted-foreground">{progreso}%</span>
                            </div>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {filteredOrdenes.length === 0 && (
            <div className="p-12 text-center space-y-3">
              <PackageOpen className="w-10 h-10 mx-auto text-muted-foreground/50" aria-hidden />
              <p className="text-muted-foreground">
                {ordenesVisibles.length === 0
                  ? "Aún no hay órdenes registradas."
                  : "Ninguna orden coincide con la búsqueda o el filtro elegido."}
              </p>
              {hayFiltros && ordenesVisibles.length > 0 ? (
                <button
                  onClick={() => {
                    setSearchTerm("");
                    setFilterVendedor("all");
                    setSituacion("todas");
                  }}
                  className="text-sm font-medium text-primary hover:underline"
                >
                  Ver todas las órdenes
                </button>
              ) : (
                puedeCrear && (
                  <button onClick={() => setShowNuevaOrden(true)} className="text-sm font-medium text-primary hover:underline">
                    Registrar la primera orden
                  </button>
                )
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Panel inferior con próximas entregas y entregas recientes */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Próximas entregas: las 3 órdenes sin completar con la fecha de entrega más cercana */}
        <Card>
          <CardHeader>
            <CardTitle>Próximas entregas</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {proximasEntregas.length === 0 && (
                <p className="text-sm text-muted-foreground">No hay entregas pendientes con fecha registrada</p>
              )}
              {proximasEntregas.map((orden) => {
                const diasRestantes = calcularDiasRestantes(orden.fechaEntrega);
                return (
                  <button
                    key={orden.id}
                    onClick={() => navigate(`/ordenes/${orden.id}`)}
                    className="w-full text-left flex items-center justify-between gap-3 p-3 bg-secondary rounded-lg hover:bg-secondary/70 transition-colors"
                  >
                    <div className="min-w-0">
                      <p className="font-medium">{orden.numero}</p>
                      <p className="text-sm text-muted-foreground truncate">{orden.cliente}</p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="font-medium">{formatFecha(orden.fechaEntrega)}</p>
                      <p className={`text-sm ${claseDiasRestantes(diasRestantes)}`}>{textoDiasRestantes(diasRestantes)}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          </CardContent>
        </Card>
        {/* Entregas recientes: las 3 últimas órdenes entregadas y liquidadas */}
        <Card>
          <CardHeader>
            <CardTitle>Entregas recientes</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {entregasRecientes.length === 0 && (
                <p className="text-sm text-muted-foreground">Aún no hay órdenes entregadas y liquidadas</p>
              )}
              {entregasRecientes.map((orden) => (
                <button
                  key={orden.id}
                  onClick={() => navigate(`/ordenes/${orden.id}`)}
                  className="w-full text-left flex items-center justify-between gap-3 p-3 bg-secondary rounded-lg hover:bg-secondary/70 transition-colors"
                >
                  <div className="min-w-0">
                    <p className="font-medium">{orden.numero}</p>
                    <p className="text-sm text-muted-foreground truncate">{orden.cliente}</p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-sm font-semibold tabular-nums">{formatMonto(orden.total || 0)}</p>
                    <p className="text-sm text-muted-foreground">Entregada el {formatFecha(orden.fechaEntrega)}</p>
                  </div>
                </button>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Diálogos modales (se renderizan solo cuando están abiertos) */}
      <NuevaOrdenMultiProducto
        isOpen={showNuevaOrden}
        onClose={() => setShowNuevaOrden(false)}
        onSubmit={handleNuevaOrden}
      />

      <VentaRapidaDialog
        isOpen={showVentaRapida}
        onClose={() => setShowVentaRapida(false)}
        onSubmit={handleNuevaOrden}
        productos={productos}
      />
    </div>
  );
}
