/**
 * Sidebar.tsx — Menú lateral de navegación (parte de RootLayout).
 *
 * El menú se define en MENU (abajo) agrupado por área de trabajo:
 *   Dashboard · Reportes
 *   Ventas · Clientes · Producción · Diseño · Inventario · Finanzas · Personal
 * Cada rol solo ve los módulos que puede abrir (getAccessibleRoutes); los grupos sin
 * módulos visibles desaparecen y un grupo con un solo módulo se muestra como enlace
 * directo (p. ej. un rol de taller ve "Corte" sin tener que abrir "Producción").
 *
 * UX:
 *  - Acordeón: solo un grupo abierto a la vez; al navegar se abre el grupo de la página
 *    actual. Un grupo cerrado que contiene la página actual queda resaltado.
 *  - Filtro rápido (cuando hay muchos módulos): busca sin importar acentos; Enter abre
 *    el primer resultado y Escape limpia.
 *  - Los módulos de solo lectura llevan un icono de ojo con su explicación.
 */
import { Link, useLocation, useNavigate } from "react-router";
import {
  BarChart3,
  BookOpen,
  Building2,
  Calculator,
  CalendarDays,
  ChevronDown,
  ClipboardList,
  Clock,
  Contact,
  Droplet,
  Eye,
  Factory,
  PackageCheck,
  FileText,
  Gauge,
  HandCoins,
  History,
  Landmark,
  LayoutDashboard,
  Library,
  Images,
  Type,
  FileStack,
  ListTodo,
  type LucideIcon,
  Package,
  Palette,
  Receipt,
  ReceiptText,
  Ruler,
  ScanLine,
  Scissors,
  Search,
  Settings,
  ShieldCheck,
  Shirt,
  ShoppingBag,
  Sparkles,
  Tablet,
  UserCheck,
  UserPlus,
  Store,
  Tags,
  Target,
  TrendingUp,
  Truck,
  Undo2,
  Users,
  Wallet,
  Wrench,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { getAccessibleRoutes } from "../utils/permissions";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./ui/tooltip";

interface ItemMenu {
  /** Ruta tal como está en permissions.ts (define si el rol lo ve). */
  route: string;
  icon: LucideIcon;
  /** Texto en el menú; si falta se usa la etiqueta de permissions.ts. */
  label?: string;
  /** Otras rutas que pertenecen a este módulo (formularios de alta, detalle…). */
  alias?: string[];
}

interface GrupoMenu {
  id: string;
  label: string;
  icon: LucideIcon;
  items: ItemMenu[];
}

/** Enlaces sueltos al inicio del menú. */
const PRINCIPALES: ItemMenu[] = [
  { route: "/", icon: LayoutDashboard },
  { route: "/pendientes", icon: ListTodo },
  { route: "/reportes", icon: BarChart3 },
];

const MENU: GrupoMenu[] = [
  {
    id: "ventas",
    label: "Ventas",
    icon: Store,
    items: [
      { route: "/prospectos", icon: UserPlus },
      { route: "/cotizaciones", icon: Calculator },
      { route: "/catalogos/compartidos", icon: BookOpen },
      { route: "/ordenes", icon: ClipboardList, label: "Órdenes de producción" },
      { route: "/tallas", icon: Ruler },
      { route: "/muestras", icon: Shirt },
      { route: "/autorizaciones", icon: ShieldCheck },
      { route: "/devoluciones", icon: Undo2 },
      { route: "/comisiones", icon: Target, label: "Metas y comisiones" },
    ],
  },
  {
    id: "clientes",
    label: "Clientes",
    icon: Contact,
    items: [
      { route: "/catalogos/clientes", icon: Contact, label: "Catálogo de clientes" },
      { route: "/clientes/historial", icon: History, label: "Historial y seguimiento" },
      { route: "/catalogos/precios", icon: Tags },
    ],
  },
  {
    id: "produccion",
    label: "Producción",
    icon: Wrench,
    items: [
      { route: "/avance", icon: Factory },
      { route: "/entregas", icon: PackageCheck },
      { route: "/seguimiento", icon: TrendingUp, label: "Seguimiento global" },
      { route: "/talleres/sublimacion", icon: Droplet },
      { route: "/talleres/corte", icon: Scissors },
      { route: "/talleres/costura", icon: Shirt },
      { route: "/talleres/bordado", icon: Sparkles },
      { route: "/produccion/personal", icon: UserCheck },
      { route: "/produccion/carga", icon: Gauge },
      { route: "/tableta", icon: Tablet },
    ],
  },
  {
    id: "diseno",
    label: "Diseño",
    icon: Palette,
    items: [
      { route: "/talleres/diseno", icon: Palette, label: "Taller de diseño" },
      { route: "/disenos/logos", icon: Library },
      { route: "/disenos/galeria", icon: Images, label: "Galería de diseños" },
      { route: "/disenos/plantillas", icon: FileStack, label: "Plantillas de prenda" },
      { route: "/disenos/recursos", icon: Type, label: "Recursos de diseño" },
      { route: "/disenos/estadisticas", icon: BarChart3, label: "Estadísticas" },
    ],
  },
  {
    id: "inventario",
    label: "Inventario",
    icon: Package,
    items: [
      { route: "/inventario/materiales", icon: Package, label: "Materiales", alias: ["/materiales"] },
      { route: "/inventario/productos", icon: ShoppingBag, label: "Productos", alias: ["/productos"] },
      { route: "/proveedores", icon: Truck },
    ],
  },
  {
    id: "finanzas",
    label: "Finanzas",
    icon: Landmark,
    items: [
      { route: "/facturacion/facturas", icon: FileText },
      { route: "/facturacion/solicitudes", icon: ReceiptText },
      { route: "/facturacion/complementos", icon: Receipt, label: "Complementos de pago" },
      { route: "/cobranza", icon: HandCoins },
      { route: "/costos", icon: Calculator, label: "Costos y márgenes" },
      { route: "/activo-fijo", icon: Building2, label: "Activo fijo" },
      { route: "/facturacion/configuracion", icon: Settings },
    ],
  },
  {
    id: "personal",
    label: "Personal",
    icon: Users,
    items: [
      { route: "/usuarios", icon: Users, label: "Usuarios" },
      { route: "/bitacora", icon: ShieldCheck, label: "Bitácora y seguridad" },
      { route: "/asistencia", icon: Clock },
      { route: "/prenomina", icon: Wallet },
      { route: "/vacaciones", icon: CalendarDays, label: "Vacaciones" },
      { route: "/checar", icon: ScanLine },
    ],
  },
];

/** A partir de cuántos módulos visibles se ofrece el filtro rápido. */
const MIN_ITEMS_FILTRO = 10;

interface ItemVisible {
  route: string;
  label: string;
  icon: LucideIcon;
  rutas: string[];
  soloLectura: boolean;
}

interface GrupoVisible {
  id: string;
  label: string;
  icon: LucideIcon;
  items: ItemVisible[];
}

const normalizar = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

/** true si la URL actual pertenece a la ruta (exacta o una subpágina suya). */
const coincide = (pathname: string, ruta: string) =>
  ruta === "/" ? pathname === "/" : pathname === ruta || pathname.startsWith(ruta + "/");

const clasesEnlace = (activo: boolean) =>
  `group/item flex items-center gap-3 h-9 px-3 rounded-lg text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50 ${
    activo
      ? "bg-primary text-primary-foreground font-medium"
      : "text-muted-foreground hover:bg-secondary hover:text-foreground"
  }`;

/**
 * En pantallas grandes (lg) el menú va fijo a la izquierda. En celular y tableta va
 * oculto y se desliza encima del contenido con el botón ☰ del Header (abiertoMovil).
 */
export default function Sidebar({ abiertoMovil = false }: { abiertoMovil?: boolean } = {}) {
  const location = useLocation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [filtro, setFiltro] = useState("");
  const filtroRef = useRef<HTMLInputElement>(null);

  // Módulos que el rol puede ver, resueltos contra MENU.
  const { principales, grupos, total } = useMemo(() => {
    const accesibles = new Map(user ? getAccessibleRoutes(user.rol).map((r) => [r.route, r]) : []);
    const resolver = (it: ItemMenu): ItemVisible | null => {
      const r = accesibles.get(it.route);
      if (!r) return null;
      const p = r.permission;
      return {
        route: it.route,
        label: it.label ?? r.label,
        icon: it.icon,
        rutas: [it.route, ...(it.alias ?? [])],
        soloLectura: !p.canCreate && !p.canEdit && !p.canDelete,
      };
    };
    const principales = PRINCIPALES.map(resolver).filter((x): x is ItemVisible => !!x);
    const grupos: GrupoVisible[] = MENU.map((g) => ({
      ...g,
      items: g.items.map(resolver).filter((x): x is ItemVisible => !!x),
    })).filter((g) => g.items.length > 0);
    const total = principales.length + grupos.reduce((n, g) => n + g.items.length, 0);
    return { principales, grupos, total };
  }, [user]);

  // Módulo activo: el de la ruta más específica que coincide con la URL.
  const activo = useMemo(() => {
    let mejor: { route: string; largo: number } | null = null;
    for (const it of [...principales, ...grupos.flatMap((g) => g.items)]) {
      for (const r of it.rutas) {
        if (coincide(location.pathname, r) && (!mejor || r.length > mejor.largo)) {
          mejor = { route: it.route, largo: r.length };
        }
      }
    }
    return mejor?.route ?? null;
  }, [location.pathname, principales, grupos]);

  const grupoActivo = grupos.find((g) => g.items.some((i) => i.route === activo))?.id ?? null;

  // Acordeón: un grupo abierto; al navegar se abre el de la página actual.
  const [abierto, setAbierto] = useState<string | null>(grupoActivo);
  useEffect(() => {
    if (grupoActivo) setAbierto(grupoActivo);
  }, [grupoActivo]);

  // Al navegar se limpia el filtro.
  useEffect(() => {
    setFiltro("");
  }, [location.pathname]);

  if (!user) return null;

  const q = normalizar(filtro);
  const filtrando = q.length > 0;
  const pasa = (it: ItemVisible, grupo?: GrupoVisible) =>
    !filtrando || normalizar(it.label).includes(q) || (!!grupo && normalizar(grupo.label).includes(q));

  const principalesVisibles = principales.filter((it) => pasa(it));
  const gruposVisibles = grupos
    .map((g) => ({ ...g, items: g.items.filter((it) => pasa(it, g)) }))
    .filter((g) => g.items.length > 0);
  const resultados = [...principalesVisibles, ...gruposVisibles.flatMap((g) => g.items)];

  const onTeclaFiltro = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && resultados[0]) {
      e.preventDefault();
      navigate(resultados[0].route);
      filtroRef.current?.blur();
    } else if (e.key === "Escape") {
      setFiltro("");
    }
  };

  const enlace = (it: ItemVisible, anidado = false) => {
    const esActivo = it.route === activo;
    const Icon = it.icon;
    return (
      <li key={it.route}>
        <Link to={it.route} aria-current={esActivo ? "page" : undefined} className={clasesEnlace(esActivo)}>
          <Icon className={`shrink-0 ${anidado ? "w-4 h-4" : "w-[18px] h-[18px]"}`} aria-hidden />
          <span className="flex-1 truncate" title={it.label}>
            {it.label}
          </span>
          {it.soloLectura && (
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="shrink-0 opacity-70">
                  <Eye className="w-3.5 h-3.5" aria-hidden />
                  <span className="sr-only">(solo lectura)</span>
                </span>
              </TooltipTrigger>
              <TooltipContent side="right">Solo lectura: puedes consultar, sin editar</TooltipContent>
            </Tooltip>
          )}
        </Link>
      </li>
    );
  };

  return (
    <aside
      id="menu-principal"
      className={`w-64 shrink-0 bg-card border-r border-border flex flex-col fixed inset-y-0 left-0 z-50 transition-transform duration-200 motion-reduce:transition-none lg:static lg:z-auto lg:translate-x-0 print:hidden ${
        abiertoMovil ? "translate-x-0 shadow-xl" : "-translate-x-full"
      }`}
    >
      {/* Logotipo y nombre del sistema. En pantallas bajas (laptops de 1366x768)
          se achica para que quepan más opciones del menú sin desplazarse. */}
      <div className="px-6 py-4 bajo:py-2 border-b border-border">
        <Link to="/" className="flex flex-col items-center gap-1" aria-label="Ir al Dashboard">
          <img
            src="/logo-uis.png"
            alt="Uniformes Industriales de Saltillo"
            className="w-full max-w-[160px] bajo:max-w-[104px] h-auto dark:hidden print:block!"
          />
          {/* Versión con letras blancas para modo oscuro */}
          <img
            src="/logo-uis-dark.png"
            alt="Uniformes Industriales de Saltillo"
            className="w-full max-w-[160px] bajo:max-w-[104px] h-auto hidden dark:block print:hidden!"
          />
          <span className="text-xs font-medium text-muted-foreground tracking-wide">Sistema ERP</span>
        </Link>
      </div>

      {/* Filtro rápido del menú */}
      {total >= MIN_ITEMS_FILTRO && (
        <div className="px-3 pt-3">
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" aria-hidden />
            <input
              ref={filtroRef}
              type="text"
              value={filtro}
              onChange={(e) => setFiltro(e.target.value)}
              onKeyDown={onTeclaFiltro}
              placeholder="Buscar en el menú…"
              aria-label="Buscar módulo en el menú"
              className="w-full h-8 pl-8 pr-8 rounded-md bg-secondary border border-transparent text-sm placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
            />
            {filtrando && (
              <button
                type="button"
                onClick={() => {
                  setFiltro("");
                  filtroRef.current?.focus();
                }}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded text-muted-foreground hover:text-foreground"
                aria-label="Limpiar búsqueda"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      <TooltipProvider delayDuration={300}>
        <nav aria-label="Menú principal" className="flex-1 overflow-y-auto px-3 py-3">
          {principalesVisibles.length > 0 && <ul className="space-y-0.5">{principalesVisibles.map((it) => enlace(it))}</ul>}

          {gruposVisibles.length > 0 && (
            <ul className={`space-y-0.5 ${principalesVisibles.length > 0 ? "mt-3 pt-3 border-t border-border" : ""}`}>
              {gruposVisibles.map((g) => {
                // Un grupo con un solo módulo (sin filtrar) se muestra como enlace directo.
                if (!filtrando && g.items.length === 1) return enlace(g.items[0]);

                const expandido = filtrando || abierto === g.id;
                const contieneActivo = g.id === grupoActivo;
                const Icon = g.icon;
                const panelId = `menu-grupo-${g.id}`;
                return (
                  <li key={g.id}>
                    <button
                      type="button"
                      onClick={() => setAbierto(expandido ? null : g.id)}
                      aria-expanded={expandido}
                      aria-controls={panelId}
                      disabled={filtrando}
                      className={`w-full flex items-center gap-3 h-9 px-3 rounded-lg text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-default ${
                        contieneActivo
                          ? "text-foreground font-medium"
                          : "text-muted-foreground hover:bg-secondary hover:text-foreground"
                      } ${contieneActivo && !expandido ? "bg-secondary" : ""}`}
                    >
                      <Icon className="w-[18px] h-[18px] shrink-0" aria-hidden />
                      <span className="flex-1 text-left truncate">{g.label}</span>
                      {contieneActivo && !expandido && (
                        <span className="w-1.5 h-1.5 rounded-full bg-primary" aria-hidden />
                      )}
                      {!filtrando && (
                        <ChevronDown
                          className={`w-4 h-4 shrink-0 transition-transform duration-200 ${expandido ? "rotate-180" : ""}`}
                          aria-hidden
                        />
                      )}
                    </button>
                    {expandido && (
                      <ul id={panelId} className="mt-0.5 mb-1.5 ml-[21px] pl-2 border-l border-border space-y-0.5">
                        {g.items.map((it) => enlace(it, true))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          {filtrando && resultados.length === 0 && (
            <p className="px-3 py-6 text-center text-sm text-muted-foreground">Ningún módulo coincide con «{filtro}».</p>
          )}
        </nav>
      </TooltipProvider>
    </aside>
  );
}
