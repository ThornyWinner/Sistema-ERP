/**
 * prospectos.ts — Prospectos de cada vendedor (sql/comprobantes_prospectos_catalogo.sql).
 *
 * Etapas: nuevo → contactado → cotizado → negociación → ganado / perdido (con motivo).
 * La BD mueve la etapa sola en estos casos:
 *  - al cotizar a alguien que no está en el catálogo de clientes, la cotización se liga a
 *    su prospecto (o se crea uno) y pasa a "cotizado";
 *  - cotización aceptada → "negociación"; convertida en orden (o cualquier orden a ese
 *    nombre) → "ganado", y ya queda en el catálogo de clientes;
 *  - un pedido desde el catálogo compartido crea el prospecto en "nuevo".
 *
 *  - cargarProspectos / guardarProspecto / cambiarEtapa / perderProspecto /
 *    ganarProspecto / eliminarProspecto.
 *  - metricasProspectos: conversión, días para cerrar y motivos de pérdida.
 */
import { supabase } from "./supabase";

export type Etapa = "nuevo" | "contactado" | "cotizado" | "negociacion" | "ganado" | "perdido";
export const ETAPAS_ABIERTAS: Etapa[] = ["nuevo", "contactado", "cotizado", "negociacion"];

export const ETAPA_INFO: Record<Etapa, { texto: string; clase: string; ayuda: string }> = {
  nuevo: { texto: "Nuevo", clase: "bg-secondary text-foreground", ayuda: "Aún no lo contactas" },
  contactado: { texto: "Contactado", clase: "bg-primary/10 text-primary", ayuda: "Ya hablaste con él" },
  cotizado: { texto: "Cotizado", clase: "bg-status-in-progress-bg text-status-in-progress-text", ayuda: "Tiene cotización" },
  negociacion: { texto: "Negociación", clase: "bg-status-pending-bg text-status-pending-text", ayuda: "Aceptó o está por cerrar" },
  ganado: { texto: "Ganado", clase: "bg-status-completed-bg text-status-completed-text", ayuda: "Ya es cliente" },
  perdido: { texto: "Perdido", clase: "bg-red-500/10 text-red-700 dark:text-red-300", ayuda: "No se cerró" },
};

export type Origen = "recomendacion" | "redes" | "sitio_web" | "visita" | "llamada" | "expo" | "catalogo" | "cotizacion" | "otro";
export const ORIGEN_LABEL: Record<Origen, string> = {
  recomendacion: "Recomendación",
  redes: "Redes sociales",
  sitio_web: "Página web",
  visita: "Visita en frío",
  llamada: "Llamó / escribió",
  expo: "Expo o evento",
  catalogo: "Catálogo en línea",
  cotizacion: "Desde una cotización",
  otro: "Otro",
};
/** Los que se eligen al dar de alta (catálogo y cotización los pone el sistema). */
export const ORIGENES_CAPTURA: Origen[] = ["recomendacion", "redes", "sitio_web", "visita", "llamada", "expo", "otro"];

export type MotivoPerdida = "precio" | "tiempo_entrega" | "competencia" | "sin_respuesta" | "sin_presupuesto" | "calidad" | "otro";
export const MOTIVO_PERDIDA_LABEL: Record<MotivoPerdida, string> = {
  precio: "Precio",
  tiempo_entrega: "Tiempo de entrega",
  competencia: "Se fue con la competencia",
  sin_respuesta: "Dejó de responder",
  sin_presupuesto: "Sin presupuesto / lo pospuso",
  calidad: "Calidad o muestra",
  otro: "Otro",
};

export interface CotizacionProspecto {
  id: string;
  folio: string;
  total: number;
  estado: string;
}

export interface Prospecto {
  id: string;
  nombre: string;
  contacto?: string;
  telefono?: string;
  email?: string;
  origen: Origen;
  interes?: string;
  valorEstimado?: number;
  etapa: Etapa;
  motivoPerdida?: MotivoPerdida;
  notaPerdida?: string;
  proximoContacto?: string;
  notas?: string;
  vendedorId: string;
  vendedor?: string;
  clienteId?: string;
  ordenId?: string;
  etapaAt: string;
  cerradoAt?: string;
  createdAt: string;
  cotizaciones: CotizacionProspecto[];
}

const SELECT =
  "id,nombre,contacto,telefono,email,origen,interes,valor_estimado,etapa,motivo_perdida,nota_perdida,proximo_contacto,notas," +
  "vendedor_id,cliente_id,orden_id,etapa_at,cerrado_at,created_at,vendedor:usuarios(nombre),cotizaciones(id,folio,total,estado)";

function desdeFila(r: any, nombreVendedor?: (id: string) => string | undefined): Prospecto {
  return {
    id: r.id,
    nombre: r.nombre,
    contacto: r.contacto ?? undefined,
    telefono: r.telefono ?? undefined,
    email: r.email ?? undefined,
    origen: r.origen,
    interes: r.interes ?? undefined,
    valorEstimado: r.valor_estimado == null ? undefined : Number(r.valor_estimado),
    etapa: r.etapa,
    motivoPerdida: r.motivo_perdida ?? undefined,
    notaPerdida: r.nota_perdida ?? undefined,
    proximoContacto: r.proximo_contacto ?? undefined,
    notas: r.notas ?? undefined,
    vendedorId: r.vendedor_id,
    // El vendedor no puede leer a otros usuarios (RLS): el nombre se resuelve aparte.
    vendedor: r.vendedor?.nombre ?? nombreVendedor?.(r.vendedor_id),
    clienteId: r.cliente_id ?? undefined,
    ordenId: r.orden_id ?? undefined,
    etapaAt: r.etapa_at,
    cerradoAt: r.cerrado_at ?? undefined,
    createdAt: r.created_at,
    cotizaciones: ((r.cotizaciones ?? []) as any[]).map((c) => ({ id: c.id, folio: c.folio, total: Number(c.total), estado: c.estado })),
  };
}

export async function cargarProspectos(nombreVendedor?: (id: string) => string | undefined): Promise<Prospecto[]> {
  const { data, error } = await supabase.from("prospectos").select(SELECT).order("updated_at", { ascending: false });
  if (error) throw error;
  return ((data as any[]) ?? []).map((r) => desdeFila(r, nombreVendedor));
}

export interface ProspectoCaptura {
  nombre: string;
  contacto: string;
  telefono: string;
  email: string;
  origen: Origen;
  interes: string;
  valorEstimado: string;
  etapa: Etapa;
  proximoContacto: string;
  notas: string;
}

export function validarProspecto(p: ProspectoCaptura): string | null {
  if (!p.nombre.trim()) return "Escribe el nombre de la empresa o persona";
  if (p.email.trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(p.email.trim())) return "Revisa el correo";
  if (p.valorEstimado && !(Number(p.valorEstimado) >= 0)) return "El valor estimado debe ser un número";
  return null;
}

/** Mensaje entendible para los errores conocidos de la BD. */
function traducir(err: any): Error {
  const m: string = err?.message ?? String(err);
  if (err?.code === "23505" || m.includes("prospectos_abierto_uk")) return new Error("Ya tienes un prospecto abierto con ese nombre.");
  return new Error(m);
}

export async function guardarProspecto(p: ProspectoCaptura, id?: string): Promise<string> {
  const fila = {
    nombre: p.nombre,
    contacto: p.contacto || null,
    telefono: p.telefono || null,
    email: p.email || null,
    origen: p.origen,
    interes: p.interes || null,
    valor_estimado: p.valorEstimado === "" ? null : Number(p.valorEstimado),
    etapa: p.etapa,
    proximo_contacto: p.proximoContacto || null,
    notas: p.notas || null,
  };
  const r = id
    ? await supabase.from("prospectos").update(fila).eq("id", id).select("id").single()
    : await supabase.from("prospectos").insert(fila).select("id").single();
  if (r.error) throw traducir(r.error);
  return (r.data as { id: string }).id;
}

export async function cambiarEtapa(id: string, etapa: Exclude<Etapa, "ganado" | "perdido">, proximoContacto?: string | null) {
  const cambios: Record<string, unknown> = { etapa };
  if (proximoContacto !== undefined) cambios.proximo_contacto = proximoContacto;
  const { error } = await supabase.from("prospectos").update(cambios).eq("id", id);
  if (error) throw traducir(error);
}

export async function programarSeguimiento(id: string, fecha: string | null) {
  const { error } = await supabase.from("prospectos").update({ proximo_contacto: fecha }).eq("id", id);
  if (error) throw traducir(error);
}

export async function perderProspecto(id: string, motivo: MotivoPerdida, nota: string) {
  const { error } = await supabase
    .from("prospectos")
    .update({ etapa: "perdido", motivo_perdida: motivo, nota_perdida: nota.trim() || null, proximo_contacto: null })
    .eq("id", id);
  if (error) throw traducir(error);
}

/** Reabre un prospecto perdido (vuelve a "contactado"). */
export async function reabrirProspecto(id: string) {
  const { error } = await supabase.from("prospectos").update({ etapa: "contactado" }).eq("id", id);
  if (error) throw traducir(error);
}

/** Lo pasa al catálogo de clientes (o lo liga si ya existe) y lo marca ganado. Devuelve el id del cliente. */
export async function ganarProspecto(id: string): Promise<string> {
  const { data, error } = await supabase.rpc("ganar_prospecto", { p_id: id });
  if (error) throw traducir(error);
  return data as string;
}

export async function eliminarProspecto(id: string) {
  const { error } = await supabase.from("prospectos").delete().eq("id", id);
  if (error) throw traducir(error);
}

/** Días entre el alta y el cierre. */
export const diasParaCerrar = (p: Pick<Prospecto, "createdAt" | "cerradoAt">) =>
  p.cerradoAt ? Math.max(0, Math.round((new Date(p.cerradoAt).getTime() - new Date(p.createdAt).getTime()) / 86_400_000)) : null;

/** Valor de un prospecto abierto: lo cotizado (cotización abierta más alta) o el estimado. */
export function valorProspecto(p: Prospecto): number {
  const cotizado = p.cotizaciones
    .filter((c) => ["borrador", "enviada", "aceptada"].includes(c.estado))
    .reduce((m, c) => Math.max(m, c.total), 0);
  return cotizado || p.valorEstimado || 0;
}

export interface MetricasProspectos {
  abiertos: number;
  valorAbierto: number;
  ganados: number;
  perdidos: number;
  /** % de ganados sobre los cerrados (null sin cerrados). */
  conversion: number | null;
  /** Promedio de días del alta al cierre de los ganados (null sin ganados). */
  diasCierre: number | null;
  motivos: { motivo: MotivoPerdida; cantidad: number }[];
}

/** Sobre los prospectos dados (el filtro de periodo lo aplica quien llama, por fecha de cierre). */
export function metricasProspectos(lista: Prospecto[]): MetricasProspectos {
  const abiertos = lista.filter((p) => ETAPAS_ABIERTAS.includes(p.etapa));
  const ganados = lista.filter((p) => p.etapa === "ganado");
  const perdidos = lista.filter((p) => p.etapa === "perdido");
  const dias = ganados.map(diasParaCerrar).filter((d): d is number => d !== null);
  const conteo = new Map<MotivoPerdida, number>();
  for (const p of perdidos) if (p.motivoPerdida) conteo.set(p.motivoPerdida, (conteo.get(p.motivoPerdida) ?? 0) + 1);
  return {
    abiertos: abiertos.length,
    valorAbierto: abiertos.reduce((s, p) => s + valorProspecto(p), 0),
    ganados: ganados.length,
    perdidos: perdidos.length,
    conversion: ganados.length + perdidos.length ? Math.round((ganados.length * 100) / (ganados.length + perdidos.length)) : null,
    diasCierre: dias.length ? Math.round(dias.reduce((s, d) => s + d, 0) / dias.length) : null,
    motivos: [...conteo.entries()].map(([motivo, cantidad]) => ({ motivo, cantidad })).sort((a, b) => b.cantidad - a.cantidad),
  };
}
