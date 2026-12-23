/**
 * Header.tsx — Barra superior de la aplicación (parte de RootLayout).
 *
 * Contiene:
 *  - El buscador global (BuscadorGlobal): órdenes, productos, materiales y proveedores.
 *  - La campana de notificaciones entre usuarios (CampanaNotificaciones).
 *  - El menú de usuario: nombre, rol, email y opción de cerrar sesión.
 */
import { User, LogOut, ChevronDown, Menu, KeyRound } from "lucide-react";
import { useState } from "react";
import MiPinDialog from "./entregas/MiPinDialog";
import BuscadorGlobal from "./BuscadorGlobal";
import CampanaNotificaciones from "./notificaciones/CampanaNotificaciones";
import ThemeToggle from "./ThemeToggle";
import { useAuth } from "../context/AuthContext";
import { roleLabels } from "../utils/permissions";
import { Badge } from "./ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";
import { useNavigate } from "react-router";

/** onAbrirMenu: en pantallas chicas el menú lateral se oculta y este botón lo abre. */
export default function Header({ onAbrirMenu }: { onAbrirMenu?: () => void } = {}) {
  const { user, logout } = useAuth();
  const [pinAbierto, setPinAbierto] = useState(false);
  const navigate = useNavigate();

  // El header solo tiene sentido con un usuario autenticado.
  if (!user) return null;

  // Cierra la sesión en Supabase y lleva al usuario a la pantalla de login.
  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  // Color de la insignia de rol: verde para admin primario, amarillo para
  // admin secundario y gris para el resto de roles.
  const getRoleBadgeColor = (rol: string) => {
    if (rol === 'admin_primario') return 'bg-[#059669] text-white';
    if (rol === 'admin_secundario') return 'bg-yellow-100 dark:bg-yellow-500/15 text-yellow-800 dark:text-yellow-300';
    return 'bg-neutral-100 dark:bg-muted text-foreground';
  };

  return (
    <header className="h-16 bg-card border-b border-border px-3 lg:px-6 flex items-center justify-between gap-2">
      {/* Botón de menú (solo en celular / tableta, donde el menú lateral va oculto) */}
      {onAbrirMenu && (
        <button
          type="button"
          onClick={onAbrirMenu}
          className="lg:hidden inline-flex items-center justify-center w-10 h-10 shrink-0 rounded-lg hover:bg-secondary"
          aria-label="Abrir menú"
        >
          <Menu className="w-5 h-5" />
        </button>
      )}
      {/* Buscador global: órdenes, productos, materiales y proveedores */}
      <div className="flex-1 min-w-0 max-w-xl">
        <BuscadorGlobal />
      </div>

      <div className="flex items-center gap-1 sm:gap-4">
        {/* Alternar modo claro / oscuro */}
        <ThemeToggle />

        {/* Campana de notificaciones entre usuarios (con contador de no leídas) */}
        <CampanaNotificaciones />

        <div className="flex items-center gap-3 sm:pl-4 sm:border-l border-border">
          {/* Menú desplegable del usuario */}
          <DropdownMenu>
            {/* Disparador: nombre, insignia de rol y avatar */}
            <DropdownMenuTrigger asChild>
              <button
                className="flex items-center gap-3 hover:bg-secondary px-1 sm:px-3 py-2 rounded-lg transition-colors"
                aria-label={`Mi cuenta: ${user.nombre}`}
              >
                <div className="text-right hidden md:block">
                  <p className="text-sm font-medium text-foreground">{user.nombre}</p>
                  <Badge variant="outline" className={`text-xs ${getRoleBadgeColor(user.rol)}`}>
                    {roleLabels[user.rol]}
                  </Badge>
                </div>
                <div className="w-10 h-10 bg-primary rounded-full flex items-center justify-center">
                  <User className="w-5 h-5 text-primary-foreground" />
                </div>
                <ChevronDown className="w-4 h-4 text-muted-foreground hidden sm:block" />
              </button>
            </DropdownMenuTrigger>
            {/* Contenido del menú, alineado al borde derecho del disparador */}
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuLabel>Mi Cuenta</DropdownMenuLabel>
              <DropdownMenuSeparator />
              <div className="px-2 py-1.5 text-sm text-muted-foreground">
                <p className="font-medium text-foreground">{user.nombre}</p>
                <p className="text-xs">{user.email}</p>
              </div>
              <DropdownMenuSeparator />
              {/* PIN para confirmar entregas y recepciones de pedidos (bitácora de entregas) */}
              <DropdownMenuItem onClick={() => setPinAbierto(true)} className="cursor-pointer">
                <KeyRound className="w-4 h-4 mr-2" />
                Mi PIN
              </DropdownMenuItem>
              <DropdownMenuItem onClick={handleLogout} className="text-red-600 dark:text-red-400 cursor-pointer">
                <LogOut className="w-4 h-4 mr-2" />
                Cerrar Sesión
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <MiPinDialog abierto={pinAbierto} onClose={() => setPinAbierto(false)} />
        </div>
      </div>
    </header>
  );
}