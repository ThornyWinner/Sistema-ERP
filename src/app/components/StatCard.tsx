/**
 * StatCard.tsx — Tarjeta de indicador (KPI) para el Dashboard y reportes.
 *
 * Muestra un título, un valor destacado, un icono de color y, opcionalmente, una
 * tendencia porcentual (↑ verde / ↓ roja) y un pie de tarjeta con contenido libre.
 *
 * Si recibe `to` (enlace) u `onClick` (p. ej. para filtrar la lista de abajo) se vuelve
 * un botón/enlace con foco visible y `activo` la marca como el filtro elegido. Las
 * tarjetas que no hacen nada no cambian al pasar el mouse, para no parecer clicables.
 *
 * En pantallas bajas (variante `bajo`, laptops de 1366x768) se compacta: menos relleno,
 * valor e icono más chicos y el pie en máximo dos renglones, para que la tabla de abajo se vea.
 */
import { LucideIcon } from "lucide-react";
import { ReactNode } from "react";
import { Link } from "react-router";

interface StatCardProps {
  title: string;
  /** Valor principal (número o texto ya formateado, p. ej. "$12,500"). */
  value: string | number;
  /** Componente de icono de lucide-react (se pasa el componente, no un elemento). */
  icon: LucideIcon;
  /** Variación porcentual respecto a un periodo anterior. */
  trend?: {
    value: number;
    isPositive: boolean;
  };
  /** Esquema de color del icono. */
  color?: "primary" | "warning" | "danger" | "success";
  /** Contenido adicional bajo el valor (texto, enlaces...). */
  footer?: ReactNode;
  /** Lleva a otra pantalla al hacer clic. */
  to?: string;
  /** Acción al hacer clic (p. ej. filtrar la tabla de la página). */
  onClick?: () => void;
  /** Marca la tarjeta como el filtro activo (solo con onClick). */
  activo?: boolean;
  /** Pinta el valor del color del esquema cuando es distinto de cero (alertas). */
  resaltar?: boolean;
}

// Clases de fondo y color del icono para cada esquema.
const colorConfig = {
  primary: "bg-primary/10 text-primary",
  warning: "bg-status-in-progress-bg text-status-in-progress",
  danger: "bg-status-pending-bg text-status-pending",
  success: "bg-status-completed-bg text-status-completed"
};

const colorValor = {
  primary: "text-primary",
  warning: "text-status-in-progress",
  danger: "text-status-pending",
  success: "text-status-completed",
};

export default function StatCard({
  title,
  value,
  // Se renombra a mayúscula para poder usarlo como componente JSX: <Icon />.
  icon: Icon,
  trend,
  color = "primary",
  footer,
  to,
  onClick,
  activo = false,
  resaltar = false,
}: StatCardProps) {
  const interactiva = !!(to || onClick);
  const cero = value === 0 || value === "0" || value === "$0";
  const clase = `flex flex-col justify-start w-full h-full text-left bg-card rounded-lg border p-5 bajo:px-4 bajo:py-2.5 transition-[box-shadow,border-color] ${
    activo ? "border-primary ring-2 ring-primary/30" : "border-border"
  } ${
    interactiva
      ? "cursor-pointer hover:shadow-md hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      : ""
  }`;

  const contenido = (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0 flex-1">
        <p className="text-sm text-muted-foreground bajo:truncate">{title}</p>
        <p
          className={`mt-1 bajo:mt-0 text-2xl bajo:text-xl font-semibold tabular-nums ${
            resaltar && !cero ? colorValor[color] : cero ? "text-muted-foreground" : "text-foreground"
          }`}
        >
          {value}
        </p>
        {/* Tendencia opcional: flecha y porcentaje en valor absoluto */}
        {trend && (
          <p
            className={`text-sm font-medium ${
              trend.isPositive ? "text-status-completed" : "text-status-pending"
            }`}
          >
            {trend.isPositive ? "↑" : "↓"} {Math.abs(trend.value)}%
          </p>
        )}
        {footer && <div className="mt-1 bajo:mt-0 text-xs text-muted-foreground bajo:line-clamp-2">{footer}</div>}
      </div>
      {/* Icono a la derecha con el color elegido */}
      <div className={`shrink-0 p-2 bajo:p-1.5 rounded-lg ${colorConfig[color]}`} aria-hidden>
        <Icon className="w-5 h-5 bajo:w-4 bajo:h-4" />
      </div>
    </div>
  );

  if (to) {
    return (
      <Link to={to} className={clase}>
        {contenido}
      </Link>
    );
  }
  if (onClick) {
    return (
      <button type="button" onClick={onClick} aria-pressed={activo} className={clase}>
        {contenido}
      </button>
    );
  }
  return <div className={clase}>{contenido}</div>;
}
