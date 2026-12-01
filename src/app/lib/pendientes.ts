/**
 * pendientes.ts — "Mis pendientes del día": una sola bandeja con lo que el vendedor
 * (o el admin) tiene que atender hoy, armada por public.mis_pendientes()
 * (sql/herramientas_vendedor.sql).
 *
 * Junta seguimientos de clientes, cotizaciones (aceptadas en línea, con cambios pedidos,
 * por vencer, sin respuesta o sin enviar), autorizaciones aprobadas sin usar, cobranza
 * vencida, órdenes listas / atrasadas / por entregar, diseños por enviar o sin
 * respuesta, listas de tallas por cerrar, facturas rechazadas y, con
 * sql/encuesta_muestras.sql, muestras por regresar y calificaciones bajas; con
 * sql/comprobantes_prospectos_catalogo.sql, comprobantes de pago por revisar,
 * prospectos por contactar y pedidos de cotización desde el catálogo.
 */
import {
  BadgeCheck,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  Clock,
  FileWarning,
  HandCoins,
  MessageSquareWarning,
  Package,
  Palette,
  PhoneCall,
  ReceiptText,
  Ruler,
  Send,
  ShieldCheck,
  Shirt,
  Star,
  Timer,
  UserPlus,
  type LucideIcon,
} from "lucide-react";
import { supabase } from "./supabase";

export type TipoPendiente =
  | "seguimiento"
  | "cot_aceptada"
  | "cot_cambios"
  | "cot_por_vencer"
  | "cot_sin_respuesta"
  | "cot_sin_enviar"
  | "autorizacion"
  | "cobranza"
  | "orden_lista"
  | "orden_atrasada"
  | "orden_proxima"
  | "diseno_por_enviar"
  | "diseno_sin_respuesta"
  | "tallas_cierre"
  | "tallas_sin_orden"
  | "factura_rechazada"
  | "muestra_vencida"
  | "muestra_por_regresar"
  | "encuesta_baja"
  | "comprobante_pago"
  | "prospecto_seguimiento"
  | "prospecto_nuevo"
  | "catalogo_solicitud";

/** 1 = urgente, 2 = hoy, 3 = esta semana. */
export type Prioridad = 1 | 2 | 3;

export interface Pendiente {
  tipo: TipoPendiente;
  prioridad: Prioridad;
  titulo: string;
  detalle: string;
  fecha: string | null;
  enlace: string;
  accion: string;
  monto: number | null;
}

export const PRIORIDAD_LABEL: Record<Prioridad, string> = {
  1: "Urgente",
  2: "Para hoy",
  3: "Esta semana",
};

/** Icono y categoría (para filtrar) de cada tipo. */
export const TIPO_PENDIENTE: Record<TipoPendiente, { icono: LucideIcon; categoria: CategoriaPendiente }> = {
  seguimiento: { icono: PhoneCall, categoria: "clientes" },
  cot_aceptada: { icono: CheckCircle2, categoria: "cotizaciones" },
  cot_cambios: { icono: MessageSquareWarning, categoria: "cotizaciones" },
  cot_por_vencer: { icono: Timer, categoria: "cotizaciones" },
  cot_sin_respuesta: { icono: Clock, categoria: "cotizaciones" },
  cot_sin_enviar: { icono: Send, categoria: "cotizaciones" },
  autorizacion: { icono: ShieldCheck, categoria: "ordenes" },
  cobranza: { icono: HandCoins, categoria: "cobranza" },
  orden_lista: { icono: Package, categoria: "ordenes" },
  orden_atrasada: { icono: CalendarClock, categoria: "ordenes" },
  orden_proxima: { icono: CalendarClock, categoria: "ordenes" },
  diseno_por_enviar: { icono: Palette, categoria: "ordenes" },
  diseno_sin_respuesta: { icono: Palette, categoria: "ordenes" },
  tallas_cierre: { icono: Ruler, categoria: "ordenes" },
  tallas_sin_orden: { icono: Ruler, categoria: "ordenes" },
  factura_rechazada: { icono: FileWarning, categoria: "cobranza" },
  muestra_vencida: { icono: Shirt, categoria: "clientes" },
  muestra_por_regresar: { icono: Shirt, categoria: "clientes" },
  encuesta_baja: { icono: Star, categoria: "clientes" },
  comprobante_pago: { icono: ReceiptText, categoria: "cobranza" },
  prospecto_seguimiento: { icono: PhoneCall, categoria: "clientes" },
  prospecto_nuevo: { icono: UserPlus, categoria: "clientes" },
  catalogo_solicitud: { icono: BookOpen, categoria: "cotizaciones" },
};

export type CategoriaPendiente = "clientes" | "cotizaciones" | "ordenes" | "cobranza";

export const CATEGORIA_LABEL: Record<CategoriaPendiente, string> = {
  clientes: "Clientes, prospectos y muestras",
  cotizaciones: "Cotizaciones",
  ordenes: "Órdenes y producción",
  cobranza: "Cobranza y facturas",
};

/** Icono para un tipo que la BD agregue después y el frontend aún no conozca. */
export const iconoPendiente = (tipo: string): LucideIcon =>
  TIPO_PENDIENTE[tipo as TipoPendiente]?.icono ?? BadgeCheck;

export async function cargarPendientes(): Promise<Pendiente[]> {
  const { data, error } = await supabase.rpc("mis_pendientes");
  if (error) throw error;
  return ((data ?? []) as any[]).map((p) => ({
    tipo: p.tipo,
    prioridad: ([1, 2, 3].includes(Number(p.prioridad)) ? Number(p.prioridad) : 3) as Prioridad,
    titulo: p.titulo ?? "",
    detalle: p.detalle ?? "",
    fecha: p.fecha ?? null,
    enlace: p.enlace || "/",
    accion: p.accion || "Abrir",
    monto: p.monto === null || p.monto === undefined ? null : Number(p.monto),
  }));
}
