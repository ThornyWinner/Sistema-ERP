/**
 * DashboardVendedor.tsx — Panel personal de ventas (rol vendedor), pensado como
 * "qué hago hoy":
 *
 *  1. Accesos rápidos: nueva orden, cotización, prospecto y venta rápida.
 *  2. Cuatro indicadores que llevan a su pantalla (pedidos en proceso, entregas de
 *     los próximos 5 días, por cobrar y lo vendido).
 *  3. Mis pendientes (PendientesCard) junto a las próximas entregas.
 *  4. Avance de la meta del mes y comisión (MetaMensualCard).
 *  5. A quién cobrarle y la satisfacción de sus clientes (90 días).
 *  6. Sus órdenes recientes.
 *
 * Solo resume las órdenes del vendedor que inició sesión.
 */
import { useCallback, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import {
  AlertTriangle,
  CalendarClock,
  ChevronRight,
  Clock,
  DollarSign,
  FileText,
  Plus,
  UserPlus,
  Wallet,
  Zap,
} from "lucide-react";
import StatCard from "../StatCard";
import { Card, CardContent, CardHeader, CardTitle } from "../Card";
import { useErpData } from "../../context/ErpDataContext";
import { useAuth } from "../../context/AuthContext";
import type { Orden } from "../../data/modelo";
import { claseDiasRestantes, diasRestantes, formatFecha, parseFecha, textoDiasRestantes } from "../../lib/fechas";
import { formatMonto, saldoPendiente } from "../../lib/pagos";
import { TablaOrdenesRecientes } from "./secciones";
import MetaMensualCard from "./MetaMensualCard";
import PendientesCard from "./PendientesCard";
import CalificacionesCard from "../encuestas/CalificacionesCard";
import { encuestasDeVendedor } from "../../lib/encuestas";

/** Lo que falta por cobrar de una orden: total − pagos registrados. */
const saldoDe = (o: Orden) => saldoPendiente(o);

/** Días hacia adelante que cuentan como entrega urgente. */
const DIAS_URGENTE = 5;

/** Botón de acceso rápido. */
function Acceso({ to, icono, children, principal = false }: { to: string; icono: ReactNode; children: ReactNode; principal?: boolean }) {
  return (
    <Link
      to={to}
      className={`inline-flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
        principal
          ? "bg-primary text-primary-foreground hover:bg-primary/90"
          : "border border-border bg-card text-foreground hover:bg-secondary"
      }`}
    >
      {icono}
      {children}
    </Link>
  );
}

/** Renglón clicable de una orden en las listas laterales. */
function RenglonOrden({ orden, derecha }: { orden: Orden; derecha: ReactNode }) {
  const navigate = useNavigate();
  return (
    <li>
      <button
        type="button"
        onClick={() => navigate(`/ordenes/${orden.id}`)}
        className="w-full text-left flex items-center justify-between gap-3 rounded-lg px-3 py-2.5 hover:bg-secondary transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <div className="min-w-0">
          <p className="text-sm font-medium">{orden.numero}</p>
          <p className="text-xs text-muted-foreground truncate">{orden.cliente}</p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <div className="text-right">{derecha}</div>
          <ChevronRight className="w-4 h-4 text-muted-foreground" aria-hidden />
        </div>
      </button>
    </li>
  );
}

export default function DashboardVendedor() {
  const { ordenes } = useErpData();
  const { user } = useAuth();
  const cargarCalificaciones = useCallback(() => (user?.id ? encuestasDeVendedor(user.id, 90) : Promise.resolve([])), [user?.id]);

  const misOrdenes = ordenes.filter((o) => o.vendedorId === user?.id);
  const activas = misOrdenes.filter((o) => o.estado !== "completed");
  const totalVendido = misOrdenes.reduce((acc, o) => acc + (o.total || 0), 0);

  // Órdenes con saldo pendiente, de la entrega más próxima a la más lejana.
  const conSaldo = misOrdenes
    .filter((o) => o.estadoPago !== "cancelado" && saldoDe(o) > 0)
    .sort((a, b) => (parseFecha(a.fechaEntrega)?.getTime() ?? Infinity) - (parseFecha(b.fechaEntrega)?.getTime() ?? Infinity));
  const porCobrar = conSaldo.reduce((acc, o) => acc + saldoDe(o), 0);

  // Órdenes sin terminar con fecha de entrega, de la más próxima a la más lejana.
  const proximasEntregas = activas
    .filter((o) => parseFecha(o.fechaEntrega))
    .sort((a, b) => parseFecha(a.fechaEntrega)!.getTime() - parseFecha(b.fechaEntrega)!.getTime());
  const urgentes = proximasEntregas.filter((o) => (diasRestantes(o.fechaEntrega) ?? Infinity) <= DIAS_URGENTE);
  const vencidas = urgentes.filter((o) => (diasRestantes(o.fechaEntrega) ?? 0) < 0).length;
  const enTaller = activas.filter((o) => o.estado === "in-progress").length;

  return (
    <>
      {/* Accesos rápidos: lo que un vendedor hace más seguido, a un clic */}
      <nav aria-label="Accesos rápidos" className="flex flex-wrap gap-2">
        <Acceso to="/ordenes?nueva=orden" icono={<Plus className="w-4 h-4" aria-hidden />} principal>
          Nueva orden
        </Acceso>
        <Acceso to="/cotizaciones?nueva=1" icono={<FileText className="w-4 h-4" aria-hidden />}>
          Nueva cotización
        </Acceso>
        <Acceso to="/prospectos?nuevo=1" icono={<UserPlus className="w-4 h-4" aria-hidden />}>
          Nuevo prospecto
        </Acceso>
        <Acceso to="/ordenes?nueva=rapida" icono={<Zap className="w-4 h-4 text-orange-500" aria-hidden />}>
          Venta rápida
        </Acceso>
      </nav>

      {/* Indicadores: cada uno lleva a la pantalla donde se atiende */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
        <StatCard
          title="Pedidos en proceso"
          value={activas.length}
          icon={Clock}
          color="warning"
          footer={activas.length ? `${enTaller} ya en taller · ver órdenes` : "No tienes pedidos abiertos"}
          to="/ordenes"
        />
        <StatCard
          title="Entregas urgentes"
          value={urgentes.length}
          icon={CalendarClock}
          color="danger"
          resaltar
          footer={vencidas > 0 ? `${vencidas} ya vencida${vencidas === 1 ? "" : "s"} · ver avance` : `Próximos ${DIAS_URGENTE} días · ver avance`}
          to="/avance"
        />
        <StatCard
          title="Por cobrar"
          value={formatMonto(porCobrar)}
          icon={Wallet}
          color="primary"
          footer={conSaldo.length ? `${conSaldo.length} ${conSaldo.length === 1 ? "orden" : "órdenes"} con saldo · ver cobranza` : "Todo cobrado"}
          to="/cobranza"
        />
        <StatCard
          title="Vendido en total"
          value={formatMonto(totalVendido)}
          icon={DollarSign}
          color="success"
          footer={`${misOrdenes.length} ${misOrdenes.length === 1 ? "orden" : "órdenes"} registradas`}
        />
      </div>

      {/* Qué hacer hoy: pendientes (lo más importante) y las entregas que se acercan */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        <div className="lg:col-span-2">
          <PendientesCard />
        </div>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2">
              <CalendarClock className="w-5 h-5 text-primary" aria-hidden />
              Próximas entregas
            </CardTitle>
            <Link to="/avance" className="text-sm text-primary hover:underline font-medium whitespace-nowrap">
              Ver avance →
            </Link>
          </CardHeader>
          <CardContent className="p-3">
            {proximasEntregas.length === 0 ? (
              <p className="px-3 py-2 text-sm text-muted-foreground">No tienes entregas pendientes.</p>
            ) : (
              <ul>
                {proximasEntregas.slice(0, 5).map((orden) => {
                  const dias = diasRestantes(orden.fechaEntrega);
                  return (
                    <RenglonOrden
                      key={orden.id}
                      orden={orden}
                      derecha={
                        <>
                          <p className="text-sm">{formatFecha(orden.fechaEntrega)}</p>
                          <p className={`text-xs ${claseDiasRestantes(dias)}`}>{textoDiasRestantes(dias)}</p>
                        </>
                      }
                    />
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <MetaMensualCard vendedorId={user?.id} />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        {/* Órdenes con saldo: a quién hay que cobrarle y cuánto */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2">
              <Wallet className="w-5 h-5 text-primary" aria-hidden />
              A quién cobrarle
              {porCobrar > 0 && <span className="text-sm font-normal text-muted-foreground">{formatMonto(porCobrar)}</span>}
            </CardTitle>
            <Link to="/cobranza" className="text-sm text-primary hover:underline font-medium whitespace-nowrap">
              Ver cobranza →
            </Link>
          </CardHeader>
          <CardContent className="p-3">
            {conSaldo.length === 0 ? (
              <p className="px-3 py-2 text-sm text-muted-foreground">Todas tus órdenes están liquidadas.</p>
            ) : (
              <ul>
                {conSaldo.slice(0, 6).map((orden) => {
                  const sinPagos = orden.pagos.length === 0;
                  return (
                    <RenglonOrden
                      key={orden.id}
                      orden={orden}
                      derecha={
                        <>
                          <p className="text-sm font-semibold tabular-nums text-status-in-progress-text">{formatMonto(saldoDe(orden))}</p>
                          <p className="text-xs text-muted-foreground flex items-center justify-end gap-1">
                            {sinPagos && <AlertTriangle className="w-3 h-3 text-status-pending" aria-hidden />}
                            {sinPagos ? "Sin anticipo" : `de ${formatMonto(orden.total || 0)}`}
                          </p>
                        </>
                      }
                    />
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>

        <CalificacionesCard
          titulo="Satisfacción de tus clientes (90 días)"
          cargar={cargarCalificaciones}
          mostrarCliente
          vacio="Aún no hay calificaciones. Al entregar una orden, mándale al cliente la encuesta desde «Contactar cliente»."
        />
      </div>

      <TablaOrdenesRecientes ordenes={misOrdenes} titulo="Mis órdenes recientes" />
    </>
  );
}
