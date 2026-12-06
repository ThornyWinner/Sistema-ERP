/**
 * revisionArchivo.ts — Revisión automática de un archivo al subirlo (todo en el navegador).
 *
 *  - Imagen (PNG, JPG, WEBP, GIF, BMP): pixeles y resolución real (ppp) al ancho de
 *    impresión. Para sublimación avisa debajo de 150 ppp y marca error debajo de 100.
 *    Sin ancho dice hasta cuántos cm alcanza a 150 ppp.
 *  - SVG: ¿tiene trazos o solo una foto incrustada (<image>)?
 *  - PDF / AI: cuenta imágenes incrustadas y operadores de trazo (descomprime los
 *    contenidos Flate con DecompressionStream). Si solo hay una foto, no es vector.
 *  - EPS: busca imágenes incrustadas (operador image/colorimage).
 *  - CDR, DXF, PLT, ponchado, ZIP: no se pueden revisar aquí; se dice tal cual.
 *  - Uso «fuente» (archivo editable del logo): una imagen PNG/JPG no es vector.
 *
 * Es una ayuda: nunca bloquea la subida.
 */

export type NivelRevision = "ok" | "info" | "aviso" | "error";

export interface HallazgoRevision {
  nivel: NivelRevision;
  texto: string;
}

export type UsoArchivo = "sublimacion" | "produccion" | "boceto" | "fuente";

export interface OpcionesRevision {
  uso: UsoArchivo;
  /** Ancho al que se va a imprimir (cm), si se conoce. */
  anchoCm?: number | null;
}

export const PPP_MINIMO_SUBLIMACION = 150;
const PPP_ERROR = 100;
const PULGADA = 2.54;

const RASTER = ["png", "jpg", "jpeg", "webp", "gif", "bmp"];
const SIN_REVISION: Record<string, string> = {
  cdr: "CorelDRAW",
  dxf: "trazos DXF",
  plt: "trazos PLT",
  dst: "ponchado",
  emb: "ponchado",
  pes: "ponchado",
  exp: "ponchado",
  jef: "ponchado",
  zip: "ZIP",
  rar: "RAR",
  psd: "Photoshop",
  tif: "TIFF",
  tiff: "TIFF",
};

const extension = (nombre: string) => (nombre.split(".").pop() ?? "").toLowerCase();
const cm = (n: number) => `${n.toLocaleString("es-MX", { maximumFractionDigits: 1 })} cm`;

// ------------------------------------------------------------------ imágenes
async function medidasImagen(file: File): Promise<{ ancho: number; alto: number } | null> {
  try {
    const bmp = await createImageBitmap(file);
    const r = { ancho: bmp.width, alto: bmp.height };
    bmp.close();
    return r;
  } catch {
    return null;
  }
}

function revisarRaster(ancho: number, alto: number, o: OpcionesRevision): HallazgoRevision[] {
  const h: HallazgoRevision[] = [];
  const base = `${ancho.toLocaleString("es-MX")} × ${alto.toLocaleString("es-MX")} px`;
  if (o.uso === "fuente") {
    h.push({
      nivel: "aviso",
      texto: `Es una imagen (${base}), no un vector: al agrandarla se pixelea. Si existe, sube el AI, CDR, EPS, PDF o SVG del logo.`,
    });
    return h;
  }
  if (o.uso === "boceto") {
    h.push(
      Math.max(ancho, alto) < 800
        ? { nivel: "aviso", texto: `Imagen chica (${base}): en el celular del cliente se puede ver borrosa. Mejor 1200 px o más.` }
        : { nivel: "ok", texto: `Buena resolución para el cliente (${base}).` }
    );
    return h;
  }
  const minimo = o.uso === "sublimacion" ? PPP_MINIMO_SUBLIMACION : 100;
  const maxCm = (ancho / minimo) * PULGADA;
  if (o.anchoCm && o.anchoCm > 0) {
    const ppp = Math.round(ancho / (o.anchoCm / PULGADA));
    if (o.uso === "sublimacion" && ppp < PPP_ERROR)
      h.push({ nivel: "error", texto: `A ${cm(o.anchoCm)} de ancho queda en ${ppp} ppp (${base}): se va a ver pixeleado. Necesita ${PPP_MINIMO_SUBLIMACION} ppp o más.` });
    else if (ppp < minimo)
      h.push({ nivel: "aviso", texto: `A ${cm(o.anchoCm)} de ancho queda en ${ppp} ppp (${base}). Lo recomendable es ${minimo} ppp; alcanza bien hasta ${cm(maxCm)}.` });
    else h.push({ nivel: "ok", texto: `${ppp} ppp a ${cm(o.anchoCm)} de ancho (${base}). Resolución suficiente.` });
  } else {
    h.push({
      nivel: "info",
      texto: `${base}: a ${minimo} ppp alcanza para imprimir hasta ${cm(maxCm)} de ancho. Escribe el ancho de impresión para revisarlo.`,
    });
  }
  return h;
}

// ------------------------------------------------------------------ SVG
function revisarSvg(texto: string, o: OpcionesRevision): HallazgoRevision[] {
  const imagenes = (texto.match(/<image\b/gi) ?? []).length;
  const trazos = (texto.match(/<(path|polygon|polyline|rect|circle|ellipse|line|text)\b/gi) ?? []).length;
  if (imagenes > 0 && trazos === 0)
    return [{ nivel: o.uso === "boceto" ? "aviso" : "error", texto: "El SVG solo trae una foto incrustada: no es vector aunque la extensión lo diga. Hay que vectorizarlo." }];
  if (imagenes > 0)
    return [{ nivel: "aviso", texto: `Vector con ${imagenes} imagen(es) incrustada(s): revisa que el logo sea de trazos y no una foto pegada.` }];
  if (trazos === 0) return [{ nivel: "aviso", texto: "El SVG no tiene trazos reconocibles; revisa que no esté vacío." }];
  return [{ nivel: "ok", texto: `Vector real (${trazos.toLocaleString("es-MX")} trazos).` }];
}

// ------------------------------------------------------------------ PDF / AI
const latin1 = new TextDecoder("latin1");

async function inflar(datos: Uint8Array): Promise<string | null> {
  if (typeof DecompressionStream === "undefined") return null;
  try {
    const flujo = new Blob([datos]).stream().pipeThrough(new DecompressionStream("deflate"));
    const buf = await new Response(flujo).arrayBuffer();
    return latin1.decode(buf);
  } catch {
    return null;
  }
}

async function revisarPdf(bytes: Uint8Array, o: OpcionesRevision, formato: string): Promise<HallazgoRevision[]> {
  const texto = latin1.decode(bytes);
  let imagenes = 0;
  let mayorImagen = 0;
  let altoMayor = 0;
  let trazos = 0;
  let textos = 0;
  let revisados = 0;
  let sinLeer = 0;

  // Recorre cada "stream … endstream" (búsqueda lineal); el diccionario es lo que hay
  // entre el "obj" anterior y la palabra stream.
  let pos = 0;
  let inflado = 0;
  while (revisados < 400) {
    const k = texto.indexOf("stream", pos);
    if (k < 0) break;
    if (texto.startsWith("end", k - 3)) {
      pos = k + 6;
      continue;
    }
    let inicio = k + 6;
    if (texto.charCodeAt(inicio) === 13) inicio++;
    if (texto.charCodeAt(inicio) === 10) inicio++;
    const fin = texto.indexOf("endstream", inicio);
    if (fin < 0) break;
    pos = fin + 9;
    const dict = texto.slice(Math.max(texto.lastIndexOf(" obj", k), k - 4000, 0), k);
    if (/\/Subtype\s*\/Image/.test(dict)) {
      imagenes++;
      const w = Number(/\/Width\s+(\d+)/.exec(dict)?.[1] ?? 0);
      if (w > mayorImagen) {
        mayorImagen = w;
        altoMayor = Number(/\/Height\s+(\d+)/.exec(dict)?.[1] ?? w);
      }
      continue;
    }
    if (/\/Subtype\s*\/XML|\/Type\s*\/(XRef|ObjStm|Metadata)|\/Length1|\/FontFile/.test(dict)) continue;
    revisados++;
    let contenido: string | null = null;
    if (/\/FlateDecode/.test(dict)) {
      if (inflado > 8 * 1024 * 1024) continue;
      // Los datos terminan donde dice /Length (si es directo) o antes del salto de línea
      // que precede a endstream; ese salto rompería la descompresión.
      const largo = Number(/\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(dict)?.[1] ?? NaN);
      let finDatos = Number.isFinite(largo) && inicio + largo <= fin ? inicio + largo : fin;
      while (finDatos > inicio && (bytes[finDatos - 1] === 10 || bytes[finDatos - 1] === 13)) finDatos--;
      contenido = await inflar(bytes.subarray(inicio, finDatos));
      if (contenido === null) {
        sinLeer++;
        continue;
      }
      inflado += contenido.length;
    } else if (!/\/Filter/.test(dict)) {
      contenido = texto.slice(inicio, fin);
    } else {
      sinLeer++;
      continue;
    }
    trazos += (contenido.match(/(?:^|\s)-?[\d.]+\s+-?[\d.]+\s+[ml](?=\s)/g) ?? []).length;
    trazos += (contenido.match(/(?:\s-?[\d.]+){6}\s+c(?=\s)/g) ?? []).length;
    textos += (contenido.match(/\)\s*Tj|\]\s*TJ/g) ?? []).length;
  }

  // Imágenes en línea (BI … ID … EI) también cuentan como foto.
  const enLinea = (texto.match(/\sBI\s[\s\S]{0,200}?\sID\s/g) ?? []).length;
  imagenes += enLinea;

  const h: HallazgoRevision[] = [];
  if (revisados === 0 && imagenes === 0) {
    h.push({ nivel: "info", texto: `No se pudo revisar el contenido del ${formato} (formato comprimido). Ábrelo para confirmar que sea vector.` });
    return h;
  }
  if (imagenes > 0 && trazos < 20 && textos === 0) {
    h.push({
      nivel: o.uso === "boceto" ? "info" : "error",
      texto: `El ${formato} es solo una foto incrustada${mayorImagen ? ` (${mayorImagen.toLocaleString("es-MX")} px de ancho)` : ""}: no es vector aunque la extensión lo diga.${
        o.uso === "boceto" ? "" : " Hay que vectorizarlo."
      }`,
    });
    if (mayorImagen && (o.uso === "sublimacion" || o.uso === "produccion")) h.push(...revisarRaster(mayorImagen, altoMayor || mayorImagen, o).filter((x) => x.nivel !== "ok"));
  } else if (imagenes > 0) {
    h.push({
      nivel: "aviso",
      texto: `Vector con ${imagenes} imagen(es) incrustada(s): revisa que el logo sea de trazos y no una foto pegada.`,
    });
  } else if (trazos > 0 || textos > 0) {
    h.push({ nivel: "ok", texto: `Vector real (${trazos.toLocaleString("es-MX")} trazos${textos ? `, ${textos} texto(s) sin convertir a curvas` : ""}).` });
    if (textos > 0 && o.uso !== "boceto")
      h.push({ nivel: "aviso", texto: "Tiene textos sin convertir a curvas: si el taller no tiene la fuente, cambiará la letra." });
  } else {
    h.push({ nivel: "aviso", texto: `El ${formato} no tiene trazos reconocibles; revisa que no esté vacío.` });
  }
  if (sinLeer > 0 && h[0]?.nivel === "ok") h.push({ nivel: "info", texto: `${sinLeer} parte(s) del archivo no se pudieron leer.` });
  return h;
}

// ------------------------------------------------------------------ EPS
function revisarEps(texto: string): HallazgoRevision[] {
  const imagen = /\b(colorimage|image)\b|%%BeginBinary|\/DataSource|%ImageData/.test(texto);
  const trazos = (texto.match(/\b(curveto|lineto|moveto)\b|\s[cClLmM]\s/g) ?? []).length;
  if (imagen && trazos < 30)
    return [{ nivel: "error", texto: "El EPS parece ser solo una foto incrustada: no es vector aunque la extensión lo diga." }];
  if (imagen) return [{ nivel: "aviso", texto: "El EPS trae imágenes incrustadas: revisa que el logo sea de trazos y no una foto pegada." }];
  return [{ nivel: "ok", texto: "EPS sin imágenes incrustadas (vector)." }];
}

// ------------------------------------------------------------------ entrada
export async function revisarArchivo(file: File, o: OpcionesRevision): Promise<HallazgoRevision[]> {
  const ext = extension(file.name);
  if (RASTER.includes(ext) || (file.type.startsWith("image/") && file.type !== "image/svg+xml" && !SIN_REVISION[ext])) {
    const m = await medidasImagen(file);
    if (!m) return [{ nivel: "aviso", texto: "No se pudo abrir la imagen; puede estar dañada." }];
    return revisarRaster(m.ancho, m.alto, o);
  }
  if (ext === "svg" || file.type === "image/svg+xml") return revisarSvg(await file.text(), o);
  if (ext === "pdf" || ext === "ai") {
    if (file.size > 60 * 1024 * 1024) return [{ nivel: "info", texto: "Archivo muy grande para revisarlo aquí." }];
    const bytes = new Uint8Array(await file.arrayBuffer());
    const cabecera = latin1.decode(bytes.subarray(0, 8));
    if (!cabecera.startsWith("%PDF"))
      return ext === "ai"
        ? [{ nivel: "info", texto: "AI antiguo (sin compatibilidad PDF): no se puede revisar aquí. Ábrelo en Illustrator para confirmarlo." }]
        : [{ nivel: "aviso", texto: "El PDF no se pudo leer; puede estar dañado." }];
    return revisarPdf(bytes, o, ext === "ai" ? "AI" : "PDF");
  }
  if (ext === "eps") {
    const muestra = await file.slice(0, 8 * 1024 * 1024).text();
    return revisarEps(muestra);
  }
  if (SIN_REVISION[ext]) {
    if (o.uso === "fuente" && (ext === "tif" || ext === "tiff" || ext === "psd"))
      return [{ nivel: "aviso", texto: `Es una imagen (${SIN_REVISION[ext]}), no un vector. Si existe, sube el AI, CDR, EPS, PDF o SVG del logo.` }];
    return [{ nivel: "info", texto: `Archivo de ${SIN_REVISION[ext]}: no se puede revisar aquí.` }];
  }
  return [];
}
