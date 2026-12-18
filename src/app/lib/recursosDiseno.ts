/**
 * recursosDiseno.ts — Biblioteca de recursos internos de Diseño (sql/diseno_recursos.sql).
 *
 * Fuentes autorizadas (con su licencia) y elementos frecuentes (escudos, banderas,
 * iconos de seguridad industrial…) en el bucket privado `recursos_diseno`
 * (recursos/<aleatorio>.<ext>). Diseño y el admin primario suben, editan y archivan;
 * el admin secundario consulta. El archivo no se cambia: se sube otro y se archiva.
 */
import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase";
import { faltaMigracion } from "./logosCliente";

export type CategoriaRecurso = "fuente" | "elemento";
export type SubcategoriaElemento = "escudo" | "bandera" | "seguridad" | "icono" | "textura" | "otro";
export type LicenciaFuente = "libre" | "comprada" | "cliente" | "revisar";

export const SUBCATEGORIAS: Record<SubcategoriaElemento, string> = {
  escudo: "Escudos y emblemas",
  bandera: "Banderas",
  seguridad: "Seguridad industrial",
  icono: "Iconos",
  textura: "Texturas y fondos",
  otro: "Otros",
};

export const LICENCIAS: Record<LicenciaFuente, { texto: string; ayuda: string; clase: string }> = {
  libre: {
    texto: "Libre para uso comercial",
    ayuda: "Se puede usar en cualquier pedido.",
    clase: "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300",
  },
  comprada: {
    texto: "Comprada por la empresa",
    ayuda: "Licencia pagada: se puede usar en cualquier pedido.",
    clase: "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300",
  },
  cliente: {
    texto: "Exclusiva del cliente",
    ayuda: "Es la fuente de la marca de un cliente: úsala solo en sus pedidos.",
    clase: "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300",
  },
  revisar: {
    texto: "Revisar licencia",
    ayuda: "No se sabe si se puede usar comercialmente: pregunta antes de usarla.",
    clase: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  },
};

export const EXT_FUENTES = ["ttf", "otf", "woff", "woff2", "zip"];
export const EXT_ELEMENTOS = ["svg", "ai", "cdr", "eps", "pdf", "png", "jpg", "jpeg", "webp", "psd", "zip"];
export const TAMANO_MAX_RECURSO = 50 * 1024 * 1024;

export interface RecursoDiseno {
  id: string;
  categoria: CategoriaRecurso;
  subcategoria: SubcategoriaElemento | null;
  nombre: string;
  etiquetas: string[];
  licencia: LicenciaFuente | null;
  clienteId: string | null;
  notas: string | null;
  formato: string;
  ruta: string;
  nombreArchivo: string;
  tamano: number | null;
  activo: boolean;
  subidoPor: string | null;
  createdAt: string;
}

export const extension = (nombre: string) => (nombre.split(".").pop() || "").toLowerCase().replace(/[^a-z0-9]/g, "");
const BUCKET = "recursos_diseno";

/** Se puede ver dentro de la página (imagen o fuente que el navegador sabe cargar). */
export const esImagenRecurso = (r: Pick<RecursoDiseno, "formato">) => ["svg", "png", "jpg", "jpeg", "webp"].includes(r.formato);
export const esFuenteCargable = (r: Pick<RecursoDiseno, "formato">) => ["ttf", "otf", "woff", "woff2"].includes(r.formato);

const desdeFila = (r: any): RecursoDiseno => ({
  id: r.id,
  categoria: r.categoria,
  subcategoria: r.subcategoria ?? null,
  nombre: r.nombre,
  etiquetas: r.etiquetas ?? [],
  licencia: r.licencia ?? null,
  clienteId: r.cliente_id ?? null,
  notas: r.notas ?? null,
  formato: r.formato,
  ruta: r.archivo_path,
  nombreArchivo: r.nombre_archivo,
  tamano: r.tamano ?? null,
  activo: !!r.activo,
  subidoPor: r.usuarios?.nombre ?? null,
  createdAt: r.created_at,
});

export function useRecursosDiseno(activo = true) {
  const [recursos, setRecursos] = useState<RecursoDiseno[]>([]);
  const [disponible, setDisponible] = useState(true);
  const [cargando, setCargando] = useState(true);

  const recargar = useCallback(async () => {
    const { data, error } = await supabase
      .from("recursos_diseno")
      .select(
        "id,categoria,subcategoria,nombre,etiquetas,licencia,cliente_id,notas,formato,archivo_path,nombre_archivo,tamano,activo,created_at,usuarios:subido_por(nombre)"
      )
      .order("nombre");
    setCargando(false);
    if (error) {
      if (faltaMigracion(error)) setDisponible(false);
      return;
    }
    setDisponible(true);
    setRecursos(((data as any[]) ?? []).map(desdeFila));
  }, []);

  useEffect(() => {
    if (activo) void recargar();
  }, [activo, recargar]);

  return { recursos, disponible, cargando, recargar };
}

export function validarRecurso(f: File, categoria: CategoriaRecurso): string | null {
  const permitidas = categoria === "fuente" ? EXT_FUENTES : EXT_ELEMENTOS;
  if (f.size > TAMANO_MAX_RECURSO) return `${f.name} pasa de 50 MB: comprímelo en .zip.`;
  if (!permitidas.includes(extension(f.name)))
    return `Formato no válido (${f.name}). Usa ${permitidas.map((e) => e.toUpperCase()).join(", ")}.`;
  return null;
}

/** «casco, chaleco,EPP » → ["casco", "chaleco", "epp"] */
export const etiquetasDeTexto = (t: string) =>
  [...new Set(t.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean))].slice(0, 20).map((x) => x.slice(0, 40));

export interface DatosRecurso {
  categoria: CategoriaRecurso;
  subcategoria: SubcategoriaElemento | null;
  nombre: string;
  etiquetas: string[];
  licencia: LicenciaFuente | null;
  clienteId: string | null;
  notas: string;
}

const fila = (d: DatosRecurso) => ({
  categoria: d.categoria,
  subcategoria: d.categoria === "elemento" ? d.subcategoria ?? "otro" : null,
  nombre: d.nombre.trim(),
  etiquetas: d.etiquetas,
  licencia: d.categoria === "fuente" ? d.licencia ?? "revisar" : null,
  cliente_id: d.clienteId,
  notas: d.notas.trim() || null,
});

export async function crearRecurso(d: DatosRecurso, archivo: File) {
  const err = validarRecurso(archivo, d.categoria);
  if (err) throw new Error(err);
  const ruta = `recursos/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${extension(archivo.name)}`;
  const subida = await supabase.storage.from(BUCKET).upload(ruta, archivo, {
    contentType: archivo.type || "application/octet-stream",
    upsert: false,
  });
  if (subida.error) throw subida.error;
  const { error } = await supabase.from("recursos_diseno").insert({
    ...fila(d),
    formato: extension(archivo.name),
    archivo_path: ruta,
    nombre_archivo: archivo.name.slice(0, 200),
    tamano: archivo.size,
  });
  if (error) {
    await supabase.storage.from(BUCKET).remove([ruta]);
    throw error;
  }
}

/** Ya no existe (otro usuario lo borró): el update no tocó ninguna fila. */
export const RECURSO_BORRADO = "Este recurso ya no existe: alguien lo borró mientras lo tenías abierto.";

export async function editarRecurso(r: RecursoDiseno, d: DatosRecurso) {
  const { data, error } = await supabase.from("recursos_diseno").update(fila(d)).eq("id", r.id).select("id");
  if (error) throw error;
  if (!data?.length) throw new Error(RECURSO_BORRADO);
}

export async function archivarRecurso(r: RecursoDiseno, activo: boolean) {
  const { data, error } = await supabase.from("recursos_diseno").update({ activo }).eq("id", r.id).select("id");
  if (error) throw error;
  if (!data?.length) throw new Error(RECURSO_BORRADO);
}

/** Solo el admin primario. */
export async function borrarRecurso(r: RecursoDiseno) {
  const { error } = await supabase.from("recursos_diseno").delete().eq("id", r.id);
  if (error) throw error;
  await supabase.storage.from(BUCKET).remove([r.ruta]);
}

export async function descargarRecurso(r: RecursoDiseno) {
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(r.ruta, 600, { download: r.nombreArchivo });
  if (error || !data) throw error ?? new Error("No se pudo generar el enlace");
  const a = document.createElement("a");
  a.href = data.signedUrl;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** Enlaces firmados (1 h) para las vistas previas, en lote. */
export async function enlacesRecursos(rutas: string[]): Promise<Map<string, string>> {
  if (!rutas.length) return new Map();
  const { data } = await supabase.storage.from(BUCKET).createSignedUrls(rutas, 3600);
  const m = new Map<string, string>();
  for (const x of data ?? []) if (x.path && x.signedUrl && !x.error) m.set(x.path, x.signedUrl);
  return m;
}

/** Carga una fuente para la vista previa; devuelve el nombre de familia CSS o null. */
const cargadas = new Map<string, Promise<string | null>>();
export function cargarFuente(r: RecursoDiseno, url: string): Promise<string | null> {
  if (!esFuenteCargable(r) || typeof FontFace === "undefined") return Promise.resolve(null);
  const familia = `recurso-${r.id}`;
  if (!cargadas.has(familia)) {
    cargadas.set(
      familia,
      new FontFace(familia, `url(${url})`)
        .load()
        .then((f) => {
          document.fonts.add(f);
          return familia;
        })
        .catch(() => null)
    );
  }
  return cargadas.get(familia)!;
}
