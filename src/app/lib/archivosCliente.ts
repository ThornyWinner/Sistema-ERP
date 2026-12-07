/**
 * archivosCliente.ts — El cliente manda los archivos de su diseño desde un enlace, sin
 * iniciar sesión (sql/diseno_archivos_estampado.sql).
 *
 * El enlace es /archivos-diseno/<token>, con el mismo token del seguimiento del pedido.
 * El cliente ve qué falta por producto, sube archivos y/o escribe lo que se le pide, y
 * marca qué está mandando: eso se quita de los faltantes de la solicitud de diseño y se
 * avisa al vendedor y a Diseño. Los archivos quedan como referencias del producto en
 * disenos/<orden>/<detalle>/cli-<token>-<aleatorio>.<ext>.
 */
import { supabase } from "./supabase";
import { NOMBRE_EMPRESA } from "./documentoVenta";
import type { Faltante } from "./solicitudDiseno";
import { enlacePublico } from "./urlPublica";

export const enlaceArchivosCliente = (token: string) => enlacePublico(`/archivos-diseno/${token}`);

/** Lo que se le pide al cliente, en sus palabras. */
export const FALTANTES_CLIENTE: Record<Faltante, { texto: string; ayuda: string }> = {
  logo: { texto: "Tu logo en buena calidad", ayuda: "De preferencia .ai, .cdr, .pdf o .svg; si no, la imagen más grande que tengas." },
  colores: { texto: "Los colores", ayuda: "Código Pantone o una foto de la muestra de color." },
  textos: { texto: "Textos, nombres o números", ayuda: "Escríbelos tal como deben aparecer." },
  ubicacion: { texto: "Dónde va y de qué tamaño", ayuda: "Por ejemplo: pecho izquierdo, 9 cm de ancho." },
  referencia: { texto: "Una foto o ejemplo", ayuda: "Algo parecido a lo que te gustaría." },
  tallas: { texto: "Las tallas confirmadas", ayuda: "Cuántas piezas de cada talla." },
};

export const EXTENSIONES_CLIENTE = ["png", "jpg", "jpeg", "webp", "gif", "heic", "pdf", "ai", "cdr", "eps", "svg", "psd", "zip"];
export const TAMANO_MAX_CLIENTE = 50 * 1024 * 1024;

const extension = (nombre: string) => (nombre.split(".").pop() || "").toLowerCase().replace(/[^a-z0-9]/g, "");

export interface ProductoArchivosCliente {
  detalleId: string;
  producto: string;
  color?: string;
  talla?: string;
  piezas: number;
  faltantes: Faltante[];
  archivos: { nombre: string; fecha: string }[];
}

export interface ArchivosClientePublico {
  empresa?: string;
  ordenId: string;
  folio: string;
  cliente?: string;
  vendedor?: string;
  abierta: boolean;
  productos: ProductoArchivosCliente[];
}

/** null = el enlace no existe. */
export async function cargarArchivosCliente(token: string): Promise<ArchivosClientePublico | null> {
  const { data, error } = await supabase.rpc("archivos_cliente_publico", { p_token: token });
  if (error) throw error;
  if (!data) return null;
  const d = data as any;
  return {
    empresa: d.empresa ?? undefined,
    ordenId: d.orden_id,
    folio: d.folio,
    cliente: d.cliente ?? undefined,
    vendedor: d.vendedor ?? undefined,
    abierta: !!d.abierta,
    productos: ((d.productos ?? []) as any[]).map((p) => ({
      detalleId: p.detalle_id,
      producto: p.producto,
      color: p.color ?? undefined,
      talla: p.talla ?? undefined,
      piezas: Number(p.piezas ?? 0),
      faltantes: p.faltantes ?? [],
      archivos: p.archivos ?? [],
    })),
  };
}

export function validarArchivoCliente(f: File): string | null {
  if (f.size > TAMANO_MAX_CLIENTE) return `«${f.name}» pesa más de 50 MB. Mándalo comprimido (.zip) o en PDF.`;
  if (!EXTENSIONES_CLIENTE.includes(extension(f.name))) return `«${f.name}» no es un formato que podamos recibir.`;
  return null;
}

/** Sube un archivo del cliente y devuelve lo que hay que registrar. */
export async function subirArchivoCliente(token: string, ordenId: string, detalleId: string, archivo: File) {
  const err = validarArchivoCliente(archivo);
  if (err) throw new Error(err);
  const ruta = `${ordenId}/${detalleId}/cli-${token}-${Math.random().toString(36).slice(2, 10)}.${extension(archivo.name)}`;
  const { error } = await supabase.storage
    .from("disenos")
    .upload(ruta, archivo, { contentType: archivo.type || "application/octet-stream", upsert: false });
  if (error) throw new Error(`No se pudo subir «${archivo.name}». Inténtalo de nuevo.`);
  return { ruta, nombre: archivo.name, tamano: archivo.size };
}

export async function entregarArchivosCliente(
  token: string,
  detalleId: string,
  r: { cubre: Faltante[]; texto: string; archivos: { ruta: string; nombre: string; tamano: number }[] }
): Promise<{ faltantes: Faltante[] }> {
  const { data, error } = await supabase.rpc("entregar_archivos_cliente", {
    p_token: token,
    p_detalle: detalleId,
    p_cubre: r.cubre,
    p_texto: r.texto.trim() || null,
    p_archivos: r.archivos,
  });
  if (error) throw new Error(error.message);
  return { faltantes: ((data as any)?.faltantes ?? []) as Faltante[] };
}

/** Mensaje para que el vendedor le pida al cliente lo que falta. */
export function mensajePedirArchivos(d: {
  folio: string;
  vendedor: string;
  enlace: string;
  productos: { nombre: string; faltantes: Faltante[] }[];
}): string {
  const lineas = d.productos
    .filter((p) => p.faltantes.length)
    .map((p) => `• ${p.nombre}: ${p.faltantes.map((f) => FALTANTES_CLIENTE[f].texto.toLowerCase()).join(", ")}`);
  return [
    `Hola, buen día. Le saludamos de ${NOMBRE_EMPRESA}.`,
    "",
    `Para empezar el diseño de su pedido ${d.folio} nos hace falta:`,
    ...lineas,
    "",
    "Puede mandárnoslo desde aquí (subir archivos o escribirlo):",
    d.enlace,
    "",
    "En cuanto lo recibamos, Diseño empieza con su propuesta.",
    `Quedamos a sus órdenes.\n${d.vendedor}\n${NOMBRE_EMPRESA}`,
  ].join("\n");
}
