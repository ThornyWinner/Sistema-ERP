/**
 * Cotizaciones.tsx — Cotizaciones a clientes (ruta /cotizaciones).
 *
 *  - Indicadores: abiertas (y su monto), por vencer, convertidas del mes y tasa de
 *    conversión (convertidas / cerradas).
 *  - Listado con búsqueda y filtro por estado; al hacer clic se abre el detalle.
 *  - Acciones: editar, PDF, contactar por WhatsApp/correo (al enviar una en borrador
 *    se marca como enviada), aceptar, rechazar (con motivo), reabrir, duplicar,
 *    eliminar y convertir en orden (abre el formulario de orden ya lleno; al
 *    guardarse, la cotización queda "convertida" y ligada a la orden).
 *
 * Con `state.nuevaCotizacion` en la navegación (desde Prospectos o una solicitud del
 * catálogo compartido) abre el formulario de nueva cotización ya lleno.
 *
 * Ven: admin primario y secundario (todas) y el vendedor (las suyas). Editan: el
 * admin primario cualquiera; admin secundario y vendedor las suyas (lo exige la BD).
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useCambiosEnVivo } from "../lib/enVivo";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import { toast } from "sonner";
import {
  CalendarClock,
  CheckCircle2,
  Copy,
  Eye,
  FileDown,
  FileText,
  Link2,
  MessageCircle,
  MessageSquareWarning,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Send,
  ShoppingCart,
  Trash2,
  TrendingUp,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useErpData } from "../context/ErpDataContext";
import { hasPermission } from "../utils/permissions";
import { useBusquedaUrl } from "../hooks/useBusquedaUrl";
import { Card, CardContent } from "../components/Card";
import StatCard from "../components/StatCard";
import FiltroChips from "../components/FiltroChips";
import DesgloseImportes from "../components/DesgloseImportes";
import ContactarClienteDialog from "../components/ContactarClienteDialog";
import NuevaOrdenMultiProducto, {
  productoVacio,
  type CapturaInicial,
  type CotizacionCapturada,
} from "../components/NuevaOrdenMultiProducto";
import { Button } from "../components/ui/button";
import { Label } from "../components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import {
  ESTADO_COTIZACION_LABEL,
  cambiarEstadoCotizacion,
  cambiosPendientes,
  capturaDesdeCotizacion,
  eliminarCotizacion,
  enlaceCotizacion,
  estaAbierta,
  estadoVisible,
  guardarCotizacion,
  imprimirCotizacion,
  listarCotizaciones,
  plantillasCotizacion,
  type Cotizacion,
  type EstadoCotizacion,
  type EstadoVisible,
} from "../lib/cotizaciones";
import { claseDiasRestantes, diasRestantes, formatFecha, textoDiasRestantes } from "../lib/fechas";
import { formatMonto } from "../lib/pagos";
import { detallePartida } from "../lib/notaOrden";
import { tiempoRelativo } from "../lib/notificaciones";
import type { Orden } from "../data/modelo";

type Filtro = "abiertas" | "todas" | "vencidas" | "convertida" | "rechazada";

const FILTROS: { valor: Filtro; texto: string }[] = [
  { valor: "abiertas", texto: "Abiertas" },
  { valor: "vencidas", texto: "Vencidas" },
  { valor: "convertida", texto: "Convertidas" },
  { valor: "rechazada", texto: "Rechazadas" },
  { valor: "todas", texto: "Todas" },
];

/** ¿La cotización entra en el filtro? */
function pasaFiltro(c: Cotizacion, filtro: Filtro): boolean {
  const v = estadoVisible(c);
  if (filtro === "abiertas") return estaAbierta(c) && v !== "vencida";
  if (filtro === "vencidas") return v === "vencida";
  if (filtro === "convertida" || filtro === "rechazada") return c.estado === filtro;
  return true;
}

const CLASE_ESTADO: Record<EstadoVisible, string> = {
  borrador: "bg-secondary text-muted-foreground",
  enviada: "bg-status-in-progress-bg text-status-in-progress-text",
  aceptada: "bg-blue-500/10 text-blue-700 dark:text-blue-300",
  convertida: "bg-status-completed-bg text-status-completed-text",
  rechazada: "bg-red-500/10 text-red-700 dark:text-red-300",
  vencida: "bg-status-pending-bg text-status-pending-text",
};

function EstadoBadge({ c }: { c: Cotizacion }) {
  const v = estadoVisible(c);
  return (
    <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${CLASE_ESTADO[v]}`}>
      {ESTADO_COTIZACION_LABEL[v]}
    </span>
  );
}

/** "Pidió cambios" o "La vio N veces": lo que hizo el cliente con el enlace. */
function SenalCliente({ c }: { c: Cotizacion }) {
  if (cambiosPendientes(c)) {
    return (
      <span className="mt-0.5 flex items-center gap-1 text-xs font-medium text-primary">
        <MessageSquareWarning className="w-3.5 h-3.5" /> Pidió cambios
      </span>
    );
  }
  if (c.estado === "aceptada" && c.respuestaTipo === "aceptada") {
    return <span className="mt-0.5 block text-xs text-muted-foreground">En línea</span>;
  }
  if (c.vecesVista > 0 && estaAbierta(c)) {
    return (
      <span className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground" title={c.ultimaVistaAt ? `Última vez: ${tiempoRelativo(c.ultimaVistaAt)}` : undefined}>
        <Eye className="w-3.5 h-3.5" /> La vio {c.vecesVista === 1 ? "1 vez" : `${c.vecesVista} veces`}
      </span>
    );
  }
  return null;
}

const TEXTO_RESPUESTA = { aceptada: "La aceptó", cambios: "Pidió cambios", rechazada: "No le interesó" } as const;

interface Accion {
  clave: string;
  texto: string;
  icono: LucideIcon;
  onClick: () => void;
  peligro?: boolean;
  principal?: boolean;
}

/** Datos con los que otra pantalla abre una cotización nueva (navigate state). */
export interface NuevaCotizacionEstado {
  cliente?: string;
  telefono?: string;
  email?: string;
  notas?: string;
  productos?: CapturaInicial["productos"];
}

/** Formulario abierto: nueva/editar/duplicar cotización, o convertirla en orden. */
type Formulario =
  | { tipo: "cotizacion"; editando: Cotizacion | null; inicial: CapturaInicial | null; titulo: string }
  | { tipo: "orden"; desde: Cotizacion; inicial: CapturaInicial };

export default function Cotizaciones() {
  const { user } = useAuth();
  const { crearOrden } = useErpData();
  const navigate = useNavigate();
  const puedeCrear = !!user && hasPermission(user.rol, "/cotizaciones", "canCreate");

  const [cotizaciones, setCotizaciones] = useState<Cotizacion[]>([]);
  const [cargando, setCargando] = useState(true);
  const [busqueda, setBusqueda] = useBusquedaUrl();
  const [filtro, setFiltro] = useState<Filtro>("abiertas");
  const [detalle, setDetalle] = useState<Cotizacion | null>(null);
  const [formulario, setFormulario] = useState<Formulario | null>(null);
  const [contacto, setContacto] = useState<Cotizacion | null>(null);
  const [rechazo, setRechazo] = useState<{ c: Cotizacion; motivo: string } | null>(null);
  const [borrar, setBorrar] = useState<Cotizacion | null>(null);
  const [trabajando, setTrabajando] = useState(false);
  const location = useLocation();
  const [params, setParams] = useSearchParams();

  // Acceso rápido del Dashboard: /cotizaciones?nueva=1 abre el formulario vacío.
  useEffect(() => {
    if (!params.get("nueva")) return;
    if (puedeCrear) setFormulario({ tipo: "cotizacion", editando: null, inicial: null, titulo: "Nueva Cotización" });
    const resto = new URLSearchParams(params);
    resto.delete("nueva");
    setParams(resto, { replace: true });
  }, [params, setParams, puedeCrear]);

  // Cotización pedida desde otra pantalla (prospecto o solicitud del catálogo).
  useEffect(() => {
    const nueva = (location.state as { nuevaCotizacion?: NuevaCotizacionEstado } | null)?.nuevaCotizacion;
    if (!nueva) return;
    navigate(location.pathname + location.search, { replace: true, state: null });
    if (!puedeCrear) return;
    setFormulario({
      tipo: "cotizacion",
      editando: null,
      titulo: "Nueva Cotización",
      inicial: {
        cliente: nueva.cliente ?? "",
        clienteTelefono: nueva.telefono ?? "",
        clienteEmail: nueva.email ?? "",
        descuento: 0,
        notas: nueva.notas ?? "",
        productos: nueva.productos?.length ? nueva.productos : [productoVacio()],
      },
    });
  }, [location.state, location.pathname, location.search, navigate, puedeCrear]);

  const cargar = useCallback(async () => {
    setCargando(true);
    try {
      const lista = await listarCotizaciones((id) => (id === user?.id ? user?.nombre : undefined));
      setCotizaciones(lista);
      // Mantiene abierto el detalle con los datos nuevos.
      setDetalle((d) => (d ? lista.find((c) => c.id === d.id) ?? null : null));
    } catch (err: any) {
      toast.error("No se pudieron cargar las cotizaciones", {
        description: `${err?.message ?? err}. ¿Ya se aplicó sql/cotizaciones.sql?`,
      });
    } finally {
      setCargando(false);
    }
  }, [user?.id, user?.nombre]);

  // En vivo: lo que otros cambian se ve sin recargar (sql/sistema_en_vivo.sql).
  useCambiosEnVivo("cotizaciones", [{ tabla: "cotizaciones" }, { tabla: "cotizacion_partidas" }], () => void cargar());
  useEffect(() => {
    void cargar();
  }, [cargar]);

  const puedeEditar = (c: Cotizacion) =>
    user?.rol === "admin_primario" ||
    ((user?.rol === "admin_secundario" || user?.rol === "vendedor") && c.vendedorId === user?.id);

  // ---------------------------------------------------------------- indicadores
  const indicadores = useMemo(() => {
    const abiertas = cotizaciones.filter((c) => estaAbierta(c) && estadoVisible(c) !== "vencida");
    // Las aceptadas ya no vencen: el cliente dijo que sí, falta convertirlas en orden.
    const porVencer = abiertas.filter((c) => c.estado !== "aceptada" && (diasRestantes(c.vigencia) ?? 99) <= 3);
    const mes = new Date().toISOString().slice(0, 7);
    const convertidasMes = cotizaciones.filter((c) => c.estado === "convertida" && (c.cerradaAt ?? "").startsWith(mes));
    const cerradas = cotizaciones.filter((c) => ["convertida", "rechazada", "vencida"].includes(estadoVisible(c)));
    const convertidas = cerradas.filter((c) => c.estado === "convertida");
    return {
      abiertas: abiertas.length,
      montoAbiertas: abiertas.reduce((a, c) => a + c.total, 0),
      porVencer: porVencer.length,
      convertidasMes: convertidasMes.length,
      montoConvertidasMes: convertidasMes.reduce((a, c) => a + c.total, 0),
      tasa: cerradas.length ? Math.round((convertidas.length * 100) / cerradas.length) : null,
      cerradas: cerradas.length,
    };
  }, [cotizaciones]);

  // Las que coinciden con la búsqueda (para los conteos de cada filtro).
  const buscadas = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    if (!q) return cotizaciones;
    return cotizaciones.filter((c) =>
      [c.folio, c.cliente, c.clienteTelefono, c.clienteEmail, c.vendedor, c.ordenFolio, ...c.partidas.map((p) => p.nombre)]
        .some((x) => x?.toLowerCase().includes(q))
    );
  }, [cotizaciones, busqueda]);
  const filtradas = useMemo(() => buscadas.filter((c) => pasaFiltro(c, filtro)), [buscadas, filtro]);

  // ---------------------------------------------------------------- acciones
  const ejecutar = async (fn: () => Promise<unknown>, exito: string) => {
    setTrabajando(true);
    try {
      await fn();
      toast.success(exito);
      await cargar();
      return true;
    } catch (err: any) {
      toast.error("No se pudo completar", { description: err?.message ?? String(err) });
      return false;
    } finally {
      setTrabajando(false);
    }
  };

  const cambiarEstado = (c: Cotizacion, estado: EstadoCotizacion, texto: string, motivo?: string) =>
    ejecutar(() => cambiarEstadoCotizacion(c.id, estado, { motivo }), `${c.folio}: ${texto}`);

  /** Guarda la cotización capturada en el formulario (alta o edición). */
  const guardarDesdeFormulario = async (datos: CotizacionCapturada): Promise<boolean> => {
    if (formulario?.tipo !== "cotizacion") return false;
    try {
      const { folio } = await guardarCotizacion(formulario.editando?.id ?? null, datos);
      toast.success(formulario.editando ? `Cotización ${folio} actualizada` : `Cotización ${folio} creada`, {
        description: "Puedes enviarla al cliente desde el listado.",
      });
      await cargar();
      return true;
    } catch (err: any) {
      toast.error("No se pudo guardar la cotización", { description: err?.message ?? String(err), duration: 10000 });
      return false;
    }
  };

  /** Crea la orden desde la cotización y la marca como convertida. */
  const convertirEnOrden = async (orden: Orden): Promise<boolean> => {
    if (formulario?.tipo !== "orden") return false;
    const cot = formulario.desde;
    let creada: { id: string; folio: string };
    try {
      creada = await crearOrden(orden);
    } catch (err: any) {
      toast.error("No se pudo crear la orden", { description: err?.message ?? String(err), duration: 10000 });
      return false;
    }
    try {
      await cambiarEstadoCotizacion(cot.id, "convertida", { ordenId: creada.id });
      toast.success(`Orden ${creada.folio} creada desde ${cot.folio}`);
    } catch (err: any) {
      // La orden ya existe: se avisa, pero no se reintenta crearla.
      toast.warning(`Orden ${creada.folio} creada, pero ${cot.folio} no se pudo marcar como convertida`, {
        description: err?.message ?? String(err),
      });
    }
    setDetalle(null);
    await cargar();
    navigate(`/ordenes/${creada.id}`);
    return true;
  };

  /** Copia el enlace para que el cliente vea y responda la cotización en línea. */
  const copiarEnlace = async (c: Cotizacion) => {
    if (!c.token) {
      toast.error("Esta cotización aún no tiene enlace", { description: "¿Ya se aplicó sql/herramientas_vendedor.sql?" });
      return;
    }
    const url = enlaceCotizacion(c.token);
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Enlace copiado", {
        description: c.estado === "borrador" ? "Cuando el cliente lo abra, la cotización pasará a «Enviada»." : url,
      });
    } catch {
      toast.info("Copia este enlace", { description: url, duration: 15000 });
    }
  };

  const accionesDe = (c: Cotizacion): Accion[] => {
    const editable = puedeEditar(c);
    const v = estadoVisible(c);
    const lista: Accion[] = [];
    if (editable && estaAbierta(c)) {
      lista.push({
        clave: "convertir",
        texto: "Convertir en orden",
        icono: ShoppingCart,
        principal: true,
        onClick: () => setFormulario({ tipo: "orden", desde: c, inicial: capturaDesdeCotizacion(c, "convertir") }),
      });
    }
    if (c.estado === "convertida" && c.ordenId) {
      lista.push({ clave: "orden", texto: `Ver orden ${c.ordenFolio ?? ""}`.trim(), icono: Eye, principal: true, onClick: () => navigate(`/ordenes/${c.ordenId}`) });
    }
    lista.push({ clave: "pdf", texto: "Guardar en PDF", icono: FileDown, onClick: () => imprimirCotizacion(c) });
    if (c.token && c.estado !== "rechazada") {
      lista.push({ clave: "enlace", texto: "Copiar enlace para el cliente", icono: Link2, onClick: () => void copiarEnlace(c) });
    }
    lista.push({ clave: "contactar", texto: "Contactar cliente", icono: MessageCircle, onClick: () => setContacto(c) });
    if (editable && (c.estado === "borrador" || c.estado === "enviada")) {
      lista.push({
        clave: "editar",
        texto: v === "vencida" ? "Editar / renovar vigencia" : "Editar",
        icono: Pencil,
        onClick: () =>
          setFormulario({ tipo: "cotizacion", editando: c, inicial: capturaDesdeCotizacion(c, "editar"), titulo: `Editar cotización ${c.folio}` }),
      });
    }
    if (editable && c.estado === "borrador") {
      lista.push({ clave: "enviada", texto: "Marcar como enviada", icono: Send, onClick: () => cambiarEstado(c, "enviada", "marcada como enviada") });
    }
    if (editable && (c.estado === "borrador" || c.estado === "enviada")) {
      lista.push({ clave: "aceptada", texto: "Cliente aceptó", icono: CheckCircle2, onClick: () => cambiarEstado(c, "aceptada", "aceptada por el cliente") });
    }
    if (editable && ["borrador", "enviada", "aceptada"].includes(c.estado)) {
      lista.push({ clave: "rechazar", texto: "Cliente rechazó", icono: XCircle, onClick: () => setRechazo({ c, motivo: "" }) });
    }
    if (editable && c.estado === "rechazada") {
      lista.push({ clave: "reabrir", texto: "Reabrir", icono: RotateCcw, onClick: () => cambiarEstado(c, "enviada", "reabierta") });
    }
    if (puedeCrear) {
      lista.push({
        clave: "duplicar",
        texto: "Duplicar",
        icono: Copy,
        onClick: () =>
          setFormulario({ tipo: "cotizacion", editando: null, inicial: capturaDesdeCotizacion(c, "duplicar"), titulo: `Nueva cotización (copia de ${c.folio})` }),
      });
    }
    if (editable && c.estado !== "convertida") {
      lista.push({ clave: "eliminar", texto: "Eliminar", icono: Trash2, peligro: true, onClick: () => setBorrar(c) });
    }
    return lista;
  };

  // ---------------------------------------------------------------- render
  return (
    <div className="p-6 space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1>Cotizaciones</h1>
          <p className="text-muted-foreground mt-1">
            Arma la propuesta, mándale el enlace al cliente y, cuando acepte, conviértela en orden
          </p>
        </div>
        {puedeCrear && (
          <Button onClick={() => setFormulario({ tipo: "cotizacion", editando: null, inicial: null, titulo: "Nueva Cotización" })}>
            <Plus /> Nueva cotización
          </Button>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          title="Abiertas"
          value={indicadores.abiertas}
          icon={FileText}
          footer={`${formatMonto(indicadores.montoAbiertas)} en propuesta`}
          onClick={() => setFiltro("abiertas")}
          activo={filtro === "abiertas"}
        />
        <StatCard
          title="Por vencer (3 días)"
          value={indicadores.porVencer}
          icon={CalendarClock}
          color="warning"
          resaltar
          footer={indicadores.porVencer ? "Llama al cliente antes de que venzan" : "Ninguna a punto de vencer"}
        />
        <StatCard
          title="Convertidas este mes"
          value={indicadores.convertidasMes}
          icon={ShoppingCart}
          color="success"
          footer={formatMonto(indicadores.montoConvertidasMes)}
          onClick={() => setFiltro("convertida")}
          activo={filtro === "convertida"}
        />
        <StatCard
          title="Tasa de conversión"
          value={indicadores.tasa === null ? "—" : `${indicadores.tasa} %`}
          icon={TrendingUp}
          footer={indicadores.cerradas ? `de ${indicadores.cerradas} cerradas` : "Aún no hay cotizaciones cerradas"}
        />
      </div>

      <Card>
        <CardContent className="p-4 space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <input
                type="search"
                value={busqueda}
                onChange={(e) => setBusqueda(e.target.value)}
                placeholder="Buscar por folio, cliente, producto, vendedor…"
                aria-label="Buscar cotizaciones"
                className="w-full h-9 pl-9 pr-3 bg-secondary rounded-md border border-transparent text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
              />
            </div>
            <FiltroChips
              etiqueta="Filtrar por estado"
              valor={filtro}
              onCambio={setFiltro}
              opciones={FILTROS.map((f) => ({ ...f, conteo: buscadas.filter((c) => pasaFiltro(c, f.valor)).length }))}
            />
          </div>

          <div className="overflow-x-auto rounded-lg border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Folio</TableHead>
                  <TableHead>Cliente</TableHead>
                  <TableHead>Fecha</TableHead>
                  <TableHead>Válida hasta</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead>Estado</TableHead>
                  {user?.rol !== "vendedor" && <TableHead>Vendedor</TableHead>}
                  <TableHead className="w-10">
                    <span className="sr-only">Acciones</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {cargando && cotizaciones.length === 0 &&
                  Array.from({ length: 5 }).map((_, i) => (
                    <TableRow key={i}>
                      <TableCell colSpan={8}>
                        <div className="h-5 rounded bg-secondary animate-pulse" />
                      </TableCell>
                    </TableRow>
                  ))}
                {!cargando && filtradas.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={8} className="py-12 text-center text-muted-foreground">
                      {cotizaciones.length === 0
                        ? puedeCrear
                          ? "Aún no hay cotizaciones. Crea la primera con “Nueva cotización”."
                          : "Aún no hay cotizaciones."
                        : (
                          <>
                            Ninguna cotización {busqueda ? "coincide con la búsqueda" : `en «${FILTROS.find((f) => f.valor === filtro)?.texto}»`}.{" "}
                            {filtro !== "todas" && (
                              <button className="font-medium text-primary hover:underline" onClick={() => setFiltro("todas")}>
                                Ver todas
                              </button>
                            )}
                          </>
                        )}
                    </TableCell>
                  </TableRow>
                )}
                {filtradas.map((c) => {
                  const dias = diasRestantes(c.vigencia);
                  const abierta = estaAbierta(c);
                  return (
                    <TableRow key={c.id} onClick={() => setDetalle(c)} className="cursor-pointer">
                      <TableCell className="font-medium whitespace-nowrap">{c.folio}</TableCell>
                      <TableCell className="max-w-[240px]">
                        <span className="block truncate" title={c.cliente}>{c.cliente}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {c.partidas.length} producto(s) · {c.partidas.reduce((a, p) => a + p.cantidad, 0)} pzas
                        </span>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">{formatFecha(c.fecha)}</TableCell>
                      <TableCell className="whitespace-nowrap">
                        {formatFecha(c.vigencia)}
                        {abierta && c.estado !== "aceptada" && dias !== null && (
                          <span className={`block text-xs ${claseDiasRestantes(dias)}`}>{textoDiasRestantes(dias)}</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right font-medium whitespace-nowrap">{formatMonto(c.total)}</TableCell>
                      <TableCell>
                        <EstadoBadge c={c} />
                        {c.estado === "convertida" && c.ordenFolio && (
                          <span className="block text-xs text-muted-foreground mt-0.5">{c.ordenFolio}</span>
                        )}
                        <SenalCliente c={c} />
                      </TableCell>
                      {user?.rol !== "vendedor" && <TableCell className="text-sm whitespace-nowrap">{c.vendedor}</TableCell>}
                      <TableCell onClick={(e) => e.stopPropagation()} className="whitespace-nowrap text-right">
                        {/* Siguiente paso a la vista: el cliente ya aceptó → convertirla en orden */}
                        {c.estado === "aceptada" && puedeEditar(c) && (
                          <Button
                            size="sm"
                            className="mr-1"
                            disabled={trabajando}
                            onClick={() => setFormulario({ tipo: "orden", desde: c, inicial: capturaDesdeCotizacion(c, "convertir") })}
                          >
                            <ShoppingCart className="w-4 h-4" /> Convertir en orden
                          </Button>
                        )}
                        {/* modal={false}: el menú abre diálogos y no debe dejar la página bloqueada */}
                        <DropdownMenu modal={false}>
                          <DropdownMenuTrigger asChild>
                            <Button size="icon" variant="ghost" aria-label={`Acciones de ${c.folio}`} disabled={trabajando}>
                              <MoreHorizontal className="w-4 h-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            {accionesDe(c).map((a, i, todas) => (
                              <div key={a.clave}>
                                {a.peligro && i > 0 && <DropdownMenuSeparator />}
                                <DropdownMenuItem
                                  onClick={a.onClick}
                                  className={a.peligro ? "text-red-600 dark:text-red-400" : undefined}
                                >
                                  <a.icono className="w-4 h-4 mr-2" />
                                  {a.texto}
                                </DropdownMenuItem>
                                {a.principal && i < todas.length - 1 && !todas[i + 1].principal && <DropdownMenuSeparator />}
                              </div>
                            ))}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {/* Detalle */}
      <Dialog open={!!detalle} onOpenChange={(o) => !o && setDetalle(null)}>
        <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
          {detalle && (
            <>
              <DialogHeader>
                <DialogTitle className="flex flex-wrap items-center gap-2">
                  Cotización {detalle.folio} <EstadoBadge c={detalle} />
                </DialogTitle>
                <DialogDescription>
                  {detalle.cliente} · {formatFecha(detalle.fecha)} · válida hasta {formatFecha(detalle.vigencia)}
                  {detalle.vendedor !== "—" && ` · ${detalle.vendedor}`}
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-4">
                {detalle.respuestaTipo && detalle.respuestaAt && (
                  <div
                    className={`text-sm rounded-lg px-3 py-2 space-y-1 ${
                      cambiosPendientes(detalle) ? "bg-primary/10" : "bg-secondary"
                    }`}
                  >
                    <p className="font-medium">
                      {TEXTO_RESPUESTA[detalle.respuestaTipo]} en línea
                      {detalle.respuestaNombre && ` · ${detalle.respuestaNombre}`}
                      <span className="font-normal text-muted-foreground"> · {tiempoRelativo(detalle.respuestaAt)}</span>
                    </p>
                    {detalle.respuestaComentario && detalle.respuestaTipo !== "rechazada" && (
                      <p className="whitespace-pre-line">“{detalle.respuestaComentario}”</p>
                    )}
                    {detalle.respuestaTipo === "cambios" && detalle.estado === "enviada" && (
                      <p className="text-xs text-muted-foreground">
                        {cambiosPendientes(detalle)
                          ? "Edita la cotización con los cambios; el cliente verá la versión nueva en el mismo enlace."
                          : "Ya editaste la cotización después de esta respuesta."}
                      </p>
                    )}
                  </div>
                )}
                {detalle.token && estaAbierta(detalle) && (
                  <p className="text-xs text-muted-foreground flex items-center gap-1.5">
                    <Eye className="w-3.5 h-3.5" />
                    {detalle.vecesVista > 0 && detalle.vistaAt
                      ? `El cliente la abrió ${detalle.vecesVista === 1 ? "1 vez" : `${detalle.vecesVista} veces`} · primera ${tiempoRelativo(detalle.vistaAt)}${
                          detalle.ultimaVistaAt && detalle.vecesVista > 1 ? ` · última ${tiempoRelativo(detalle.ultimaVistaAt)}` : ""
                        }`
                      : "El cliente aún no abre el enlace."}
                  </p>
                )}
                {detalle.estado === "rechazada" && detalle.motivoRechazo && (
                  <p className="text-sm rounded-lg bg-red-500/10 text-red-700 dark:text-red-300 px-3 py-2">
                    Motivo del rechazo: {detalle.motivoRechazo}
                  </p>
                )}
                <ul className="divide-y divide-border rounded-lg border border-border">
                  {detalle.partidas.map((p) => (
                    <li key={p.id} className="flex items-start justify-between gap-4 p-3 text-sm">
                      <div>
                        <p className="font-medium">
                          {p.cantidad} × {p.nombre}
                        </p>
                        {detallePartida(p.captura) && <p className="text-muted-foreground">{detallePartida(p.captura)}</p>}
                        {p.captura.requiereBordado && (
                          <p className="text-muted-foreground">Bordado: {p.captura.bordadoUbicacion}</p>
                        )}
                      </div>
                      <div className="text-right whitespace-nowrap">
                        <p className="font-medium">{formatMonto(p.cantidad * p.precioUnitario)}</p>
                        <p className="text-xs text-muted-foreground">{formatMonto(p.precioUnitario)} c/u</p>
                      </div>
                    </li>
                  ))}
                </ul>
                <DesgloseImportes
                  importes={{ subtotal: detalle.subtotal, descuento: detalle.descuento, iva: detalle.iva, total: detalle.total }}
                />
                {detalle.notas && (
                  <p className="text-sm whitespace-pre-line rounded-lg bg-secondary p-3">{detalle.notas}</p>
                )}
              </div>

              <DialogFooter className="flex-wrap gap-2 sm:justify-start">
                {accionesDe(detalle).map((a) => (
                  <Button
                    key={a.clave}
                    size="sm"
                    disabled={trabajando}
                    variant={a.principal ? "default" : a.peligro ? "ghost" : "outline"}
                    className={a.peligro ? "text-red-600 dark:text-red-400" : undefined}
                    onClick={() => {
                      // El PDF se imprime sin salir del detalle; lo demás abre otra ventana.
                      if (a.clave !== "pdf" && a.clave !== "enlace") setDetalle(null);
                      a.onClick();
                    }}
                  >
                    <a.icono className="w-4 h-4" />
                    {a.texto}
                  </Button>
                ))}
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Alta / edición / duplicado de cotización */}
      <NuevaOrdenMultiProducto
        isOpen={formulario?.tipo === "cotizacion"}
        modo="cotizacion"
        inicial={formulario?.tipo === "cotizacion" ? formulario.inicial : null}
        titulo={formulario?.tipo === "cotizacion" ? formulario.titulo : undefined}
        onClose={() => setFormulario(null)}
        onSubmit={guardarDesdeFormulario}
      />

      {/* Conversión en orden: el formulario de orden ya lleno con la cotización */}
      <NuevaOrdenMultiProducto
        isOpen={formulario?.tipo === "orden"}
        inicial={formulario?.tipo === "orden" ? formulario.inicial : null}
        titulo={formulario?.tipo === "orden" ? `Nueva orden desde ${formulario.desde.folio}` : undefined}
        onClose={() => setFormulario(null)}
        onSubmit={convertirEnOrden}
      />

      {contacto && (
        <ContactarClienteDialog
          open={!!contacto}
          onClose={() => setContacto(null)}
          cliente={contacto.cliente}
          telefono={contacto.clienteTelefono}
          email={contacto.clienteEmail}
          plantillas={plantillasCotizacion(contacto)}
          folio={`Cotización ${contacto.folio}`}
          onGuardarPdf={() => imprimirCotizacion(contacto)}
          textoPdf="Guardar cotización en PDF"
          onEnviado={(tipo) => {
            // Al mandar una cotización en borrador, queda como enviada.
            if (tipo === "envio" && contacto.estado === "borrador" && puedeEditar(contacto)) {
              void cambiarEstadoCotizacion(contacto.id, "enviada").then(cargar).catch(() => {});
            }
          }}
        />
      )}

      {/* Rechazo con motivo */}
      <Dialog open={!!rechazo} onOpenChange={(o) => !o && !trabajando && setRechazo(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Cliente rechazó {rechazo?.c.folio}</DialogTitle>
            <DialogDescription>El motivo ayuda a mejorar las siguientes cotizaciones.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="cot-motivo">Motivo (opcional)</Label>
            <textarea
              id="cot-motivo"
              rows={3}
              maxLength={500}
              placeholder="Ej. Precio, tiempo de entrega, eligió a otro proveedor…"
              value={rechazo?.motivo ?? ""}
              onChange={(e) => rechazo && setRechazo({ ...rechazo, motivo: e.target.value })}
              className="w-full rounded-md border border-input bg-input-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRechazo(null)} disabled={trabajando}>
              Cancelar
            </Button>
            <Button
              disabled={trabajando}
              onClick={async () => {
                if (!rechazo) return;
                if (await cambiarEstado(rechazo.c, "rechazada", "marcada como rechazada", rechazo.motivo)) setRechazo(null);
              }}
            >
              Marcar como rechazada
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirmar eliminación */}
      <Dialog open={!!borrar} onOpenChange={(o) => !o && !trabajando && setBorrar(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>¿Eliminar la cotización {borrar?.folio}?</DialogTitle>
            <DialogDescription>
              Se borra junto con sus productos y no se puede deshacer. Si el cliente solo la rechazó, mejor márcala
              como rechazada para conservar el historial.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setBorrar(null)} disabled={trabajando}>
              Cancelar
            </Button>
            <Button
              variant="destructive"
              disabled={trabajando}
              onClick={async () => {
                if (!borrar) return;
                const c = borrar;
                if (await ejecutar(() => eliminarCotizacion(c.id), `Cotización ${c.folio} eliminada`)) {
                  setBorrar(null);
                  setDetalle(null);
                }
              }}
            >
              Eliminar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
