/**
 * coloresLogo.ts — Colores principales de un logo (plan de Diseño, mejora #4).
 *
 * Todo pasa en el navegador:
 *  1. Se dibuja la imagen reducida (máx. 160 px) y se toman los píxeles opacos.
 *  2. Se agrupan en cubetas de color y se juntan las parecidas (ΔE < 12 en CIELAB), así
 *     el ruido del JPG y los bordes suavizados no salen como colores aparte.
 *  3. Se quita el fondo (el color que ocupa casi todo el borde de la imagen) y lo que
 *     cubra menos del 3 % del logo.
 *  4. A cada color se le busca el hilo más cercano del catálogo y el Pantone aproximado
 *     (ΔE 2000, la medida que usan las imprentas para decir «se ve igual»).
 * El Pantone es una aproximación de pantalla: Diseño lo confirma con la guía física.
 */
import type { Hilo } from "./hilos";
import { PANTONES } from "./pantone";

export interface Lab {
  L: number;
  a: number;
  b: number;
}

export interface ColorLogo {
  hex: string;
  /** Parte del logo (sin fondo) que cubre, 0–100. */
  porcentaje: number;
}

export interface Parecido<T> {
  item: T;
  /** Diferencia ΔE 2000: < 3 casi igual · < 6 cercano · más = solo aproximado. */
  de: number;
}

export interface ColorDetectado extends ColorLogo {
  pantone: Parecido<{ codigo: string; hex: string }> | null;
  hilo: Parecido<Hilo> | null;
  /** Blanco o negro: se escriben así en lugar de un Pantone. */
  neutro: "Blanco" | "Negro" | null;
}

// ------------------------------------------------------------------ color
export const hexARgb = (hex: string): [number, number, number] => {
  const h = hex.replace("#", "");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
};

export const rgbAHex = (r: number, g: number, b: number) =>
  "#" + [r, g, b].map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("");

export function rgbALab(r: number, g: number, b: number): Lab {
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  const R = lin(r), G = lin(g), B = lin(b);
  // sRGB → XYZ (D65), normalizado al blanco de referencia.
  const x = (R * 0.4124564 + G * 0.3575761 + B * 0.1804375) / 0.95047;
  const y = R * 0.2126729 + G * 0.7151522 + B * 0.072175;
  const z = (R * 0.0193339 + G * 0.119192 + B * 0.9503041) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const fx = f(x), fy = f(y), fz = f(z);
  return { L: 116 * fy - 16, a: 500 * (fx - fy), b: 200 * (fy - fz) };
}

export const hexALab = (hex: string) => rgbALab(...hexARgb(hex));

const de76 = (p: Lab, q: Lab) => Math.hypot(p.L - q.L, p.a - q.a, p.b - q.b);

/** CIEDE2000. */
export function deltaE2000(p: Lab, q: Lab): number {
  const rad = Math.PI / 180;
  const C1 = Math.hypot(p.a, p.b), C2 = Math.hypot(q.a, q.b);
  const Cm = (C1 + C2) / 2;
  const G = 0.5 * (1 - Math.sqrt(Math.pow(Cm, 7) / (Math.pow(Cm, 7) + Math.pow(25, 7))));
  const a1 = (1 + G) * p.a, a2 = (1 + G) * q.a;
  const c1 = Math.hypot(a1, p.b), c2 = Math.hypot(a2, q.b);
  const h = (b: number, a: number) => {
    if (a === 0 && b === 0) return 0;
    const v = Math.atan2(b, a) / rad;
    return v < 0 ? v + 360 : v;
  };
  const h1 = h(p.b, a1), h2 = h(q.b, a2);
  const dL = q.L - p.L;
  const dC = c2 - c1;
  let dh = 0;
  if (c1 * c2 !== 0) {
    dh = h2 - h1;
    if (dh > 180) dh -= 360;
    else if (dh < -180) dh += 360;
  }
  const dH = 2 * Math.sqrt(c1 * c2) * Math.sin((dh / 2) * rad);
  const Lm = (p.L + q.L) / 2;
  const cm = (c1 + c2) / 2;
  let hm = h1 + h2;
  if (c1 * c2 !== 0) {
    if (Math.abs(h1 - h2) <= 180) hm = (h1 + h2) / 2;
    else hm = h1 + h2 < 360 ? (h1 + h2 + 360) / 2 : (h1 + h2 - 360) / 2;
  }
  const T =
    1 -
    0.17 * Math.cos((hm - 30) * rad) +
    0.24 * Math.cos(2 * hm * rad) +
    0.32 * Math.cos((3 * hm + 6) * rad) -
    0.2 * Math.cos((4 * hm - 63) * rad);
  const dTheta = 30 * Math.exp(-Math.pow((hm - 275) / 25, 2));
  const Rc = 2 * Math.sqrt(Math.pow(cm, 7) / (Math.pow(cm, 7) + Math.pow(25, 7)));
  const Sl = 1 + (0.015 * Math.pow(Lm - 50, 2)) / Math.sqrt(20 + Math.pow(Lm - 50, 2));
  const Sc = 1 + 0.045 * cm;
  const Sh = 1 + 0.015 * cm * T;
  const Rt = -Math.sin(2 * dTheta * rad) * Rc;
  return Math.sqrt(
    Math.pow(dL / Sl, 2) + Math.pow(dC / Sc, 2) + Math.pow(dH / Sh, 2) + Rt * (dC / Sc) * (dH / Sh)
  );
}

/** Texto para la diferencia: qué tanto se parece. */
export function textoParecido(de: number): { texto: string; aproximado: boolean } {
  if (de < 3) return { texto: "casi igual", aproximado: false };
  if (de < 6) return { texto: "cercano", aproximado: false };
  return { texto: "solo aproximado", aproximado: true };
}

// ------------------------------------------------------------------ imagen
/** ¿Se pueden sacar colores de este archivo? (imágenes; no PDF). */
export const esImagenLegible = (nombreOTipo: string) =>
  /^image\/(png|jpe?g|webp|gif|svg\+xml)$/i.test(nombreOTipo) || /\.(png|jpe?g|webp|gif|svg)$/i.test(nombreOTipo);

async function dibujar(blob: Blob, lado: number): Promise<ImageData> {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    const w0 = img.naturalWidth || lado, h0 = img.naturalHeight || lado;
    const k = Math.min(1, lado / Math.max(w0, h0));
    const w = Math.max(1, Math.round(w0 * k)), h = Math.max(1, Math.round(h0 * k));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("El navegador no permite leer la imagen.");
    ctx.drawImage(img, 0, 0, w, h);
    return ctx.getImageData(0, 0, w, h);
  } finally {
    URL.revokeObjectURL(url);
  }
}

interface Grupo {
  n: number;
  r: number;
  g: number;
  b: number;
  lab: Lab;
}

/** Colores principales de la imagen, del que más cubre al que menos. */
export async function extraerColores(blob: Blob, opciones: { max?: number; minimo?: number } = {}): Promise<ColorLogo[]> {
  const { data, width, height } = await dibujar(blob, 160);
  return coloresDePixeles(data, width, height, opciones);
}

/** Lo mismo, con los píxeles RGBA ya leídos (separado para probarlo sin navegador). */
export function coloresDePixeles(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  opciones: { max?: number; minimo?: number } = {}
): ColorLogo[] {
  const max = opciones.max ?? 8;
  const minimo = opciones.minimo ?? 3;

  // 1. Cubetas de 32 niveles por canal (solo píxeles opacos).
  const cubetas = new Map<number, { n: number; r: number; g: number; b: number }>();
  const borde = new Map<number, number>();
  let opacos = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (data[i + 3] < 200) continue;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const k = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      const c = cubetas.get(k) ?? { n: 0, r: 0, g: 0, b: 0 };
      c.n++;
      c.r += r;
      c.g += g;
      c.b += b;
      cubetas.set(k, c);
      opacos++;
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1) borde.set(k, (borde.get(k) ?? 0) + 1);
    }
  }
  if (!opacos) return [];

  // 2. Se juntan las cubetas parecidas, empezando por las más grandes.
  const grupos: Grupo[] = [];
  const deGrupo = new Map<number, Grupo>();
  for (const [k, c] of [...cubetas.entries()].sort((p, q) => q[1].n - p[1].n)) {
    const lab = rgbALab(c.r / c.n, c.g / c.n, c.b / c.n);
    let g = grupos.find((x) => de76(x.lab, lab) < 12);
    if (g) {
      g.n += c.n;
      g.r += c.r;
      g.g += c.g;
      g.b += c.b;
      g.lab = rgbALab(g.r / g.n, g.g / g.n, g.b / g.n);
    } else {
      g = { ...c, lab };
      grupos.push(g);
    }
    deGrupo.set(k, g);
  }

  // 3. Fondo: el grupo que ocupa al menos 60 % del borde opaco (si el fondo es
  //    transparente, el borde casi no tiene píxeles y no se quita nada).
  const totalBorde = [...borde.values()].reduce((s, n) => s + n, 0);
  const perimetro = 2 * (width + height);
  let fondo: Grupo | null = null;
  if (totalBorde > perimetro * 0.5) {
    const porGrupo = new Map<Grupo, number>();
    for (const [k, n] of borde) {
      const g = deGrupo.get(k)!;
      porGrupo.set(g, (porGrupo.get(g) ?? 0) + n);
    }
    const [g, n] = [...porGrupo.entries()].sort((p, q) => q[1] - p[1])[0];
    if (n / totalBorde >= 0.6) fondo = g;
  }

  const sinFondo = grupos.filter((g) => g !== fondo);
  const total = sinFondo.reduce((s, g) => s + g.n, 0);
  if (!total) return [];

  // 4. Bordes suavizados: un color chico que es la mezcla de dos más grandes (o de uno y
  //    el fondo) no es un color del logo.
  const media = (g: Grupo): [number, number, number] => [g.r / g.n, g.g / g.n, g.b / g.n];
  const esMezcla = (g: Grupo) => {
    if (g.n / total >= 0.1) return false;
    const c = media(g);
    const mayores = grupos.filter((x) => x !== g && x.n > g.n);
    for (let i = 0; i < mayores.length; i++) {
      for (let j = i + 1; j < mayores.length; j++) {
        const p = media(mayores[i]), q = media(mayores[j]);
        const d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
        const largo2 = d[0] ** 2 + d[1] ** 2 + d[2] ** 2;
        if (largo2 < 40 ** 2) continue;
        const t = ((c[0] - p[0]) * d[0] + (c[1] - p[1]) * d[1] + (c[2] - p[2]) * d[2]) / largo2;
        if (t < 0.15 || t > 0.85) continue;
        const dist = Math.hypot(c[0] - (p[0] + t * d[0]), c[1] - (p[1] + t * d[1]), c[2] - (p[2] + t * d[2]));
        if (dist < 14) return true;
      }
    }
    return false;
  };

  return sinFondo
    .filter((g) => !esMezcla(g))
    .map((g) => ({ hex: rgbAHex(g.r / g.n, g.g / g.n, g.b / g.n), porcentaje: (g.n / total) * 100 }))
    .filter((c) => c.porcentaje >= minimo)
    .sort((p, q) => q.porcentaje - p.porcentaje)
    .slice(0, max);
}

// ------------------------------------------------------------------ parecidos
function masCercano<T>(lab: Lab, lista: T[], hexDe: (t: T) => string | null): Parecido<T> | null {
  let mejor: Parecido<T> | null = null;
  for (const item of lista) {
    const hex = hexDe(item);
    if (!hex || !/^#[0-9a-f]{6}$/i.test(hex)) continue;
    const de = deltaE2000(lab, hexALab(hex));
    if (!mejor || de < mejor.de) mejor = { item, de };
  }
  return mejor;
}

/** Blanco o negro «de verdad» (poca saturación y muy claro u oscuro). */
function neutro(lab: Lab): "Blanco" | "Negro" | null {
  const croma = Math.hypot(lab.a, lab.b);
  if (croma < 6 && lab.L > 93) return "Blanco";
  if (croma < 6 && lab.L < 12) return "Negro";
  return null;
}

/** Hilo del catálogo (activos con muestra) y Pantone aproximado de cada color. */
export function sugerirParaColores(colores: ColorLogo[], hilos: Hilo[]): ColorDetectado[] {
  const activos = hilos.filter((h) => h.activo && h.hex);
  return colores.map((c) => {
    const lab = hexALab(c.hex);
    return {
      ...c,
      neutro: neutro(lab),
      pantone: masCercano(lab, PANTONES, (p) => p.hex),
      hilo: masCercano(lab, activos, (h) => h.hex),
    };
  });
}

/** Textos para los campos del logo, sin repetir y en el orden de los colores. */
export function textosParaCampos(detectados: ColorDetectado[], textoHilo: (h: Hilo) => string) {
  const unico = (xs: string[]) => [...new Set(xs.filter(Boolean))];
  return {
    colores: unico(detectados.map((d) => d.neutro ?? (d.pantone ? `Pantone ${d.pantone.item.codigo}` : ""))),
    hilos: unico(detectados.map((d) => (d.hilo ? textoHilo(d.hilo.item) : ""))),
  };
}

// ------------------------------------------------------------------ cobertura (mejora #5)
export interface Cobertura {
  /** Parte del rectángulo del logo que ocupa el diseño, 0–1. */
  cobertura: number;
  /** Ancho ÷ alto del rectángulo del diseño (sin el fondo). */
  proporcion: number;
}

/**
 * Qué tanto del rectángulo del logo ocupa el diseño: píxeles opacos que no son el fondo
 * (el color de casi todo el borde) entre el área del rectángulo que los encierra.
 */
export function coberturaDePixeles(data: Uint8ClampedArray, width: number, height: number): Cobertura | null {
  // Fondo: color que ocupa ≥ 60 % del borde opaco; si el borde es transparente, no hay.
  const borde: [number, number, number][] = [];
  for (let x = 0; x < width; x++) for (const y of [0, height - 1]) borde.push([x, y, 0]);
  for (let y = 1; y < height - 1; y++) for (const x of [0, width - 1]) borde.push([x, y, 0]);
  const cubetas = new Map<number, { n: number; r: number; g: number; b: number }>();
  let opacosBorde = 0;
  for (const [x, y] of borde) {
    const i = (y * width + x) * 4;
    if (data[i + 3] < 200) continue;
    opacosBorde++;
    const k = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
    const c = cubetas.get(k) ?? { n: 0, r: 0, g: 0, b: 0 };
    c.n++;
    c.r += data[i];
    c.g += data[i + 1];
    c.b += data[i + 2];
    cubetas.set(k, c);
  }
  let fondo: Lab | null = null;
  if (opacosBorde > borde.length * 0.5) {
    const top = [...cubetas.values()].sort((p, q) => q.n - p.n)[0];
    if (top && top.n / opacosBorde >= 0.6) fondo = rgbALab(top.r / top.n, top.g / top.n, top.b / top.n);
  }

  let n = 0, x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (data[i + 3] < 128) continue;
      if (fondo && de76(rgbALab(data[i], data[i + 1], data[i + 2]), fondo) < 12) continue;
      n++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (!n) return null;
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  return { cobertura: Math.min(1, Math.max(0.01, n / (w * h))), proporcion: w / h };
}

export async function medirCobertura(blob: Blob): Promise<Cobertura | null> {
  const { data, width, height } = await dibujar(blob, 200);
  return coberturaDePixeles(data, width, height);
}
