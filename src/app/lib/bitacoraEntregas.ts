/**
 * bitacoraEntregas.ts — Bitácora de entregas: cadena de custodia del pedido terminado
 * (sql/bitacora_entregas.sql).
 *
 * Cada vez que las prendas de una orden cambian de manos (taller → sede → otra persona →
 * cliente) se registra un movimiento con la sede, quién entrega y quién recibe, las piezas
 * por producto y talla y las dos firmas hechas en pantalla. Los empleados confirman con su
 * PIN; el cliente firma con su nombre. Lo registrado no se edita ni se borra.
 *
 * También arma los formatos imprimibles (o "Guardar como PDF"): el de un movimiento y la
 * bitácora completa de la orden.
 */
import { supabase } from "./supabase";
import { escaparHtml as e, imprimirHtml } from "./impresion";
import { NOMBRE_EMPRESA } from "./documentoVenta";

export type TipoMovimiento = "traspaso" | "entrega_cliente";

export const TIPO_MOVIMIENTO_LABEL: Record<TipoMovimiento, string> = {
  traspaso: "Pasa a otra persona",
  entrega_cliente: "Entrega al cliente",
};

export interface PersonaFirma {
  id: string;
  nombre: string;
  puesto: string | null;
  tiene_pin: boolean;
  soy_yo: boolean;
}

export interface Sede {
  id: string;
  nombre: string;
}

export interface Custodia {
  empleado_id: string;
  empleado: string;
  sede_id: string;
  sede: string;
  desde: string;
  piezas: number;
}

export interface PartidaEntrega {
  orden_detalle_id: string;
  producto: string;
  talla: string | null;
  color: string | null;
  /** Piezas de la partida (descontando devoluciones). */
  piezas: number;
  entregadas_cliente: number;
  /** Piezas de esta partida en el último traspaso (null si no venía). */
  en_ultimo_traspaso: number | null;
}

export interface PartidaMovimiento {
  producto: string;
  talla: string | null;
  color: string | null;
  cantidad: number;
}

export interface Movimiento {
  id: string;
  numero: number;
  tipo: TipoMovimiento;
  fecha: string;
  sede: string;
  entrega: string;
  entrega_verificacion: "sesion" | "pin";
  recibe: string;
  recibe_es_cliente: boolean;
  recibe_verificacion: "sesion" | "pin" | null;
  recibe_identificacion: string | null;
  firma_entrega: string;
  firma_recibe: string;
  notas: string | null;
  registrado_por: string | null;
  partidas: PartidaMovimiento[];
  piezas: number;
  /** Entregó alguien distinto de quien tenía registrado el pedido. */
  alerta_no_lo_tenia: boolean;
  quien_lo_tenia: string | null;
  /** Partidas con menos piezas que en el traspaso anterior. */
  faltantes: { producto: string; talla: string | null; antes: number; ahora: number }[];
}

export interface Bitacora {
  orden_id: string;
  folio: string;
  cliente: string;
  estado: string;
  custodia: Custodia | null;
  partidas: PartidaEntrega[];
  movimientos: Movimiento[];
}

/** Datos mínimos de una orden (aunque sea de otro vendedor) para entregarla. */
export interface PedidoEntrega {
  orden_id: string;
  folio: string;
  cliente: string;
  vendedor: string | null;
  estado: string;
  fecha_entrega: string | null;
  custodia: Custodia | null;
  partidas: PartidaEntrega[];
  movimientos: number;
}

export interface PedidoResguardo {
  orden_id: string;
  folio: string;
  cliente: string;
  vendedor: string | null;
  estado: string;
  fecha_entrega: string | null;
  piezas: number;
  entregadas_cliente: number;
  custodia: Custodia | null;
}

export interface NuevoMovimiento {
  orden_id: string;
  tipo: TipoMovimiento;
  sede_id: string;
  entrega_empleado_id: string;
  entrega_pin?: string;
  recibe_empleado_id?: string;
  recibe_pin?: string;
  recibe_cliente_nombre?: string;
  recibe_cliente_identificacion?: string;
  partidas: { orden_detalle_id: string; cantidad: number }[];
  firma_entrega: string;
  firma_recibe: string;
  notas?: string;
}

export type ResultadoMovimiento =
  | { ok: true; id: string; orden_entregada: boolean }
  | { ok: false; error: string; campo?: "entrega_pin" | "recibe_pin" };

const lanzar = (error: { message: string } | null) => {
  if (error) throw new Error(error.message);
};

export async function cargarPersonasFirma(): Promise<PersonaFirma[]> {
  const { data, error } = await supabase.rpc("empleados_para_firma");
  lanzar(error);
  return (data ?? []) as PersonaFirma[];
}

export async function cargarSedes(): Promise<Sede[]> {
  const { data, error } = await supabase.rpc("sedes_entrega");
  lanzar(error);
  return (data ?? []) as Sede[];
}

export async function cargarBitacora(ordenId: string): Promise<Bitacora> {
  const { data, error } = await supabase.rpc("bitacora_orden", { p_orden: ordenId });
  lanzar(error);
  return data as Bitacora;
}

export async function buscarPedidoEntrega(folio: string): Promise<PedidoEntrega | null> {
  const { data, error } = await supabase.rpc("buscar_pedido_entrega", { p_folio: folio });
  lanzar(error);
  return (data ?? null) as PedidoEntrega | null;
}

export async function cargarPedidosEnResguardo(): Promise<PedidoResguardo[]> {
  const { data, error } = await supabase.rpc("pedidos_en_resguardo");
  lanzar(error);
  return (data ?? []) as PedidoResguardo[];
}

export async function registrarMovimiento(m: NuevoMovimiento): Promise<ResultadoMovimiento> {
  const { data, error } = await supabase.rpc("registrar_movimiento_orden", { p: m });
  lanzar(error);
  return data as ResultadoMovimiento;
}

export async function tengoPin(): Promise<boolean> {
  const { data, error } = await supabase.rpc("tengo_pin");
  lanzar(error);
  return !!data;
}

export async function cambiarMiPin(actual: string, nuevo: string): Promise<{ ok: boolean; error?: string }> {
  const { data, error } = await supabase.rpc("cambiar_mi_pin", { p_actual: actual || null, p_nuevo: nuevo });
  lanzar(error);
  return data as { ok: boolean; error?: string };
}

// ---------------------------------------------------------------- Textos

export const fechaHora = (iso: string) =>
  new Date(iso).toLocaleString("es-MX", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

export const detalleTalla = (p: { talla: string | null; color: string | null }) =>
  [p.talla && `Talla ${p.talla}`, p.color].filter(Boolean).join(" · ");

const textoVerificacion = (v: "sesion" | "pin" | null) =>
  v === "sesion" ? "con su sesión" : v === "pin" ? "con su PIN" : "";

// ---------------------------------------------------------------- Formatos imprimibles

const ESTILOS = `
  @page{size:letter;margin:14mm}
  *{box-sizing:border-box}
  body{font-family:Arial,Helvetica,sans-serif;font-size:12px;color:#111;margin:0}
  header{display:flex;justify-content:space-between;align-items:center;border-bottom:2px solid #111;padding-bottom:10px}
  header img{height:56px}
  .folio{text-align:right} .folio h1{font-size:18px;margin:0} .folio p{margin:2px 0;color:#444}
  .datos{display:grid;grid-template-columns:1fr 1fr;gap:6px 24px;margin:14px 0}
  .datos div{display:flex;gap:6px} .datos span{color:#555;min-width:110px}
  h2{font-size:13px;margin:18px 0 6px}
  table{width:100%;border-collapse:collapse}
  .lista th{background:#f1f1f1;text-align:left;font-size:11px;padding:6px;border-bottom:1px solid #999}
  .lista td{padding:6px;border-bottom:1px solid #ddd;vertical-align:top}
  .n{text-align:right;white-space:nowrap}
  .sub{color:#555;font-size:11px}
  .firmas{display:grid;grid-template-columns:1fr 1fr;gap:32px;margin-top:18px}
  .firma{text-align:center} .firma img{height:80px;max-width:100%;object-fit:contain}
  .firma .linea{border-top:1px solid #111;padding-top:4px;margin-top:2px}
  .alerta{margin-top:8px;padding:6px 8px;border:1px solid #b45309;color:#92400e;background:#fffbeb}
  .mov{page-break-inside:avoid;border:1px solid #ccc;border-radius:6px;padding:10px 12px;margin-top:12px}
  .mov h3{margin:0 0 6px;font-size:13px}
  footer{margin-top:24px;font-size:10px;color:#666;text-align:center}
`;

/** Solo imágenes PNG en base64 (la BD también lo exige); cualquier otra cosa no se pinta. */
const FIRMA_VALIDA = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/;
const srcFirma = (f: string) => (FIRMA_VALIDA.test(f) ? f : "");

function htmlMovimiento(m: Movimiento): string {
  const filas = m.partidas
    .map(
      (p) =>
        `<tr><td>${e(p.producto)}<div class="sub">${e(detalleTalla(p))}</div></td><td class="n">${p.cantidad}</td></tr>`
    )
    .join("");
  const alertas = [
    m.alerta_no_lo_tenia && m.quien_lo_tenia
      ? `Entregó una persona distinta de quien tenía registrado el pedido (${e(m.quien_lo_tenia)}).`
      : "",
    ...m.faltantes.map(
      (f) =>
        `Se recibieron ${f.ahora} de ${f.antes} pieza(s) de ${e(f.producto)}${f.talla ? ` talla ${e(f.talla)}` : ""} respecto al paso anterior.`
    ),
  ].filter(Boolean);
  return `
    <table class="lista"><thead><tr><th>Producto</th><th class="n">Piezas</th></tr></thead>
      <tbody>${filas}<tr><td><strong>Total</strong></td><td class="n"><strong>${m.piezas}</strong></td></tr></tbody></table>
    ${m.notas ? `<p><strong>Notas:</strong> ${e(m.notas)}</p>` : ""}
    ${alertas.map((a) => `<div class="alerta">${a}</div>`).join("")}
    <div class="firmas">
      <div class="firma"><img src="${srcFirma(m.firma_entrega)}" alt="Firma de quien entrega">
        <div class="linea">Entrega: <strong>${e(m.entrega)}</strong><div class="sub">Confirmó ${textoVerificacion(m.entrega_verificacion)}</div></div></div>
      <div class="firma"><img src="${srcFirma(m.firma_recibe)}" alt="Firma de quien recibe">
        <div class="linea">Recibe: <strong>${e(m.recibe)}</strong><div class="sub">${
          m.recibe_es_cliente
            ? `Por parte del cliente${m.recibe_identificacion ? ` · ${e(m.recibe_identificacion)}` : ""}`
            : `Confirmó ${textoVerificacion(m.recibe_verificacion)}`
        }</div></div></div>
    </div>`;
}

function documento(titulo: string, subtitulos: string[], datos: [string, string][], cuerpo: string): string {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${e(titulo)}</title>
<style>${ESTILOS}</style></head><body>
<header>
  <img src="${window.location.origin}/logo-uis.png" alt="${e(NOMBRE_EMPRESA)}">
  <div class="folio"><h1>${e(titulo)}</h1>${subtitulos.map((s) => `<p>${e(s)}</p>`).join("")}</div>
</header>
<div class="datos">${datos.map(([k, v]) => `<div><span>${e(k)}</span><strong>${e(v)}</strong></div>`).join("")}</div>
${cuerpo}
<footer>${e(NOMBRE_EMPRESA)} · Bitácora de entregas. Las firmas se hicieron en pantalla; el registro no se puede modificar.</footer>
</body></html>`;
}

/** Formato de un movimiento (lo que firmaron entrega y recibe). */
export function imprimirMovimiento(b: Pick<Bitacora, "folio" | "cliente">, m: Movimiento) {
  imprimirHtml(
    documento(
      `${m.recibe_es_cliente ? "Entrega al cliente" : "Entrega de pedido"} ${b.folio}`,
      [`Movimiento ${m.numero} · ${fechaHora(m.fecha)}`],
      [
        ["Orden", b.folio],
        ["Cliente", b.cliente],
        ["Sede", m.sede],
        ["Tipo", TIPO_MOVIMIENTO_LABEL[m.tipo]],
      ],
      htmlMovimiento(m)
    )
  );
}

/** Bitácora completa de la orden, un bloque por movimiento. */
export function imprimirBitacora(b: Bitacora) {
  const cuerpo = b.movimientos
    .map(
      (m) => `<div class="mov"><h3>${m.numero}. ${e(TIPO_MOVIMIENTO_LABEL[m.tipo])} · ${e(m.sede)} · ${e(fechaHora(m.fecha))}</h3>
        <div class="sub">${e(m.entrega)} → ${e(m.recibe)}${m.registrado_por ? ` · registró ${e(m.registrado_por)}` : ""}</div>
        ${htmlMovimiento(m)}</div>`
    )
    .join("");
  imprimirHtml(
    documento(
      `Bitácora de entregas ${b.folio}`,
      [`Impresa el ${fechaHora(new Date().toISOString())}`],
      [
        ["Orden", b.folio],
        ["Cliente", b.cliente],
        ["Estado", b.estado],
        ["La tiene ahora", b.custodia ? `${b.custodia.empleado} (${b.custodia.sede})` : b.estado === "Entregada" ? "El cliente" : "Nadie registrado"],
      ],
      cuerpo || "<p>Todavía no hay movimientos registrados.</p>"
    )
  );
}
