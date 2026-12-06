/**
 * estampado.ts — Nombres y números a estampar por persona (sql/diseno_archivos_estampado.sql).
 *
 * Salen de las listas de tallas ligadas a la orden: cada prenda puede pedir «nombre a
 * estampar» y/o «número», y cada persona los escribe al capturar su talla. Diseño los
 * consulta desde su tablero y descarga un CSV por prenda para la combinación de
 * correspondencia de CorelDRAW (Combinar impresión) o las variables de Illustrator.
 */
import { useEffect, useState } from "react";
import { supabase } from "./supabase";
import type { ProductoLista } from "./listasTallas";

export type Estampado = Record<string, { nombre?: string; numero?: string }>;

export interface PersonaEstampado {
  nombre: string;
  area?: string;
  tallas: Record<string, string>;
  estampado: Estampado;
}

export interface ListaEstampado {
  listaId: string;
  titulo: string;
  productos: ProductoLista[];
  personas: PersonaEstampado[];
}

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
  }));
}

/** Personas con talla de la prenda, por talla (en el orden de la prenda) y nombre. */
export function filasPrenda(lista: ListaEstampado, prenda: ProductoLista): FilaEstampado[] {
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
