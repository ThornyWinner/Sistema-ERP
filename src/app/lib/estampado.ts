/**
 * estampado.ts — Nombres y números a estampar por persona (sql/diseno_archivos_estampado.sql).
 *
 * Salen de las listas de tallas ligadas a la orden: cada prenda puede pedir «nombre a
 * estampar» y/o «número», y cada persona los escribe al capturar su talla. Diseño los
 * consulta desde su tablero y descarga un CSV por prenda para la combinación de
 * correspondencia de CorelDRAW (Combinar impresión) o las variables de Illustrator.
 *
 * sql/diseno_estampado_confirmacion.sql agrega, por prenda de la lista:
 *  - cómo se estampa (técnica, fuente, alto en cm, posición, color, notas), que define
 *    Diseño y sale en la hoja por persona (imprimirHojaEstampado);
 *  - la confirmación de ortografía del cliente en /revisar-nombres/<token> (token del
 *    seguimiento del pedido). Si la lista cambia después, vuelve a quedar por confirmar.
 */
import { useEffect, useState } from "react";
import { supabase } from "./supabase";
import type { ProductoLista } from "./listasTallas";
import { enlacePublico } from "./urlPublica";
import { escaparHtml, imprimirHtml } from "./impresion";

export type Estampado = Record<string, { nombre?: string; numero?: string }>;

export interface PersonaEstampado {
  nombre: string;
  area?: string;
  tallas: Record<string, string>;
  estampado: Estampado;
}

export type TecnicaEstampado = "bordado" | "vinil" | "sublimacion" | "serigrafia" | "dtf";

export const TECNICAS_ESTAMPADO: Record<TecnicaEstampado, string> = {
  bordado: "Bordado",
  vinil: "Vinil textil",
  sublimacion: "Sublimación",
  serigrafia: "Serigrafía",
  dtf: "DTF",
};

/** sin_personas · pendiente · confirmado · cambio (cambió después de confirmar) · observado (el cliente pidió corregir). */
export type EstadoEstampado = "sin_personas" | "pendiente" | "confirmado" | "cambio" | "observado";

export const ESTADO_ESTAMPADO: Record<EstadoEstampado, { texto: string; clase: string }> = {
  sin_personas: { texto: "Sin capturas", clase: "bg-secondary text-muted-foreground" },
  pendiente: { texto: "Falta que el cliente confirme", clase: "bg-status-pending-bg text-status-pending-text" },
  cambio: { texto: "Cambió después de confirmar", clase: "bg-status-pending-bg text-status-pending-text" },
  observado: { texto: "El cliente pidió corregir", clase: "bg-red-100 text-red-700 dark:bg-red-950/50 dark:text-red-300" },
  confirmado: { texto: "Confirmado por el cliente", clase: "bg-status-completed-bg text-status-completed-text" },
};

/** Datos editables del estampado de una prenda. */
export interface DatosEstampado {
  tecnica?: TecnicaEstampado;
  fuente?: string;
  altoCm?: number;
  posicion?: string;
  color?: string;
  notas?: string;
}

export interface ConfigEstampado extends DatosEstampado {
  estado: EstadoEstampado;
  personas: number;
  confirmadoAt?: string;
  confirmadoPor?: string;
  observacion?: string;
  observacionAt?: string;
}

export interface ListaEstampado {
  listaId: string;
  titulo: string;
  productos: ProductoLista[];
  personas: PersonaEstampado[];
  /** Por clave de prenda (vacío si aún no se aplica sql/diseno_estampado_confirmacion.sql). */
  config: Record<string, ConfigEstampado>;
}

export function configDesdeBD(c: any): ConfigEstampado {
  return {
    tecnica: c?.tecnica ?? undefined,
    fuente: c?.fuente ?? undefined,
    altoCm: c?.alto_cm != null ? Number(c.alto_cm) : undefined,
    posicion: c?.posicion ?? undefined,
    color: c?.color ?? undefined,
    notas: c?.notas ?? undefined,
    estado: (c?.estado as EstadoEstampado) ?? "pendiente",
    personas: Number(c?.personas ?? 0),
    confirmadoAt: c?.confirmado_at ?? undefined,
    confirmadoPor: c?.confirmado_por ?? undefined,
    observacion: c?.observacion ?? undefined,
    observacionAt: c?.observacion_at ?? undefined,
  };
}

/** ¿Falta que el cliente confirme o corrija? (sin datos del script = no se sabe, no avisa). */
export const porConfirmar = (c: ConfigEstampado | undefined) =>
  !!c && (c.estado === "pendiente" || c.estado === "cambio" || c.estado === "observado");

export interface FilaEstampado {
  persona: string;
  area: string;
  talla: string;
  nombre: string;
  numero: string;
}

export const pideEstampado = (p: Pick<ProductoLista, "estampaNombre" | "estampaNumero">) => !!(p.estampaNombre || p.estampaNumero);

export const MAX_NOMBRE_ESTAMPADO = 20;

/** Órdenes visibles con nombres/números (vacío si el script aún no se aplica). */
export function useOrdenesConEstampado(activo = true) {
  const [ids, setIds] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!activo) return;
    let vigente = true;
    void supabase.rpc("ordenes_con_estampado").then(({ data, error }) => {
      if (!vigente || error) return;
      setIds(new Set(((data as any[]) ?? []).map((r) => (typeof r === "string" ? r : r?.ordenes_con_estampado ?? r)).filter(Boolean)));
    });
    return () => {
      vigente = false;
    };
  }, [activo]);
  return ids;
}

export async function cargarEstampadoOrden(ordenId: string): Promise<ListaEstampado[]> {
  const { data, error } = await supabase.rpc("estampado_orden", { p_orden: ordenId });
  if (error) throw error;
  return ((data as any[]) ?? []).map((l) => ({
    listaId: l.lista_id,
    titulo: l.titulo,
    productos: (l.productos ?? []) as ProductoLista[],
    personas: ((l.personas ?? []) as any[]).map((p) => ({
      nombre: p.nombre,
      area: p.area ?? undefined,
      tallas: p.tallas ?? {},
      estampado: p.estampado ?? {},
    })),
    config: Object.fromEntries(Object.entries((l.config ?? {}) as Record<string, any>).map(([k, v]) => [k, configDesdeBD(v)])),
  }));
}

/** Órdenes visibles con nombres sin confirmar (vacío si el script aún no se aplica). Cambia `recarga` para volver a consultar. */
export function useOrdenesEstampadoSinConfirmar(activo = true, recarga = 0) {
  const [ids, setIds] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!activo) return;
    let vigente = true;
    void supabase.rpc("ordenes_estampado_sin_confirmar").then(({ data, error }) => {
      if (!vigente || error) return;
      setIds(new Set(((data as any[]) ?? []).map((r) => (typeof r === "string" ? r : r?.ordenes_estampado_sin_confirmar ?? r)).filter(Boolean)));
    });
    return () => {
      vigente = false;
    };
  }, [activo, recarga]);
  return ids;
}

export async function guardarDatosEstampado(listaId: string, clave: string, datos: DatosEstampado): Promise<ConfigEstampado> {
  const { data, error } = await supabase.rpc("guardar_estampado_prenda", {
    p_lista: listaId,
    p_clave: clave,
    p_datos: {
      tecnica: datos.tecnica ?? null,
      fuente: datos.fuente ?? null,
      alto_cm: datos.altoCm != null ? String(datos.altoCm) : null,
      posicion: datos.posicion ?? null,
      color: datos.color ?? null,
      notas: datos.notas ?? null,
    },
  });
  if (error) throw error;
  return configDesdeBD(data);
}

/** El vendedor o el admin registran que el cliente confirmó por otro medio. */
export async function confirmarEstampadoInterno(listaId: string, clave: string, nota?: string): Promise<ConfigEstampado> {
  const { data, error } = await supabase.rpc("confirmar_estampado_interno", { p_lista: listaId, p_clave: clave, p_nota: nota ?? null });
  if (error) throw error;
  return configDesdeBD(data);
}

// ------------------------------------------------------------------ enlace del cliente
export const enlaceRevisarNombres = (token: string) => enlacePublico(`/revisar-nombres/${token}`);

export function mensajeRevisarNombres(enlace: string, folio: string): string {
  return (
    `Hola, antes de producir su pedido ${folio} le pedimos revisar cómo se escriben los nombres y números que llevarán las prendas:\n` +
    `${enlace}\n\nSi todo está bien, solo marque «Todo está correcto». Si hay que cambiar algo, escríbalo ahí mismo.`
  );
}

export interface PrendaRevision {
  listaId: string;
  clave: string;
  nombre: string;
  color: string;
  estampaNombre: boolean;
  estampaNumero: boolean;
  estado: ConfigEstampado;
  personas: { persona: string; talla: string; nombre?: string; numero?: string }[];
}

export interface RevisionNombres {
  empresa?: string;
  folio: string;
  cliente?: string;
  vendedor?: string;
  prendas: PrendaRevision[];
}

export async function cargarRevisionNombres(token: string): Promise<RevisionNombres | null> {
  const { data, error } = await supabase.rpc("estampado_publico", { p_token: token });
  if (error) throw error;
  if (!data) return null;
  const d = data as any;
  return {
    empresa: d.empresa ?? undefined,
    folio: d.folio,
    cliente: d.cliente ?? undefined,
    vendedor: d.vendedor ?? undefined,
    prendas: ((d.prendas ?? []) as any[]).map((p) => ({
      listaId: p.lista_id,
      clave: p.clave,
      nombre: p.nombre,
      color: p.color ?? "",
      estampaNombre: !!p.estampaNombre,
      estampaNumero: !!p.estampaNumero,
      estado: configDesdeBD(p.estado),
      personas: ((p.personas ?? []) as any[]).map((x) => ({
        persona: x.persona,
        talla: x.talla,
        nombre: x.nombre ?? undefined,
        numero: x.numero ?? undefined,
      })),
    })),
  };
}

export async function responderRevisionNombres(params: {
  token: string;
  listaId: string;
  clave: string;
  correcto: boolean;
  quien: string;
  observacion?: string;
}): Promise<ConfigEstampado> {
  const { data, error } = await supabase.rpc("confirmar_estampado_publico", {
    p_token: params.token,
    p_lista: params.listaId,
    p_clave: params.clave,
    p_correcto: params.correcto,
    p_quien: params.quien,
    p_observacion: params.observacion ?? null,
  });
  if (error) throw error;
  return configDesdeBD(data);
}

/** Personas con talla de la prenda, por talla (en el orden de la prenda) y nombre. */
export function filasPrenda(lista: Pick<ListaEstampado, "personas">, prenda: ProductoLista): FilaEstampado[] {
  const ordenTalla = (t: string) => {
    const i = prenda.tallas.indexOf(t);
    return i < 0 ? 999 : i;
  };
  return lista.personas
    .filter((p) => p.tallas[prenda.clave])
    .map((p) => ({
      persona: p.nombre,
      area: p.area ?? "",
      talla: p.tallas[prenda.clave],
      nombre: p.estampado[prenda.clave]?.nombre ?? "",
      numero: p.estampado[prenda.clave]?.numero ?? "",
    }))
    .sort((a, b) => ordenTalla(a.talla) - ordenTalla(b.talla) || a.persona.localeCompare(b.persona, "es"));
}

/** Números repetidos en la misma prenda (p. ej. dos jugadores con el 10). */
export function numerosRepetidos(filas: FilaEstampado[]): Set<string> {
  const vistos = new Map<string, number>();
  for (const f of filas) if (f.numero) vistos.set(f.numero, (vistos.get(f.numero) ?? 0) + 1);
  return new Set([...vistos].filter(([, n]) => n > 1).map(([num]) => num));
}

const celda = (v: string) => (/[",\n;]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/**
 * CSV para Combinar impresión de CorelDRAW (y variables de Illustrator): encabezados sin
 * acentos, UTF-8 con BOM para que respete ñ y acentos.
 */
export function csvPrenda(prenda: ProductoLista, filas: FilaEstampado[]): string {
  const columnas: [string, (f: FilaEstampado) => string][] = [
    ...(prenda.estampaNombre ? ([["NOMBRE", (f: FilaEstampado) => f.nombre]] as [string, (f: FilaEstampado) => string][]) : []),
    ...(prenda.estampaNumero ? ([["NUMERO", (f: FilaEstampado) => f.numero]] as [string, (f: FilaEstampado) => string][]) : []),
    ["TALLA", (f) => f.talla],
    ["PERSONA", (f) => f.persona],
    ["AREA", (f) => f.area],
  ];
  const lineas = [columnas.map(([c]) => c).join(","), ...filas.map((f) => columnas.map(([, v]) => celda(v(f))).join(","))];
  return "﻿" + lineas.join("\r\n") + "\r\n";
}

export function descargarTexto(nombreArchivo: string, contenido: string, tipo = "text/csv;charset=utf-8") {
  const url = URL.createObjectURL(new Blob([contenido], { type: tipo }));
  const a = document.createElement("a");
  a.href = url;
  a.download = nombreArchivo;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const nombreArchivoCsv = (folio: string, prenda: ProductoLista) =>
  `${folio}-${prenda.nombre}${prenda.color ? `-${prenda.color}` : ""}`
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-zA-Z0-9-]+/g, "_") + ".csv";

// ------------------------------------------------------------------ hoja por persona
const fechaCorta = (iso?: string) =>
  iso ? new Date(iso).toLocaleDateString("es-MX", { day: "numeric", month: "short", year: "numeric" }) : "";

/**
 * Hoja para el taller (Bordado, vinil, etc.): cómo se estampa y una fila por persona con
 * talla, nombre y número en letra grande, y una casilla para palomear lo que ya se hizo.
 */
export function imprimirHojaEstampado(params: {
  folio: string;
  cliente: string;
  lista: ListaEstampado;
  prenda: ProductoLista;
}) {
  const { folio, cliente, lista, prenda } = params;
  const filas = filasPrenda(lista, prenda);
  const config = lista.config[prenda.clave];
  const repetidos = numerosRepetidos(filas);
  const e = (s: string | number | undefined | null) => escaparHtml(String(s ?? ""));

  const datos: [string, string | undefined][] = [
    ["Técnica", config?.tecnica ? TECNICAS_ESTAMPADO[config.tecnica] : undefined],
    ["Fuente", config?.fuente],
    ["Alto de la letra", config?.altoCm != null ? `${config.altoCm} cm` : undefined],
    ["Posición", config?.posicion],
    ["Color", config?.color],
    ["Notas", config?.notas],
  ];
  const conDatos = datos.filter(([, v]) => v);

  const porTalla = new Map<string, number>();
  for (const f of filas) porTalla.set(f.talla, (porTalla.get(f.talla) ?? 0) + 1);

  const estado = config
    ? config.estado === "confirmado"
      ? `<p class="ok">✔ Ortografía confirmada${config.confirmadoPor ? ` · ${e(config.confirmadoPor)}` : ""}${config.confirmadoAt ? ` · ${e(fechaCorta(config.confirmadoAt))}` : ""}</p>`
      : `<p class="alerta">⚠ ${e(ESTADO_ESTAMPADO[config.estado].texto)}: confírmalo con el vendedor antes de producir.</p>`
    : "";

  const html = `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>${e(folio)} · ${e(prenda.nombre)}</title>
<style>
  @page { size: letter; margin: 12mm; }
  body { font-family: Arial, Helvetica, sans-serif; color: #111; font-size: 12px; }
  h1 { font-size: 18px; margin: 0 0 2px; }
  .sub { color: #555; margin: 0 0 10px; }
  .datos { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px 16px; border: 1px solid #bbb; border-radius: 6px; padding: 8px 10px; margin-bottom: 8px; }
  .datos dt { font-size: 10px; color: #666; text-transform: uppercase; }
  .datos dd { margin: 0; font-weight: bold; }
  .ok { color: #166534; font-weight: bold; margin: 4px 0 8px; }
  .alerta { color: #b45309; font-weight: bold; margin: 4px 0 8px; border: 2px solid #b45309; padding: 6px; border-radius: 6px; }
  .tallas { margin: 0 0 8px; color: #333; }
  table { width: 100%; border-collapse: collapse; }
  th { text-align: left; font-size: 10px; text-transform: uppercase; color: #555; border-bottom: 2px solid #333; padding: 4px 6px; }
  td { border-bottom: 1px solid #ccc; padding: 6px; vertical-align: middle; }
  tr { page-break-inside: avoid; }
  .n { color: #888; width: 24px; }
  .talla { font-weight: bold; width: 50px; }
  .grande { font-size: 18px; font-weight: bold; letter-spacing: .5px; }
  .falta { color: #b45309; font-size: 12px; font-weight: bold; }
  .rep { outline: 2px solid #b45309; outline-offset: 2px; }
  .persona { color: #555; }
  .caja { width: 26px; } .caja span { display: inline-block; width: 16px; height: 16px; border: 2px solid #333; border-radius: 3px; }
</style></head><body>
<h1>${e(prenda.nombre)}${prenda.color ? ` · ${e(prenda.color)}` : ""}</h1>
<p class="sub">${e(folio)} · ${e(cliente)} · ${e(lista.titulo)} · ${filas.length} pieza(s)</p>
${conDatos.length ? `<dl class="datos">${conDatos.map(([k, v]) => `<div><dt>${e(k)}</dt><dd>${e(v)}</dd></div>`).join("")}</dl>` : `<p class="alerta">Diseño aún no indica técnica, fuente, alto ni posición.</p>`}
${estado}
<p class="tallas">Por talla: ${[...porTalla].map(([t, n]) => `<b>${e(t)}</b> ${n}`).join(" · ")}</p>
<table><thead><tr><th>#</th><th>Talla</th>${prenda.estampaNombre ? "<th>Nombre a estampar</th>" : ""}${prenda.estampaNumero ? "<th>Número</th>" : ""}<th>Persona</th><th>Hecho</th></tr></thead><tbody>
${filas
  .map(
    (f, i) => `<tr><td class="n">${i + 1}</td><td class="talla">${e(f.talla)}</td>${
      prenda.estampaNombre ? `<td class="grande">${f.nombre ? e(f.nombre) : '<span class="falta">FALTA</span>'}</td>` : ""
    }${
      prenda.estampaNumero
        ? `<td class="grande">${f.numero ? `<span class="${repetidos.has(f.numero) ? "rep" : ""}">${e(f.numero)}</span>` : '<span class="falta">FALTA</span>'}</td>`
        : ""
    }<td class="persona">${e(f.persona)}${f.area ? ` · ${e(f.area)}` : ""}</td><td class="caja"><span></span></td></tr>`
  )
  .join("")}
</tbody></table>
</body></html>`;
  imprimirHtml(html);
}
