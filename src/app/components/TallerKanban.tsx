/**
 * TallerKanban.tsx — Tablero Kanban reutilizable para las páginas de cada taller.
 *
 * Reparte los trabajos en tres columnas: Pendiente → En Proceso → Terminado.
 * Cada tarjeta muestra folio, cliente, producto, cantidad y fecha de entrega, más un
 * bloque opcional de detalles específicos del taller (p. ej. colores de hilo en Bordado).
 *
 * Si se pasa `onChangeEstado`, las tarjetas incluyen botones para avanzar el trabajo:
 * "Iniciar" (pendiente → en proceso) y "Completar" (en proceso → terminado).
 *
 * Con `avance` (talleres que reportan en la tableta) cada tarjeta muestra las piezas
 * hechas y quién las hizo; "Completar" pide confirmación si todavía faltan piezas.
 */
import { ReactNode } from "react";
import { confirmar } from "./Confirmar";
import StatusBadge from "./StatusBadge";
import { Card, CardContent } from "./Card";
import { Clock, User, Package } from "lucide-react";
import { formatFecha } from "../lib/fechas";

/** Trabajo que se muestra en el tablero (normalmente un producto de una orden). */
interface OrdenTaller {
  /** Identificador único de la tarjeta (se devuelve en onChangeEstado). */
  id: string;
  /** Folio de la orden. */
  numero: string;
  cliente: string;
  producto: string;
  cantidad: number;
  fechaEntrega: string;
  /** Estado en este taller; determina la columna en la que aparece. */
  estado: "pending" | "in-progress" | "completed";
  /** Contenido adicional propio del taller. */
  detalles?: ReactNode;
  /** Pendiente, pero bloqueado esperando algo externo (va en la columna de espera). */
  espera?: boolean;
  /** Piezas reportadas en la tableta y quién las hizo. */
  avance?: AvanceTarjeta;
}

export interface AvanceTarjeta {
  hechas: number;
  total: number;
  personas?: { nombre: string; piezas: number }[];
}

/** Barra "18 / 30 piezas" y el reparto por persona ("Doña Mary 11 · Doña Lupe 7"). */
function BloqueAvance({ avance }: { avance: AvanceTarjeta }) {
  const pct = avance.total > 0 ? Math.min(100, Math.round((avance.hechas * 100) / avance.total)) : 0;
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs">
        <span className="text-muted-foreground">Avance</span>
        <span className="font-medium tabular-nums text-foreground">
          {avance.hechas} / {avance.total} piezas
        </span>
      </div>
      <div
        className="w-full h-2 bg-secondary rounded-full overflow-hidden"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={avance.total}
        aria-valuenow={avance.hechas}
      >
        <div className={`h-full ${pct >= 100 ? "bg-status-completed" : "bg-primary"}`} style={{ width: `${pct}%` }} />
      </div>
      {avance.personas && avance.personas.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {avance.personas.map((p) => `${p.nombre} ${p.piezas}`).join(" · ")}
        </p>
      )}
    </div>
  );
}

interface TallerKanbanProps {
  titulo: string;
  descripcion: string;
  ordenes: OrdenTaller[];
  /** Callback al pulsar Iniciar/Completar. Si se omite, el tablero es de solo lectura. */
  onChangeEstado?: (ordenId: string, nuevoEstado: "pending" | "in-progress" | "completed") => void;
  /** Contenido opcional bajo el título (avisos, accesos rápidos). */
  encabezado?: ReactNode;
  /** Título de la columna de espera (solo se muestra si hay trabajos con `espera`). */
  tituloEspera?: string;
}

export default function TallerKanban({
  titulo,
  descripcion,
  ordenes,
  onChangeEstado,
  encabezado,
  tituloEspera = "En espera",
}: TallerKanbanProps) {
  // Agrupa los trabajos por estado para llenar cada columna.
  // Completar con piezas faltantes según la tableta: se confirma antes (corrección del admin).
  const completar = async (orden: OrdenTaller) => {
    if (!onChangeEstado) return;
    const a = orden.avance;
    if (a && a.hechas < a.total) {
      const ok = await confirmar({
        titulo: "¿Completar con piezas faltantes?",
        mensaje: `En la tableta van ${a.hechas} de ${a.total} piezas de ${orden.numero}. Si lo completas, el trabajo pasa al siguiente taller aunque falten ${a.total - a.hechas}.`,
        confirmar: "Completar de todos modos",
        peligro: true,
      });
      if (!ok) return;
    }
    onChangeEstado(orden.id, "completed");
  };

  const enEspera = ordenes.filter((o) => o.estado === "pending" && o.espera);
  const ordenesPorEstado = {
    pending: ordenes.filter((o) => o.estado === "pending" && !o.espera),
    "in-progress": ordenes.filter((o) => o.estado === "in-progress"),
    completed: ordenes.filter((o) => o.estado === "completed"),
  };

  return (
    <div className="p-6 space-y-6">
      <div>
        <h1>{titulo}</h1>
        <p className="text-muted-foreground mt-1">{descripcion}</p>
      </div>
      {encabezado}

      {/* Tres columnas en escritorio, una sola en móvil */}
      <div className={`grid grid-cols-1 gap-6 ${enEspera.length ? "md:grid-cols-2 xl:grid-cols-4" : "md:grid-cols-3"}`}>
        {/* ===== Columna: En espera (p. ej. archivos del cliente) ===== */}
        {enEspera.length > 0 && (
          <div className="bg-secondary/40 rounded-lg border-2 border-dashed border-border">
            <div className="p-4 border-b border-border">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-semibold text-muted-foreground">{tituloEspera}</h3>
                <span className="px-2 py-1 bg-secondary text-muted-foreground rounded-full text-sm font-medium">{enEspera.length}</span>
              </div>
            </div>
            <div className="p-4 space-y-3 min-h-[400px]">
              {enEspera.map((orden) => (
                <Card key={orden.id} className="hover:shadow-md transition-shadow">
                  <CardContent className="p-4 space-y-3">
                    <div>
                      <p className="font-semibold text-foreground">{orden.numero}</p>
                      <p className="text-sm text-muted-foreground flex items-center gap-1 mt-1">
                        <User className="w-3 h-3" />
                        {orden.cliente}
                      </p>
                    </div>
                    <div className="space-y-1">
                      <p className="text-sm text-muted-foreground">Cantidad: {orden.cantidad} uds</p>
                      <p className="text-sm text-muted-foreground flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        Entrega: {formatFecha(orden.fechaEntrega)}
                      </p>
                    </div>
                    {orden.avance && <BloqueAvance avance={orden.avance} />}
                    {orden.detalles && <div className="pt-2 border-t border-border">{orden.detalles}</div>}
                  </CardContent>
                </Card>
              ))}
            </div>
          </div>
        )}

        {/* ===== Columna: Pendiente ===== */}
        <div className="bg-status-pending-bg/30 rounded-lg border-2 border-status-pending-bg">
          <div className="p-4 border-b border-status-pending-bg">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-status-pending-text">Pendiente</h3>
              <span className="px-2 py-1 bg-status-pending-bg text-status-pending-text rounded-full text-sm font-medium">
                {ordenesPorEstado.pending.length}
              </span>
            </div>
          </div>
          <div className="p-4 space-y-3 min-h-[400px]">
            {ordenesPorEstado.pending.map((orden) => (
              <Card key={orden.id} className="hover:shadow-md transition-shadow">
                <CardContent className="p-4 space-y-3">
                  <div className="flex items-start justify-between">
                    <div>
                      <p className="font-semibold text-foreground">{orden.numero}</p>
                      <p className="text-sm text-muted-foreground flex items-center gap-1 mt-1">
                        <User className="w-3 h-3" />
                        {orden.cliente}
                      </p>
                    </div>
                    <StatusBadge status="pending" size="sm" />
                  </div>
                  <div className="space-y-1">
                    <p className="text-sm text-foreground flex items-center gap-1">
                      <Package className="w-3 h-3 text-muted-foreground" />
                      {orden.producto}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      Cantidad: {orden.cantidad} uds
                    </p>
                    <p className="text-sm text-muted-foreground flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      Entrega: {formatFecha(orden.fechaEntrega)}
                    </p>
                  </div>
                  {orden.avance && <BloqueAvance avance={orden.avance} />}
                    {orden.detalles && <div className="pt-2 border-t border-border">{orden.detalles}</div>}
                  {/* Pasa el trabajo a "En Proceso" */}
                  {onChangeEstado && (
                    <button
                      onClick={() => onChangeEstado(orden.id, "in-progress")}
                      className="w-full mt-2 px-3 py-2 bg-primary text-primary-foreground rounded-lg hover:bg-primary/90 transition-colors text-sm"
                    >
                      Iniciar
                    </button>
                  )}
                </CardContent>
              </Card>
            ))}
            {ordenesPorEstado.pending.length === 0 && (
              <p className="text-center text-muted-foreground text-sm py-8">
                No hay órdenes pendientes
              </p>
            )}
          </div>
        </div>

        {/* ===== Columna: En Proceso ===== */}
        <div className="bg-status-in-progress-bg/30 rounded-lg border-2 border-status-in-progress-bg">
          <div className="p-4 border-b border-status-in-progress-bg">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-status-in-progress-text">En Proceso</h3>
              <span className="px-2 py-1 bg-status-in-progress-bg text-status-in-progress-text rounded-full text-sm font-medium">
                {ordenesPorEstado["in-progress"].length}
              </span>
            </div>
          </div>
          <div className="p-4 space-y-3 min-h-[400px]">
            {ordenesPorEstado["in-progress"].map((orden) => (
              <Card key={orden.id} className="hover:shadow-md transition-shadow">
                <CardContent className="p-4 space-y-3">
                  <div className="flex items-start justify-between">
                    <div>
                      <p className="font-semibold text-foreground">{orden.numero}</p>
                      <p className="text-sm text-muted-foreground flex items-center gap-1 mt-1">
                        <User className="w-3 h-3" />
                        {orden.cliente}
                      </p>
                    </div>
                    <StatusBadge status="in-progress" size="sm" />
                  </div>
                  <div className="space-y-1">
                    <p className="text-sm text-foreground flex items-center gap-1">
                      <Package className="w-3 h-3 text-muted-foreground" />
                      {orden.producto}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      Cantidad: {orden.cantidad} uds
                    </p>
                    <p className="text-sm text-muted-foreground flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      Entrega: {formatFecha(orden.fechaEntrega)}
                    </p>
                  </div>
                  {orden.avance && <BloqueAvance avance={orden.avance} />}
                    {orden.detalles && <div className="pt-2 border-t border-border">{orden.detalles}</div>}
                  {/* Marca el trabajo como terminado en este taller */}
                  {onChangeEstado && (
                    <button
                      onClick={() => void completar(orden)}
                      className="w-full mt-2 px-3 py-2 bg-status-completed text-primary-foreground dark:bg-emerald-600 dark:hover:bg-emerald-700 rounded-lg hover:bg-status-completed/90 transition-colors text-sm"
                    >
                      Completar
                    </button>
                  )}
                </CardContent>
              </Card>
            ))}
            {ordenesPorEstado["in-progress"].length === 0 && (
              <p className="text-center text-muted-foreground text-sm py-8">
                No hay órdenes en proceso
              </p>
            )}
          </div>
        </div>

        {/* ===== Columna: Terminado (con scroll propio porque se acumulan) ===== */}
        <div className="bg-status-completed-bg/30 rounded-lg border-2 border-status-completed-bg">
          <div className="p-4 border-b border-status-completed-bg">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-status-completed-text">Terminado</h3>
              <span className="px-2 py-1 bg-status-completed-bg text-status-completed-text rounded-full text-sm font-medium">
                {ordenesPorEstado.completed.length}
              </span>
            </div>
          </div>
          <div className="p-4 space-y-3 min-h-[400px] max-h-[600px] overflow-y-auto">
            {ordenesPorEstado.completed.map((orden) => (
              <Card key={orden.id} className="hover:shadow-md transition-shadow">
                <CardContent className="p-4 space-y-3">
                  <div className="flex items-start justify-between">
                    <div>
                      <p className="font-semibold text-foreground">{orden.numero}</p>
                      <p className="text-sm text-muted-foreground flex items-center gap-1 mt-1">
                        <User className="w-3 h-3" />
                        {orden.cliente}
                      </p>
                    </div>
                    <StatusBadge status="completed" size="sm" />
                  </div>
                  <div className="space-y-1">
                    <p className="text-sm text-foreground flex items-center gap-1">
                      <Package className="w-3 h-3 text-muted-foreground" />
                      {orden.producto}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      Cantidad: {orden.cantidad} uds
                    </p>
                  </div>
                  {orden.avance && <BloqueAvance avance={orden.avance} />}
                    {orden.detalles && <div className="pt-2 border-t border-border">{orden.detalles}</div>}
                </CardContent>
              </Card>
            ))}
            {ordenesPorEstado.completed.length === 0 && (
              <p className="text-center text-muted-foreground text-sm py-8">
                No hay órdenes terminadas
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
