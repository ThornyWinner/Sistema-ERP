/**
 * routes.tsx — Definición de las rutas de la aplicación (React Router v7).
 *
 * Estructura:
 *  - "/login": página pública de inicio de sesión.
 *  - "/checar": reloj checador (QR de cada sede), con sesión pero sin menú lateral.
 *  - "/pedido/:token", "/captura-tallas/:token", "/aprobar-diseno/:token" y
 *    "/cotizacion/:token" y "/catalogo/:token": páginas públicas para el cliente (avance de
 *    su pedido y comprobante de pago, captura de tallas, aprobación del boceto, respuesta a
 *    la cotización y catálogo de productos), SIN sesión; los datos salen de funciones
 *    de la BD que solo entregan lo necesario.
 *  - "/":      ruta protegida (requiere sesión). Renderiza RootLayout (sidebar +
 *              header) y, dentro de su <Outlet />, la página hija que coincida.
 *
 * Nota: ProtectedRoute verifica la sesión y que el rol pueda abrir la URL
 * (puedeAbrirRuta en utils/permissions.ts); si no, lo manda a su página de inicio.
 * Al agregar una ruta nueva, regístrala también en getRoutePermissions (o en
 * RUTAS_ESPECIALES) o quedará bloqueada para todos los roles.
 */
import type { ComponentType } from "react";
import { createBrowserRouter } from "react-router";
import RootLayout from "./layouts/RootLayout";
import Dashboard from "./pages/Dashboard";
import Login from "./pages/Login";
import ProtectedRoute from "./components/ProtectedRoute";

/**
 * Carga diferida de páginas: cada página se descarga en su propio archivo JS
 * solo cuando el usuario entra a esa ruta, en lugar de ir todo en el bundle
 * inicial. Login, Dashboard y el layout se cargan de inmediato porque son lo
 * primero que se ve.
 */
function pagina(cargar: () => Promise<{ default: ComponentType }>) {
  return async () => ({ Component: (await cargar()).default });
}

export const router = createBrowserRouter([
  // Ruta pública: formulario de acceso.
  {
    path: "/login",
    Component: Login,
  },
  // Reloj checador (se abre desde el QR de cada sede, en el celular): requiere sesión,
  // pero va sin menú lateral para verse completo en pantallas pequeñas.
  {
    path: "/checar",
    lazy: async () => {
      const { default: Checar } = await import("./pages/Checar");
      return {
        Component: () => (
          <ProtectedRoute>
            <Checar />
          </ProtectedRoute>
        ),
      };
    },
  },
  // Tableta del taller (reporte diario por persona con PIN): con la sesión de la cuenta
  // del taller, a pantalla completa y sin menú lateral.
  {
    path: "/tableta",
    lazy: async () => {
      const { default: Tableta } = await import("./pages/Tableta");
      return {
        Component: () => (
          <ProtectedRoute>
            <Tableta />
          </ProtectedRoute>
        ),
      };
    },
  },
  // Públicas para el cliente (sin sesión ni menú).
  { path: "/pedido/:token", lazy: pagina(() => import("./pages/publico/SeguimientoPedido")) },
  { path: "/captura-tallas/:token", lazy: pagina(() => import("./pages/publico/CapturaTallas")) },
  { path: "/aprobar-diseno/:token", lazy: pagina(() => import("./pages/publico/AprobarDiseno")) },
  { path: "/archivos-diseno/:token", lazy: pagina(() => import("./pages/publico/ArchivosDiseno")) },
  { path: "/revisar-nombres/:token", lazy: pagina(() => import("./pages/publico/RevisarNombres")) },
  { path: "/cotizacion/:token", lazy: pagina(() => import("./pages/publico/CotizacionCliente")) },
  { path: "/catalogo/:token", lazy: pagina(() => import("./pages/publico/CatalogoPublico")) },
  // Ruta raíz protegida: si no hay sesión, ProtectedRoute redirige a /login.
  {
    path: "/",
    Component: () => (
      <ProtectedRoute>
        <RootLayout />
      </ProtectedRoute>
    ),
    // Páginas que se muestran dentro del layout principal (en su <Outlet />).
    children: [
      // "/" → panel principal con indicadores.
      { index: true, Component: Dashboard },
      // Inventario de materia prima y de productos terminados.
      { path: "inventario/materiales", lazy: pagina(() => import("./pages/InventarioMateriales")) },
      { path: "inventario/productos", lazy: pagina(() => import("./pages/InventarioProductos")) },
      // Alta de materia prima.
      { path: "materiales/nuevo", lazy: pagina(() => import("./pages/MaterialForm")) },
      // El mismo formulario sirve para crear y para editar (según exista :id).
      { path: "productos/nuevo", lazy: pagina(() => import("./pages/ProductoForm")) },
      { path: "productos/editar/:id", lazy: pagina(() => import("./pages/ProductoForm")) },
      // Órdenes: listado y detalle de una orden concreta.
      { path: "ordenes", lazy: pagina(() => import("./pages/Ordenes")) },
      { path: "ordenes/:id", lazy: pagina(() => import("./pages/OrdenDetalle")) },
      // Avance de producción del lado del vendedor (en qué taller va cada orden).
      { path: "avance", lazy: pagina(() => import("./pages/AvancePedidos")) },
      // Bitácora de entregas: dónde está cada pedido terminado y quién lo tiene.
      { path: "entregas", lazy: pagina(() => import("./pages/Entregas")) },
      // Devoluciones y cambios de talla (se registran desde la orden).
      { path: "devoluciones", lazy: pagina(() => import("./pages/Devoluciones")) },
      // Historial de compras por cliente y seguimiento (CRM ligero).
      { path: "clientes/historial", lazy: pagina(() => import("./pages/clientes/HistorialClientes")) },
      { path: "clientes/historial/:id", lazy: pagina(() => import("./pages/clientes/HistorialCliente")) },
      // Listas de tallas que llena el cliente desde un enlace (arman la orden).
      { path: "tallas", lazy: pagina(() => import("./pages/tallas/ListasTallas")) },
      { path: "tallas/:id", lazy: pagina(() => import("./pages/tallas/ListaTallasDetalle")) },
      // Muestras y muestrarios prestados a clientes.
      { path: "muestras", lazy: pagina(() => import("./pages/Muestras")) },
      // Excepciones de descuento / crédito: el vendedor las pide, el admin primario aprueba.
      { path: "autorizaciones", lazy: pagina(() => import("./pages/Autorizaciones")) },
      // Mis pendientes del día (vendedor y admins).
      { path: "pendientes", lazy: pagina(() => import("./pages/Pendientes")) },
      // Cotizaciones a clientes (se convierten en orden).
      { path: "cotizaciones", lazy: pagina(() => import("./pages/Cotizaciones")) },
      // Prospectos por etapa y catálogos compartidos por enlace.
      { path: "prospectos", lazy: pagina(() => import("./pages/Prospectos")) },
      { path: "catalogos/compartidos", lazy: pagina(() => import("./pages/CatalogosCompartidos")) },
      // Cobranza: antigüedad de saldos y recordatorios.
      { path: "cobranza", lazy: pagina(() => import("./pages/Cobranza")) },
      // Tableros de cada taller del flujo de producción.
      { path: "talleres/diseno", lazy: pagina(() => import("./pages/talleres/TallerDiseno")) },
      // Hoja de diseño de una orden: permisos de /talleres/diseno (prefijo).
      { path: "talleres/diseno/orden/:id", lazy: pagina(() => import("./pages/disenos/HojaDisenoOrden")) },
      { path: "talleres/sublimacion", lazy: pagina(() => import("./pages/talleres/TallerSublimacion")) },
      { path: "talleres/corte", lazy: pagina(() => import("./pages/talleres/TallerCorte")) },
      { path: "talleres/costura", lazy: pagina(() => import("./pages/talleres/TallerCostura")) },
      { path: "talleres/bordado", lazy: pagina(() => import("./pages/talleres/TallerBordado")) },
      // Lo que cada persona reporta en la tableta de su taller; personal, PIN y máquinas.
      { path: "produccion/personal", lazy: pagina(() => import("./pages/ProduccionPersonal")) },
      // Cola y capacidad de cada taller (base de la fecha de entrega sugerida).
      { path: "produccion/carga", lazy: pagina(() => import("./pages/CargaTalleres")) },
      // Diseño: biblioteca de logos por cliente y estadísticas de rondas de aprobación.
      { path: "disenos/logos", lazy: pagina(() => import("./pages/disenos/BibliotecaLogos")) },
      { path: "disenos/galeria", lazy: pagina(() => import("./pages/disenos/GaleriaDisenos")) },
      { path: "disenos/recursos", lazy: pagina(() => import("./pages/disenos/RecursosDiseno")) },
      { path: "disenos/estadisticas", lazy: pagina(() => import("./pages/disenos/EstadisticasDiseno")) },
      { path: "disenos/plantillas", lazy: pagina(() => import("./pages/disenos/PlantillasPrenda")) },
      // Secciones de seguimiento y administración.
      { path: "seguimiento", lazy: pagina(() => import("./pages/Seguimiento")) },
      { path: "proveedores", lazy: pagina(() => import("./pages/Proveedores")) },
      { path: "proveedores/nuevo", lazy: pagina(() => import("./pages/ProveedorForm")) },
      { path: "reportes", lazy: pagina(() => import("./pages/Reportes")) },
      // Metas mensuales y comisiones de vendedores (admins).
      { path: "comisiones", lazy: pagina(() => import("./pages/Comisiones")) },
      // Costo y margen real por orden y por cliente (solo admin primario).
      { path: "costos", lazy: pagina(() => import("./pages/Costos")) },
      { path: "usuarios", lazy: pagina(() => import("./pages/GestionUsuarios")) },
      // Control de vacaciones del personal (Ley Federal del Trabajo).
      { path: "vacaciones", lazy: pagina(() => import("./pages/Vacaciones")) },
      { path: "asistencia", lazy: pagina(() => import("./pages/Asistencia")) },
      // Prenómina semanal desde checadas e incidencias (solo admin primario).
      { path: "prenomina", lazy: pagina(() => import("./pages/Prenomina")) },
      // Facturación CFDI 4.0 (reemplazo de CONTPAQi Vende) y catálogo de clientes.
      { path: "facturacion/facturas", lazy: pagina(() => import("./pages/facturacion/Facturas")) },
      { path: "facturacion/facturas/nueva", lazy: pagina(() => import("./pages/facturacion/FacturaForm")) },
      { path: "facturacion/facturas/:id", lazy: pagina(() => import("./pages/facturacion/FacturaForm")) },
      { path: "facturacion/solicitudes", lazy: pagina(() => import("./pages/facturacion/SolicitudesFactura")) },
      { path: "facturacion/complementos", lazy: pagina(() => import("./pages/facturacion/ComplementosPago")) },
      { path: "facturacion/configuracion", lazy: pagina(() => import("./pages/facturacion/ConfiguracionFiscal")) },
      { path: "catalogos/clientes", lazy: pagina(() => import("./pages/catalogos/Clientes")) },
      // Mayoreo y precios especiales por cliente.
      { path: "catalogos/precios", lazy: pagina(() => import("./pages/catalogos/ListasPrecios")) },
      // Activo fijo y su depreciación (solo administrador primario).
      { path: "activo-fijo", lazy: pagina(() => import("./pages/ActivoFijo")) },
      // Bitácora de auditoría y seguridad de las cuentas (solo administrador primario).
      { path: "bitacora", lazy: pagina(() => import("./pages/Bitacora")) },
    ],
  },
]);