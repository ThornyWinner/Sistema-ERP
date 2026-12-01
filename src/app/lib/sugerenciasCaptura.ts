/**
 * sugerenciasCaptura.ts — Sugerencias para autocompletar los formularios de venta
 * (Nueva orden, Nueva cotización…), a partir de lo que ya hay en el sistema.
 *
 *  - Clientes: el catálogo de clientes, más los prospectos que aparecen en órdenes y
 *    cotizaciones anteriores sin estar en el catálogo. Al elegir uno se llenan su
 *    teléfono y correo.
 *  - Productos: primero lo que ese cliente ya pidió (con su talla, color, corte, marca,
 *    bordado y el último precio), luego el catálogo de productos y al final lo que se
 *    ha vendido a otros clientes.
 *
 * Solo lee lo que la RLS deja ver a cada quien (el vendedor, sus órdenes y cotizaciones).
 */
import { useEffect, useMemo, useState } from "react";
import { supabase } from "./supabase";
import { formatFecha } from "./fechas";
import { formatMonto } from "./pagos";
import { etiquetaTipoPrenda, type Orden, type Producto, type ProductoOrden } from "../data/modelo";
import { normalizar, type Sugerencia } from "../components/CampoAutocompletar";

// ---------------------------------------------------------------- clientes

export interface ClienteSugerido {
  id?: string;
  nombre: string;
  telefono: string;
  email: string;
}

interface ContactoPrevio {
  nombre: string;
  telefono: string | null;
  email: string | null;
  fecha: string;
}

/** Catálogo de clientes y prospectos de cotizaciones (se piden una vez por sesión). */
let cache: Promise<{ catalogo: any[]; prospectos: ContactoPrevio[] }> | null = null;

async function cargarFuentesClientes() {
  const [cat, cot] = await Promise.all([
    supabase.from("clientes").select("id,razon_social,nombre_comercial,rfc,contacto,telefono,email").order("razon_social").limit(3000),
    supabase
      .from("cotizaciones")
      .select("cliente_nombre,cliente_telefono,cliente_email,created_at")
      .is("cliente_id", null)
      .order("created_at", { ascending: false })
      .limit(500),
  ]);
  if (cat.error) throw cat.error;
  return {
    catalogo: cat.data ?? [],
    // Sin el módulo de cotizaciones (o sin permiso) simplemente no hay prospectos.
    prospectos: (cot.data ?? []).map((c: any) => ({
      nombre: c.cliente_nombre,
      telefono: c.cliente_telefono,
      email: c.cliente_email,
      fecha: c.created_at,
    })),
  };
}

/** Vuelve a pedir el catálogo la próxima vez (p. ej. tras dar de alta un cliente). */
export const olvidarClientesSugeridos = () => {
  cache = null;
};

/**
 * Sugerencias de cliente: catálogo primero y luego prospectos de órdenes y cotizaciones
 * que no están en él (con el teléfono y correo más recientes).
 */
export function useSugerenciasCliente(activo: boolean, ordenes: Orden[]): Sugerencia<ClienteSugerido>[] {
  const [fuentes, setFuentes] = useState<{ catalogo: any[]; prospectos: ContactoPrevio[] } | null>(null);

  useEffect(() => {
    if (!activo || fuentes) return;
    let vivo = true;
    cache ??= cargarFuentesClientes();
    cache
      .then((f) => vivo && setFuentes(f))
      .catch(() => {
        cache = null;
      });
    return () => {
      vivo = false;
    };
  }, [activo, fuentes]);

  return useMemo(() => {
    if (!fuentes) return [];
    const vistos = new Set<string>();
    const resultado: Sugerencia<ClienteSugerido>[] = [];

    for (const c of fuentes.catalogo) {
      const nombre = String(c.razon_social ?? "").trim();
      if (!nombre) continue;
      vistos.add(normalizar(nombre));
      if (c.nombre_comercial) vistos.add(normalizar(c.nombre_comercial));
      resultado.push({
        key: `c-${c.id}`,
        titulo: nombre,
        detalle:
          [c.nombre_comercial && c.nombre_comercial !== nombre ? c.nombre_comercial : null, c.contacto, c.telefono, c.email]
            .filter(Boolean)
            .join(" · ") || "Sin datos de contacto",
        grupo: "Clientes del catálogo",
        buscarEn: [c.nombre_comercial, c.rfc, c.contacto, c.telefono, c.email].filter(Boolean).join(" "),
        dato: { id: c.id, nombre, telefono: c.telefono ?? "", email: c.email ?? "" },
      });
    }

    // Prospectos: lo más reciente de cada nombre (órdenes y cotizaciones).
    const previos: ContactoPrevio[] = [
      ...ordenes
        .filter((o) => !o.clienteId && o.cliente)
        .map((o) => ({ nombre: o.cliente, telefono: o.clienteTelefono ?? null, email: o.clienteEmail ?? null, fecha: o.fechaCreacion })),
      ...fuentes.prospectos,
    ].sort((a, b) => (b.fecha ?? "").localeCompare(a.fecha ?? ""));
    for (const p of previos) {
      const nombre = (p.nombre ?? "").trim();
      const clave = normalizar(nombre);
      if (!nombre || vistos.has(clave)) continue;
      vistos.add(clave);
      resultado.push({
        key: `p-${clave}`,
        titulo: nombre,
        detalle: [p.telefono, p.email].filter(Boolean).join(" · ") || "Sin datos de contacto",
        extra: p.fecha ? formatFecha(p.fecha.slice(0, 10), { day: "numeric", month: "short", year: "2-digit" }) : undefined,
        grupo: "Atendidos antes (no están en el catálogo)",
        buscarEn: [p.telefono, p.email].filter(Boolean).join(" "),
        dato: { nombre, telefono: p.telefono ?? "", email: p.email ?? "" },
      });
    }
    return resultado;
  }, [fuentes, ordenes]);
}

// ---------------------------------------------------------------- productos

/** Lo que se copia a la partida al elegir una sugerencia de producto. */
export type ProductoSugerido =
  | { origen: "historial"; partida: ProductoOrden; cantidad: number }
  | { origen: "catalogo"; producto: Producto };

const clavePartida = (p: ProductoOrden) =>
  normalizar([p.nombre, p.corte, p.manga, p.talla, p.color, p.marca].filter(Boolean).join("|"));

function descripcion(p: Pick<ProductoOrden, "corte" | "manga" | "talla" | "color" | "marca">) {
  return [
    p.corte,
    p.manga && (p.manga === "Sin mangas" ? p.manga : `Manga ${p.manga.toLowerCase()}`),
    p.talla && `Talla ${p.talla}`,
    p.color,
    p.marca,
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * Sugerencias de producto para la partida: lo que el cliente ya pidió (una por
 * combinación de prenda, talla, color… con su último precio), el catálogo y lo vendido
 * a otros clientes (un renglón por nombre).
 */
export function sugerenciasProducto(cliente: string, ordenes: Orden[], catalogo: Producto[]): Sugerencia<ProductoSugerido>[] {
  const cli = normalizar(cliente);
  const recientes = [...ordenes]
    .filter((o) => o.estadoNombre !== "Cancelada")
    .sort((a, b) => (b.fechaCreacion ?? "").localeCompare(a.fechaCreacion ?? ""));

  const resultado: Sugerencia<ProductoSugerido>[] = [];
  const nombresVistos = new Set<string>();

  if (cli) {
    const vistos = new Set<string>();
    for (const o of recientes) {
      if (normalizar(o.cliente) !== cli) continue;
      for (const p of o.productos) {
        if (!p.nombre?.trim()) continue;
        const clave = clavePartida(p);
        if (vistos.has(clave)) continue;
        vistos.add(clave);
        nombresVistos.add(normalizar(p.nombre));
        const cantidad = p.cantidadPedida ?? p.cantidad;
        resultado.push({
          key: `h-${o.id}-${p.id}`,
          titulo: p.nombre,
          detalle: [descripcion(p), `${cantidad} pzs en ${o.numero} (${formatFecha(o.fechaCreacion, { day: "numeric", month: "short", year: "2-digit" })})`]
            .filter(Boolean)
            .join(" · "),
          extra: formatMonto(p.precioUnitario),
          grupo: `Lo que ha pedido ${cliente.trim()}`,
          buscarEn: etiquetaTipoPrenda(p.tipoPrenda),
          dato: { origen: "historial", partida: p, cantidad },
        });
      }
    }
  }

  for (const p of catalogo) {
    nombresVistos.add(normalizar(p.nombre));
    resultado.push({
      key: `k-${p.id}`,
      titulo: p.nombre,
      detalle: [etiquetaTipoPrenda(p.tipo), p.categoria, p.stock > 0 ? `${p.stock} en stock` : null].filter(Boolean).join(" · "),
      extra: p.precio ? formatMonto(p.precio) : undefined,
      grupo: "Catálogo de productos",
      buscarEn: [p.composicion, ...p.colores, ...p.variantes.map((v) => v.sku ?? "")].filter(Boolean).join(" "),
      dato: { origen: "catalogo", producto: p },
    });
  }

  // Vendido a otros clientes: el más reciente de cada nombre.
  for (const o of recientes) {
    for (const p of o.productos) {
      const nombre = normalizar(p.nombre ?? "");
      if (!nombre || nombresVistos.has(nombre)) continue;
      nombresVistos.add(nombre);
      resultado.push({
        key: `o-${o.id}-${p.id}`,
        titulo: p.nombre,
        detalle: [descripcion(p), `${o.numero} · ${o.cliente}`].filter(Boolean).join(" · "),
        extra: formatMonto(p.precioUnitario),
        grupo: "Vendido antes",
        buscarEn: etiquetaTipoPrenda(p.tipoPrenda),
        dato: { origen: "historial", partida: p, cantidad: p.cantidadPedida ?? p.cantidad },
      });
    }
  }
  return resultado;
}
