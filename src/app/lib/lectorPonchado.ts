/**
 * lectorPonchado.ts — Lee archivos de ponchado en el navegador (sin librerías).
 *
 * Formatos que se leen (todos guardan las coordenadas en décimas de milímetro):
 *  - .dst  Tajima (las bordadoras del taller). Cabecera de 512 bytes y registros de 3 bytes.
 *  - .pes  Brother: se lee su bloque PEC (la cabecera PES solo dice dónde empieza).
 *  - .exp  Melco: registros de 2 bytes.
 *  - .jef  Janome: registros de 2 bytes a partir del desplazamiento de la cabecera.
 * Los demás (.emb de Wilcom, .vp3, .hus, .xxx…) son formatos cerrados o comprimidos: se
 * guardan igual en la biblioteca, pero sus datos se capturan a mano.
 *
 * Resultado: puntadas (sin contar saltos), colores (bloques que sí tienen puntadas),
 * puntadas de cada color en el orden de bordado, ancho y alto en mm, saltos y recortes,
 * y los trazos de cada color para dibujar la vista previa (PonchadoVista).
 *
 * Reglas:
 *  - Un cambio de color al principio o al final (sin puntadas) no cuenta como color.
 *  - En .dst los recortes no existen como comando: 3 o más saltos seguidos cuentan como
 *    un recorte (así lo interpretan las Tajima y los programas de ponchado).
 *  - Si el archivo no se puede leer se devuelve un error en español, nunca se lanza.
 */

export type FormatoPonchado = "dst" | "pes" | "exp" | "jef";
export const FORMATOS_LEGIBLES: FormatoPonchado[] = ["dst", "pes", "exp", "jef"];

export interface DatosPonchado {
  formato: FormatoPonchado;
  /** Nombre interno del diseño (solo .dst trae uno). */
  etiqueta: string | null;
  puntadas: number;
  colores: number;
  puntadasPorColor: number[];
  anchoMm: number;
  altoMm: number;
  saltos: number;
  recortes: number;
  /** Por color: trazos (listas de puntos x,y en décimas de mm); un salto parte el trazo. */
  trazos: [number, number][][][];
}

export type ResultadoLectura = { ok: true; datos: DatosPonchado } | { ok: false; error: string };

const extension = (nombre: string) => (nombre.split(".").pop() || "").toLowerCase();

export const esFormatoLegible = (nombre: string | null | undefined): boolean =>
  !!nombre && (FORMATOS_LEGIBLES as string[]).includes(extension(nombre));

// ------------------------------------------------------------------ acumulador común

type Comando = "puntada" | "salto" | "recorte" | "color" | "fin";

/** Junta los movimientos relativos y arma puntadas por color, medidas y trazos. */
class Acumulador {
  private x = 0;
  private y = 0;
  private minX = Infinity;
  private maxX = -Infinity;
  private minY = Infinity;
  private maxY = -Infinity;
  private bloques: { puntadas: number; trazos: [number, number][][] }[] = [{ puntadas: 0, trazos: [] }];
  private trazo: [number, number][] | null = null;
  private saltosSeguidos = 0;
  saltos = 0;
  recortes = 0;

  private readonly recortePorSaltos: boolean;

  constructor(recortePorSaltos: boolean) {
    this.recortePorSaltos = recortePorSaltos;
  }

  private bloque() {
    return this.bloques[this.bloques.length - 1];
  }

  private cerrarSaltos() {
    if (this.recortePorSaltos && this.saltosSeguidos >= 3) this.recortes++;
    this.saltosSeguidos = 0;
  }

  mover(dx: number, dy: number, cmd: Comando) {
    if (cmd === "color") {
      this.cerrarSaltos();
      this.trazo = null;
      // Un cambio de color sin puntadas en el bloque actual no abre otro bloque.
      if (this.bloque().puntadas > 0) this.bloques.push({ puntadas: 0, trazos: [] });
      this.x += dx;
      this.y += dy;
      return;
    }
    if (cmd === "recorte") {
      this.cerrarSaltos();
      this.recortes++;
      this.trazo = null;
      this.x += dx;
      this.y += dy;
      return;
    }
    const x0 = this.x;
    const y0 = this.y;
    this.x += dx;
    this.y += dy;
    if (cmd === "salto") {
      this.saltos++;
      this.saltosSeguidos++;
      this.trazo = null;
      return;
    }
    // Puntada.
    this.cerrarSaltos();
    const b = this.bloque();
    b.puntadas++;
    if (!this.trazo) {
      this.trazo = [[x0, y0]];
      b.trazos.push(this.trazo);
      this.medir(x0, y0);
    }
    this.trazo.push([this.x, this.y]);
    this.medir(this.x, this.y);
  }

  private medir(x: number, y: number) {
    if (x < this.minX) this.minX = x;
    if (x > this.maxX) this.maxX = x;
    if (y < this.minY) this.minY = y;
    if (y > this.maxY) this.maxY = y;
  }

  resultado(formato: FormatoPonchado, etiqueta: string | null): ResultadoLectura {
    this.cerrarSaltos();
    const bloques = this.bloques.filter((b) => b.puntadas > 0);
    const puntadas = bloques.reduce((s, b) => s + b.puntadas, 0);
    if (puntadas === 0) return { ok: false, error: "El archivo no trae puntadas (¿está dañado o vacío?)." };
    return {
      ok: true,
      datos: {
        formato,
        etiqueta,
        puntadas,
        colores: bloques.length,
        puntadasPorColor: bloques.map((b) => b.puntadas),
        // Décimas de mm → mm.
        anchoMm: Math.round(this.maxX - this.minX) / 10,
        altoMm: Math.round(this.maxY - this.minY) / 10,
        saltos: this.saltos,
        recortes: this.recortes,
        trazos: bloques.map((b) => b.trazos),
      },
    };
  }
}

const firmado8 = (b: number) => (b > 127 ? b - 256 : b);

// Límite de registros para no colgar el navegador con un archivo corrupto.
const MAX_REGISTROS = 3_000_000;

// ------------------------------------------------------------------ DST (Tajima)

function leerDst(buf: Uint8Array): ResultadoLectura {
  if (buf.length < 512 + 3) return { ok: false, error: "El archivo .dst es demasiado corto." };
  const cabecera = new TextDecoder("latin1").decode(buf.subarray(0, 512));
  if (!cabecera.startsWith("LA:")) return { ok: false, error: "No parece un archivo .dst de Tajima (falta la cabecera)." };
  const etiqueta = cabecera.slice(3, 19).replace(/[\r\n\x1a]/g, "").trim() || null;

  const acc = new Acumulador(true);
  let n = 0;
  for (let i = 512; i + 2 < buf.length && n < MAX_REGISTROS; i += 3, n++) {
    const b0 = buf[i];
    const b1 = buf[i + 1];
    const b2 = buf[i + 2];
    if ((b2 & 0xf3) === 0xf3) break; // fin
    let x = 0;
    let y = 0;
    if (b0 & 0x01) x += 1;
    if (b0 & 0x02) x -= 1;
    if (b0 & 0x04) x += 9;
    if (b0 & 0x08) x -= 9;
    if (b0 & 0x80) y += 1;
    if (b0 & 0x40) y -= 1;
    if (b0 & 0x20) y += 9;
    if (b0 & 0x10) y -= 9;
    if (b1 & 0x01) x += 3;
    if (b1 & 0x02) x -= 3;
    if (b1 & 0x04) x += 27;
    if (b1 & 0x08) x -= 27;
    if (b1 & 0x80) y += 3;
    if (b1 & 0x40) y -= 3;
    if (b1 & 0x20) y += 27;
    if (b1 & 0x10) y -= 27;
    if (b2 & 0x04) x += 81;
    if (b2 & 0x08) x -= 81;
    if (b2 & 0x20) y += 81;
    if (b2 & 0x10) y -= 81;
    const cmd: Comando = (b2 & 0xc3) === 0xc3 ? "color" : (b2 & 0x83) === 0x83 ? "salto" : "puntada";
    // En .dst la Y crece hacia arriba; se invierte para dibujar.
    acc.mover(x, -y, cmd);
  }
  return acc.resultado("dst", etiqueta);
}

// ------------------------------------------------------------------ EXP (Melco) y JEF (Janome)

function leerRegistros2(buf: Uint8Array, desde: number, formato: "exp" | "jef"): ResultadoLectura {
  const acc = new Acumulador(false);
  let i = desde;
  let n = 0;
  while (i + 1 < buf.length && n++ < MAX_REGISTROS) {
    const b0 = buf[i];
    const b1 = buf[i + 1];
    i += 2;
    if (b0 !== 0x80) {
      acc.mover(firmado8(b0), -firmado8(b1), "puntada");
      continue;
    }
    if (i + 1 >= buf.length) break;
    const x = firmado8(buf[i]);
    const y = -firmado8(buf[i + 1]);
    i += 2;
    if (formato === "exp") {
      if (b1 === 0x80) acc.mover(0, 0, "recorte");
      else if (b1 === 0x02) acc.mover(x, y, "puntada");
      else if (b1 === 0x04) acc.mover(x, y, "salto");
      else if (b1 === 0x01) {
        acc.mover(0, 0, "color");
        if (x || y) acc.mover(x, y, "salto");
      } else break;
    } else {
      if (b1 === 0x02) acc.mover(x, y, "salto");
      else if (b1 === 0x01) acc.mover(0, 0, "color");
      else break; // 0x10 = fin
    }
  }
  return acc.resultado(formato, null);
}

function leerJef(buf: Uint8Array): ResultadoLectura {
  if (buf.length < 120) return { ok: false, error: "El archivo .jef es demasiado corto." };
  const desde = new DataView(buf.buffer, buf.byteOffset, buf.byteLength).getInt32(0, true);
  if (desde < 116 || desde >= buf.length) return { ok: false, error: "No parece un archivo .jef de Janome." };
  return leerRegistros2(buf, desde, "jef");
}

// ------------------------------------------------------------------ PES / PEC (Brother)

function leerPes(buf: Uint8Array): ResultadoLectura {
  const magia = new TextDecoder("latin1").decode(buf.subarray(0, 4));
  if (magia !== "#PES") return { ok: false, error: "No parece un archivo .pes de Brother." };
  const vista = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const pec = vista.getUint32(8, true);
  if (pec <= 0 || pec + 532 >= buf.length) return { ok: false, error: "El archivo .pes no trae el bloque de puntadas." };
  // Bloque PEC: "LA:" + etiqueta (16 bytes) + datos de la miniatura y tabla de colores.
  const etiqueta = new TextDecoder("latin1").decode(buf.subarray(pec + 3, pec + 19)).replace(/ /g, "").trim() || null;
  // En pec+512 empieza la cabecera de puntadas: 2 bytes, 3 de longitud, la firma 31 FF F0 y
  // 4 números de 16 bits (medidas). Lo que sigue ya son movimientos (el primero es un salto
  // al origen). Se busca la firma por si el archivo trae un byte de más o de menos.
  let firma = -1;
  for (let j = pec + 510; j <= pec + 524 && j + 2 < buf.length; j++) {
    if (buf[j] === 0x31 && buf[j + 1] === 0xff && buf[j + 2] === 0xf0) {
      firma = j;
      break;
    }
  }
  let i = firma >= 0 ? firma + 3 + 8 : pec + 528;
  const acc = new Acumulador(false);
  let n = 0;
  const firmado12 = (v: number) => {
    v &= 0xfff;
    return v > 0x7ff ? v - 0x1000 : v;
  };
  const firmado7 = (v: number) => (v > 63 ? v - 128 : v);
  while (i + 1 < buf.length && n++ < MAX_REGISTROS) {
    const v1 = buf[i++];
    let v2 = buf[i++];
    if (v1 === 0xff && v2 === 0x00) break;
    if (v1 === 0xfe && v2 === 0xb0) {
      i++;
      acc.mover(0, 0, "color");
      continue;
    }
    let salto = false;
    let recorte = false;
    let x: number;
    let y: number;
    if (v1 & 0x80) {
      if (v1 & 0x20) recorte = true;
      if (v1 & 0x10) salto = true;
      x = firmado12((v1 << 8) | v2);
      if (i >= buf.length) break;
      v2 = buf[i++];
    } else {
      x = firmado7(v1);
    }
    if (v2 & 0x80) {
      if (v2 & 0x20) recorte = true;
      if (v2 & 0x10) salto = true;
      if (i >= buf.length) break;
      y = firmado12((v2 << 8) | buf[i++]);
    } else {
      y = firmado7(v2);
    }
    if (recorte) acc.mover(0, 0, "recorte");
    acc.mover(x, y, salto || recorte ? "salto" : "puntada");
  }
  return acc.resultado("pes", etiqueta);
}

// ------------------------------------------------------------------ entrada

/** Lee el contenido de un ponchado según la extensión del nombre. */
export function leerPonchadoBytes(nombre: string, buf: Uint8Array): ResultadoLectura {
  try {
    switch (extension(nombre)) {
      case "dst":
        return leerDst(buf);
      case "pes":
        return leerPes(buf);
      case "exp":
        return leerRegistros2(buf, 0, "exp");
      case "jef":
        return leerJef(buf);
      default:
        return { ok: false, error: "Este formato no se puede leer automáticamente: captura las puntadas a mano." };
    }
  } catch {
    return { ok: false, error: "No se pudo leer el archivo (¿está dañado?)." };
  }
}

/** Lee un archivo (File o Blob con nombre). */
export async function leerPonchado(archivo: Blob, nombre: string): Promise<ResultadoLectura> {
  if (!esFormatoLegible(nombre)) return leerPonchadoBytes(nombre, new Uint8Array());
  return leerPonchadoBytes(nombre, new Uint8Array(await archivo.arrayBuffer()));
}

// ------------------------------------------------------------------ utilidades

/** "8,540 puntadas · 4 colores · 92 × 45 mm". */
export function resumenPonchado(d: Pick<DatosPonchado, "puntadas" | "colores" | "anchoMm" | "altoMm">): string {
  return `${d.puntadas.toLocaleString("es-MX")} puntadas · ${d.colores} color${d.colores === 1 ? "" : "es"} · ${d.anchoMm.toLocaleString(
    "es-MX"
  )} × ${d.altoMm.toLocaleString("es-MX")} mm`;
}

/**
 * Diferencias entre lo leído y lo capturado en el logo (para avisar, no para bloquear):
 * número de colores contra los hilos, y medidas con más de 3 mm de diferencia.
 */
export function diferenciasPonchado(
  d: Pick<DatosPonchado, "colores" | "anchoMm" | "altoMm">,
  logo: { hilos: string[]; anchoCm: number | null; altoCm: number | null }
): string[] {
  const avisos: string[] = [];
  if (logo.hilos.length > 0 && logo.hilos.length !== d.colores) {
    avisos.push(
      `El ponchado tiene ${d.colores} cambio${d.colores === 1 ? "" : "s"} de color y el logo ${logo.hilos.length} hilo${
        logo.hilos.length === 1 ? "" : "s"
      }. Revisa que la lista de hilos siga el orden de bordado (un hilo por cada color, aunque se repita).`
    );
  }
  const difiere = (cm: number | null, mm: number) => cm !== null && Math.abs(cm * 10 - mm) > 3;
  if (difiere(logo.anchoCm, d.anchoMm) || difiere(logo.altoCm, d.altoMm)) {
    avisos.push(
      `Las medidas del ponchado (${(d.anchoMm / 10).toFixed(1)} × ${(d.altoMm / 10).toFixed(1)} cm) no coinciden con las capturadas (${
        logo.anchoCm ?? "?"
      } × ${logo.altoCm ?? "?"} cm).`
    );
  }
  return avisos;
}
