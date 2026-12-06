/**
 * recepcionesPrendas.ts — Prendas que trae el cliente para bordar
 * (sql/bordado_mejoras.sql: recepciones_prendas).
 *
 * Al recibirlas se cuentan y se da un comprobante con folio RP-00001 (qué prendas,
 * cuántas, quién las entregó). Al entregar el pedido se cierra la recepción con cuántas
 * salen bordadas, cuántas sobran sin bordar y cuántas se dañaron (se sugieren las
 * piezas dañadas reportadas en la tableta como prenda del cliente). Si la suma no da lo
 * recibido, se avisa. Capturan los admins y el vendedor de la orden; borra el admin primario.
 */
import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase";
import { faltaMigracion } from "./logosCliente";
import { escaparHtml, imprimirHtml } from "./impresion";
import { formatFecha } from "./fechas";

export interface RecepcionPrendas {
  id: string;
  folio: string;
  ordenId: string;
  fecha: string;
  descripcion: string;
  cantidad: number;
  entrego: string | null;
  notas: string | null;
  entregadas: number | null;
  sobrantes: number | null;
  danadas: number | null;
  fechaCierre: string | null;
  recibioCierre: string | null;
}

const desdeFila = (r: any): RecepcionPrendas => ({
  id: r.id,
  folio: r.folio,
  ordenId: r.orden_id,
  fecha: r.fecha,
  descripcion: r.descripcion,
  cantidad: Number(r.cantidad),
  entrego: r.entrego,
  notas: r.notas,
  entregadas: r.entregadas == null ? null : Number(r.entregadas),
  sobrantes: r.sobrantes == null ? null : Number(r.sobrantes),
  danadas: r.danadas == null ? null : Number(r.danadas),
  fechaCierre: r.fecha_cierre,
  recibioCierre: r.recibio_cierre,
});

/** Recepciones de una orden y piezas del cliente dañadas en producción. */
export function useRecepcionesOrden(ordenId: string | undefined) {
  const [recepciones, setRecepciones] = useState<RecepcionPrendas[]>([]);
  const [danadasProduccion, setDanadasProduccion] = useState(0);
  const [disponible, setDisponible] = useState(true);
  const recargar = useCallback(async () => {
    if (!ordenId) return;
    const [r, m] = await Promise.all([
      supabase.from("recepciones_prendas").select("*").eq("orden_id", ordenId).order("created_at"),
      supabase.from("mermas_produccion").select("cantidad").eq("orden_id", ordenId).eq("prenda_cliente", true),
    ]);
    if (r.error) {
      if (faltaMigracion(r.error)) setDisponible(false);
      return;
    }
    setDisponible(true);
    setRecepciones(((r.data as any[]) ?? []).map(desdeFila));
    setDanadasProduccion(((m.data as any[]) ?? []).reduce((s, x) => s + Number(x.cantidad), 0));
  }, [ordenId]);
  useEffect(() => {
    void recargar();
  }, [recargar]);
  return { recepciones, danadasProduccion, disponible, recargar };
}

export async function registrarRecepcion(d: {
  ordenId: string;
  fecha: string;
  descripcion: string;
  cantidad: number;
  entrego: string;
  notas: string;
}): Promise<RecepcionPrendas> {
  const { data, error } = await supabase
    .from("recepciones_prendas")
    .insert({
      orden_id: d.ordenId,
      fecha: d.fecha,
      descripcion: d.descripcion.trim(),
      cantidad: d.cantidad,
      entrego: d.entrego.trim() || null,
      notas: d.notas.trim() || null,
    })
    .select("*")
    .single();
  if (error) throw error;
  return desdeFila(data);
}

export async function cerrarRecepcion(
  id: string,
  d: { entregadas: number; sobrantes: number; danadas: number; fecha: string; recibio: string } | null
) {
  const { error } = await supabase
    .from("recepciones_prendas")
    .update(
      d
        ? {
            entregadas: d.entregadas,
            sobrantes: d.sobrantes,
            danadas: d.danadas,
            fecha_cierre: d.fecha,
            recibio_cierre: d.recibio.trim() || null,
          }
        : { entregadas: null, sobrantes: null, danadas: null, fecha_cierre: null, recibio_cierre: null }
    )
    .eq("id", id);
  if (error) throw error;
}

export async function borrarRecepcion(id: string) {
  const { error } = await supabase.from("recepciones_prendas").delete().eq("id", id);
  if (error) throw error;
}

/** Diferencia entre lo recibido y lo que sale (0 = cuadra). */
export const diferenciaRecepcion = (r: Pick<RecepcionPrendas, "cantidad" | "entregadas" | "sobrantes" | "danadas">) =>
  r.cantidad - (r.entregadas ?? 0) - (r.sobrantes ?? 0) - (r.danadas ?? 0);

/** Comprobante para el cliente (recepción y, si ya se cerró, la entrega). */
export function imprimirComprobanteRecepcion(r: RecepcionPrendas, orden: { folio: string; cliente: string }) {
  const f = (d: string) => formatFecha(d, { day: "numeric", month: "long", year: "numeric" });
  const cierre =
    r.fechaCierre != null
      ? `<h2>Entrega</h2><table><tr><th>Fecha</th><td>${f(r.fechaCierre)}</td></tr>
<tr><th>Bordadas</th><td>${r.entregadas}</td></tr><tr><th>Sobrantes sin bordar</th><td>${r.sobrantes}</td></tr>
<tr><th>Dañadas</th><td>${r.danadas}</td></tr>${r.recibioCierre ? `<tr><th>Recibió</th><td>${escaparHtml(r.recibioCierre)}</td></tr>` : ""}</table>`
      : "";
  imprimirHtml(`<!doctype html><html><head><meta charset="utf-8"><title>${escaparHtml(r.folio)}</title>
<style>body{font-family:Arial,sans-serif;font-size:13px;color:#111;margin:32px}h1{font-size:18px;margin:0 0 4px}h2{font-size:15px;margin:20px 0 6px}
table{border-collapse:collapse;width:100%}th,td{border:1px solid #999;padding:6px 8px;text-align:left}th{background:#f2f2f2;width:35%}
.firmas{display:flex;gap:40px;margin-top:60px}.firmas div{flex:1;border-top:1px solid #333;text-align:center;padding-top:4px}</style></head><body>
<h1>Recepción de prendas ${escaparHtml(r.folio)}</h1><p>Pedido ${escaparHtml(orden.folio)} · ${escaparHtml(orden.cliente)}</p>
<table><tr><th>Fecha</th><td>${f(r.fecha)}</td></tr><tr><th>Prendas</th><td>${escaparHtml(r.descripcion)}</td></tr>
<tr><th>Cantidad recibida</th><td><b>${r.cantidad}</b></td></tr>${r.entrego ? `<tr><th>Entregó</th><td>${escaparHtml(r.entrego)}</td></tr>` : ""}
${r.notas ? `<tr><th>Notas</th><td>${escaparHtml(r.notas)}</td></tr>` : ""}</table>${cierre}
<p style="margin-top:16px;font-size:11px">Las prendas se reciben para bordar según el pedido. Se cuentan a la entrega; las dañadas en
producción se reponen o se descuentan según se acuerde con el cliente.</p>
<div class="firmas"><div>Entrega (cliente)</div><div>Recibe</div></div></body></html>`);
}
