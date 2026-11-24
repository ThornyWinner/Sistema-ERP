/**
 * kitMarca.ts — Kit de marca del cliente (sql/diseno_organizacion.sql).
 *
 * Junto a sus logos, cada cliente guarda sus colores corporativos (nombre, Pantone y
 * hex), tipografías, reglas de uso y archivos (manual de marca, fuentes, logotipos
 * oficiales) en logos_clientes/<cliente>/marca/. Lo consultan vendedores, Diseño y
 * administración; lo editan Diseño y el admin primario.
 */
import { supabase } from "./supabase";

export interface ColorMarca {
  nombre: string;
  pantone: string;
  hex: string;
}

export type TipoArchivoMarca = "manual" | "fuente" | "logo" | "otro";
export const TIPOS_ARCHIVO_MARCA: Record<TipoArchivoMarca, string> = {
  manual: "Manual de marca",
  fuente: "Tipografía",
  logo: "Logotipo oficial",
  otro: "Otro",
};

export interface ArchivoMarca {
  id: string;
  tipo: TipoArchivoMarca;
  ruta: string;
  nombre: string;
  tamano: number | null;
  createdAt: string;
}

export interface KitMarca {
  colores: ColorMarca[];
  tipografias: string[];
  notas: string;
  updatedAt: string | null;
  archivos: ArchivoMarca[];
}

export const EXTENSIONES_MARCA = ["pdf", "ttf", "otf", "woff", "woff2", "zip", "png", "jpg", "jpeg", "webp", "svg", "ai", "cdr", "eps"];
export const TAMANO_MAX_MARCA = 50 * 1024 * 1024;

const extension = (nombre: string) => (nombre.split(".").pop() || "").toLowerCase().replace(/[^a-z0-9]/g, "");

export async function cargarKitMarca(clienteId: string): Promise<KitMarca> {
  const [kit, archivos] = await Promise.all([
    supabase.from("kits_marca").select("colores,tipografias,notas,updated_at").eq("cliente_id", clienteId).maybeSingle(),
    supabase.from("archivos_marca").select("id,tipo,archivo_path,nombre,tamano,created_at").eq("cliente_id", clienteId).order("created_at"),
  ]);
  if (kit.error) throw kit.error;
  if (archivos.error) throw archivos.error;
  const k = kit.data as any;
  return {
    colores: Array.isArray(k?.colores) ? k.colores : [],
    tipografias: k?.tipografias ?? [],
    notas: k?.notas ?? "",
    updatedAt: k?.updated_at ?? null,
    archivos: ((archivos.data as any[]) ?? []).map((a) => ({
      id: a.id,
      tipo: a.tipo,
      ruta: a.archivo_path,
      nombre: a.nombre,
      tamano: a.tamano,
      createdAt: a.created_at,
    })),
  };
}

export async function guardarKitMarca(clienteId: string, kit: Pick<KitMarca, "colores" | "tipografias" | "notas">) {
  const fila = {
    cliente_id: clienteId,
    colores: kit.colores
      .map((c) => ({ nombre: c.nombre.trim(), pantone: c.pantone.trim(), hex: /^#[0-9a-f]{6}$/i.test(c.hex) ? c.hex.toLowerCase() : "" }))
      .filter((c) => c.nombre || c.pantone || c.hex)
      .slice(0, 30),
    tipografias: kit.tipografias.map((t) => t.trim()).filter(Boolean).slice(0, 20),
    notas: kit.notas.trim().slice(0, 3000) || null,
  };
  const { error } = await supabase.from("kits_marca").upsert(fila, { onConflict: "cliente_id" });
  if (error) throw error;
}

export function validarArchivoMarca(f: File): string | null {
  if (f.size > TAMANO_MAX_MARCA) return "El archivo pasa de 50 MB.";
  if (!EXTENSIONES_MARCA.includes(extension(f.name))) return `Formato no válido. Se aceptan: ${EXTENSIONES_MARCA.map((e) => "." + e).join(", ")}`;
  return null;
}

export async function subirArchivoMarca(clienteId: string, tipo: TipoArchivoMarca, archivo: File) {
  const err = validarArchivoMarca(archivo);
  if (err) throw new Error(err);
  const ruta = `${clienteId}/marca/${tipo}-${Date.now()}.${extension(archivo.name)}`;
  const subida = await supabase.storage
    .from("logos_clientes")
    .upload(ruta, archivo, { contentType: archivo.type || "application/octet-stream", upsert: false });
  if (subida.error) throw subida.error;
  const { error } = await supabase
    .from("archivos_marca")
    .insert({ cliente_id: clienteId, tipo, archivo_path: ruta, nombre: archivo.name.slice(0, 200), tamano: archivo.size });
  if (error) {
    await supabase.storage.from("logos_clientes").remove([ruta]);
    throw error;
  }
}

export async function quitarArchivoMarca(a: ArchivoMarca) {
  const { error } = await supabase.from("archivos_marca").delete().eq("id", a.id);
  if (error) throw error;
  await supabase.storage.from("logos_clientes").remove([a.ruta]);
}

export async function descargarArchivoMarca(a: ArchivoMarca) {
  const { data, error } = await supabase.storage.from("logos_clientes").createSignedUrl(a.ruta, 300, { download: a.nombre });
  if (error || !data) throw error ?? new Error("No se pudo generar el enlace");
  const link = document.createElement("a");
  link.href = data.signedUrl;
  link.rel = "noreferrer";
  document.body.appendChild(link);
  link.click();
  link.remove();
}
