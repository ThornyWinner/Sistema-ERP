/**
 * PendientesCard.tsx — Resumen de "Mis pendientes" en el Dashboard (vendedor y admins):
 * los 5 más urgentes con su botón de acción y el enlace a la bandeja completa
 * (/pendientes). También exporta el renglón que usa esa página.
 */
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import { CheckCircle2, ChevronRight, ListTodo, Loader2 } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "../Card";
import { Button } from "../ui/button";
import { cargarPendientes, iconoPendiente, type Pendiente, type Prioridad } from "../../lib/pendientes";
import { formatMonto } from "../../lib/pagos";

export const CLASE_PRIORIDAD: Record<Prioridad, { punto: string; icono: string }> = {
  1: { punto: "bg-red-500", icono: "bg-red-500/10 text-red-700 dark:text-red-300" },
  2: { punto: "bg-amber-500", icono: "bg-status-pending-bg text-status-pending-text" },
  3: { punto: "bg-muted-foreground/40", icono: "bg-secondary text-muted-foreground" },
};

/** Un renglón de pendiente con su botón de acción. */
export function RenglonPendiente({ p, compacto = false }: { p: Pendiente; compacto?: boolean }) {
  const navigate = useNavigate();
  const Icono = iconoPendiente(p.tipo);
  return (
    <li className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
      <span className={`shrink-0 rounded-lg p-2 ${CLASE_PRIORIDAD[p.prioridad].icono}`}>
        <Icono className="w-4 h-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium truncate" title={p.titulo}>
          {p.titulo}
        </p>
        <p className={`text-xs text-muted-foreground ${compacto ? "truncate" : ""}`} title={p.detalle}>
          {p.detalle}
          {p.monto !== null && p.monto > 0 && <span className="font-medium text-foreground"> · {formatMonto(p.monto)}</span>}
        </p>
      </div>
      <Button
        size={compacto ? "icon" : "sm"}
        variant={p.prioridad === 1 ? "default" : "outline"}
        className="shrink-0"
        onClick={() => navigate(p.enlace)}
        aria-label={compacto ? `${p.accion}: ${p.titulo}` : undefined}
        title={compacto ? p.accion : undefined}
      >
        {compacto ? <ChevronRight className="w-4 h-4" /> : p.accion}
      </Button>
    </li>
  );
}

export default function PendientesCard() {
  const [pendientes, setPendientes] = useState<Pendiente[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let vivo = true;
    cargarPendientes()
      .then((p) => vivo && setPendientes(p))
      .catch(() => vivo && setError(true));
    return () => {
      vivo = false;
    };
  }, []);

  // Sin la función en la BD (script sin aplicar) no estorba en el Dashboard.
  if (error) return null;

  const urgentes = pendientes?.filter((p) => p.prioridad === 1).length ?? 0;

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle className="flex items-center gap-2">
          <ListTodo className="w-5 h-5 text-primary" />
          Mis pendientes
          {pendientes && pendientes.length > 0 && (
            <span className="text-sm font-normal text-muted-foreground">
              {pendientes.length}
              {urgentes > 0 && <span className="text-red-600 dark:text-red-400"> · {urgentes} urgente(s)</span>}
            </span>
          )}
        </CardTitle>
        <Link to="/pendientes" className="text-sm text-primary hover:underline font-medium">
          Ver todos →
        </Link>
      </CardHeader>
      <CardContent>
        {!pendientes ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="w-4 h-4 animate-spin" /> Revisando…
          </p>
        ) : pendientes.length === 0 ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <CheckCircle2 className="w-4 h-4 text-status-completed" /> Todo al día: no tienes pendientes.
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {pendientes.slice(0, 5).map((p, i) => (
              <RenglonPendiente key={`${p.tipo}-${p.enlace}-${i}`} p={p} compacto />
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
