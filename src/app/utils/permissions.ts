/**
 * permissions.ts — Control de acceso por rol (RBAC) en el frontend.
 *
 * Define qué secciones (rutas) puede ver cada rol y qué acciones puede realizar
 * en ellas (ver / crear / editar / eliminar). Lo usan el Sidebar (para mostrar solo
 * los módulos accesibles) y las páginas/botones (para habilitar u ocultar acciones).
 *
 * Importante: esto solo controla la interfaz. La seguridad real de los datos la
 * aplican las políticas RLS de Supabase en la base de datos.
 */
import { UserRole, Permission, RoutePermission } from '../types/auth';

/** Nombre legible de cada rol para mostrar en la interfaz. */
export const roleLabels: Record<UserRole, string> = {
  admin_primario: 'Administrador Primario',
  admin_secundario: 'Administrador Secundario',
  vendedor: 'Vendedor',
  disenador: 'Diseñador',
  sublimador: 'Sublimador',
  cortador: 'Cortador',
  costurera: 'Costurera',
  bordador: 'Bordador',
};

// Permisos base
// fullPermission: control total; readOnlyPermission: solo consulta; noPermission: sin acceso (oculto en el menú).
const fullPermission: Permission = { canView: true, canCreate: true, canEdit: true, canDelete: true };
const readOnlyPermission: Permission = { canView: true, canCreate: false, canEdit: false, canDelete: false };
const noPermission: Permission = { canView: false, canCreate: false, canEdit: false, canDelete: false };
// Órdenes del admin secundario: consulta todas, crea las suyas y edita/abona solo las
// que registró él (la BD lo limita con private.puede_editar_orden); no elimina.
const ordenesPropiasPermission: Permission = { canView: true, canCreate: true, canEdit: true, canDelete: false };
// Clientes: admin secundario y vendedores dan de alta y corrigen clientes (también lo hacen
// al crear órdenes); solo el primario elimina.
const clientesPermission: Permission = { canView: true, canCreate: true, canEdit: true, canDelete: false };

// Define rutas y permisos por rol
/**
 * Devuelve la lista completa de módulos del sistema con los permisos que tiene el rol
 * indicado en cada uno. El orden de la lista es el orden en que aparecen en el menú.
 */
// Los permisos de un rol no cambian durante la sesión: se calculan una vez por rol y se
// reutilizan (el menú, el buscador, los botones y la guarda de rutas los consultan en
// cada render). Quien los recibe solo debe leerlos, nunca modificarlos.
const cachePermisos = new Map<UserRole, RoutePermission[]>();

const getRoutePermissions = (role: UserRole): RoutePermission[] => {
  let permisos = cachePermisos.get(role);
  if (!permisos) {
    permisos = calcularPermisos(role);
    cachePermisos.set(role, permisos);
  }
  return permisos;
};

const calcularPermisos = (role: UserRole): RoutePermission[] => {
  // Catálogo de módulos; todos empiezan sin permisos y luego se habilitan según el rol.
  // `icon` es el nombre de un icono de lucide-react (lo traduce el Sidebar).
  const routes: RoutePermission[] = [
    {
      route: '/',
      label: 'Dashboard',
      icon: 'LayoutDashboard',
      permission: noPermission,
    },
    {
      route: '/inventario/materiales',
      label: 'Inventario Materiales',
      icon: 'Package',
      permission: noPermission,
    },
    {
      route: '/inventario/productos',
      label: 'Inventario Productos',
      icon: 'ShoppingBag',
      permission: noPermission,
    },
    {
      route: '/ordenes',
      label: 'Órdenes de Producción',
      icon: 'ClipboardList',
      permission: noPermission,
    },
    {
      // Avance de producción del lado del vendedor: en qué taller va cada orden.
      route: '/avance',
      label: 'Avance de pedidos',
      icon: 'Factory',
      permission: noPermission,
    },
    {
      // Bitácora de entregas: pedidos terminados, en qué sede están y quién los tiene.
      // Todo el personal registra entregas y recepciones (ver al final).
      route: '/entregas',
      label: 'Entregas y resguardo',
      icon: 'PackageCheck',
      permission: noPermission,
    },
    {
      // Devoluciones y cambios de talla (se registran desde la orden; aquí, el registro).
      route: '/devoluciones',
      label: 'Devoluciones',
      icon: 'Undo2',
      permission: noPermission,
    },
    {
      // Bandeja "Mis pendientes del día": seguimientos, cotizaciones, cobranza, órdenes…
      route: '/pendientes',
      label: 'Mis pendientes',
      icon: 'ListTodo',
      permission: noPermission,
    },
    {
      // Cotizaciones a clientes; se convierten en orden cuando el cliente acepta.
      route: '/cotizaciones',
      label: 'Cotizaciones',
      icon: 'Calculator',
      permission: noPermission,
    },
    {
      // Prospectos por etapa (nuevo → ganado/perdido); se ligan solos al cotizar y al vender.
      route: '/prospectos',
      label: 'Prospectos',
      icon: 'UserPlus',
      permission: noPermission,
    },
    {
      // Catálogos por enlace (con o sin precios) y las solicitudes de cotización que llegan por ellos.
      route: '/catalogos/compartidos',
      label: 'Catálogos compartidos',
      icon: 'BookOpen',
      permission: noPermission,
    },
    {
      // Enlace para que el cliente capture las tallas de su personal; arma la orden.
      route: '/tallas',
      label: 'Tallas del cliente',
      icon: 'Ruler',
      permission: noPermission,
    },
    {
      // Muestras y muestrarios prestados a clientes: qué, cuándo regresa y cuántas volvieron.
      route: '/muestras',
      label: 'Muestras prestadas',
      icon: 'Shirt',
      permission: noPermission,
    },
    {
      // Excepciones a las políticas de venta (descuento / crédito): el vendedor las pide
      // y el admin primario las aprueba.
      route: '/autorizaciones',
      label: 'Autorizaciones',
      icon: 'ShieldCheck',
      permission: noPermission,
    },
    {
      // Cobranza: antigüedad de saldos (admins: toda la cartera; vendedor: la suya).
      route: '/cobranza',
      label: 'Cobranza',
      icon: 'HandCoins',
      permission: noPermission,
    },
    {
      route: '/talleres/diseno',
      label: 'Diseño',
      icon: 'Palette',
      permission: noPermission,
    },
    {
      // Logos de cada cliente (medidas, hilos, Corel/Illustrator, ponchado): Diseño y el
      // primario los editan; vendedores y el secundario consultan.
      route: '/disenos/logos',
      label: 'Biblioteca de logos',
      icon: 'Library',
      permission: noPermission,
    },
    {
      // Diseños aprobados por giro, técnica y prenda (sql/diseno_galeria.sql): ventas los
      // enseña, Diseño parte de uno anterior; respeta el permiso de cada cliente.
      route: '/disenos/galeria',
      label: 'Galería de diseños',
      icon: 'Images',
      permission: noPermission,
    },
    {
      // Plantillas oficiales de prenda (CDR/AI/PDF/trazos): Diseño y el primario las
      // suben; el secundario y los talleres las descargan.
      route: '/disenos/plantillas',
      label: 'Plantillas de prenda',
      icon: 'FileStack',
      permission: noPermission,
    },
    {
      // Fuentes autorizadas y elementos frecuentes (sql/diseno_recursos.sql): Diseño y el
      // primario los suben; el secundario consulta.
      route: '/disenos/recursos',
      label: 'Recursos de diseño',
      icon: 'Type',
      permission: noPermission,
    },
    {
      // Rondas de aprobación del boceto y tiempos de respuesta del cliente.
      route: '/disenos/estadisticas',
      label: 'Estadísticas de diseño',
      icon: 'BarChart3',
      permission: noPermission,
    },
    {
      route: '/talleres/sublimacion',
      label: 'Sublimación',
      icon: 'Droplet',
      permission: noPermission,
    },
    {
      route: '/talleres/corte',
      label: 'Corte',
      icon: 'Scissors',
      permission: noPermission,
    },
    {
      route: '/talleres/costura',
      label: 'Costura',
      icon: 'Shirt',
      permission: noPermission,
    },
    {
      route: '/talleres/bordado',
      label: 'Bordado',
      icon: 'Sparkles',
      permission: noPermission,
    },
    {
      // Reporte diario por persona (tableta del taller): admins. El secundario solo consulta.
      route: '/produccion/personal',
      label: 'Producción por persona',
      icon: 'Users',
      permission: noPermission,
    },
    {
      // Cola y capacidad de cada taller (fecha de entrega sugerida): el primario fija
      // capacidades; el secundario consulta.
      route: '/produccion/carga',
      label: 'Carga de talleres',
      icon: 'Gauge',
      permission: noPermission,
    },
    {
      // Tableta del taller: la abre la cuenta de cada taller (y el primario, para cualquiera).
      route: '/tableta',
      label: 'Tableta del taller',
      icon: 'Tablet',
      permission: noPermission,
    },
    {
      route: '/seguimiento',
      label: 'Seguimiento Global',
      icon: 'TrendingUp',
      permission: noPermission,
    },
    {
      // Facturación (CFDI 4.0): el primario factura; el secundario consulta.
      route: '/facturacion/facturas',
      label: 'Facturas',
      icon: 'FileText',
      permission: noPermission,
    },
    {
      // Facturas que pidieron los vendedores desde la orden: el primario las emite.
      route: '/facturacion/solicitudes',
      label: 'Solicitudes de factura',
      icon: 'ReceiptText',
      permission: noPermission,
    },
    {
      route: '/facturacion/complementos',
      label: 'Complementos de Pago',
      icon: 'Receipt',
      permission: noPermission,
    },
    {
      route: '/facturacion/configuracion',
      label: 'Configuración fiscal',
      icon: 'Settings',
      permission: noPermission,
    },
    {
      // Catálogo de clientes con datos fiscales.
      route: '/catalogos/clientes',
      label: 'Clientes',
      icon: 'Contact',
      permission: noPermission,
    },
    {
      // Historial de compras por cliente, inactivos por recontactar y seguimiento (CRM ligero).
      route: '/clientes/historial',
      label: 'Historial de clientes',
      icon: 'History',
      permission: noPermission,
    },
    {
      // Mayoreo y precios especiales por cliente: el primario los define; los demás consultan.
      route: '/catalogos/precios',
      label: 'Listas de precios',
      icon: 'Tags',
      permission: noPermission,
    },
    {
      // Activo fijo (maquinaria, mobiliario, equipo, vehículos) y su depreciación: admin primario.
      route: '/activo-fijo',
      label: 'Activo Fijo',
      icon: 'Building2',
      permission: noPermission,
    },
    {
      route: '/proveedores',
      label: 'Proveedores',
      icon: 'Truck',
      permission: noPermission,
    },
    {
      route: '/reportes',
      label: 'Reportes',
      icon: 'BarChart3',
      permission: noPermission,
    },
    {
      // Metas y comisiones de vendedores: el primario las fija; el secundario consulta.
      // (El vendedor ve su avance y comisión en su Dashboard.)
      route: '/comisiones',
      label: 'Metas y Comisiones',
      icon: 'Target',
      permission: noPermission,
    },
    {
      // Costo y margen real por orden y por cliente: exclusivo del admin primario.
      route: '/costos',
      label: 'Costos y márgenes',
      icon: 'Calculator',
      permission: noPermission,
    },
    {
      // Bitácora de auditoría y seguridad de las cuentas: exclusivo del admin primario.
      route: '/bitacora',
      label: 'Bitácora y seguridad',
      icon: 'ShieldCheck',
      permission: noPermission,
    },
    {
      route: '/usuarios',
      label: 'Gestión de Usuarios',
      icon: 'Users',
      permission: noPermission,
    },
    {
      route: '/vacaciones',
      label: 'Permisos Vacacionales',
      icon: 'CalendarDays',
      permission: noPermission,
    },
    {
      // Control de asistencia (checadas, retardos, faltas, horarios y sedes): admin primario.
      route: '/asistencia',
      label: 'Asistencia',
      icon: 'Clock',
      permission: noPermission,
    },
    {
      // Prenómina semanal (checadas, retardos, incidencias, vacaciones): admin primario.
      route: '/prenomina',
      label: 'Prenómina',
      icon: 'Wallet',
      permission: noPermission,
    },
    {
      // Reloj checador: todo el personal checa su entrada y salida (ver al final).
      route: '/checar',
      label: 'Checar asistencia',
      icon: 'ScanLine',
      permission: noPermission,
    },
  ];

  // Checar asistencia y la bitácora de entregas son para todo el personal (los pedidos
  // terminados pasan por talleres, vendedores y administradores; diseño no los maneja).
  return permisosPorRol(role, routes).map(r =>
    r.route === '/checar' || (r.route === '/entregas' && role !== 'disenador') ? { ...r, permission: fullPermission } : r
  );
};

/** Aplica los permisos de cada rol sobre el catálogo de módulos. */
const permisosPorRol = (role: UserRole, routes: RoutePermission[]): RoutePermission[] => {

  // Aplicar permisos según rol
  switch (role) {
    // Administrador primario: acceso total a todos los módulos.
    case 'admin_primario':
      return routes.map(r => ({ ...r, permission: fullPermission }));

    // Administrador secundario: ve todos los módulos en solo lectura, excepto:
    //  - Órdenes y Cotizaciones: crea las suyas y edita/abona solo las que registró él
    //    (en Cobranza ve toda la cartera y abona solo a sus órdenes).
    //  - Permisos Vacacionales, Asistencia y Prenómina (datos del personal), Activo Fijo,
    //    Costos y márgenes y la Bitácora: sin acceso, exclusivos del primario.
    case 'admin_secundario':
      return routes.map(r => {
        if (r.route === '/vacaciones' || r.route === '/asistencia' || r.route === '/activo-fijo' || r.route === '/tableta' ||
            r.route === '/costos' || r.route === '/prenomina' || r.route === '/bitacora') return r;
        if (r.route === '/ordenes' || r.route === '/cotizaciones') return { ...r, permission: ordenesPropiasPermission };
        if (r.route === '/pendientes') return { ...r, permission: fullPermission };
        if (r.route === '/catalogos/clientes' || r.route === '/clientes/historial') return { ...r, permission: clientesPermission };
        if (r.route === '/devoluciones') return { ...r, permission: ordenesPropiasPermission };
        // Tallas y autorizaciones: las suyas (pide autorizaciones; no las aprueba).
        if (r.route === '/tallas' || r.route === '/autorizaciones' || r.route === '/muestras' ||
            r.route === '/prospectos' || r.route === '/catalogos/compartidos') return { ...r, permission: ordenesPropiasPermission };
        return { ...r, permission: readOnlyPermission };
      });

    // Vendedor: control total del Dashboard, Órdenes, Cotizaciones, Cobranza, Avance de pedidos,
    // Devoluciones, Historial de clientes, Tallas del cliente, Autorizaciones y Mis pendientes (lo suyo);
    // inventarios en solo lectura.
    case 'vendedor':
      return routes.map(r => {
        if (
          r.route === '/' || r.route === '/ordenes' || r.route === '/cotizaciones' || r.route === '/cobranza' ||
          r.route === '/avance' || r.route === '/devoluciones' || r.route === '/clientes/historial' ||
          r.route === '/tallas' || r.route === '/autorizaciones' || r.route === '/pendientes' || r.route === '/muestras' ||
          r.route === '/prospectos' || r.route === '/catalogos/compartidos'
        ) {
          return { ...r, permission: fullPermission };
        }
        // Diseño: consulta la biblioteca de logos y las estadísticas de sus órdenes.
        if (r.route === '/disenos/logos' || r.route === '/disenos/estadisticas' || r.route === '/disenos/galeria') return { ...r, permission: readOnlyPermission };
        if (r.route.startsWith('/inventario')) {
          return { ...r, permission: readOnlyPermission };
        }
        if (r.route === '/catalogos/clientes') return { ...r, permission: clientesPermission };
        if (r.route === '/catalogos/precios') return { ...r, permission: readOnlyPermission };
        return r;
      });
    
    // Roles de taller: el Dashboard, la tableta (los que reportan ahí) y el tablero de su
    // propio taller (Diseño lo usa para trabajar; los demás, solo de consulta).
    case 'disenador':
      return routes.map(r => {
        if (r.route === '/' || r.route === '/talleres/diseno' || r.route === '/disenos/logos' || r.route === '/disenos/plantillas' ||
            r.route === '/disenos/galeria' || r.route === '/disenos/recursos') {
          return { ...r, permission: fullPermission };
        }
        if (r.route === '/disenos/estadisticas') return { ...r, permission: readOnlyPermission };
        return r;
      });
    
    case 'sublimador':
      return routes.map(r => {
        if (r.route === '/' || r.route === '/tableta') {
          return { ...r, permission: fullPermission };
        }
        // Su tablero queda de consulta (fichas y detalles): el avance se reporta en la tableta.
        if (r.route === '/talleres/sublimacion') return { ...r, permission: readOnlyPermission };
        return r;
      });
    
    case 'cortador':
      return routes.map(r => {
        if (r.route === '/' || r.route === '/tableta') {
          return { ...r, permission: fullPermission };
        }
        // Su tablero queda de consulta (fichas y detalles): el avance se reporta en la tableta.
        if (r.route === '/talleres/corte') return { ...r, permission: readOnlyPermission };
        // Plantillas y trazos de prenda oficiales (descarga).
        if (r.route === '/disenos/plantillas') return { ...r, permission: readOnlyPermission };
        return r;
      });
    
    case 'costurera':
      return routes.map(r => {
        if (r.route === '/' || r.route === '/tableta') {
          return { ...r, permission: fullPermission };
        }
        // Su tablero queda de consulta (fichas y detalles): el avance se reporta en la tableta.
        if (r.route === '/talleres/costura') return { ...r, permission: readOnlyPermission };
        return r;
      });
    
    case 'bordador':
      return routes.map(r => {
        if (r.route === '/' || r.route === '/tableta') {
          return { ...r, permission: fullPermission };
        }
        // Su tablero queda de consulta (fichas y detalles): el avance se reporta en la tableta.
        if (r.route === '/talleres/bordado') return { ...r, permission: readOnlyPermission };
        return r;
      });
    
    // Rol desconocido: sin acceso a ningún módulo.
    default:
      return routes;
  }
};

/**
 * Indica si un rol puede realizar una acción concreta en una ruta.
 * Ejemplo: hasPermission('vendedor', '/ordenes', 'canCreate') → true.
 * La ruta debe coincidir exactamente con la definida en getRoutePermissions.
 */
export const hasPermission = (role: UserRole, route: string, action: keyof Permission): boolean => {
  const permissions = getRoutePermissions(role);
  const routePermission = permissions.find(p => p.route === route);
  
  if (!routePermission) return false;
  
  return routePermission.permission[action];
};

/** Devuelve solo los módulos que el rol puede ver (usado para construir el menú lateral). */
export const getAccessibleRoutes = (role: UserRole): RoutePermission[] => {
  const permissions = getRoutePermissions(role);
  return permissions.filter(p => p.permission.canView);
};

/**
 * Página a la que entra cada rol al iniciar sesión (o al intentar abrir algo que no le toca).
 * Todos entran al Dashboard; los talleres con tableta la abren desde ahí al terminar el
 * turno para registrar sus piezas del día.
 */
export const rutaInicio = (_role: UserRole): string => '/';

/**
 * Rutas del router que no coinciden por prefijo con un módulo del menú: indican a qué
 * módulo pertenecen y qué acción exigen (los formularios de alta piden `canCreate`).
 */
const RUTAS_ESPECIALES: { patron: RegExp; modulo: string; accion: keyof Permission }[] = [
  { patron: /^\/materiales\/nuevo$/, modulo: '/inventario/materiales', accion: 'canCreate' },
  { patron: /^\/productos\/nuevo$/, modulo: '/inventario/productos', accion: 'canCreate' },
  { patron: /^\/productos\/editar\/[^/]+$/, modulo: '/inventario/productos', accion: 'canEdit' },
  { patron: /^\/proveedores\/nuevo$/, modulo: '/proveedores', accion: 'canCreate' },
  { patron: /^\/facturacion\/facturas\/nueva$/, modulo: '/facturacion/facturas', accion: 'canCreate' },
];

/**
 * Indica si un rol puede abrir una URL (pathname) del sistema. La URL se asocia al módulo
 * cuyo `route` sea el prefijo más largo (p. ej. /ordenes/123 → /ordenes) y se exige
 * `canView`, o la acción de RUTAS_ESPECIALES. Cualquier ruta que no pertenezca a un
 * módulo conocido se niega (denegar por defecto).
 */
export const puedeAbrirRuta = (role: UserRole, pathname: string): boolean => {
  const ruta = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  const especial = RUTAS_ESPECIALES.find(e => e.patron.test(ruta));
  if (especial) return hasPermission(role, especial.modulo, especial.accion);

  const modulo = getRoutePermissions(role)
    .filter(p => (p.route === '/' ? ruta === '/' : ruta === p.route || ruta.startsWith(p.route + '/')))
    .sort((a, b) => b.route.length - a.route.length)[0];
  return !!modulo && modulo.permission.canView;
};

/**
 * A dónde lleva el folio de una orden según el rol: el detalle completo si lo puede abrir;
 * si no (Diseño), la hoja de diseño de la orden (/talleres/diseno/orden/:id).
 */
export const rutaOrden = (role: UserRole, ordenId: string): string =>
  puedeAbrirRuta(role, `/ordenes/${ordenId}`) ? `/ordenes/${ordenId}` : `/talleres/diseno/orden/${ordenId}`;

/**
 * Enlace de un aviso para este rol: los avisos que apuntan al detalle de una orden
 * (/ordenes/<id>…) llevan a Diseño a la hoja de diseño de esa orden, conservando lo que
 * venga después (p. ej. ?conversacion=). Lo demás se deja igual.
 */
export const enlaceParaRol = (role: UserRole, enlace: string): string => {
  const m = /^\/ordenes\/([0-9a-f-]{36})(.*)$/i.exec(enlace);
  return m ? rutaOrden(role, m[1]) + m[2] : enlace;
};
