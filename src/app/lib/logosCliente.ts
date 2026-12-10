/**
 * logosCliente.ts — Biblioteca de logos por cliente (sql/diseno_biblioteca_fichas.sql).
 *
 * Cada logo guarda su técnica (bordado, sublimación, vinil…), ubicación en la prenda,
 * medidas en cm, posición, colores (Pantone), colores de hilo, puntadas y hasta tres
 * archivos en el bucket privado `logos_clientes`:
 *  - vista previa (PNG/JPG/WEBP/PDF): la que se manda al cliente y sale en la ficha;
 *  - editable de Corel Draw o Illustrator (.cdr, .ai, .eps, .svg, .pdf);
 *  - ponchado para la bordadora (.dst, .pes, .emb, .exp, .jef…).
 *
 * Los logos se ligan a los productos de una orden (orden_detalle_logos). Al repetir un
 * pedido, copiarLogosOrden() liga a la orden nueva los mismos logos de la anterior, y
 * Diseño puede usar la vista guardada como boceto (sin volver a diseñar).
 */
import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase";
import { subirPropuesta } from "./disenos";

export type TecnicaLogo = "bordado" | "sublimacion" | "vinil" | "serigrafia" | "dtf" | "otro";
export type UbicacionLogo =
  | "pecho_izq"
  | "pecho_der"
  | "frente"
  | "espalda"
  | "espalda_alta"
  | "manga_izq"
  | "manga_der"
  | "cuello"
  | "gorra_frente"
  | "gorra_lateral"
  | "otra";
export type ProgramaDiseno = "corel" | "illustrator" | "otro";
export type TipoArchivoLogo = "vista" | "fuente" | "ponchado";

export const TECNICAS: Record<TecnicaLogo, string> = {
  bordado: "Bordado",
  sublimacion: "Sublimación",
  vinil: "Vinil textil",
  serigrafia: "Serigrafía",
  dtf: "DTF",
  otro: "Otra",
};

export const UBICACIONES: Record<UbicacionLogo, string> = {
  pecho_izq: "Pecho izquierdo",
  pecho_der: "Pecho derecho",
  frente: "Frente (centro)",
  espalda: "Espalda",
  espalda_alta: "Espalda alta",
  manga_izq: "Manga izquierda",
  manga_der: "Manga derecha",
  cuello: "Cuello / nuca",
  gorra_frente: "Gorra (frente)",
  gorra_lateral: "Gorra (lateral)",
  otra: "Otra",
};

export const PROGRAMAS: Record<ProgramaDiseno, string> = {
  corel: "Corel Draw",
  illustrator: "Illustrator",
  otro: "Otro",
};

/** Lugar de bordado de la orden → ubicación de la biblioteca. */
export const UBICACION_DESDE_BORDADO: Record<string, UbicacionLogo> = {
  bolsillo: "pecho_izq",
  frente: "frente",
  espalda: "espalda",
  personalizado: "otra",
};

/** Extensiones aceptadas por tipo de archivo (las valida también la BD). */
export const EXTENSIONES: Record<TipoArchivoLogo, string[]> = {
  vista: ["png", "jpg", "jpeg", "webp", "pdf"],
  fuente: ["cdr", "ai", "eps", "svg", "pdf"],
  ponchado: ["dst", "pes", "emb", "exp", "jef", "vp3", "xxx", "hus", "pec", "dsb", "tbf", "vip", "sew"],
};
export const ACCEPT: Record<TipoArchivoLogo, string> = {
  vista: "image/png,image/jpeg,image/webp,application/pdf",
  fuente: EXTENSIONES.fuente.map((e) => `.${e}`).join(","),
  ponchado: EXTENSIONES.ponchado.map((e) => `.${e}`).join(","),
};
export const TAMANO_MAX_LOGO = 50 * 1024 * 1024;

export interface LogoCliente {
  id: string;
  clienteId: string;
  cliente: string;
  nombre: string;
  tecnica: TecnicaLogo;
  ubicacion: UbicacionLogo | null;
  anchoCm: number | null;
  altoCm: number | null;
  posicion: string | null;
  colores: string[];
  hilos: string[];
  puntadas: number | null;
  programa: ProgramaDiseno | null;
  notas: string | null;
  archivoVista: string | null;
  archivoFuente: string | null;
  archivoFuenteNombre: string | null;
  archivoPonchado: string | null;
  archivoPonchadoNombre: string | null;
  activo: boolean;
  updatedAt: string;
  vecesUsado: number;
  ultimaOrden: string | null;
  ultimaFecha: string | null;
  /** Cargo único de vectorizado/ponchado (sql/diseno_organizacion.sql). */
  cargoDesarrollo: number | null;
  conceptoDesarrollo: ConceptoDesarrollo | null;
  /** Orden en la que ya se cobró (null = pendiente de cobro). */
  cargoOrdenId: string | null;
  cargoOrden: string | null;
  cargoAt: string | null;
  /** El admin primario decidió no cobrarlo. */
  cargoExento: boolean;
  cargoNota: string | null;
  /** Estimado de puntadas antes del ponchado (sql/diseno_estimado_puntadas.sql). */
  cobertura: number | null;
  puntadasEstimadas: number | null;
  estimadoBase: number | null;
  estimadoAt: string | null;
}

export type ConceptoDesarrollo = "vectorizado" | "ponchado" | "ambos";
export const CONCEPTOS_DESARROLLO: Record<ConceptoDesarrollo, string> = {
  vectorizado: "Vectorizado",
  ponchado: "Ponchado nuevo",
  ambos: "Vectorizado y ponchado",
};

/** ¿Tiene un cargo de desarrollo que aún no se cobra? */
export const cargoPendiente = (l: LogoCliente) => (l.cargoDesarrollo ?? 0) > 0 && !l.cargoExento && !l.cargoOrdenId;

/** Datos editables de un logo. */
export type DatosLogo = Pick<
  LogoCliente,
  | "nombre"
  | "tecnica"
  | "ubicacion"
  | "anchoCm"
  | "altoCm"
  | "posicion"
  | "colores"
  | "hilos"
  | "puntadas"
  | "programa"
  | "notas"
  | "activo"
  | "cargoDesarrollo"
  | "conceptoDesarrollo"
  | "cobertura"
  | "puntadasEstimadas"
  | "estimadoBase"
>;

const num = (v: any) => (v === null || v === undefined || v === "" ? null : Number(v));

const desdeFila = (r: any): LogoCliente => ({
  id: r.id,
  clienteId: r.cliente_id,
  cliente: r.cliente ?? r.clientes?.nombre_comercial ?? r.clientes?.razon_social ?? "",
  nombre: r.nombre,
  tecnica: r.tecnica,
  ubicacion: r.ubicacion,
  anchoCm: num(r.ancho_cm),
  altoCm: num(r.alto_cm),
  posicion: r.posicion,
  colores: r.colores ?? [],
  hilos: r.hilos ?? [],
  puntadas: num(r.puntadas),
  programa: r.programa,
  notas: r.notas,
  archivoVista: r.archivo_vista,
  archivoFuente: r.archivo_fuente,
  archivoFuenteNombre: r.archivo_fuente_nombre,
  archivoPonchado: r.archivo_ponchado,
  archivoPonchadoNombre: r.archivo_ponchado_nombre,
  activo: r.activo,
  updatedAt: r.updated_at,
  vecesUsado: Number(r.veces_usado ?? 0),
  ultimaOrden: r.ultima_orden ?? null,
  ultimaFecha: r.ultima_fecha ?? null,
  cargoDesarrollo: num(r.cargo_desarrollo),
  conceptoDesarrollo: r.concepto_desarrollo ?? null,
  cargoOrdenId: r.cargo_orden_id ?? null,
  cargoOrden: r.cargo_orden ?? null,
  cargoAt: r.cargo_at ?? null,
  cargoExento: !!r.cargo_exento,
  cargoNota: r.cargo_nota ?? null,
  cobertura: num(r.cobertura),
  puntadasEstimadas: num(r.puntadas_estimadas),
  estimadoBase: num(r.estimado_base),
  estimadoAt: r.estimado_at ?? null,
});

/** Error de "la migración aún no se aplica" (tabla o función inexistente). */
export const faltaMigracion = (err: any) =>
  ["42P01", "42883", "PGRST202", "PGRST205", "42703"].includes(err?.code);

/** Logos visibles (de un cliente o todos), con nombre del cliente y veces usado. */
export async function cargarBiblioteca(clienteId?: string): Promise<LogoCliente[]> {
  const { data, error } = await supabase.rpc("biblioteca_logos", { p_cliente: clienteId ?? null });
  if (error) throw error;
  return ((data as any[]) ?? []).map(desdeFila);
}

/** Clientes a los que se les puede dar de alta un logo. */
export async function cargarClientesLogos(): Promise<{ id: string; nombre: string }[]> {
  const { data, error } = await supabase.rpc("clientes_para_logos");
  if (error) throw error;
  return (data as any[]) ?? [];
}

/** Biblioteca recargable (de un cliente o completa). `disponible` = false sin la migración. */
export function useBibliotecaLogos(clienteId?: string | null, activo = true) {
  const [logos, setLogos] = useState<LogoCliente[]>([]);
  const [cargando, setCargando] = useState(true);
  const [disponible, setDisponible] = useState(true);

  const recargar = useCallback(async () => {
    if (clienteId === null) {
      setLogos([]);
      setCargando(false);
      return;
    }
    try {
      setLogos(await cargarBiblioteca(clienteId));
      setDisponible(true);
    } catch (err) {
      if (faltaMigracion(err)) setDisponible(false);
      else throw err;
    } finally {
      setCargando(false);
    }
  }, [clienteId]);

  useEffect(() => {
    if (activo) recargar().catch(() => setCargando(false));
  }, [activo, recargar]);

  return { logos, cargando, disponible, recargar };
}

// ---------------------------------------------------------------- logos de la orden

/** Logos ligados a cada producto (orden_detalle) de una orden, o de todas las visibles. */
const COLUMNAS_LOGO =
  "id,cliente_id,nombre,tecnica,ubicacion,ancho_cm,alto_cm,posicion,colores,hilos," +
  "puntadas,programa,notas,archivo_vista,archivo_fuente,archivo_fuente_nombre,archivo_ponchado," +
  "archivo_ponchado_nombre,activo,updated_at";
const COLUMNAS_CARGO = ",cargo_desarrollo,concepto_desarrollo,cargo_orden_id,cargo_at,cargo_exento,cargo_nota";
const COLUMNAS_ESTIMADO = ",cobertura,puntadas_estimadas,estimado_base,estimado_at";

export async function cargarLogosDeOrdenes(ordenId?: string): Promise<Map<string, LogoCliente[]>> {
  const consulta = (columnas: string) => {
    let q = supabase
      .from("orden_detalle_logos")
      .select(`orden_detalle_id,logos_cliente(${columnas})`)
      .order("created_at", { ascending: true });
    if (ordenId) q = q.eq("orden_id", ordenId);
    return q;
  };
  // Sin sql/diseno_organizacion.sql no existen las columnas del cargo.
  // Sin sql/diseno_estimado_puntadas.sql no existen las del estimado.
  let { data, error } = await consulta(COLUMNAS_LOGO + COLUMNAS_CARGO + COLUMNAS_ESTIMADO);
  if (error?.code === "42703") ({ data, error } = await consulta(COLUMNAS_LOGO + COLUMNAS_CARGO));
  if (error?.code === "42703") ({ data, error } = await consulta(COLUMNAS_LOGO));
  if (error) throw error;
  const mapa = new Map<string, LogoCliente[]>();
  for (const r of (data as any[]) ?? []) {
    if (!r.logos_cliente) continue;
    mapa.set(r.orden_detalle_id, [...(mapa.get(r.orden_detalle_id) ?? []), desdeFila(r.logos_cliente)]);
  }
  return mapa;
}

export function useLogosOrden(ordenId?: string, activo = true) {
  const [porDetalle, setPorDetalle] = useState<Map<string, LogoCliente[]>>(new Map());
  const [disponible, setDisponible] = useState(true);

  const recargar = useCallback(async () => {
    try {
      setPorDetalle(await cargarLogosDeOrdenes(ordenId));
      setDisponible(true);
    } catch {
      setDisponible(false);
    }
  }, [ordenId]);

  useEffect(() => {
    if (activo) recargar();
  }, [activo, recargar]);

  return { porDetalle, disponible, recargar };
}

export async function vincularLogo(detalleId: string, logoId: string) {
  const { error } = await supabase.rpc("vincular_logo", { p_detalle: detalleId, p_logo: logoId });
  if (error) throw error;
}

export async function desvincularLogo(detalleId: string, logoId: string) {
  const { error } = await supabase.rpc("desvincular_logo", { p_detalle: detalleId, p_logo: logoId });
  if (error) throw error;
}

/** Al repetir un pedido: liga a la orden nueva los logos de la anterior. Devuelve cuántos. */
export async function copiarLogosOrden(origenId: string, destinoId: string): Promise<number> {
  const { data, error } = await supabase.rpc("copiar_logos_orden", { p_origen: origenId, p_destino: destinoId });
  if (error) throw error;
  return Number(data ?? 0);
}

/**
 * Tras crear la orden repetida: copia los logos y avisa con un toast. No interrumpe
 * el flujo si falla (la orden ya existe); sin la migración no hace nada.
 */
export async function copiarLogosAlRepetir(
  origenId: string,
  destinoId: string,
  avisar: (texto: string, error?: boolean) => void
) {
  try {
    const n = await copiarLogosOrden(origenId, destinoId);
    if (n > 0) avisar(`Se ligaron ${n} logo(s) de la biblioteca; Diseño puede usarlos como boceto.`);
  } catch (err: any) {
    if (!faltaMigracion(err)) avisar(`No se pudieron copiar los logos: ${err?.message ?? "error"}`, true);
  }
}

// ---------------------------------------------------------------- archivos

const extension = (nombre: string) => (nombre.split(".").pop() || "").toLowerCase().replace(/[^a-z0-9]/g, "");

/** Mensaje de error si el archivo no sirve para ese tipo, o null. */
export function validarArchivoLogo(tipo: TipoArchivoLogo, archivo: File): string | null {
  if (archivo.size > TAMANO_MAX_LOGO) return "El archivo pasa de 50 MB.";
  if (!EXTENSIONES[tipo].includes(extension(archivo.name))) {
    return `Formato no válido. Se aceptan: ${EXTENSIONES[tipo].map((e) => "." + e).join(", ")}`;
  }
  return null;
}

/** Sube un archivo a la carpeta del logo y devuelve su ruta. */
async function subirArchivo(clienteId: string, logoId: string, tipo: TipoArchivoLogo, archivo: File) {
  const err = validarArchivoLogo(tipo, archivo);
  if (err) throw new Error(err);
  const ruta = `${clienteId}/${logoId}/${tipo}-${Date.now()}.${extension(archivo.name)}`;
  const { error } = await supabase.storage
    .from("logos_clientes")
    .upload(ruta, archivo, { contentType: archivo.type || "application/octet-stream", upsert: false });
  if (error) throw error;
  return ruta;
}

const aFila = (d: DatosLogo) => ({
  nombre: d.nombre.trim(),
  tecnica: d.tecnica,
  ubicacion: d.ubicacion,
  ancho_cm: d.anchoCm,
  alto_cm: d.altoCm,
  posicion: d.posicion?.trim() || null,
  colores: d.colores.map((c) => c.trim()).filter(Boolean),
  hilos: d.hilos.map((c) => c.trim()).filter(Boolean),
  puntadas: d.puntadas,
  programa: d.programa,
  notas: d.notas?.trim() || null,
  activo: d.activo,
  cargo_desarrollo: d.cargoDesarrollo && d.cargoDesarrollo > 0 ? Math.round(d.cargoDesarrollo * 100) / 100 : null,
  concepto_desarrollo: d.cargoDesarrollo && d.cargoDesarrollo > 0 ? d.conceptoDesarrollo ?? "vectorizado" : null,
  cobertura: d.cobertura != null && d.cobertura > 0 ? Math.min(1, Math.max(0.01, Math.round(d.cobertura * 1000) / 1000)) : null,
  puntadas_estimadas: d.puntadasEstimadas && d.puntadasEstimadas > 0 ? Math.round(d.puntadasEstimadas) : null,
  estimado_base: d.puntadasEstimadas && d.estimadoBase ? Math.round(d.estimadoBase * 10) / 10 : null,
  estimado_at: d.puntadasEstimadas && d.puntadasEstimadas > 0 ? new Date().toISOString() : null,
});

/** Sin la migración del cargo, se guarda sin esas columnas. */
const sinCargo = ({ cargo_desarrollo: _c, concepto_desarrollo: _d, ...resto }: Record<string, any>) => resto;
/** Sin sql/diseno_estimado_puntadas.sql, sin las columnas del estimado. */
const sinEstimado = ({ cobertura: _a, puntadas_estimadas: _b, estimado_base: _c, estimado_at: _d, ...resto }: Record<string, any>) => resto;
const columnaInexistente = (err: any) => ["42703", "PGRST204"].includes(err?.code);

/**
 * Crea o actualiza un logo con sus archivos. Al reemplazar un archivo se borra el
 * anterior (si el guardado falla, se borran los recién subidos).
 */
export async function guardarLogo(params: {
  id?: string;
  clienteId: string;
  datos: DatosLogo;
  archivos: Partial<Record<TipoArchivoLogo, File | null>>;
  anterior?: LogoCliente;
}): Promise<string> {
  const id = params.id ?? crypto.randomUUID();
  const subidos: string[] = [];
  const reemplazados: string[] = [];
  const cambios: Record<string, string | null> = {};
  try {
    for (const tipo of ["vista", "fuente", "ponchado"] as TipoArchivoLogo[]) {
      const archivo = params.archivos[tipo];
      if (!archivo) continue;
      const ruta = await subirArchivo(params.clienteId, id, tipo, archivo);
      subidos.push(ruta);
      const previo =
        tipo === "vista" ? params.anterior?.archivoVista : tipo === "fuente" ? params.anterior?.archivoFuente : params.anterior?.archivoPonchado;
      if (previo) reemplazados.push(previo);
      if (tipo === "vista") cambios.archivo_vista = ruta;
      if (tipo === "fuente") {
        cambios.archivo_fuente = ruta;
        cambios.archivo_fuente_nombre = archivo.name.slice(0, 200);
      }
      if (tipo === "ponchado") {
        cambios.archivo_ponchado = ruta;
        cambios.archivo_ponchado_nombre = archivo.name.slice(0, 200);
      }
    }
    const escribir = (fila: Record<string, any>) =>
      params.id
        ? supabase.from("logos_cliente").update(fila).eq("id", id)
        : supabase.from("logos_cliente").insert({ id, cliente_id: params.clienteId, ...fila });
    const fila = { ...aFila(params.datos), ...cambios };
    let { error } = await escribir(fila);
    if (error && columnaInexistente(error)) ({ error } = await escribir(sinEstimado(fila)));
    if (error && columnaInexistente(error)) ({ error } = await escribir(sinCargo(sinEstimado(fila))));
    if (error) throw error;
  } catch (err) {
    if (subidos.length) await supabase.storage.from("logos_clientes").remove(subidos);
    throw err;
  }
  if (reemplazados.length) await supabase.storage.from("logos_clientes").remove(reemplazados);
  return id;
}

/** Quita un archivo del logo (y lo borra del bucket). */
export async function quitarArchivoLogo(logo: LogoCliente, tipo: TipoArchivoLogo) {
  const ruta = tipo === "vista" ? logo.archivoVista : tipo === "fuente" ? logo.archivoFuente : logo.archivoPonchado;
  if (!ruta) return;
  const cambios =
    tipo === "vista"
      ? { archivo_vista: null }
      : tipo === "fuente"
      ? { archivo_fuente: null, archivo_fuente_nombre: null }
      : { archivo_ponchado: null, archivo_ponchado_nombre: null };
  const { error } = await supabase.from("logos_cliente").update(cambios).eq("id", logo.id);
  if (error) throw error;
  await supabase.storage.from("logos_clientes").remove([ruta]);
}

/** Enlace temporal (1 h por omisión). Con `descarga`, el navegador lo guarda con ese nombre. */
export async function enlaceLogo(ruta: string, opciones?: { segundos?: number; descarga?: string }) {
  const { data, error } = await supabase.storage
    .from("logos_clientes")
    .createSignedUrl(ruta, opciones?.segundos ?? 3600, opciones?.descarga ? { download: opciones.descarga } : undefined);
  if (error || !data) throw error ?? new Error("No se pudo generar el enlace");
  return data.signedUrl;
}

/** Descarga el archivo editable o de ponchado con su nombre original. */
export async function descargarArchivoLogo(logo: LogoCliente, tipo: "fuente" | "ponchado") {
  const ruta = tipo === "fuente" ? logo.archivoFuente : logo.archivoPonchado;
  if (!ruta) return;
  const nombre =
    (tipo === "fuente" ? logo.archivoFuenteNombre : logo.archivoPonchadoNombre) ||
    `${logo.nombre}.${extension(ruta)}`;
  const url = await enlaceLogo(ruta, { segundos: 300, descarga: nombre });
  const a = document.createElement("a");
  a.href = url;
  a.rel = "noreferrer";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

// ---------------------------------------------------------------- cargo de desarrollo

/** Agrega a la orden la partida del cargo único (vectorizado / ponchado) del logo. */
export async function agregarCargoDesarrollo(logoId: string, ordenId: string) {
  const { error } = await supabase.rpc("agregar_cargo_desarrollo", { p_logo: logoId, p_orden: ordenId });
  if (error) throw error;
}

/** Admin primario: no cobrar el cargo (con motivo) o volver a cobrarlo. */
export async function bonificarCargoDesarrollo(logoId: string, bonificar: boolean, nota?: string) {
  const { error } = await supabase.rpc("bonificar_cargo_desarrollo", {
    p_logo: logoId,
    p_bonificar: bonificar,
    p_nota: nota?.trim() || null,
  });
  if (error) throw error;
}

const pesos = (n: number) => `$${n.toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** "Vectorizado $350.00 + IVA · cobrado en OV-0012" / "· pendiente de cobro" / "· bonificado". */
export function textoCargo(l: LogoCliente): string | null {
  if (!l.cargoDesarrollo || l.cargoDesarrollo <= 0) return null;
  const base = `${CONCEPTOS_DESARROLLO[l.conceptoDesarrollo ?? "vectorizado"]} ${pesos(l.cargoDesarrollo)} + IVA`;
  if (l.cargoOrdenId) return `${base} · cobrado${l.cargoOrden ? ` en ${l.cargoOrden}` : ""}`;
  if (l.cargoExento) return `${base} · bonificado${l.cargoNota ? ` (${l.cargoNota})` : ""}`;
  return `${base} · pendiente de cobro`;
}

export const esPdfRuta = (ruta: string | null | undefined) => !!ruta && ruta.toLowerCase().endsWith(".pdf");

/**
 * Usa la vista del logo como boceto del producto (pedido repetido): la copia al bucket
 * de diseños como versión nueva, que el vendedor manda al cliente para su visto bueno.
 */
export async function usarLogoComoBoceto(logo: LogoCliente, ordenId: string, detalleId: string) {
  if (!logo.archivoVista) throw new Error("El logo no tiene vista previa.");
  const { data, error } = await supabase.storage.from("logos_clientes").download(logo.archivoVista);
  if (error || !data) throw error ?? new Error("No se pudo leer la vista del logo");
  const ext = extension(logo.archivoVista);
  const tipo = ext === "pdf" ? "application/pdf" : ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
  const archivo = new File([data], `logo.${ext}`, { type: tipo });
  return subirPropuesta(
    ordenId,
    detalleId,
    archivo,
    `Mismo diseño de la biblioteca: "${logo.nombre}"${logo.ultimaOrden ? ` (usado en ${logo.ultimaOrden})` : ""}.${resumenMedidas(logo) ? " " + resumenMedidas(logo) + "." : ""}`
  );
}

/** Copia un boceto (bucket de diseños) como vista de un logo nuevo. */
export async function archivoDesdeBoceto(rutaBoceto: string): Promise<File> {
  const { data, error } = await supabase.storage.from("disenos").download(rutaBoceto);
  if (error || !data) throw error ?? new Error("No se pudo leer el boceto");
  const ext = extension(rutaBoceto);
  return new File([data], `boceto.${ext}`, { type: data.type || (ext === "pdf" ? "application/pdf" : "image/png") });
}

/** "Pecho izquierdo · 9 × 4.5 cm". */
export function resumenMedidas(l: Pick<LogoCliente, "ubicacion" | "anchoCm" | "altoCm">): string {
  const partes: string[] = [];
  if (l.ubicacion) partes.push(UBICACIONES[l.ubicacion]);
  if (l.anchoCm || l.altoCm) partes.push(`${l.anchoCm ?? "?"} × ${l.altoCm ?? "?"} cm`);
  return partes.join(" · ");
}

/** Texto libre separado por comas o renglones → lista. */
export const aLista = (texto: string) =>
  texto
    .split(/[\n,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
