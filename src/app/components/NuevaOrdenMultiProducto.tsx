/**
 * NuevaOrdenMultiProducto.tsx — Formulario modal para crear una orden de producción
 * con uno o varios productos (lo usa la página Órdenes).
 *
 * Secciones:
 *  1. Información general: cliente, teléfono y correo de contacto, fecha de entrega, método de pago y anticipo.
 *     El cliente se autocompleta con el catálogo y los atendidos antes (llena teléfono y correo), y el
 *     nombre de cada producto con lo que ese cliente ya pidió, el catálogo y lo vendido antes
 *     (lib/sugerenciasCaptura.ts).
 *     (Las órdenes se atienden por orden de llegada — FIFO —, por lo que no se captura prioridad.)
 *  2. Productos: lista de tarjetas plegables; cada producto tiene su tipo de producción
 *     (venta directa / fabricación / comercialización), prenda, talla, color, marca,
 *     cantidad, precio, proveedor (si es comercialización), talleres del flujo (si no es
 *     venta directa) y configuración de bordado (si el flujo incluye bordado).
 *  3. Notas generales de la orden.
 *
 * El tipo de venta de la orden se calcula solo a partir de los tipos de producción de
 * sus productos (si hay mezcla de tipos → "mixta"). Al enviar, el formulario arma el
 * objeto orden y lo entrega al padre con `onSubmit`, que es quien lo guarda.
 *
 * Si las políticas de venta bloquean la orden (tope de descuento, crédito), el vendedor
 * puede "Solicitar autorización" al admin primario (lib/autorizacionesVenta.ts). Con una
 * autorización aprobada y vigente para ese cliente que cubra el descuento y el saldo, el
 * formulario deja de bloquear y la BD acepta la orden.
 */
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { TIPOS_PRENDA, describirVariante, type Taller, type TipoVenta, type MetodoPago, type Producto, type VarianteProducto } from "../data/modelo";
import { useErpData } from "../context/ErpDataContext";
import { useAuth } from "../context/AuthContext";
import { fechaISO, hoyISO } from "../lib/fechas";
import { calcularImportes } from "../lib/impuestos";
import DesgloseImportes from "./DesgloseImportes";
import SugerenciaFechaEntrega from "./SugerenciaFechaEntrega";
import CampoAutocompletar from "./CampoAutocompletar";
import ComisionEstimada, { textoDescuentoComision } from "./ComisionEstimada";
import { useMiComisionPct } from "../lib/metas";
import { sugerenciasProducto, useSugerenciasCliente, type ProductoSugerido } from "../lib/sugerenciasCaptura";
import PanelPoliticasVenta from "./PanelPoliticasVenta";
import { usePoliticasVenta } from "../lib/politicasVenta";
import SolicitarAutorizacionDialog from "./autorizaciones/SolicitarAutorizacionDialog";
import { autorizacionQueCubre, solicitarAutorizacion, useAutorizacionesAprobadas } from "../lib/autorizacionesVenta";
import {
  avisoBajoMinimo,
  bajoMinimo,
  minimoDe,
  partidasBajoMinimo,
  piezasMayoreo,
  precioSugerido,
  useListasPrecios,
  type PrecioCalculado,
} from "../lib/listasPrecios";
import { formatMonto } from "../lib/pagos";
import SelectorHilos from "./disenos/SelectorHilos";
import CalculadoraBordadoDialog from "./disenos/CalculadoraBordadoDialog";
import { Calculator } from "lucide-react";
import { useCatalogoHilos } from "../lib/hilos";
import {
  X,
  User,
  Package,
  Calendar,
  DollarSign,
  CreditCard,
  Plus,
  Trash2,
  ChevronDown,
  ChevronUp,
  Building2,
  Shirt,
  FileText,
  Phone,
  Mail,
  Search,
  Boxes,
  Percent,
  ShieldCheck,
  ShieldQuestion,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "./Card";

/**
 * Datos con los que se llena el formulario al abrirlo: editar una cotización o
 * convertirla en orden (ver lib/cotizaciones.ts).
 */
export interface CapturaInicial {
  cliente: string;
  clienteTelefono: string;
  clienteEmail: string;
  /** Solo cotización: fecha hasta la que es válida (AAAA-MM-DD). */
  vigencia?: string;
  descuento: number;
  notas: string;
  productos: ProductoCaptura[];
  /** Solo orden (p. ej. al retomar una orden autorizada). */
  fechaEntrega?: string;
  metodoPago?: MetodoPago;
  anticipo?: number;
}

/** Lo que entrega el formulario en modo cotización. */
export interface CotizacionCapturada {
  cliente: string;
  telefono: string;
  email: string;
  vigencia: string;
  descuento: number;
  notas: string;
  productos: ProductoCaptura[];
}

interface NuevaOrdenMultiProductoProps {
  isOpen: boolean;
  onClose: () => void;
  /**
   * Modo orden: recibe la orden construida (el folio lo asigna la BD).
   * Modo cotización: recibe una CotizacionCapturada.
   * Si devuelve false (no se guardó), el formulario queda abierto.
   */
  onSubmit: (datos: any) => Promise<boolean> | void;
  /** "cotizacion": sin anticipo ni método de pago, con vigencia y sin exigir stock. */
  modo?: "orden" | "cotizacion";
  /** Datos con que se llena el formulario cada vez que se abre con un valor nuevo. */
  inicial?: CapturaInicial | null;
  /** Título del encabezado (por omisión según el modo). */
  titulo?: string;
}

// Talleres en el orden real del flujo de producción.
const todosLosTalleres: Taller[] = [
  "diseno",
  "sublimacion",
  "corte",
  "costura",
  "bordado",
];

// Nombres legibles de cada taller.
const tallerLabels: Record<Taller, string> = {
  diseno: "Diseño",
  sublimacion: "Sublimación",
  corte: "Corte",
  costura: "Costura",
  bordado: "Bordado",
};

/**
 * Producto tal como se captura en el formulario. Los campos bordado* se guardan planos
 * y al enviar se convierten en el objeto `personalizacion`. En venta directa,
 * productoId/varianteId apuntan a la variante de inventario elegida: con ella la BD
 * descuenta el stock (trigger trg_inventario_salida).
 */
export type ProductoCaptura = {
  nombre: string;
  tipoPrenda: string;
  marca: string;
  /** Corte y manga de la variante de stock elegida (solo informativos). */
  corte?: string;
  manga?: string;
  talla: string;
  color: string;
  cantidad: number;
  precioUnitario: number;
  /**
   * Precio de lista antes de mayoreo / precio especial del cliente (listasPrecios.ts).
   * Si está definido, precioUnitario se recalcula al cambiar cantidad o cliente; al
   * escribir el precio a mano se borra.
   */
  precioLista?: number;
  /** Regla de precio aplicada ("Mayoreo 50+ pzs −5 %"…). */
  reglaPrecio?: string;
  tipoProduccion: "directa" | "fabricacion" | "comercializacion";
  talleres: Taller[];
  proveedorId?: string;
  productoId?: string;
  varianteId?: string;
  requiereBordado: boolean;
  bordadoUbicacion: "frente" | "espalda" | "bolsillo" | "personalizado";
  bordadoColores: string;
  bordadoNotas: string;
  /** Puntadas por pieza de la calculadora de bordado (solo para la fecha sugerida; no se guarda). */
  bordadoPuntadas?: number;
};

export const productoVacio = (): ProductoCaptura => ({
  nombre: "",
  tipoPrenda: "camisa",
  marca: "",
  talla: "",
  color: "",
  cantidad: 1,
  precioUnitario: 0,
  tipoProduccion: "fabricacion",
  talleres: ["corte", "costura"],
  requiereBordado: false,
  bordadoUbicacion: "bolsillo",
  bordadoColores: "",
  bordadoNotas: "",
});

/**
 * Tipo de venta de la orden según los tipos de producción de sus productos:
 * varios tipos distintos → "mixta"; un único tipo → ese mismo tipo.
 */
function tipoVentaDe(productos: ProductoCaptura[]): TipoVenta {
  const tipos = new Set(productos.map((p) => p.tipoProduccion));
  if (tipos.size > 1) return "mixta";
  if (tipos.has("directa")) return "directa";
  if (tipos.has("comercializacion")) return "comercializacion";
  return "fabricacion";
}

/** Fecha ISO de hoy + `dias` (vigencia por omisión de una cotización). */
function enDias(dias: number): string {
  const d = new Date();
  d.setDate(d.getDate() + dias);
  return fechaISO(d);
}

const formVacio = () => ({
  cliente: "",
  clienteTelefono: "",
  clienteEmail: "",
  fechaEntrega: "",
  /** Solo cotización: válida hasta (15 días por omisión). */
  vigencia: enDias(15),
  tipoVenta: "fabricacion" as TipoVenta,
  metodoPago: "transferencia" as MetodoPago,
  anticipo: 0,
  /** Descuento en pesos sobre el subtotal (antes de IVA). */
  descuento: 0,
  notas: "",
});

export default function NuevaOrdenMultiProducto({
  isOpen,
  onClose,
  onSubmit,
  modo = "orden",
  inicial = null,
  titulo,
}: NuevaOrdenMultiProductoProps) {
  const esCotizacion = modo === "cotizacion";
  // Proveedores reales de Supabase (se conserva el alias mockProveedores del prototipo).
  // `catalogo`: productos del inventario con sus variantes y stock (para venta directa).
  const { proveedores: mockProveedores, productos: catalogo, ordenes } = useErpData();
  // Catálogo de hilos (sql/diseno_organizacion.sql): sugiere hilos estandarizados y avisa si están agotados.
  const catalogoHilos = useCatalogoHilos();
  // Partida con la calculadora de bordado abierta (índice).
  const [calcBordado, setCalcBordado] = useState<number | null>(null);
  const { user } = useAuth();
  // Datos generales de la orden.
  const [formData, setFormData] = useState(formVacio);
  // Autocompletado: clientes conocidos y productos (historial del cliente, catálogo).
  const sugerenciasCliente = useSugerenciasCliente(isOpen, ordenes);
  const sugerenciasProd = useMemo(
    () => (isOpen ? sugerenciasProducto(formData.cliente, ordenes, catalogo) : []),
    [isOpen, formData.cliente, ordenes, catalogo]
  );

  // Lista de productos capturados; empieza con un producto vacío.
  const [productos, setProductos] = useState<ProductoCaptura[]>(() => [productoVacio()]);

  // Índices de los productos cuya tarjeta está desplegada (el primero empieza abierto).
  const [productosExpandidos, setProductosExpandidos] = useState<Set<number>>(
    new Set([0])
  );
  // Mientras se guarda, el botón queda deshabilitado (evita órdenes duplicadas).
  const [guardando, setGuardando] = useState(false);

  // Al abrir con datos iniciales (editar o convertir una cotización), el formulario
  // parte de ellos; sin datos iniciales conserva lo capturado (borrador al cancelar).
  useEffect(() => {
    if (!isOpen || !inicial) return;
    const lista = inicial.productos.length ? inicial.productos : [productoVacio()];
    setFormData({
      ...formVacio(),
      cliente: inicial.cliente,
      clienteTelefono: inicial.clienteTelefono,
      clienteEmail: inicial.clienteEmail,
      vigencia: inicial.vigencia || enDias(15),
      descuento: inicial.descuento,
      notas: inicial.notas,
      tipoVenta: tipoVentaDe(lista),
      ...(inicial.fechaEntrega ? { fechaEntrega: inicial.fechaEntrega } : {}),
      ...(inicial.metodoPago ? { metodoPago: inicial.metodoPago } : {}),
      ...(inicial.anticipo ? { anticipo: inicial.anticipo } : {}),
    });
    setProductos(lista);
    setProductosExpandidos(new Set(lista.map((_, i) => i)));
  }, [isOpen, inicial]);

  /** Deja el formulario en blanco (después de guardar). */
  const limpiar = () => {
    setFormData(formVacio());
    setProductos([productoVacio()]);
    setProductosExpandidos(new Set([0]));
  };

  // Importes de la orden: los precios son antes de IVA, así que el total a cobrar es
  // subtotal − descuento + IVA 16 % (mismo cálculo que la BD y que la factura).
  const importesOrden = calcularImportes(
    productos.map((p) => ({ cantidad: p.cantidad, precioUnitario: p.precioUnitario })),
    formData.descuento
  );
  const totalOrden = importesOrden.total;
  // Comisión del vendedor (sql/metas_comisiones.sql): cuánto gana y cuánto le quita el descuento.
  const comisionPct = useMiComisionPct(isOpen, user?.id, user?.rol);

  // Límite de crédito del cliente y tope de descuento (sql/politicas_venta.sql).
  const politicas = usePoliticasVenta({
    cliente: formData.cliente,
    metodoPago: formData.metodoPago,
    saldoNuevo: Math.max(totalOrden - formData.anticipo, 0),
    descuento: formData.descuento,
    subtotal: importesOrden.subtotal,
    activo: isOpen,
    // Una cotización no deja saldo: el crédito se revisa al convertirla en orden.
    revisarCredito: !esCotizacion,
  });

  // Mayoreo por cantidad, precio mínimo y precios especiales por cliente
  // (sql/listas_precios.sql, sql/mayoreo_precio_por_rango.sql).
  const listas = useListasPrecios(isOpen);
  // Precio negociado debajo del mínimo del producto: en una orden necesita autorización
  // (el admin primario está exento; en una cotización solo se avisa en cada partida).
  const debajoDelMinimo = partidasBajoMinimo(listas, productos);
  const avisoMinimo = esCotizacion || politicas.exento ? null : avisoBajoMinimo(debajoDelMinimo);

  // Autorizaciones del admin primario (sql/autorizaciones_venta.sql): solo en órdenes y
  // para quien está sujeto a las políticas.
  const puedePedirAutorizacion = !esCotizacion && (user?.rol === "vendedor" || user?.rol === "admin_secundario");
  const saldoNuevo = Math.max(totalOrden - formData.anticipo, 0);
  const aprobadas = useAutorizacionesAprobadas(user?.id, formData.cliente, isOpen && puedePedirAutorizacion);
  const necesita = {
    descuento: politicas.avisoDescuento ? formData.descuento : null,
    saldo: politicas.avisoCredito ? saldoNuevo : null,
    bajoMinimo: avisoMinimo ? bajoMinimo(listas, productos) : null,
  };
  const motivosBloqueo = [politicas.avisoDescuento, politicas.avisoCredito, avisoMinimo].filter((m): m is string => !!m);
  const bloqueoPoliticas = politicas.bloqueo ?? avisoMinimo;
  // Que el descuento supere el subtotal no se autoriza.
  const autorizable = puedePedirAutorizacion && formData.descuento <= importesOrden.subtotal;
  const autorizada = autorizable && bloqueoPoliticas ? autorizacionQueCubre(aprobadas, necesita) : undefined;
  const bloqueo = autorizada ? null : bloqueoPoliticas;
  const [pidiendoAutorizacion, setPidiendoAutorizacion] = useState(false);
  // El mayoreo cuenta todas las piezas del mismo producto en el documento.
  const reglaDe = (p: ProductoCaptura, lista: ProductoCaptura[] = productos, cliente = formData.cliente) =>
    precioSugerido(listas, {
      cliente,
      productoId: p.productoId,
      precioBase: p.precioLista ?? p.precioUnitario,
      cantidad: piezasMayoreo(p, lista),
    });
  /** Recalcula precio y regla de las partidas con precio de lista (cambió cantidad, producto o cliente). */
  const recalcularPrecios = (lista: ProductoCaptura[], cliente = formData.cliente): ProductoCaptura[] =>
    lista.map((p) => {
      if (p.precioLista == null) return p;
      const r = reglaDe(p, lista, cliente);
      return { ...p, precioUnitario: r.precio, reglaPrecio: r.regla ?? undefined };
    });

  // Al cambiar el cliente (o cargar las listas) se recalculan las partidas con precio de lista.
  useEffect(() => {
    if (!isOpen) return;
    setProductos((prev) => {
      const nuevos = recalcularPrecios(prev);
      return nuevos.some((p, i) => p.precioUnitario !== prev[i].precioUnitario || p.reglaPrecio !== prev[i].reglaPrecio)
        ? nuevos
        : prev;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, formData.cliente, listas]);

  if (!isOpen) return null;

  // Añade un producto vacío al final y lo deja desplegado para capturarlo.
  const agregarProducto = () => {
    setProductos([...productos, productoVacio()]);
    setProductosExpandidos(new Set([...productosExpandidos, productos.length]));
  };

  /**
   * Elimina un producto (siempre debe quedar al menos uno).
   * Nota: los índices desplegados posteriores no se recalculan tras borrar.
   */
  const eliminarProducto = (index: number) => {
    if (productos.length === 1) {
      toast.error("La orden debe tener al menos un producto");
      return;
    }
    // Al quitar piezas de un producto puede cambiar su mayoreo.
    setProductos(recalcularPrecios(productos.filter((_, i) => i !== index)));
    const nuevosExpandidos = new Set(productosExpandidos);
    nuevosExpandidos.delete(index);
    setProductosExpandidos(nuevosExpandidos);
  };

  /**
   * Actualiza un campo de un producto y recalcula el tipo de venta de la orden:
   *  - varios tipos de producción distintos → "mixta"
   *  - un único tipo → ese mismo tipo.
   */
  const actualizarProducto = (index: number, campo: string, valor: any) =>
    actualizarCampos(index, { [campo]: valor });

  /** Igual que actualizarProducto, pero cambia varios campos de una vez (sin mutar el estado). */
  const actualizarCampos = (index: number, cambios: Partial<ProductoCaptura>) => {
    // Precio escrito a mano: deja de seguir la lista de precios.
    const manual = "precioUnitario" in cambios && !("precioLista" in cambios);
    let nuevosProductos = productos.map((p, i) => {
      if (i !== index) return p;
      const nuevo = { ...p, ...cambios };
      return manual ? { ...nuevo, precioLista: undefined, reglaPrecio: undefined } : nuevo;
    });
    // Cambió cantidad, producto o precio de lista: el mayoreo de todas las partidas puede cambiar.
    if (["cantidad", "nombre", "productoId", "precioLista"].some((k) => k in cambios)) {
      nuevosProductos = recalcularPrecios(nuevosProductos);
    }
    // Auto-detectar tipo de venta basado en tipoProduccion
    setFormData({ ...formData, tipoVenta: tipoVentaDe(nuevosProductos) });
    setProductos(nuevosProductos);
  };

  /**
   * Cambia el tipo de producción. Al salir de venta directa se suelta la variante de
   * inventario elegida (los demás tipos se capturan a mano y no descuentan stock).
   */
  const cambiarTipoProduccion = (index: number, tipo: ProductoCaptura["tipoProduccion"]) => {
    const cambios: Partial<ProductoCaptura> = { tipoProduccion: tipo };
    if (tipo !== "directa") Object.assign(cambios, { productoId: undefined, varianteId: undefined });
    actualizarCampos(index, cambios);
  };

  /**
   * Piezas de una variante que aún quedan para el producto `index`: su stock menos lo
   * que ya apartaron otros productos de esta misma orden con la misma variante.
   */
  const disponibleVariante = (varianteId: string, index: number) => {
    const variante = catalogo.flatMap((p) => p.variantes).find((v) => v.id === varianteId);
    if (!variante) return 0;
    const apartado = productos.reduce(
      (s, p, i) => (i !== index && p.varianteId === varianteId ? s + (p.cantidad || 0) : s),
      0
    );
    return Math.max(variante.stock - apartado, 0);
  };

  // Llena el producto con los datos de la variante de inventario elegida.
  const elegirVariante = (index: number, producto: Producto, variante: VarianteProducto) => {
    const disponible = disponibleVariante(variante.id, index);
    const cantidad = esCotizacion
      ? Math.max(productos[index].cantidad || 1, 1)
      : Math.min(Math.max(productos[index].cantidad || 1, 1), disponible);
    // Precio de la variante (con su sobreprecio por talla); actualizarCampos lo ajusta
    // por mayoreo / precio del cliente.
    const precioLista = variante.precio || producto.precio;
    actualizarCampos(index, {
      precioLista,
      productoId: producto.id,
      varianteId: variante.id,
      nombre: producto.nombre,
      tipoPrenda: producto.tipo,
      corte: variante.corte || undefined,
      manga: variante.manga || undefined,
      talla: variante.talla,
      color: variante.color,
      precioUnitario: precioLista,
      // En una cotización no se aparta stock: la cantidad no se limita a lo disponible.
      cantidad,
    });
  };

  /**
   * Fabricación / comercialización: llena la partida con una variante del producto del
   * catálogo (talla, color, corte, manga, marca y precio), igual que en venta directa
   * pero sin apartar stock (no se guarda la variante) ni limitar la cantidad.
   */
  const elegirVarianteCatalogo = (index: number, producto: Producto, variante: VarianteProducto) => {
    const precioLista = variante.precio || producto.precio;
    actualizarCampos(index, {
      productoId: producto.id,
      varianteId: undefined,
      nombre: producto.nombre,
      tipoPrenda: producto.tipo,
      corte: variante.corte || undefined,
      manga: variante.manga || undefined,
      talla: variante.talla,
      color: variante.color,
      marca: marcaDe(producto),
      ...(precioLista > 0 ? { precioLista, precioUnitario: precioLista } : {}),
    });
  };

  /**
   * Llena la partida con un producto sugerido: lo que el cliente pidió antes (prenda,
   * talla, color, corte, marca, bordado, talleres y último precio) o un producto del
   * catálogo (con su precio de lista). La cantidad capturada no se toca.
   */
  const elegirSugerido = (index: number, s: ProductoSugerido) => {
    const actual = productos[index];
    if (s.origen === "catalogo") {
      const p = s.producto;
      // Talla, color, corte y manga: si el producto solo tiene una opción se toma; si la
      // que ya estaba capturada existe en el producto se conserva; si no, se limpia para
      // que no quede la del producto anterior.
      const opcion = (opciones: string[], actualValor: string | undefined) =>
        opciones.length === 1 ? opciones[0] : actualValor && opciones.includes(actualValor) ? actualValor : "";
      const talla = opcion(p.tallas, actual.talla);
      const color = opcion(p.colores, actual.color);
      const corte = opcion(p.cortes, actual.corte) || undefined;
      const manga = opcion(p.mangas, actual.manga) || undefined;
      // Precio de la variante que coincide (con su sobreprecio por talla), o el del producto.
      const variante = talla && color
        ? p.variantes.find(
            (v) => v.talla === talla && v.color === color && (!corte || v.corte === corte) && (!manga || v.manga === manga)
          )
        : undefined;
      const precio = variante?.precio || p.precio;
      actualizarCampos(index, {
        nombre: p.nombre,
        tipoPrenda: p.tipo,
        productoId: p.id,
        varianteId: undefined,
        talla,
        color,
        corte,
        manga,
        marca: marcaDe(p),
        ...(precio > 0 ? { precioLista: precio, precioUnitario: precio } : {}),
      });
      return;
    }
    const h = s.partida;
    const pers = h.personalizacion;
    // Una partida de stock (venta directa) se toma como referencia, sin apartar su variante.
    const tipo = h.tipoProduccion === "directa" ? actual.tipoProduccion : h.tipoProduccion;
    actualizarCampos(index, {
      nombre: h.nombre,
      tipoPrenda: h.tipoPrenda || actual.tipoPrenda,
      marca: h.marca ?? "",
      corte: h.corte || undefined,
      manga: h.manga || undefined,
      talla: h.talla ?? "",
      color: h.color ?? "",
      tipoProduccion: tipo,
      ...(tipo !== "directa" ? { varianteId: undefined, productoId: h.productoId } : {}),
      ...(tipo === h.tipoProduccion && h.talleres?.length ? { talleres: h.talleres } : {}),
      ...(tipo === "comercializacion" && h.proveedorId ? { proveedorId: h.proveedorId } : {}),
      requiereBordado: !!pers?.lugarBordado,
      ...(pers?.lugarBordado
        ? {
            bordadoUbicacion: pers.lugarBordado,
            bordadoColores: (pers.coloresHilo ?? []).join(", "),
            bordadoNotas: pers.notas ?? "",
          }
        : {}),
      // El precio que se le dio la última vez (escrito, no de lista).
      precioUnitario: h.precioUnitario,
      precioLista: undefined,
      reglaPrecio: undefined,
    });
  };

  // Activa/desactiva un taller en un producto, manteniendo el orden oficial del flujo.
  const toggleTaller = (indexProducto: number, taller: Taller) => {
    const producto = productos[indexProducto];
    const talleres = producto.talleres.includes(taller)
      ? producto.talleres.filter((t) => t !== taller)
      : [...producto.talleres, taller].sort(
          (a, b) => todosLosTalleres.indexOf(a) - todosLosTalleres.indexOf(b)
        );
    actualizarProducto(indexProducto, "talleres", talleres);
  };

  // Despliega o pliega la tarjeta de un producto.
  const toggleExpandido = (index: number) => {
    const nuevosExpandidos = new Set(productosExpandidos);
    if (nuevosExpandidos.has(index)) {
      nuevosExpandidos.delete(index);
    } else {
      nuevosExpandidos.add(index);
    }
    setProductosExpandidos(nuevosExpandidos);
  };

  // Un anticipo mayor al total dejaría el saldo pendiente en negativo.
  const anticipoExcedido = formData.anticipo > totalOrden;

  /**
   * Construye el objeto orden y lo envía al padre. Reglas:
   *  - Venta directa nace como "completed"; el resto como "pending".
   *  - Estado de pago según el anticipo: ≥ total → liquidado; > 0 → anticipo; 0 → pendiente.
   *  - Si hay anticipo se registra como primer pago (con concepto y porcentaje).
   *  - Cada producto arranca con progreso "pending" en todos sus talleres.
   */
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (guardando) return;

    const total = totalOrden;
    const anticipo = formData.anticipo;

    // Límite de crédito y tope de descuento (la BD vuelve a validarlos al guardar).
    if (bloqueo) {
      toast.error(esCotizacion ? "No se puede guardar la cotización" : "No se puede crear la orden", {
        description: bloqueo,
      });
      return;
    }

    /** Entrega los datos al padre; si se guardaron, limpia y cierra el formulario. */
    const enviar = async (datos: unknown) => {
      setGuardando(true);
      try {
        const ok = await onSubmit(datos);
        if (ok !== false) {
          limpiar();
          onClose();
        }
      } finally {
        setGuardando(false);
      }
    };

    // Cotización: no hay anticipo ni se aparta stock; solo se pide elegir la prenda
    // de inventario en los productos de venta directa.
    if (esCotizacion) {
      const sinPrenda = productos.findIndex((p) => p.tipoProduccion === "directa" && !p.varianteId);
      if (sinPrenda >= 0) {
        toast.error(`Producto ${sinPrenda + 1}: selecciona del inventario la prenda a cotizar`);
        setProductosExpandidos(new Set([...productosExpandidos, sinPrenda]));
        return;
      }
      const cotizacion: CotizacionCapturada = {
        cliente: formData.cliente.trim(),
        telefono: formData.clienteTelefono.trim(),
        email: formData.clienteEmail.trim(),
        vigencia: formData.vigencia,
        descuento: importesOrden.descuento,
        notas: formData.notas,
        productos,
      };
      await enviar(cotizacion);
      return;
    }

    // El anticipo no puede superar el total: si el cliente entrega más dinero, solo se
    // registra el total y el excedente se le devuelve como cambio.
    if (anticipo > total) {
      toast.error(
        `El anticipo ($${anticipo.toLocaleString()}) no puede ser mayor al total de la orden ($${total.toLocaleString()})`
      );
      return;
    }

    // Venta directa: cada producto debe salir del inventario y no exceder lo disponible.
    for (const [i, p] of productos.entries()) {
      if (p.tipoProduccion !== "directa") continue;
      if (!p.varianteId) {
        toast.error(`Producto ${i + 1}: selecciona del inventario el producto en stock a vender`);
        setProductosExpandidos(new Set([...productosExpandidos, i]));
        return;
      }
      const disponible = disponibleVariante(p.varianteId, i);
      if (p.cantidad > disponible) {
        toast.error(`Producto ${i + 1} (${p.nombre}): solo hay ${disponible} pieza(s) disponibles`);
        setProductosExpandidos(new Set([...productosExpandidos, i]));
        return;
      }
    }

    const nuevaOrden = {
      vendedor: user?.nombre || "Usuario",
      vendedorId: user?.id || "0",
      cliente: formData.cliente,
      clienteTelefono: formData.clienteTelefono.trim(),
      clienteEmail: formData.clienteEmail.trim(),
      // Folio provisional; ErpDataContext.crearOrden no lo usa (la BD genera el real).
      numero: `ORD-2026-${String(Date.now()).slice(-3)}`,
      fechaCreacion: hoyISO(),
      fechaEntrega: formData.fechaEntrega,
      tipoVenta: formData.tipoVenta,
      estado: formData.tipoVenta === "directa" ? "completed" : "pending",
      metodoPago: formData.metodoPago,
      estadoPago:
        anticipo >= total
          ? "liquidado"
          : anticipo > 0
          ? "anticipo"
          : "pendiente",
      subtotal: importesOrden.subtotal,
      descuento: importesOrden.descuento,
      iva: importesOrden.iva,
      total,
      anticipo,
      pagos:
        anticipo > 0
          ? [
              {
                monto: anticipo,
                fecha: hoyISO(),
                metodo: formData.metodoPago,
                concepto:
                  anticipo >= total
                    ? "Pago total"
                    : `Anticipo ${Math.round((anticipo / total) * 100)}%`,
              },
            ]
          : [],
      productos: productos.map((p, i) => {
        // La venta directa es producto terminado: no pasa por talleres (aunque el estado
        // conserve los talleres por defecto, que solo se ocultan en pantalla).
        const directa = p.tipoProduccion === "directa";
        const talleres = directa ? [] : p.talleres;
        return {
        id: `p${i}`,
        nombre: p.nombre,
        tipoPrenda: p.tipoPrenda as any,
        marca: p.marca || undefined,
        talla: p.talla,
        color: p.color,
        cantidad: p.cantidad,
        precioUnitario: p.precioUnitario,
        tipoProduccion: p.tipoProduccion,
        talleres,
        progreso: Object.fromEntries(talleres.map((t) => [t, "pending"])),
        productoId: directa ? p.productoId : undefined,
        varianteId: directa ? p.varianteId : undefined,
        proveedorId: p.proveedorId || undefined,
        proveedorNombre: p.proveedorId
          ? mockProveedores.find((pr) => pr.id === p.proveedorId)?.nombre
          : undefined,
        // Los colores de hilo se escriben separados por comas: "Azul, Blanco" → ["Azul", "Blanco"].
        personalizacion: p.requiereBordado
          ? {
              lugarBordado: p.bordadoUbicacion,
              coloresHilo: p.bordadoColores
                .split(",")
                .map((c) => c.trim())
                .filter((c) => c),
              notas: p.bordadoNotas || undefined,
            }
          : undefined,
        };
      }),
      notas: formData.notas || undefined,
    };

    // Si la BD rechaza la orden (p. ej. por las políticas de venta), el formulario
    // queda abierto con lo capturado para corregirlo.
    await enviar(nuevaOrden);
  };

  // Colores de la etiqueta del tipo de venta mostrada en el encabezado.
  const getTipoVentaColor = (tipo: TipoVenta) => {
    switch (tipo) {
      case "directa":
        return "bg-orange-500/10 text-orange-600 dark:text-orange-400 border-orange-500";
      case "fabricacion":
        return "bg-green-500/10 text-green-600 dark:text-green-400 border-green-500";
      case "comercializacion":
        return "bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500";
      case "mixta":
        return "bg-purple-500/10 text-purple-600 dark:text-purple-400 border-purple-500";
    }
  };

  return (
    // Overlay oscuro a pantalla completa con la ventana modal centrada.
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-background rounded-lg shadow-xl max-w-6xl w-full max-h-[90vh] overflow-y-auto">
        {/* Encabezado fijo: título, etiqueta del tipo de venta calculado y botón cerrar */}
        <div className="sticky top-0 bg-background border-b border-border px-6 py-4 flex items-center justify-between z-10">
          <div className="flex items-center gap-3">
            <h2>{titulo ?? (esCotizacion ? "Nueva Cotización" : "Nueva Orden de Producción")}</h2>
            <span
              className={`inline-flex items-center px-3 py-1 rounded-full text-sm font-medium border-2 ${getTipoVentaColor(
                formData.tipoVenta
              )}`}
            >
              {formData.tipoVenta === "directa"
                ? "Venta Directa"
                : formData.tipoVenta === "fabricacion"
                ? "Fabricación"
                : formData.tipoVenta === "comercializacion"
                ? "Comercialización"
                : "Venta Mixta"}
            </span>
          </div>
          <button
            onClick={onClose}
            aria-label="Cerrar"
            className="p-2 hover:bg-secondary rounded-lg transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-6">
          {/* Información General */}
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Información General</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium mb-2">
                    <User className="w-4 h-4 inline mr-2" />
                    Cliente *
                  </label>
                  <CampoAutocompletar
                    required
                    value={formData.cliente}
                    onChange={(cliente) => setFormData({ ...formData, cliente })}
                    sugerencias={sugerenciasCliente}
                    onElegir={(s) =>
                      setFormData({
                        ...formData,
                        cliente: s.dato.nombre,
                        // Se toman sus datos de contacto; si no tiene, se respeta lo escrito.
                        clienteTelefono: s.dato.telefono || formData.clienteTelefono,
                        clienteEmail: s.dato.email || formData.clienteEmail,
                      })
                    }
                    mostrarVacio={false}
                    placeholder="Escribe nombre, RFC o teléfono"
                    pie="Elige un cliente para llenar su teléfono y correo, o escribe uno nuevo."
                    className="w-full px-4 py-2 bg-secondary rounded-lg border border-transparent focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-2">
                    <Phone className="w-4 h-4 inline mr-2" />
                    Teléfono de Contacto{esCotizacion ? "" : " *"}
                  </label>
                  <input
                    type="tel"
                    required={!esCotizacion}
                    value={formData.clienteTelefono}
                    onChange={(e) =>
                      setFormData({ ...formData, clienteTelefono: e.target.value })
                    }
                    placeholder="Ej: 55 1234 5678"
                    className="w-full px-4 py-2 bg-secondary rounded-lg border border-transparent focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-2">
                    <Mail className="w-4 h-4 inline mr-2" />
                    Correo Electrónico{esCotizacion ? "" : " *"}
                  </label>
                  <input
                    type="email"
                    required={!esCotizacion}
                    value={formData.clienteEmail}
                    onChange={(e) =>
                      setFormData({ ...formData, clienteEmail: e.target.value })
                    }
                    placeholder="contacto@empresa.com"
                    className="w-full px-4 py-2 bg-secondary rounded-lg border border-transparent focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                  />
                </div>
                {esCotizacion ? (
                  <div>
                    <label htmlFor="no-vigencia" className="block text-sm font-medium mb-2">
                      <Calendar className="w-4 h-4 inline mr-2" />
                      Válida hasta *
                    </label>
                    <input
                      id="no-vigencia"
                      type="date"
                      required
                      min={hoyISO()}
                      value={formData.vigencia}
                      onChange={(e) => setFormData({ ...formData, vigencia: e.target.value })}
                      className="w-full px-4 py-2 bg-secondary rounded-lg border border-transparent focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                    />
                  </div>
                ) : (
                <div>
                  <label className="block text-sm font-medium mb-2">
                    <Calendar className="w-4 h-4 inline mr-2" />
                    Fecha de Entrega *
                  </label>
                  <input
                    type="date"
                    required
                    min={hoyISO()}
                    value={formData.fechaEntrega}
                    onChange={(e) =>
                      setFormData({ ...formData, fechaEntrega: e.target.value })
                    }
                    className="w-full px-4 py-2 bg-secondary rounded-lg border border-transparent focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                  />
                  {/* Fecha que permite la carga actual de los talleres (sql/carga_talleres.sql) */}
                  {isOpen && (
                    <SugerenciaFechaEntrega
                      productos={productos}
                      fechaElegida={formData.fechaEntrega}
                      onUsar={(fecha) => setFormData((f) => ({ ...f, fechaEntrega: fecha }))}
                    />
                  )}
                </div>
                )}
                {/* Cobro: solo en órdenes (la cotización no recibe pagos) */}
                {!esCotizacion && (
                <>
                <div>
                  <label className="block text-sm font-medium mb-2">
                    <CreditCard className="w-4 h-4 inline mr-2" />
                    Método de Pago *
                  </label>
                  <select
                    required
                    value={formData.metodoPago}
                    onChange={(e) =>
                      setFormData({
                        ...formData,
                        metodoPago: e.target.value as MetodoPago,
                      })
                    }
                    className="w-full px-4 py-2 bg-secondary rounded-lg border border-transparent focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                  >
                    <option value="efectivo">💵 Efectivo</option>
                    <option value="transferencia">🏦 Transferencia</option>
                    <option value="tarjeta">💳 Tarjeta</option>
                    <option value="credito">📄 Crédito</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium mb-2">
                    <DollarSign className="w-4 h-4 inline mr-2" />
                    Anticipo
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={formData.anticipo}
                    aria-invalid={anticipoExcedido}
                    aria-describedby={anticipoExcedido ? "anticipo-error" : undefined}
                    // Si el campo queda vacío (NaN) se toma como 0.
                    onChange={(e) =>
                      setFormData({
                        ...formData,
                        anticipo: parseFloat(e.target.value) || 0,
                      })
                    }
                    className={`w-full px-4 py-2 bg-secondary rounded-lg border focus:outline-none focus:ring-2 ${
                      anticipoExcedido
                        ? "border-red-500 focus:ring-red-500/20"
                        : "border-transparent focus:border-primary focus:ring-primary/20"
                    }`}
                  />
                  {anticipoExcedido && (
                    <p id="anticipo-error" className="mt-1 text-xs text-red-600 dark:text-red-400">
                      No puede ser mayor al total (${totalOrden.toLocaleString()}).{" "}
                      <button
                        type="button"
                        onClick={() => setFormData({ ...formData, anticipo: totalOrden })}
                        className="underline font-medium"
                      >
                        Cobrar el total
                      </button>
                    </p>
                  )}
                </div>
                </>
                )}
                <div>
                  <label htmlFor="no-descuento" className="block text-sm font-medium mb-2">
                    <Percent className="w-4 h-4 inline mr-2" />
                    Descuento ($, antes de IVA)
                  </label>
                  <input
                    id="no-descuento"
                    type="number"
                    min="0"
                    step="0.01"
                    value={formData.descuento}
                    aria-invalid={!!politicas.avisoDescuento}
                    onChange={(e) =>
                      setFormData({ ...formData, descuento: parseFloat(e.target.value) || 0 })
                    }
                    className={`w-full px-4 py-2 bg-secondary rounded-lg border focus:outline-none focus:ring-2 ${
                      politicas.avisoDescuento && !politicas.exento
                        ? "border-red-500 focus:ring-red-500/20"
                        : "border-transparent focus:border-primary focus:ring-primary/20"
                    }`}
                  />
                  <p className="mt-1 text-xs text-muted-foreground">
                    {politicas.exento
                      ? `Tope para vendedores: ${politicas.descuentoMax} % del subtotal.`
                      : `Máximo ${politicas.descuentoMax} % del subtotal.`}{" "}
                    {textoDescuentoComision(importesOrden, comisionPct)}
                  </p>
                </div>
              </div>
              <PanelPoliticasVenta
                politicas={politicas}
                cliente={formData.cliente}
                metodoPago={formData.metodoPago}
              />
              {/* Precio negociado debajo del mínimo (sql/mayoreo_precio_por_rango.sql) */}
              {avisoMinimo && !autorizada && (
                <p role="alert" className="rounded-lg px-3 py-2 text-sm bg-status-pending-bg text-status-pending-text">
                  {avisoMinimo}
                </p>
              )}
              {autorizada && (
                <p
                  role="status"
                  className="flex items-start gap-2 rounded-lg px-3 py-2 text-sm bg-status-completed-bg text-status-completed-text"
                >
                  <ShieldCheck className="w-4 h-4 mt-0.5 flex-shrink-0" />
                  <span>
                    Autorizado por {autorizada.resueltaPor ?? "el administrador"}
                    {autorizada.descuento != null && ` · descuento hasta ${formatMonto(autorizada.descuento)}`}
                    {autorizada.saldo != null && ` · saldo hasta ${formatMonto(autorizada.saldo)}`}
                    {autorizada.bajoMinimo != null && ` · debajo del mínimo hasta ${formatMonto(autorizada.bajoMinimo)}`}
                    {autorizada.vence && ` · vigente hasta el ${autorizada.vence.split("-").reverse().join("/")}`}. Ya puedes
                    crear la orden.
                  </span>
                </p>
              )}
              {autorizable && bloqueo && (
                <button
                  type="button"
                  onClick={() => setPidiendoAutorizacion(true)}
                  className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-primary text-primary hover:bg-primary/10 text-sm"
                >
                  <ShieldQuestion className="w-4 h-4" />
                  Solicitar autorización al administrador
                </button>
              )}
            </CardContent>
          </Card>

          {/* Productos: lista de tarjetas plegables + total y saldo */}
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle className="text-lg">
                  Productos ({productos.length})
                </CardTitle>
                <button
                  type="button"
                  onClick={agregarProducto}
                  className="flex items-center gap-2 px-3 py-1.5 bg-primary text-primary-foreground rounded-lg hover:bg-primary/90 transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  Agregar Producto
                </button>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {productos.map((producto, index) => {
                const expandido = productosExpandidos.has(index);
                const directa = producto.tipoProduccion === "directa";
                // Piezas que se pueden vender de la variante elegida (solo venta directa).
                const disponible =
                  directa && producto.varianteId
                    ? disponibleVariante(producto.varianteId, index)
                    : undefined;
                // Producto del catálogo elegido: sus tallas y colores se ofrecen como opciones.
                const delCatalogo = !directa && producto.productoId
                  ? catalogo.find((p) => p.id === producto.productoId)
                  : undefined;
                return (
                  <div
                    key={index}
                    // Sin overflow-hidden: las sugerencias del nombre se despliegan por encima.
                    className="border border-border rounded-lg"
                  >
                    {/* Cabecera clicable del producto: resumen (nombre, unidades, importe) */}
                    <div
                      className={`flex items-center justify-between p-4 bg-secondary cursor-pointer rounded-t-lg ${expandido ? "" : "rounded-b-lg"}`}
                      onClick={() => toggleExpandido(index)}
                    >
                      <div className="flex items-center gap-3">
                        <Package className="w-5 h-5 text-primary" />
                        <div>
                          <p className="font-medium">
                            Producto {index + 1}
                            {producto.nombre && `: ${producto.nombre}`}
                          </p>
                          <p className="text-sm text-muted-foreground">
                            {producto.cantidad || 0} uds •{" $"}
                            {(
                              producto.cantidad * producto.precioUnitario
                            ).toLocaleString()}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        {productos.length > 1 && (
                          <button
                            type="button"
                            onClick={(e) => {
                              // Evita que el clic también pliegue/despliegue la tarjeta.
                              e.stopPropagation();
                              eliminarProducto(index);
                            }}
                            className="p-2 text-status-pending hover:bg-status-pending-bg rounded-lg transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                        {expandido ? (
                          <ChevronUp className="w-5 h-5" />
                        ) : (
                          <ChevronDown className="w-5 h-5" />
                        )}
                      </div>
                    </div>

                    {/* Campos del producto (solo si la tarjeta está desplegada) */}
                    {expandido && (
                      <div className="p-4 space-y-4">
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                          {directa ? (
                            // Venta directa: el producto sale del inventario, no se captura.
                            <div className="md:col-span-2">
                              <p className="block text-sm font-medium mb-2">
                                Producto en Inventario *
                              </p>
                              <p className="text-sm text-muted-foreground">
                                {esCotizacion
                                  ? producto.varianteId
                                    ? "La cotización no aparta stock; se revisa al convertirla en orden."
                                    : "Elige abajo la prenda en existencia que se va a cotizar."
                                  : producto.varianteId
                                  ? "Se descontará del stock al crear la orden."
                                  : "Elige abajo la prenda en existencia que se va a vender."}
                              </p>
                            </div>
                          ) : (
                          <div className="md:col-span-2">
                            <label className="block text-sm font-medium mb-2">
                              Nombre del Producto *
                            </label>
                            <CampoAutocompletar
                              required
                              value={producto.nombre}
                              onChange={(nombre) =>
                                // Escrito a mano: deja de apuntar al producto del catálogo elegido.
                                actualizarCampos(index, producto.productoId ? { nombre, productoId: undefined } : { nombre })
                              }
                              sugerencias={sugerenciasProd}
                              onElegir={(s) => elegirSugerido(index, s.dato)}
                              placeholder={formData.cliente.trim() ? "Busca lo que ya pidió el cliente o en el catálogo" : "Busca en el catálogo o escribe el producto"}
                              pie="Al elegir se llenan prenda, talla, color, bordado y precio; la cantidad no cambia."
                              className="w-full px-4 py-2 bg-secondary rounded-lg border border-transparent focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                            />
                          </div>
                          )}
                          <div>
                            <label className="block text-sm font-medium mb-2">
                              Tipo de Producción *
                            </label>
                            <select
                              required
                              value={producto.tipoProduccion}
                              onChange={(e) =>
                                cambiarTipoProduccion(
                                  index,
                                  e.target.value as ProductoCaptura["tipoProduccion"]
                                )
                              }
                              className="w-full px-4 py-2 bg-secondary rounded-lg border border-transparent focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                            >
                              <option value="directa">Venta Directa</option>
                              <option value="fabricacion">Fabricación</option>
                              <option value="comercializacion">
                                Comercialización
                              </option>
                            </select>
                          </div>
                        </div>

                        {directa ? (
                          <SelectorStock
                            catalogo={catalogo}
                            seleccion={producto}
                            disponibleVariante={(varianteId) => disponibleVariante(varianteId, index)}
                            onElegir={(p, v) => elegirVariante(index, p, v)}
                            onCambiar={() =>
                              actualizarCampos(index, { productoId: undefined, varianteId: undefined, corte: undefined, manga: undefined })
                            }
                          />
                        ) : (
                        <>
                        {delCatalogo && delCatalogo.variantes.length > 0 && (
                          <SelectorVarianteCatalogo
                            producto={delCatalogo}
                            seleccion={producto}
                            onElegir={(v) => elegirVarianteCatalogo(index, delCatalogo, v)}
                          />
                        )}
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                          <div>
                            <label className="block text-sm font-medium mb-2">
                              Tipo de Prenda *
                            </label>
                            <select
                              required
                              value={producto.tipoPrenda}
                              onChange={(e) =>
                                actualizarProducto(index, "tipoPrenda", e.target.value)
                              }
                              className="w-full px-4 py-2 bg-secondary rounded-lg border border-transparent focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                            >
                              {TIPOS_PRENDA.map((t) => (
                                <option key={t.valor} value={t.valor}>
                                  {t.etiqueta}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="block text-sm font-medium mb-2">
                              Talla *
                            </label>
                            <input
                              type="text"
                              required
                              list={delCatalogo?.tallas.length ? `tallas-${index}` : undefined}
                              value={producto.talla}
                              onChange={(e) =>
                                actualizarProducto(index, "talla", e.target.value)
                              }
                              className="w-full px-4 py-2 bg-secondary rounded-lg border border-transparent focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                            />
                            {delCatalogo && delCatalogo.tallas.length > 0 && (
                              <datalist id={`tallas-${index}`}>
                                {delCatalogo.tallas.map((t) => (
                                  <option key={t} value={t} />
                                ))}
                              </datalist>
                            )}
                          </div>
                          <div>
                            <label className="block text-sm font-medium mb-2">
                              Color *
                            </label>
                            <input
                              type="text"
                              required
                              list={delCatalogo?.colores.length ? `colores-${index}` : undefined}
                              value={producto.color}
                              onChange={(e) =>
                                actualizarProducto(index, "color", e.target.value)
                              }
                              className="w-full px-4 py-2 bg-secondary rounded-lg border border-transparent focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                            />
                            {delCatalogo && delCatalogo.colores.length > 0 && (
                              <datalist id={`colores-${index}`}>
                                {delCatalogo.colores.map((c) => (
                                  <option key={c} value={c} />
                                ))}
                              </datalist>
                            )}
                          </div>
                          <div>
                            <label className="block text-sm font-medium mb-2">
                              Marca
                            </label>
                            <input
                              type="text"
                              value={producto.marca}
                              onChange={(e) =>
                                actualizarProducto(index, "marca", e.target.value)
                              }
                              className="w-full px-4 py-2 bg-secondary rounded-lg border border-transparent focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                            />
                          </div>
                        </div>
                        </>
                        )}

                        <div className="grid grid-cols-2 gap-4">
                          <div>
                            <label className="block text-sm font-medium mb-2">
                              Cantidad *
                              {disponible !== undefined && (
                                <span className="ml-2 font-normal text-muted-foreground">
                                  (disponibles: {disponible})
                                </span>
                              )}
                            </label>
                            <input
                              type="number"
                              required
                              min="1"
                              // Venta directa: no se puede vender más de lo que hay en stock
                              // (en una cotización sí se puede cotizar más).
                              max={esCotizacion ? undefined : disponible}
                              value={producto.cantidad}
                              onChange={(e) =>
                                actualizarProducto(
                                  index,
                                  "cantidad",
                                  parseInt(e.target.value)
                                )
                              }
                              className="w-full px-4 py-2 bg-secondary rounded-lg border border-transparent focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                            />
                          </div>
                          <div>
                            <label className="block text-sm font-medium mb-2">
                              Precio Unitario *
                            </label>
                            <input
                              type="number"
                              required
                              min="0"
                              step="0.01"
                              value={producto.precioUnitario}
                              onChange={(e) =>
                                actualizarProducto(
                                  index,
                                  "precioUnitario",
                                  parseFloat(e.target.value)
                                )
                              }
                              className="w-full px-4 py-2 bg-secondary rounded-lg border border-transparent focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                            />
                            <AvisoPrecioLista
                              producto={producto}
                              calculo={reglaDe(producto)}
                              minimo={minimoDe(listas, producto.productoId)}
                              onAplicar={(precioLista, precio, regla) =>
                                actualizarCampos(index, { precioLista, precioUnitario: precio, reglaPrecio: regla })
                              }
                              onQuitar={() =>
                                actualizarCampos(index, {
                                  precioLista: undefined,
                                  reglaPrecio: undefined,
                                  precioUnitario: producto.precioLista ?? producto.precioUnitario,
                                })
                              }
                            />
                          </div>
                        </div>

                        {/* Proveedor: solo para productos de comercialización (se compran a terceros) */}
                        {producto.tipoProduccion === "comercializacion" && (
                          <div>
                            <label className="block text-sm font-medium mb-2">
                              <Building2 className="w-4 h-4 inline mr-2" />
                              Proveedor
                            </label>
                            <select
                              value={producto.proveedorId || ""}
                              onChange={(e) =>
                                actualizarProducto(
                                  index,
                                  "proveedorId",
                                  e.target.value
                                )
                              }
                              className="w-full px-4 py-2 bg-secondary rounded-lg border border-transparent focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                            >
                              <option value="">Seleccionar proveedor</option>
                              {mockProveedores.map((prov) => (
                                <option key={prov.id} value={prov.id}>
                                  {prov.nombre}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}

                        {/* Talleres: no aplican a la venta directa (producto ya terminado) */}
                        {producto.tipoProduccion !== "directa" && (
                          <div>
                            <label className="block text-sm font-medium mb-2">
                              Talleres del Flujo de Producción
                            </label>
                            <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
                              {todosLosTalleres.map((taller) => (
                                <label
                                  key={taller}
                                  className={`flex items-center gap-2 p-2 rounded-lg border-2 cursor-pointer transition-all text-sm ${
                                    producto.talleres.includes(taller)
                                      ? "border-primary bg-primary/10"
                                      : "border-border hover:border-primary/50"
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={producto.talleres.includes(taller)}
                                    onChange={() => toggleTaller(index, taller)}
                                    className="w-4 h-4"
                                  />
                                  <span>{tallerLabels[taller]}</span>
                                </label>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Bordado: solo si el flujo incluye el taller de bordado */}
                        {producto.talleres.includes("bordado") && (
                          <div className="p-4 border border-border rounded-lg space-y-3">
                            <div className="flex items-center gap-2">
                              <input
                                type="checkbox"
                                id={`bordado-${index}`}
                                checked={producto.requiereBordado}
                                onChange={(e) =>
                                  actualizarProducto(
                                    index,
                                    "requiereBordado",
                                    e.target.checked
                                  )
                                }
                                className="w-4 h-4"
                              />
                              <label
                                htmlFor={`bordado-${index}`}
                                className="font-medium cursor-pointer flex items-center gap-2"
                              >
                                <Shirt className="w-4 h-4 text-primary" />
                                Configurar Bordado
                              </label>
                              {producto.requiereBordado && (
                                <button
                                  type="button"
                                  onClick={() => setCalcBordado(index)}
                                  className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm hover:bg-secondary"
                                >
                                  <Calculator className="w-4 h-4 text-primary" /> Calcular precio del bordado
                                </button>
                              )}
                            </div>

                            {producto.requiereBordado && (
                              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2">
                                <div>
                                  <label className="block text-sm mb-1">
                                    Ubicación
                                  </label>
                                  <select
                                    value={producto.bordadoUbicacion}
                                    onChange={(e) =>
                                      actualizarProducto(
                                        index,
                                        "bordadoUbicacion",
                                        e.target.value
                                      )
                                    }
                                    className="w-full px-3 py-2 bg-secondary rounded-lg text-sm"
                                  >
                                    <option value="frente">Frente</option>
                                    <option value="espalda">Espalda</option>
                                    <option value="bolsillo">Bolsillo</option>
                                    <option value="personalizado">
                                      Personalizado
                                    </option>
                                  </select>
                                </div>
                                <div>
                                  <label className="block text-sm mb-1">
                                    Colores de Hilo
                                  </label>
                                  <input
                                    type="text"
                                    value={producto.bordadoColores}
                                    onChange={(e) =>
                                      actualizarProducto(
                                        index,
                                        "bordadoColores",
                                        e.target.value
                                      )
                                    }
                                    placeholder="Ej: Azul, Blanco"
                                    className="w-full px-3 py-2 bg-secondary rounded-lg text-sm"
                                  />
                                  <div className="mt-1.5">
                                    <SelectorHilos
                                      valor={producto.bordadoColores}
                                      onChange={(v) => actualizarProducto(index, "bordadoColores", v)}
                                      catalogo={catalogoHilos.hilos}
                                    />
                                  </div>
                                </div>
                                <div className="md:col-span-1">
                                  <label className="block text-sm mb-1">Notas</label>
                                  <input
                                    type="text"
                                    value={producto.bordadoNotas}
                                    onChange={(e) =>
                                      actualizarProducto(
                                        index,
                                        "bordadoNotas",
                                        e.target.value
                                      )
                                    }
                                    placeholder="Instrucciones..."
                                    className="w-full px-3 py-2 bg-secondary rounded-lg text-sm"
                                  />
                                </div>
                              </div>
                            )}
                          </div>
                        )}

                        {/* Subtotal del producto */}
                        <div className="flex items-center justify-between p-3 bg-primary/5 rounded-lg">
                          <span className="font-medium">Subtotal:</span>
                          <span className="text-xl font-bold text-primary">
                            $
                            {(
                              producto.cantidad * producto.precioUnitario
                            ).toLocaleString()}
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}

              {/* Total general de la orden: subtotal + IVA (precios antes de IVA) */}
              <div className="p-4 bg-secondary rounded-lg border-2 border-primary">
                <p className="text-lg font-semibold mb-2">Total de la Orden</p>
                <DesgloseImportes importes={importesOrden} className="text-base" />
              </div>
              <ComisionEstimada importes={importesOrden} pct={comisionPct} cotizacion={esCotizacion} />

              {/* Desglose de anticipo y saldo pendiente (solo si hay anticipo) */}
              {formData.anticipo > 0 && (
                <div className="grid grid-cols-2 gap-4 p-4 bg-blue-500/5 rounded-lg border border-blue-500/20">
                  <div>
                    <p className="text-sm text-muted-foreground">Anticipo</p>
                    <p className="text-lg font-semibold text-blue-600 dark:text-blue-400">
                      ${formData.anticipo.toLocaleString()}
                    </p>
                  </div>
                  <div>
                    <p className="text-sm text-muted-foreground">Saldo Pendiente</p>
                    <p className="text-lg font-semibold text-orange-600 dark:text-orange-400">
                      ${Math.max(totalOrden - formData.anticipo, 0).toLocaleString()}
                    </p>
                    {anticipoExcedido && (
                      <p className="text-xs text-red-600 dark:text-red-400 mt-1">El anticipo supera el total</p>
                    )}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Notas */}
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">
                <FileText className="w-5 h-5 inline mr-2" />
                {esCotizacion ? "Notas y condiciones" : "Notas de la Orden"}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <textarea
                value={formData.notas}
                onChange={(e) =>
                  setFormData({ ...formData, notas: e.target.value })
                }
                rows={3}
                className="w-full px-4 py-2 bg-secondary rounded-lg border border-transparent focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                placeholder={esCotizacion ? "Tiempo de entrega estimado, anticipo requerido, condiciones de pago…" : "Instrucciones especiales, comentarios adicionales..."}
              />
            </CardContent>
          </Card>

          {/* Botones de acción fijos en la parte inferior del modal */}
          <div className="flex justify-end gap-3 pt-4 border-t border-border sticky bottom-0 bg-background pb-4">
            <button
              type="button"
              onClick={onClose}
              className="px-6 py-2 bg-secondary hover:bg-secondary/80 rounded-lg transition-colors"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={anticipoExcedido || guardando || !!bloqueo}
              className="px-6 py-2 bg-primary text-primary-foreground hover:bg-primary/90 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {guardando ? "Guardando…" : esCotizacion ? "Guardar Cotización" : "Crear Orden"}
            </button>
          </div>
        </form>
      </div>
      {puedePedirAutorizacion && (
        <SolicitarAutorizacionDialog
          open={pidiendoAutorizacion}
          onClose={() => setPidiendoAutorizacion(false)}
          cliente={formData.cliente.trim()}
          total={totalOrden}
          descuento={necesita.descuento}
          saldo={necesita.saldo}
          bajoMinimo={necesita.bajoMinimo}
          motivos={motivosBloqueo}
          onEnviar={async (justificacion) => {
            try {
              await solicitarAutorizacion({
                cliente: formData.cliente.trim(),
                descuento: necesita.descuento,
                saldo: necesita.saldo,
                bajoMinimo: necesita.bajoMinimo,
                subtotal: importesOrden.subtotal,
                total: totalOrden,
                motivo: motivosBloqueo.join(" "),
                justificacion,
                captura: {
                  cliente: formData.cliente.trim(),
                  clienteTelefono: formData.clienteTelefono,
                  clienteEmail: formData.clienteEmail,
                  descuento: formData.descuento,
                  notas: formData.notas,
                  productos,
                  fechaEntrega: formData.fechaEntrega || undefined,
                  metodoPago: formData.metodoPago,
                  anticipo: formData.anticipo,
                },
              });
              toast.success("Solicitud enviada al administrador", {
                description: "Te llegará una notificación cuando la resuelva; la orden queda guardada en Autorizaciones.",
              });
              limpiar();
              onClose();
              return true;
            } catch (err) {
              toast.error("No se pudo enviar la solicitud", { description: (err as Error)?.message });
              return false;
            }
          }}
        />
      )}
      <CalculadoraBordadoDialog
        datos={
          calcBordado !== null && productos[calcBordado]
            ? {
                titulo: `${productos[calcBordado].nombre || "Producto"} · ${productos[calcBordado].cantidad || 1} pzas`,
                cantidad: productos[calcBordado].cantidad || 1,
                ubicaciones: [
                  {
                    nombre: { frente: "Frente", espalda: "Espalda", bolsillo: "Pecho / bolsillo", personalizado: "Personalizado" }[
                      productos[calcBordado].bordadoUbicacion
                    ],
                    puntadas: null,
                  },
                ],
              }
            : null
        }
        onClose={() => setCalcBordado(null)}
        onAplicar={(precioPieza, resumen, puntadas) => {
          if (calcBordado === null) return;
          const p = productos[calcBordado];
          actualizarCampos(calcBordado, {
            precioUnitario: Math.round(((p.precioUnitario || 0) + precioPieza) * 100) / 100,
            bordadoNotas: [p.bordadoNotas, resumen].filter(Boolean).join(" · ").slice(0, 500),
            bordadoPuntadas: puntadas,
          });
          toast.success("Bordado sumado al precio", { description: resumen });
        }}
      />
    </div>
  );
}

/**
 * Aviso bajo el precio unitario: precio por cantidad / precio especial aplicado (con
 * "Quitar"), o sugerido (con "Aplicar") cuando el precio se escribió a mano (negociado);
 * el precio del siguiente rango de mayoreo, y el precio mínimo del producto (en rojo si
 * el precio negociado queda debajo: la orden necesitará autorización).
 */
function AvisoPrecioLista({
  producto,
  calculo,
  minimo,
  onAplicar,
  onQuitar,
}: {
  producto: ProductoCaptura;
  calculo: PrecioCalculado;
  /** Precio mínimo por pieza del producto (sql/mayoreo_precio_por_rango.sql). */
  minimo?: number;
  onAplicar: (precioLista: number, precio: number, regla: string) => void;
  onQuitar: () => void;
}) {
  const aplicada = producto.precioLista != null && !!producto.reglaPrecio;
  const sugerida = !aplicada && calculo.regla && calculo.precio !== producto.precioUnitario;
  const debajo = minimo != null && (Number(producto.precioUnitario) || 0) < minimo - 0.005;
  if (!aplicada && !sugerida && !calculo.siguiente && minimo == null) return null;
  return (
    <div className="mt-1.5 space-y-1 text-xs">
      {aplicada && (
        <p className="text-status-completed">
          ✓ {producto.reglaPrecio} · lista {formatMonto(producto.precioLista!)}{" "}
          <button type="button" onClick={onQuitar} className="text-muted-foreground underline hover:text-foreground">
            Quitar
          </button>
        </p>
      )}
      {sugerida && (
        <p className="text-primary">
          {calculo.regla}: {formatMonto(calculo.precio)}{" "}
          <button
            type="button"
            onClick={() => onAplicar(producto.precioUnitario, calculo.precio, calculo.regla!)}
            className="font-medium underline"
          >
            Aplicar
          </button>
        </p>
      )}
      {calculo.siguiente && (
        <p className="text-muted-foreground">
          Con {calculo.siguiente.cantidadMin} pzs o más de este producto: {formatMonto(calculo.siguiente.precio)} por pieza
        </p>
      )}
      {minimo != null &&
        (debajo ? (
          <p className="font-medium text-status-pending" role="alert">
            Debajo del precio mínimo ({formatMonto(minimo)}): necesita autorización del administrador.
          </p>
        ) : (
          <p className="text-muted-foreground">Precio mínimo para negociar: {formatMonto(minimo)}</p>
        ))}
    </div>
  );
}

/** Marca de un producto del catálogo (se guarda en la categoría; "Sin marca" = vacía). */
function marcaDe(p: Producto): string {
  const marca = (p.categoria ?? "").trim();
  return /^sin marca$/i.test(marca) ? "" : marca;
}

/**
 * Fabricación / comercialización: variantes del producto del catálogo elegido. Al tocar
 * una se llenan talla, color, marca y precio (los campos siguen editables). No filtra
 * por existencia: lo que se fabrica o se compra no sale del stock.
 */
function SelectorVarianteCatalogo({
  producto,
  seleccion,
  onElegir,
}: {
  producto: Producto;
  seleccion: ProductoCaptura;
  onElegir: (variante: VarianteProducto) => void;
}) {
  const [busqueda, setBusqueda] = useState("");
  const texto = busqueda.trim().toLowerCase();
  const variantes = producto.variantes.filter(
    (v) =>
      !texto ||
      [v.corte, v.manga, v.talla, v.color, v.modelo ?? "", v.sku ?? ""].join(" ").toLowerCase().includes(texto)
  );
  const esLaElegida = (v: VarianteProducto) =>
    v.talla === seleccion.talla &&
    v.color === seleccion.color &&
    (v.corte || undefined) === seleccion.corte &&
    (v.manga || undefined) === seleccion.manga;

  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">
        Variantes de {producto.nombre}
        <span className="ml-2 font-normal text-muted-foreground">
          Elige una para llenar talla, color y marca, o captúralos abajo.
        </span>
      </p>
      {producto.variantes.length > 6 && (
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <input
            type="search"
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
            placeholder="Buscar por corte, manga, talla, color o SKU…"
            className="w-full pl-9 pr-4 py-2 bg-secondary rounded-lg border border-transparent focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
          />
        </div>
      )}
      {variantes.length === 0 ? (
        <p className="py-4 text-center text-sm text-muted-foreground border border-dashed border-border rounded-lg">
          Ninguna variante coincide con la búsqueda.
        </p>
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-3 gap-2 max-h-48 overflow-y-auto pr-1">
          {variantes.map((v) => {
            const elegida = esLaElegida(v);
            return (
              <button
                key={v.id}
                type="button"
                onClick={() => onElegir(v)}
                aria-pressed={elegida}
                className={`flex items-center justify-between gap-2 p-2.5 text-left rounded-lg border transition-colors ${
                  elegida
                    ? "border-2 border-primary bg-primary/5"
                    : "border-border hover:border-primary hover:bg-primary/5"
                }`}
              >
                <span className="text-sm min-w-0 truncate">{describirVariante(v)}</span>
                <span className="text-sm font-medium shrink-0">
                  ${(v.precio || producto.precio).toLocaleString()}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/**
 * Selector de prendas en existencia para un producto de venta directa.
 * Sin selección: buscador + lista de variantes con piezas disponibles (descontando lo
 * que ya apartaron otros productos de la orden). Con selección: resumen y "Cambiar".
 */
function SelectorStock({
  catalogo,
  seleccion,
  disponibleVariante,
  onElegir,
  onCambiar,
}: {
  catalogo: Producto[];
  seleccion: ProductoCaptura;
  disponibleVariante: (varianteId: string) => number;
  onElegir: (producto: Producto, variante: VarianteProducto) => void;
  onCambiar: () => void;
}) {
  const [busqueda, setBusqueda] = useState("");

  if (seleccion.varianteId) {
    const disponible = disponibleVariante(seleccion.varianteId);
    return (
      <div className="flex items-center justify-between gap-4 p-4 rounded-lg border-2 border-primary bg-primary/5">
        <div className="flex items-center gap-3 min-w-0">
          <Boxes className="w-5 h-5 text-primary shrink-0" />
          <div className="min-w-0">
            <p className="font-medium truncate">{seleccion.nombre}</p>
            <p className="text-sm text-muted-foreground">
              {describirVariante(seleccion)} • {disponible} disponible(s)
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onCambiar}
          className="px-3 py-1.5 text-sm bg-secondary hover:bg-secondary/80 rounded-lg transition-colors shrink-0"
        >
          Cambiar
        </button>
      </div>
    );
  }

  const texto = busqueda.trim().toLowerCase();
  const opciones = catalogo
    .flatMap((producto) =>
      producto.variantes.map((variante) => ({
        producto,
        variante,
        disponible: disponibleVariante(variante.id),
      }))
    )
    .filter(({ disponible }) => disponible > 0)
    .filter(
      ({ producto, variante }) =>
        !texto ||
        [producto.nombre, variante.corte, variante.manga, variante.talla, variante.color, variante.modelo ?? "", variante.sku ?? ""]
          .join(" ")
          .toLowerCase()
          .includes(texto)
    );

  return (
    <div className="space-y-3">
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
        <input
          type="search"
          value={busqueda}
          onChange={(e) => setBusqueda(e.target.value)}
          placeholder="Buscar en stock por nombre, corte, manga, talla, color o SKU…"
          className="w-full pl-9 pr-4 py-2 bg-secondary rounded-lg border border-transparent focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
        />
      </div>
      {opciones.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground border border-dashed border-border rounded-lg">
          {texto ? "Ninguna prenda en stock coincide con la búsqueda." : "No hay prendas con existencia en el inventario."}
        </p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-64 overflow-y-auto pr-1">
          {opciones.map(({ producto, variante, disponible }) => (
            <button
              key={variante.id}
              type="button"
              onClick={() => onElegir(producto, variante)}
              className="flex items-center justify-between gap-3 p-3 text-left border border-border rounded-lg hover:border-primary hover:bg-primary/5 transition-colors"
            >
              <div className="min-w-0">
                <p className="font-medium truncate">{producto.nombre}</p>
                <p className="text-xs text-muted-foreground">
                  {describirVariante(variante)}
                </p>
              </div>
              <div className="text-right shrink-0">
                <p className="text-sm font-medium">${(variante.precio || producto.precio).toLocaleString()}</p>
                <p className="text-xs text-muted-foreground">Stock: {disponible}</p>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
