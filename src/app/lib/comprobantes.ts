/**
 * comprobantes.ts — Comprobantes de pago que sube el cliente desde su enlace de
 * seguimiento (sql/comprobantes_prospectos_catalogo.sql).
 *
 *  - Del lado del cliente (sin sesión): validarArchivoComprobante y enviarComprobante
 *    (sube el archivo al espacio privado `comprobantes` y lo registra).
 *  - Del lado del sistema: cargarComprobantes (de una orden o todos los pendientes),
 *    urlComprobante (enlace temporal para verlo), confirmarComprobante (registra el abono)
 *    y rechazarComprobante (con motivo, que el cliente ve en su enlace).
 *  - Cuentas para depósito (sql/cuentas_deposito.sql): una con factura y otra sin factura;
 *    cargarCuentasDeposito / guardarCuentaDeposito / correo de copia (Configuración fiscal)
 *    y definirFacturaOrden (qué cuenta ve el cliente de esa orden).
 *  - clabeValida / bancoDeClabe / formatoClabe / formatoTarjeta.
 */
import { supabase } from "./supabase";
import type { UsoCuenta } from "./seguimientoPublico";

export type { UsoCuenta };

export const USO_CUENTA: Record<UsoCuenta, { texto: string; corto: string }> = {
  con_factura: { texto: "Pagos con factura", corto: "Con factura" },
  sin_factura: { texto: "Pagos sin factura", corto: "Sin factura" },
};

export const BUCKET_COMPROBANTES = "comprobantes";
export const TIPOS_COMPROBANTE: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
};
export const MAX_COMPROBANTE_BYTES = 5 * 1024 * 1024;

export type EstadoComprobante = "pendiente" | "confirmado" | "rechazado";

export const ESTADO_COMPROBANTE: Record<EstadoComprobante, { texto: string; clase: string }> = {
  pendiente: { texto: "En revisión", clase: "bg-status-in-progress-bg text-status-in-progress-text" },
  confirmado: { texto: "Confirmado", clase: "bg-status-completed-bg text-status-completed-text" },
  rechazado: { texto: "Rechazado", clase: "bg-red-500/10 text-red-700 dark:text-red-300" },
};

// ---------------------------------------------------------------- cliente (sin sesión)

/** Mensaje de error si el archivo no sirve, o null si está bien. */
export function validarArchivoComprobante(archivo: File): string | null {
  if (!TIPOS_COMPROBANTE[archivo.type]) return "Sube una foto (JPG, PNG o WEBP) o un PDF.";
  if (archivo.size > MAX_COMPROBANTE_BYTES) return "El archivo pesa más de 5 MB. Toma una captura de pantalla o reduce la foto.";
  return null;
}

export interface ComprobanteCaptura {
  archivo: File;
  monto: number;
  fecha: string;
  referencia: string;
  nombre: string;
  comentario: string;
  /** A qué cuenta depositó (cuando la orden no lo define). */
  cuenta?: UsoCuenta | null;
}

/** Sube el archivo (ruta <token>/<uuid>.<ext>) y lo registra para revisión. */
export async function enviarComprobante(token: string, c: ComprobanteCaptura): Promise<void> {
  const ext = TIPOS_COMPROBANTE[c.archivo.type];
  const ruta = `${token}/${crypto.randomUUID()}.${ext}`;
  const { error: errorSubida } = await supabase.storage
    .from(BUCKET_COMPROBANTES)
    .upload(ruta, c.archivo, { contentType: c.archivo.type, upsert: false });
  if (errorSubida) {
    throw new Error(
      /row-level security|unauthorized|403/i.test(errorSubida.message)
        ? "No se pudo subir: el pedido ya está liquidado o alcanzó el máximo de archivos. Escríbele a tu asesor."
        : `No se pudo subir el archivo (${errorSubida.message}).`
    );
  }
  const { error } = await supabase.rpc("enviar_comprobante_pago", {
    p_token: token,
    p_archivo: ruta,
    p_monto: c.monto,
    p_fecha: c.fecha,
    p_referencia: c.referencia.trim() || null,
    p_nombre: c.nombre.trim() || null,
    p_comentario: c.comentario.trim() || null,
    p_cuenta: c.cuenta ?? null,
  });
  if (error) throw new Error(error.message);
}

// ---------------------------------------------------------------- sistema

export interface Comprobante {
  id: string;
  ordenId: string;
  folio?: string;
  cliente?: string;
  vendedorId?: string;
  archivo: string;
  tipoArchivo?: string;
  monto: number;
  fechaPago: string;
  referencia?: string;
  nombre?: string;
  comentario?: string;
  estado: EstadoComprobante;
  cuentaUso?: UsoCuenta;
  motivoRechazo?: string;
  revisadoAt?: string;
  createdAt: string;
}

const SELECT =
  "id,orden_id,archivo,tipo_archivo,monto,fecha_pago,referencia,nombre,comentario,estado,cuenta_uso,motivo_rechazo,revisado_at,created_at," +
  "orden:ordenes(folio,vendedor_id,clientes(razon_social,nombre_comercial))";

function desdeFila(r: any): Comprobante {
  return {
    id: r.id,
    ordenId: r.orden_id,
    folio: r.orden?.folio ?? undefined,
    cliente: r.orden?.clientes?.nombre_comercial || r.orden?.clientes?.razon_social || undefined,
    vendedorId: r.orden?.vendedor_id ?? undefined,
    archivo: r.archivo,
    tipoArchivo: r.tipo_archivo ?? undefined,
    monto: Number(r.monto),
    fechaPago: r.fecha_pago,
    referencia: r.referencia ?? undefined,
    nombre: r.nombre ?? undefined,
    comentario: r.comentario ?? undefined,
    estado: r.estado,
    cuentaUso: r.cuenta_uso ?? undefined,
    motivoRechazo: r.motivo_rechazo ?? undefined,
    revisadoAt: r.revisado_at ?? undefined,
    createdAt: r.created_at,
  };
}

/** De una orden (todos) o, sin orden, los pendientes que el usuario puede ver. */
export async function cargarComprobantes(ordenId?: string): Promise<Comprobante[]> {
  let q = supabase.from("comprobantes_pago").select(SELECT).order("created_at", { ascending: false });
  q = ordenId ? q.eq("orden_id", ordenId) : q.eq("estado", "pendiente");
  const { data, error } = await q;
  if (error) throw error;
  return ((data as any[]) ?? []).map(desdeFila);
}

/** Enlace temporal (10 minutos) para ver el archivo. */
export async function urlComprobante(archivo: string): Promise<string> {
  const { data, error } = await supabase.storage.from(BUCKET_COMPROBANTES).createSignedUrl(archivo, 600);
  if (error || !data) throw error ?? new Error("No se pudo abrir el archivo");
  return data.signedUrl;
}

/** Registra el abono con el monto y la fecha confirmados. */
export async function confirmarComprobante(id: string, monto: number, fecha: string, metodo = "Transferencia") {
  const { error } = await supabase.rpc("confirmar_comprobante_pago", { p_id: id, p_monto: monto, p_fecha: fecha, p_metodo: metodo });
  if (error) throw error;
}

export async function rechazarComprobante(id: string, motivo: string) {
  const { error } = await supabase.rpc("rechazar_comprobante_pago", { p_id: id, p_motivo: motivo });
  if (error) throw error;
}

export const MOTIVOS_RECHAZO = [
  "No vemos el depósito en la cuenta",
  "El monto no coincide con el comprobante",
  "El comprobante no se ve bien",
  "El comprobante es de otro pedido",
];

// ---------------------------------------------------------------- cuentas para depósito

export interface CuentaDepositoEditable {
  uso: UsoCuenta;
  banco: string;
  titular: string;
  rfc: string;
  numeroCuenta: string;
  clabe: string;
  tarjeta: string;
  concepto: "folio" | "nombre";
  nota: string;
  activa: boolean;
  /** false = aún no existe en la BD. */
  guardada: boolean;
}

export const cuentaVacia = (uso: UsoCuenta): CuentaDepositoEditable => ({
  uso,
  banco: "",
  titular: "",
  rfc: "",
  numeroCuenta: "",
  clabe: "",
  tarjeta: "",
  concepto: uso === "sin_factura" ? "nombre" : "folio",
  nota: "",
  activa: true,
  guardada: false,
});

/** Siempre regresa las dos (las que no existen, vacías). null = falta aplicar sql/cuentas_deposito.sql. */
export async function cargarCuentasDeposito(): Promise<CuentaDepositoEditable[] | null> {
  const { data, error } = await supabase.from("cuentas_deposito").select("*");
  if (error) return null;
  const filas = (data as any[]) ?? [];
  return (["con_factura", "sin_factura"] as UsoCuenta[]).map((uso) => {
    const r = filas.find((f) => f.uso === uso);
    if (!r) return cuentaVacia(uso);
    return {
      uso,
      banco: r.banco ?? "",
      titular: r.titular ?? "",
      rfc: r.rfc ?? "",
      numeroCuenta: r.numero_cuenta ?? "",
      clabe: r.clabe ?? "",
      tarjeta: r.tarjeta ?? "",
      concepto: r.concepto === "nombre" ? "nombre" : "folio",
      nota: r.nota ?? "",
      activa: !!r.activa,
      guardada: true,
    };
  });
}

const soloDigitos = (s: string) => s.replace(/\D/g, "");

/** Mensaje de error, o null si se puede guardar. */
export function validarCuentaDeposito(c: CuentaDepositoEditable): string | null {
  const clabe = soloDigitos(c.clabe);
  const cuenta = soloDigitos(c.numeroCuenta);
  const tarjeta = soloDigitos(c.tarjeta);
  if (!c.banco.trim() && !(clabe && bancoDeClabe(clabe))) return "Escribe el banco.";
  if (!c.titular.trim()) return "Escribe a nombre de quién está la cuenta.";
  if (!clabe && !cuenta && !tarjeta) return "Captura al menos la CLABE, el número de cuenta o la tarjeta.";
  if (clabe && !clabeValida(clabe)) return "La CLABE no es válida: son 18 dígitos; revisa que esté bien copiada.";
  if (cuenta && !/^\d{6,20}$/.test(cuenta)) return "El número de cuenta lleva de 6 a 20 dígitos.";
  if (tarjeta && tarjeta.length !== 16) return "La tarjeta lleva 16 dígitos.";
  const rfc = c.rfc.trim().toUpperCase();
  if (rfc && !/^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/.test(rfc)) return "El RFC no es válido.";
  return null;
}

export async function guardarCuentaDeposito(c: CuentaDepositoEditable) {
  const clabe = soloDigitos(c.clabe);
  const { error } = await supabase.from("cuentas_deposito").upsert({
    uso: c.uso,
    banco: (c.banco.trim() || bancoDeClabe(clabe) || "").toUpperCase(),
    titular: c.titular.trim().toUpperCase(),
    rfc: c.rfc.trim().toUpperCase() || null,
    numero_cuenta: soloDigitos(c.numeroCuenta) || null,
    clabe: clabe || null,
    tarjeta: soloDigitos(c.tarjeta) || null,
    concepto: c.concepto,
    nota: c.nota.trim() || null,
    activa: c.activa,
    updated_at: new Date().toISOString(),
  });
  if (error) throw error;
}

export async function cargarCorreoCopia(): Promise<string> {
  const { data } = await supabase.from("empresa_fiscal").select("correo_copia_depositos").maybeSingle();
  return (data as { correo_copia_depositos?: string | null } | null)?.correo_copia_depositos ?? "";
}

export async function guardarCorreoCopia(correo: string) {
  const { error } = await supabase
    .from("empresa_fiscal")
    .update({ correo_copia_depositos: correo.trim().toLowerCase() || null, updated_at: new Date().toISOString() })
    .eq("id", true);
  if (error) throw error;
}

/** Si la orden lleva factura (true/false) o sin definir (null): decide qué cuenta ve el cliente. */
export async function cargarFacturaOrden(ordenId: string): Promise<boolean | null> {
  const { data, error } = await supabase.from("ordenes").select("con_factura").eq("id", ordenId).maybeSingle();
  if (error) throw error;
  const v = (data as { con_factura?: boolean | null } | null)?.con_factura;
  return typeof v === "boolean" ? v : null;
}

export async function definirFacturaOrden(ordenId: string, conFactura: boolean | null) {
  const { error } = await supabase.rpc("definir_factura_orden", { p_orden: ordenId, p_con_factura: conFactura });
  if (error) throw error;
}

// ---------------------------------------------------------------- datos bancarios

/** Misma validación (dígito verificador 3-7-1) y banco por prefijo que las cuentas de proveedores. */
import { bancoDeClabe, clabeValida } from "./proveedoresCuentas";
export { bancoDeClabe, clabeValida };

/** "012 180 01234567890 1" para leerla mejor. */
export const formatoClabe = (clabe: string) =>
  /^\d{18}$/.test(clabe) ? `${clabe.slice(0, 3)} ${clabe.slice(3, 6)} ${clabe.slice(6, 17)} ${clabe.slice(17)}` : clabe;

/** "4658 2850 1370 0087". */
export const formatoTarjeta = (t: string) => (/^\d{16}$/.test(t) ? t.replace(/(\d{4})(?=\d)/g, "$1 ") : t);
