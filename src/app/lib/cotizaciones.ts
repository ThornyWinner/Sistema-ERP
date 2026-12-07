/**
 * cotizaciones.ts — Cotizaciones a clientes (sql/cotizaciones.sql).
 *
 *  - listarCotizaciones / guardarCotizacion / cambiarEstadoCotizacion / eliminarCotizacion.
 *  - capturaDesdeCotizacion: llena el formulario de orden/cotización con una cotización
 *    (para editarla, duplicarla o convertirla en orden).
 *  - estadoVisible: una cotización borrador/enviada con vigencia pasada se ve "vencida".
 *  - imprimirCotizacion y plantillasCotizacion: PDF y mensajes para el cliente.
 *  - enlaceCotizacion / cargarCotizacionPublica / responderCotizacionPublica: enlace
 *    /cotizacion/:token para que el cliente la vea y la acepte, pida cambios o la
 *    rechace sin iniciar sesión (sql/herramientas_vendedor.sql).
 *
 * La BD calcula los importes y aplica el tope de descuento; las partidas guardan lo
 * capturado (`captura`) para reconstruir el formulario al convertir la cotización.
 */
import { supabase } from "./supabase";
import { diasRestantes, formatFecha, hoyISO } from "./fechas";
import { formatMonto } from "./pagos";
import { imprimirHtml } from "./impresion";
import { NOMBRE_EMPRESA, htmlDocumentoVenta } from "./documentoVenta";
import { cargarContactoUsuario, textoContacto, type ContactoAsesor } from "./contactoAsesor";
import { FECHA_LARGA, detallePartida, type PlantillaMensaje } from "./notaOrden";
import {
  productoVacio,
  type CapturaInicial,
  type CotizacionCapturada,
  type ProductoCaptura,
} from "../components/NuevaOrdenMultiProducto";
import { enlacePublico } from "./urlPublica";

export type EstadoCotizacion = "borrador" | "enviada" | "aceptada" | "rechazada" | "convertida";
/** Estado que se muestra: incluye "vencida" (borrador/enviada con vigencia pasada). */
export type EstadoVisible = EstadoCotizacion | "vencida";

export const ESTADO_COTIZACION_LABEL: Record<EstadoVisible, string> = {
  borrador: "Borrador",
  enviada: "Enviada",
  aceptada: "Aceptada",
  rechazada: "Rechazada",
  convertida: "Convertida en orden",
  vencida: "Vencida",
};

/** Campos de ProductoCaptura que se guardan en `captura` (el resto va en columnas). */
type CapturaGuardada = Omit<ProductoCaptura, "nombre" | "cantidad" | "precioUnitario" | "tipoProduccion" | "productoId" | "varianteId">;

export interface PartidaCotizacion {
  id: string;
  nombre: string;
  cantidad: number;
  precioUnitario: number;
  tipoProduccion: ProductoCaptura["tipoProduccion"];
  productoId?: string;
  varianteId?: string;
  captura: Partial<CapturaGuardada>;
}

/** Respuesta del cliente desde el enlace. */
export type RespuestaCliente = "aceptada" | "cambios" | "rechazada";

export interface Cotizacion {
  id: string;
  folio: string;
  vendedorId: string;
  vendedor: string;
  clienteId?: string;
  cliente: string;
  clienteTelefono?: string;
  clienteEmail?: string;
  fecha: string;
  vigencia: string;
  estado: EstadoCotizacion;
  subtotal: number;
  descuento: number;
  iva: number;
  total: number;
  notas?: string;
  motivoRechazo?: string;
  ordenId?: string;
  ordenFolio?: string;
  enviadaAt?: string;
  cerradaAt?: string;
  updatedAt?: string;
  /** Enlace público (sin sql/herramientas_vendedor.sql aún no existe). */
  token?: string;
  /** Primera y última vez que el cliente abrió el enlace, y cuántas veces. */
  vistaAt?: string;
  ultimaVistaAt?: string;
  vecesVista: number;
  respuestaTipo?: RespuestaCliente;
  respuestaNombre?: string;
  respuestaComentario?: string;
  respuestaAt?: string;
  partidas: PartidaCotizacion[];
}

const SELECT_BASE =
  "id,folio,vendedor_id,cliente_id,cliente_nombre,cliente_telefono,cliente_email,fecha,vigencia,estado," +
  "subtotal,descuento,iva,total,notas,motivo_rechazo,orden_id,enviada_at,cerrada_at," +
  "vendedor:usuarios(nombre),orden:ordenes(folio)," +
  "cotizacion_partidas(id,posicion,nombre,cantidad,precio_unitario,tipo_produccion,producto_id,variante_id,captura)";
// Columnas de sql/herramientas_vendedor.sql (enlace público y respuesta del cliente).
const SELECT_ENLACE =
  ",updated_at,token_publico,vista_at,ultima_vista_at,veces_vista,respuesta_tipo,respuesta_nombre,respuesta_comentario,respuesta_at";

function desdeFila(r: any, nombreVendedor?: (id: string) => string | undefined): Cotizacion {
  return {
    id: r.id,
    folio: r.folio,
    vendedorId: r.vendedor_id,
    // El vendedor no puede leer otros usuarios (RLS): si no viene el nombre, se resuelve aparte.
    vendedor: r.vendedor?.nombre ?? nombreVendedor?.(r.vendedor_id) ?? "—",
    clienteId: r.cliente_id ?? undefined,
    cliente: r.cliente_nombre,
    clienteTelefono: r.cliente_telefono ?? undefined,
    clienteEmail: r.cliente_email ?? undefined,
    fecha: r.fecha,
    vigencia: r.vigencia,
    estado: r.estado,
    subtotal: Number(r.subtotal),
    descuento: Number(r.descuento),
    iva: Number(r.iva),
    total: Number(r.total),
    notas: r.notas ?? undefined,
    motivoRechazo: r.motivo_rechazo ?? undefined,
    ordenId: r.orden_id ?? undefined,
    ordenFolio: r.orden?.folio ?? undefined,
    enviadaAt: r.enviada_at ?? undefined,
    cerradaAt: r.cerrada_at ?? undefined,
    updatedAt: r.updated_at ?? undefined,
    token: r.token_publico ?? undefined,
    vistaAt: r.vista_at ?? undefined,
    ultimaVistaAt: r.ultima_vista_at ?? undefined,
    vecesVista: Number(r.veces_vista ?? 0),
    respuestaTipo: r.respuesta_tipo ?? undefined,
    respuestaNombre: r.respuesta_nombre ?? undefined,
    respuestaComentario: r.respuesta_comentario ?? undefined,
    respuestaAt: r.respuesta_at ?? undefined,
    partidas: [...(r.cotizacion_partidas ?? [])]
      .sort((a: any, b: any) => a.posicion - b.posicion)
      .map((p: any) => ({
        id: p.id,
        nombre: p.nombre,
        cantidad: p.cantidad,
        precioUnitario: Number(p.precio_unitario),
        tipoProduccion: p.tipo_produccion,
        productoId: p.producto_id ?? undefined,
        varianteId: p.variante_id ?? undefined,
        captura: p.captura ?? {},
      })),
  };
}

/** Cotizaciones visibles para el usuario (la RLS filtra: el vendedor ve las suyas). */
export async function listarCotizaciones(nombreVendedor?: (id: string) => string | undefined): Promise<Cotizacion[]> {
  const consulta = (columnas: string) =>
    supabase.from("cotizaciones").select(columnas).order("fecha", { ascending: false }).order("folio", { ascending: false });
  let r = await consulta(SELECT_BASE + SELECT_ENLACE);
  // Sin sql/herramientas_vendedor.sql aún no existen las columnas del enlace.
  if (r.error?.code === "42703") r = await consulta(SELECT_BASE);
  if (r.error) throw r.error;
  return ((r.data as any[]) ?? []).map((f) => desdeFila(f, nombreVendedor));
}

/** Alta (id null) o edición de una cotización. Devuelve id y folio. */
export async function guardarCotizacion(id: string | null, c: CotizacionCapturada): Promise<{ id: string; folio: string }> {
  const partidas = c.productos.map((p) => {
    const { nombre, cantidad, precioUnitario, tipoProduccion, productoId, varianteId, ...captura } = p;
    return {
      nombre: nombre.trim(),
      cantidad,
      precio_unitario: precioUnitario,
      tipo_produccion: tipoProduccion,
      producto_id: productoId ?? null,
      variante_id: varianteId ?? null,
      captura,
    };
  });
  const { data, error } = await supabase.rpc("guardar_cotizacion", {
    p_id: id,
    p_datos: {
      cliente: c.cliente,
      telefono: c.telefono,
      email: c.email,
      vigencia: c.vigencia,
      descuento: c.descuento,
      notas: c.notas,
    },
    p_partidas: partidas,
  });
  if (error) throw error;
  return data as { id: string; folio: string };
}

export async function cambiarEstadoCotizacion(
  id: string,
  estado: EstadoCotizacion,
  opciones: { motivo?: string; ordenId?: string } = {}
) {
  const { error } = await supabase.rpc("cambiar_estado_cotizacion", {
    p_id: id,
    p_estado: estado,
    p_motivo: opciones.motivo ?? null,
    p_orden: opciones.ordenId ?? null,
  });
  if (error) throw error;
}

export async function eliminarCotizacion(id: string) {
  const { error } = await supabase.from("cotizaciones").delete().eq("id", id);
  if (error) throw error;
}

/** Estado a mostrar: borrador/enviada con vigencia pasada → "vencida". */
export function estadoVisible(c: Pick<Cotizacion, "estado" | "vigencia">): EstadoVisible {
  if ((c.estado === "borrador" || c.estado === "enviada") && c.vigencia < hoyISO()) return "vencida";
  return c.estado;
}

/** El cliente pidió cambios desde el enlace y el vendedor aún no actualiza la cotización. */
export const cambiosPendientes = (c: Cotizacion) =>
  c.respuestaTipo === "cambios" && c.estado === "enviada" && !!c.respuestaAt && (!c.updatedAt || c.updatedAt <= c.respuestaAt);

/** ¿Sigue abierta (se puede editar, enviar o convertir)? */
export const estaAbierta = (c: Pick<Cotizacion, "estado">) =>
  c.estado === "borrador" || c.estado === "enviada" || c.estado === "aceptada";

/**
 * Datos para el formulario a partir de una cotización.
 *  - "editar": conserva su vigencia.
 *  - "duplicar": misma captura con vigencia nueva (la que ponga el formulario).
 *  - "convertir": para la orden; las notas de la cotización pasan a la orden.
 */
export function capturaDesdeCotizacion(c: Cotizacion, uso: "editar" | "duplicar" | "convertir"): CapturaInicial {
  return {
    cliente: c.cliente,
    clienteTelefono: c.clienteTelefono ?? "",
    clienteEmail: c.clienteEmail ?? "",
    vigencia: uso === "editar" ? c.vigencia : undefined,
    descuento: c.descuento,
    notas:
      uso === "convertir"
        ? [`Cotización ${c.folio}.`, c.notas].filter(Boolean).join(" ")
        : c.notas ?? "",
    productos: c.partidas.map((p) => ({
      ...productoVacio(),
      ...p.captura,
      nombre: p.nombre,
      cantidad: p.cantidad,
      precioUnitario: p.precioUnitario,
      tipoProduccion: p.tipoProduccion,
      productoId: p.productoId,
      varianteId: p.varianteId,
    })),
  };
}

// ---------------------------------------------------------------- PDF

function extraPartida(p: PartidaCotizacion): string {
  const c = p.captura;
  return [
    c.marca && `Marca: ${c.marca}`,
    c.requiereBordado && `Bordado: ${c.bordadoUbicacion}${c.bordadoColores ? ` (hilos ${c.bordadoColores})` : ""}`,
    c.requiereBordado && c.bordadoNotas,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function htmlCotizacion(c: Cotizacion, contacto: ContactoAsesor | null = null): string {
  const piezas = c.partidas.reduce((a, p) => a + p.cantidad, 0);
  const visible = estadoVisible(c);
  return htmlDocumentoVenta({
    tituloArchivo: `Cotización ${c.folio} - ${c.cliente}`,
    titulo: `Cotización ${c.folio}`,
    subtitulos: [`Fecha: ${formatFecha(c.fecha, FECHA_LARGA)}`, `Válida hasta: ${formatFecha(c.vigencia, FECHA_LARGA)}`],
    sello: visible === "vencida" ? "VENCIDA" : visible === "rechazada" ? "RECHAZADA" : undefined,
    datos: [
      ["Cliente", c.cliente],
      ["Teléfono", c.clienteTelefono],
      ["Correo", c.clienteEmail],
      ["Atiende", textoContacto(c.vendedor !== "—" ? c.vendedor : undefined, contacto)],
    ],
    partidas: c.partidas.map((p) => ({
      cantidad: p.cantidad,
      nombre: p.nombre,
      detalle: detallePartida(p.captura),
      extra: extraPartida(p),
      precioUnitario: p.precioUnitario,
    })),
    resumen: `${piezas} pieza(s) en ${c.partidas.length} partida(s). Precios en pesos mexicanos; precios unitarios antes de IVA.`,
    totales: [
      { etiqueta: "Subtotal", valor: c.subtotal },
      ...(c.descuento > 0 ? [{ etiqueta: "Descuento", valor: c.descuento, negativo: true }] : []),
      { etiqueta: "IVA 16 %", valor: c.iva },
      { etiqueta: "Total", valor: c.total, clase: "total" as const },
    ],
    notas: c.notas,
    firma: "Acepto la cotización\nNombre y firma del cliente",
    pie: `${NOMBRE_EMPRESA} · Precios válidos hasta el ${formatFecha(c.vigencia, FECHA_LARGA)}; después están sujetos a cambio. Este documento no es un comprobante fiscal.`,
  });
}

/** Con teléfono y correo del vendedor, para que el cliente sepa a quién llamar. */
export async function imprimirCotizacion(c: Cotizacion) {
  imprimirHtml(htmlCotizacion(c, await cargarContactoUsuario(c.vendedorId)));
}

// ---------------------------------------------------------------- Mensajes

/** Plantillas de mensaje según el estado de la cotización (la primera es la sugerida). */
export function plantillasCotizacion(c: Cotizacion): PlantillaMensaje[] {
  const saludo = `Hola, buen día. Le saludamos de ${NOMBRE_EMPRESA}.`;
  const firma = `Quedamos a sus órdenes.\n${c.vendedor !== "—" ? `${c.vendedor}\n` : ""}${NOMBRE_EMPRESA}`;
  const vence = formatFecha(c.vigencia, FECHA_LARGA);
  const dias = diasRestantes(c.vigencia);
  const visible = estadoVisible(c);

  const envio: PlantillaMensaje = {
    tipo: "envio",
    titulo: "Enviar cotización",
    texto: [
      saludo,
      "",
      `Le compartimos la cotización ${c.folio}:`,
      ...c.partidas.map((p) => {
        const det = detallePartida(p.captura);
        return `• ${p.cantidad} × ${p.nombre}${det ? ` (${det})` : ""} — ${formatMonto(p.precioUnitario)} c/u`;
      }),
      "",
      ...(c.descuento > 0 ? [`Descuento: ${formatMonto(c.descuento)}`] : []),
      `Total con IVA: ${formatMonto(c.total)}`,
      `Precios válidos hasta el ${vence}.`,
      "",
      ...(c.token
        ? ["Puede verla completa y aceptarla o pedirnos cambios aquí:", enlaceCotizacion(c.token), "", "Cualquier ajuste con gusto lo revisamos."]
        : ["Le enviamos también la cotización en PDF. Cualquier ajuste con gusto lo revisamos."]),
      "",
      firma,
    ].join("\n"),
  };

  const seguimiento: PlantillaMensaje = {
    tipo: "seguimiento",
    titulo: "Seguimiento",
    texto: [
      saludo,
      "",
      `¿Pudo revisar la cotización ${c.folio} por ${formatMonto(c.total)}?`,
      ...(c.token ? [`La puede consultar y responder aquí: ${enlaceCotizacion(c.token)}`] : []),
      "Si gusta podemos ajustar cantidades, tallas o el bordado, o resolver cualquier duda.",
      "",
      firma,
    ].join("\n"),
  };

  const porVencer: PlantillaMensaje = {
    tipo: "vencimiento",
    titulo: visible === "vencida" ? "Renovar cotización" : "Por vencer",
    texto: [
      saludo,
      "",
      visible === "vencida"
        ? `La cotización ${c.folio} venció el ${vence}. Si sigue interesado, con gusto se la actualizamos.`
        : `Le recordamos que la cotización ${c.folio} es válida hasta el ${vence}${
            dias !== null && dias <= 3 ? ` (${dias === 0 ? "hoy" : `en ${dias} día(s)`})` : ""
          }. Para respetar los precios, confírmenos antes de esa fecha.`,
      "",
      firma,
    ].join("\n"),
  };

  if (c.estado === "borrador") return [envio, seguimiento, porVencer];
  if (visible === "vencida") return [porVencer, envio];
  if (c.estado === "enviada") return [seguimiento, porVencer, envio];
  return [envio];
}

// ---------------------------------------------------------------- Enlace público

/** URL pública de la cotización (localhost mientras no se despliegue). */
export const enlaceCotizacion = (token: string) => enlacePublico(`/cotizacion/${token}`);

export interface PartidaPublica {
  nombre: string;
  cantidad: number;
  precioUnitario: number;
  talla?: string;
  color?: string;
  corte?: string;
  manga?: string;
  marca?: string;
  bordado?: string;
}

export interface CotizacionPublica {
  empresa?: string;
  folio: string;
  cliente: string;
  vendedor?: string;
  fecha: string;
  vigencia: string;
  estado: EstadoCotizacion;
  vencida: boolean;
  /** Se puede responder (borrador/enviada y vigente). */
  abierta: boolean;
  subtotal: number;
  descuento: number;
  iva: number;
  total: number;
  notas?: string;
  partidas: PartidaPublica[];
  respuesta?: { tipo: RespuestaCliente; nombre: string; comentario?: string; fecha: string; atendida: boolean };
}

/** null = el enlace no existe. */
export async function cargarCotizacionPublica(token: string): Promise<CotizacionPublica | null> {
  const { data, error } = await supabase.rpc("cotizacion_publica", { p_token: token });
  if (error) throw error;
  if (!data) return null;
  const d = data as any;
  return {
    empresa: d.empresa ?? undefined,
    folio: d.folio,
    cliente: d.cliente,
    vendedor: d.vendedor ?? undefined,
    fecha: d.fecha,
    vigencia: d.vigencia,
    estado: d.estado,
    vencida: !!d.vencida,
    abierta: !!d.abierta,
    subtotal: Number(d.subtotal ?? 0),
    descuento: Number(d.descuento ?? 0),
    iva: Number(d.iva ?? 0),
    total: Number(d.total ?? 0),
    notas: d.notas ?? undefined,
    partidas: ((d.partidas ?? []) as any[]).map((p) => ({
      nombre: p.nombre,
      cantidad: Number(p.cantidad),
      precioUnitario: Number(p.precio_unitario),
      talla: p.talla ?? undefined,
      color: p.color ?? undefined,
      corte: p.corte ?? undefined,
      manga: p.manga ?? undefined,
      marca: p.marca ?? undefined,
      bordado: p.bordado ?? undefined,
    })),
    respuesta: d.respuesta
      ? {
          tipo: d.respuesta.tipo,
          nombre: d.respuesta.nombre,
          comentario: d.respuesta.comentario ?? undefined,
          fecha: d.respuesta.fecha,
          atendida: !!d.respuesta.atendida,
        }
      : undefined,
  };
}

export async function responderCotizacionPublica(
  token: string,
  r: { respuesta: RespuestaCliente; nombre: string; comentario?: string }
): Promise<{ tipo: RespuestaCliente; nombre: string }> {
  const { data, error } = await supabase.rpc("responder_cotizacion_publica", {
    p_token: token,
    p_respuesta: r.respuesta,
    p_nombre: r.nombre,
    p_comentario: r.comentario?.trim() || null,
  });
  if (error) throw error;
  return data as { tipo: RespuestaCliente; nombre: string };
}
