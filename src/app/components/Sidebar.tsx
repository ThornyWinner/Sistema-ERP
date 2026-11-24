/**
 * Sidebar.tsx — Menú lateral de navegación (parte de RootLayout).
 *
 * Construye el menú a partir de los módulos que el rol del usuario puede ver
 * (getAccessibleRoutes). Estructura:
 *  - Dashboard
 *  - Inventario ▸ (Materiales, Productos)         — sección desplegable
 *  - Órdenes de Producción
 *  - Talleres ▸ (Diseño, Sublimación, Corte, Costura, Bordado) — sección desplegable
 *  - Seguimiento Global, Proveedores, Reportes, Gestión de Usuarios, Permisos Vacacionales
 * Las secciones o enlaces sin permiso no se muestran. Los módulos de solo lectura
 * llevan una insignia "Solo lectura". El enlace de la página actual se resalta.
 */
import { Link, useLocation } from "react-router";
import {
  LayoutDashboard,
  Package,
  ShoppingBag,
  ClipboardList,
  Calculator,
  Wrench,
  BarChart3,
  Users,
  ChevronDown,
  Shirt,
  Palette,
  Scissors,
  Sparkles,
  Droplet,
  TrendingUp,
  Truck,
  CalendarDays,
  Clock,
  ScanLine,
  FileText,
  Receipt,
  Settings,
  Contact,
  Landmark,
  Building2,
  Target,
  HandCoins,
  Tags,
  Factory,
  Undo2,
  ReceiptText,
  History,
  Ruler,
  ShieldCheck,
  Library,
} from "lucide-react";
import { useState } from "react";
import { useAuth } from "../context/AuthContext";
import { getAccessibleRoutes } from "../utils/permissions";
import { Badge } from "./ui/badge";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./ui/tooltip";

export default function Sidebar() {
  const location = useLocation();
  const { user } = useAuth();
  // Secciones desplegables abiertas; ambas empiezan expandidas.
  const [expandedSections, setExpandedSections] = useState<string[]>(["Inventario", "Talleres", "Facturación"]);

  if (!user) return null;

  // Solo los módulos que el rol puede ver (canView = true).
  const accessibleRoutes = getAccessibleRoutes(user.rol);
  
  // Organizar rutas en estructura de menú
  // Cada entrada es la ruta accesible o `undefined` si el rol no tiene acceso.
  const menuStructure = {
    dashboard: accessibleRoutes.find(r => r.route === '/'),
    inventario: {
      materiales: accessibleRoutes.find(r => r.route === '/inventario/materiales'),
      productos: accessibleRoutes.find(r => r.route === '/inventario/productos'),
    },
    ordenes: accessibleRoutes.find(r => r.route === '/ordenes'),
    cotizaciones: accessibleRoutes.find(r => r.route === '/cotizaciones'),
    cobranza: accessibleRoutes.find(r => r.route === '/cobranza'),
    avance: accessibleRoutes.find(r => r.route === '/avance'),
    devoluciones: accessibleRoutes.find(r => r.route === '/devoluciones'),
    tallas: accessibleRoutes.find(r => r.route === '/tallas'),
    autorizaciones: accessibleRoutes.find(r => r.route === '/autorizaciones'),
    talleres: {
      diseno: accessibleRoutes.find(r => r.route === '/talleres/diseno'),
      logos: accessibleRoutes.find(r => r.route === '/disenos/logos'),
      estadisticasDiseno: accessibleRoutes.find(r => r.route === '/disenos/estadisticas'),
      sublimacion: accessibleRoutes.find(r => r.route === '/talleres/sublimacion'),
      corte: accessibleRoutes.find(r => r.route === '/talleres/corte'),
      costura: accessibleRoutes.find(r => r.route === '/talleres/costura'),
      bordado: accessibleRoutes.find(r => r.route === '/talleres/bordado'),
    },
    facturacion: {
      facturas: accessibleRoutes.find(r => r.route === '/facturacion/facturas'),
      solicitudes: accessibleRoutes.find(r => r.route === '/facturacion/solicitudes'),
      complementos: accessibleRoutes.find(r => r.route === '/facturacion/complementos'),
      configuracion: accessibleRoutes.find(r => r.route === '/facturacion/configuracion'),
    },
    clientes: accessibleRoutes.find(r => r.route === '/catalogos/clientes'),
    historialClientes: accessibleRoutes.find(r => r.route === '/clientes/historial'),
    precios: accessibleRoutes.find(r => r.route === '/catalogos/precios'),
    activoFijo: accessibleRoutes.find(r => r.route === '/activo-fijo'),
    seguimiento: accessibleRoutes.find(r => r.route === '/seguimiento'),
    proveedores: accessibleRoutes.find(r => r.route === '/proveedores'),
    reportes: accessibleRoutes.find(r => r.route === '/reportes'),
    comisiones: accessibleRoutes.find(r => r.route === '/comisiones'),
    usuarios: accessibleRoutes.find(r => r.route === '/usuarios'),
    vacaciones: accessibleRoutes.find(r => r.route === '/vacaciones'),
    asistencia: accessibleRoutes.find(r => r.route === '/asistencia'),
    checar: accessibleRoutes.find(r => r.route === '/checar'),
  };

  // Traduce el nombre de icono guardado en permissions.ts al componente de lucide-react.
  const iconMap: Record<string, any> = {
    LayoutDashboard,
    Package,
    ShoppingBag,
    ClipboardList,
    Calculator,
    Target,
    HandCoins,
    Tags,
    Factory,
    Undo2,
    ReceiptText,
    History,
    Ruler,
    ShieldCheck,
    Library,
    Palette,
    Droplet,
    Scissors,
    Shirt,
    Sparkles,
    TrendingUp,
    Truck,
    BarChart3,
    Users,
    CalendarDays,
    Clock,
    ScanLine,
    FileText,
    Receipt,
    Settings,
    Contact,
    Building2,
  };

  // Abre o cierra una sección desplegable (añade o quita su nombre de la lista).
  const toggleSection = (label: string) => {
    setExpandedSections((prev) =>
      prev.includes(label) ? prev.filter((s) => s !== label) : [...prev, label]
    );
  };

  // true si la ruta coincide exactamente con la página actual (para resaltarla).
  const isActive = (path: string) => location.pathname === path;

  /**
   * Dibuja un enlace de primer nivel del menú con su icono. Si el módulo es de
   * solo lectura añade una insignia y un tooltip explicativo.
   */
  const renderMenuItem = (route: any) => {
    if (!route) return null;

    const Icon = iconMap[route.icon];
    // Solo lectura = puede ver pero no crear, editar ni eliminar.
    const isReadOnly = !route.permission.canCreate && !route.permission.canEdit && !route.permission.canDelete;

    return (
      <TooltipProvider key={route.route}>
        <Tooltip>
          <TooltipTrigger asChild>
            <Link
              to={route.route}
              className={`flex items-center justify-between gap-3 px-3 py-2 rounded-lg transition-colors ${
                isActive(route.route)
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-secondary hover:text-foreground"
              }`}
            >
              <span className="flex items-center gap-3">
                {Icon && <Icon className="w-5 h-5" />}
                <span>{route.label}</span>
              </span>
              {isReadOnly && (
                <Badge variant="secondary" className="text-xs">
                  Solo lectura
                </Badge>
              )}
            </Link>
          </TooltipTrigger>
          {isReadOnly && (
            <TooltipContent>
              <p>Solo puedes visualizar, sin editar</p>
            </TooltipContent>
          )}
        </Tooltip>
      </TooltipProvider>
    );
  };

  return (
    <aside className="w-64 bg-card border-r border-border flex flex-col">
      {/* Logotipo y nombre del sistema */}
      <div className="px-6 py-4 border-b border-border">
        <h1 className="flex flex-col items-center gap-1">
          <img
            src="/logo-uis.png"
            alt="Uniformes Industriales de Saltillo"
            className="w-full max-w-[180px] h-auto dark:hidden"
          />
          {/* Versión con letras blancas para modo oscuro */}
          <img
            src="/logo-uis-dark.png"
            alt="Uniformes Industriales de Saltillo"
            className="w-full max-w-[180px] h-auto hidden dark:block"
          />
          <span className="text-xs font-medium text-muted-foreground tracking-wide">
            Sistema ERP
          </span>
        </h1>
      </div>

      <nav className="flex-1 overflow-y-auto p-4 space-y-1">
        {/* Dashboard */}
        {menuStructure.dashboard && renderMenuItem(menuStructure.dashboard)}

        {/* Inventario: se muestra si el rol puede ver al menos uno de sus submódulos */}
        {(menuStructure.inventario.materiales || menuStructure.inventario.productos) && (
          <div>
            {/* Cabecera de la sección; la flecha gira 180° cuando está abierta */}
            <button
              onClick={() => toggleSection('Inventario')}
              className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors"
            >
              <span className="flex items-center gap-3">
                <Package className="w-5 h-5" />
                <span>Inventario</span>
              </span>
              <ChevronDown
                className={`w-4 h-4 transition-transform ${
                  expandedSections.includes('Inventario') ? "rotate-180" : ""
                }`}
              />
            </button>
            {expandedSections.includes('Inventario') && (
              <div className="ml-4 mt-1 space-y-1">
                {menuStructure.inventario.materiales && (
                  <Link
                    to="/inventario/materiales"
                    className={`flex items-center gap-3 px-3 py-2 rounded-lg transition-colors ${
                      isActive('/inventario/materiales')
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:bg-secondary hover:text-foreground"
                    }`}
                  >
                    <span>Materiales</span>
                    {!menuStructure.inventario.materiales.permission.canEdit && (
                      <Badge variant="secondary" className="text-xs ml-auto">
                        Solo lectura
                      </Badge>
                    )}
                  </Link>
                )}
                {menuStructure.inventario.productos && (
                  <Link
                    to="/inventario/productos"
                    className={`flex items-center gap-3 px-3 py-2 rounded-lg transition-colors ${
                      isActive('/inventario/productos')
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:bg-secondary hover:text-foreground"
                    }`}
                  >
                    <span>Productos</span>
                    {!menuStructure.inventario.productos.permission.canEdit && (
                      <Badge variant="secondary" className="text-xs ml-auto">
                        Solo lectura
                      </Badge>
                    )}
                  </Link>
                )}
              </div>
            )}
          </div>
        )}

        {/* Órdenes */}
        {menuStructure.ordenes && renderMenuItem(menuStructure.ordenes)}

        {/* Cotizaciones */}
        {menuStructure.cotizaciones && renderMenuItem(menuStructure.cotizaciones)}

        {/* Listas de tallas que llena el cliente desde un enlace */}
        {menuStructure.tallas && renderMenuItem(menuStructure.tallas)}

        {/* Excepciones de descuento / crédito que autoriza el admin primario */}
        {menuStructure.autorizaciones && renderMenuItem(menuStructure.autorizaciones)}

        {/* Cobranza */}
        {menuStructure.cobranza && renderMenuItem(menuStructure.cobranza)}

        {/* Avance de pedidos (en qué taller va cada orden) */}
        {menuStructure.avance && renderMenuItem(menuStructure.avance)}

        {/* Devoluciones y cambios de talla */}
        {menuStructure.devoluciones && renderMenuItem(menuStructure.devoluciones)}

        {/* Talleres: se muestra si el rol puede ver al menos un taller
            (los roles de taller solo verán el suyo) */}
        {(menuStructure.talleres.diseno || menuStructure.talleres.logos || menuStructure.talleres.sublimacion || 
          menuStructure.talleres.corte || menuStructure.talleres.costura || 
          menuStructure.talleres.bordado) && (
          <div>
            <button
              onClick={() => toggleSection('Talleres')}
              className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors"
            >
              <span className="flex items-center gap-3">
                <Wrench className="w-5 h-5" />
                <span>Talleres</span>
              </span>
              <ChevronDown
                className={`w-4 h-4 transition-transform ${
                  expandedSections.includes('Talleres') ? "rotate-180" : ""
                }`}
              />
            </button>
            {expandedSections.includes('Talleres') && (
              <div className="ml-4 mt-1 space-y-1">
                {menuStructure.talleres.diseno && (
                  <Link
                    to="/talleres/diseno"
                    className={`flex items-center gap-3 px-3 py-2 rounded-lg transition-colors ${
                      isActive('/talleres/diseno')
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:bg-secondary hover:text-foreground"
                    }`}
                  >
                    <Palette className="w-4 h-4" />
                    <span>Diseño</span>
                  </Link>
                )}
                {/* Biblioteca de logos y estadísticas: complementos del área de Diseño */}
                {[
                  { ruta: menuStructure.talleres.logos, Icon: Library },
                  { ruta: menuStructure.talleres.estadisticasDiseno, Icon: BarChart3 },
                ].map(({ ruta, Icon }) =>
                  ruta ? (
                    <Link
                      key={ruta.route}
                      to={ruta.route}
                      className={`flex items-center gap-3 px-3 py-2 rounded-lg transition-colors ${
                        isActive(ruta.route)
                          ? "bg-primary text-primary-foreground"
                          : "text-muted-foreground hover:bg-secondary hover:text-foreground"
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                      <span>{ruta.label}</span>
                    </Link>
                  ) : null
                )}
                {menuStructure.talleres.sublimacion && (
                  <Link
                    to="/talleres/sublimacion"
                    className={`flex items-center gap-3 px-3 py-2 rounded-lg transition-colors ${
                      isActive('/talleres/sublimacion')
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:bg-secondary hover:text-foreground"
                    }`}
                  >
                    <Droplet className="w-4 h-4" />
                    <span>Sublimación</span>
                  </Link>
                )}
                {menuStructure.talleres.corte && (
                  <Link
                    to="/talleres/corte"
                    className={`flex items-center gap-3 px-3 py-2 rounded-lg transition-colors ${
                      isActive('/talleres/corte')
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:bg-secondary hover:text-foreground"
                    }`}
                  >
                    <Scissors className="w-4 h-4" />
                    <span>Corte</span>
                  </Link>
                )}
                {menuStructure.talleres.costura && (
                  <Link
                    to="/talleres/costura"
                    className={`flex items-center gap-3 px-3 py-2 rounded-lg transition-colors ${
                      isActive('/talleres/costura')
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:bg-secondary hover:text-foreground"
                    }`}
                  >
                    <Shirt className="w-4 h-4" />
                    <span>Costura</span>
                  </Link>
                )}
                {menuStructure.talleres.bordado && (
                  <Link
                    to="/talleres/bordado"
                    className={`flex items-center gap-3 px-3 py-2 rounded-lg transition-colors ${
                      isActive('/talleres/bordado')
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:bg-secondary hover:text-foreground"
                    }`}
                  >
                    <Sparkles className="w-4 h-4" />
                    <span>Bordado</span>
                  </Link>
                )}
              </div>
            )}
          </div>
        )}

        {/* Facturación (CFDI): facturas, complementos de pago y configuración fiscal */}
        {menuStructure.facturacion.facturas && (
          <div>
            <button
              onClick={() => toggleSection('Facturación')}
              className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors"
            >
              <span className="flex items-center gap-3">
                <Landmark className="w-5 h-5" />
                <span>Facturación</span>
              </span>
              <ChevronDown
                className={`w-4 h-4 transition-transform ${
                  expandedSections.includes('Facturación') ? "rotate-180" : ""
                }`}
              />
            </button>
            {expandedSections.includes('Facturación') && (
              <div className="ml-4 mt-1 space-y-1">
                {[
                  { ruta: menuStructure.facturacion.facturas, Icon: FileText },
                  { ruta: menuStructure.facturacion.solicitudes, Icon: ReceiptText },
                  { ruta: menuStructure.facturacion.complementos, Icon: Receipt },
                  { ruta: menuStructure.facturacion.configuracion, Icon: Settings },
                ].map(({ ruta, Icon }) =>
                  ruta ? (
                    <Link
                      key={ruta.route}
                      to={ruta.route}
                      className={`flex items-center gap-3 px-3 py-2 rounded-lg transition-colors ${
                        location.pathname.startsWith(ruta.route)
                          ? "bg-primary text-primary-foreground"
                          : "text-muted-foreground hover:bg-secondary hover:text-foreground"
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                      <span>{ruta.label}</span>
                      {!ruta.permission.canEdit && (
                        <Badge variant="secondary" className="text-xs ml-auto">
                          Solo lectura
                        </Badge>
                      )}
                    </Link>
                  ) : null
                )}
              </div>
            )}
          </div>
        )}

        {/* Catálogo de clientes */}
        {menuStructure.clientes && renderMenuItem(menuStructure.clientes)}

        {/* Historial de clientes y seguimiento (CRM ligero) */}
        {menuStructure.historialClientes && renderMenuItem(menuStructure.historialClientes)}

        {/* Listas de precios (mayoreo y precios por cliente) */}
        {menuStructure.precios && renderMenuItem(menuStructure.precios)}

        {/* Activo fijo (admin primario) */}
        {menuStructure.activoFijo && renderMenuItem(menuStructure.activoFijo)}

        {/* Seguimiento */}
        {menuStructure.seguimiento && renderMenuItem(menuStructure.seguimiento)}

        {/* Proveedores */}
        {menuStructure.proveedores && renderMenuItem(menuStructure.proveedores)}

        {/* Reportes */}
        {menuStructure.reportes && renderMenuItem(menuStructure.reportes)}

        {/* Metas y comisiones */}
        {menuStructure.comisiones && renderMenuItem(menuStructure.comisiones)}

        {/* Gestión de Usuarios */}
        {menuStructure.usuarios && renderMenuItem(menuStructure.usuarios)}

        {/* Permisos Vacacionales (solo administrador primario) */}
        {menuStructure.vacaciones && renderMenuItem(menuStructure.vacaciones)}

        {/* Control de asistencia (admin primario) */}
        {menuStructure.asistencia && renderMenuItem(menuStructure.asistencia)}

        {/* Reloj checador: todo el personal */}
        {menuStructure.checar && renderMenuItem(menuStructure.checar)}
      </nav>
    </aside>
  );
}