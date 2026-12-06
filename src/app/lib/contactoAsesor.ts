/**
 * contactoAsesor.ts — Datos de contacto del vendedor que atiende un enlace público
 * (sql/contacto_asesor.sql): nombre, teléfono / WhatsApp y correo. El cliente los ve al
 * pie de su seguimiento, cotización, aprobación de diseño, archivos, catálogo y tallas.
 */
import { supabase } from "./supabase";

export type TipoEnlace = "pedido" | "cotizacion" | "diseno" | "catalogo" | "tallas";

export interface ContactoAsesor {
  nombre: string;
  /** 10 dígitos; también es su WhatsApp. */
  telefono?: string;
  email?: string;
}

/** null si el enlace no existe, el vendedor está inactivo o aún no se aplica el SQL. */
export async function cargarContactoAsesor(tipo: TipoEnlace, token: string): Promise<ContactoAsesor | null> {
  const { data, error } = await supabase.rpc("contacto_asesor", { p_tipo: tipo, p_token: token });
  if (error || !data) return null;
  const d = data as { nombre?: string; telefono?: string | null; email?: string | null };
  if (!d.nombre) return null;
  return { nombre: d.nombre, telefono: d.telefono ?? undefined, email: d.email ?? undefined };
}

/** "844 892 1547". */
export const formatoTelefono = (t: string) => (/^\d{10}$/.test(t) ? `${t.slice(0, 3)} ${t.slice(3, 6)} ${t.slice(6)}` : t);

/** Solo dígitos; acepta "844 892 1547", "(844) 892-1547" o con +52. */
export function normalizarTelefono(t: string): string {
  const d = t.replace(/\D/g, "");
  return d.length === 12 && d.startsWith("52") ? d.slice(2) : d;
}

/**
 * Contacto de un usuario del sistema para los documentos impresos (cotización, nota de
 * la orden). El vendedor solo puede leer su propia ficha y los administradores todas; si
 * no se puede leer (o falta el SQL) regresa null y el documento lleva solo el nombre.
 */
export async function cargarContactoUsuario(usuarioId?: string | null): Promise<ContactoAsesor | null> {
  if (!usuarioId) return null;
  const { data, error } = await supabase.from("usuarios").select("nombre,telefono,email").eq("id", usuarioId).maybeSingle();
  if (error || !data) return null;
  const d = data as { nombre: string; telefono?: string | null; email?: string | null };
  return { nombre: d.nombre, telefono: d.telefono ?? undefined, email: d.email ?? undefined };
}

/** "Karla Flores · Tel. y WhatsApp 844 892 1547 · admon@…" para un renglón de documento. */
export function textoContacto(nombre: string | undefined, c: ContactoAsesor | null): string | undefined {
  const partes = [
    nombre || c?.nombre,
    c?.telefono ? `Tel. y WhatsApp ${formatoTelefono(c.telefono)}` : undefined,
    c?.email,
  ].filter(Boolean);
  return partes.length ? partes.join(" · ") : undefined;
}
