/**
 * maqueta.ts — Siluetas de prenda para la maqueta automática (MaquetaDialog).
 *
 * Todo se dibuja en un lienzo de 500 × 560 unidades por vista. Cada vista trae:
 *  - piezas: trazos rellenos con el color de la prenda (cuerpo, cuello, capucha…)
 *  - costuras: líneas de detalle (dobladillo, botones, cierre, bolsa)
 *  - pxPorCm: escala para que el logo salga a su medida real aproximada (talla M)
 *  - zonas: dónde va cada ubicación de logo (centro y ancho sugerido en cm)
 */
import type { UbicacionLogo } from "./logosCliente";

export const ANCHO_VISTA = 500;
export const ALTO_VISTA = 560;

export type PrendaMaqueta = "playera" | "polo" | "camisa" | "sudadera" | "chamarra" | "chaleco" | "bata" | "gorra";
export type VistaMaqueta = "frente" | "espalda" | "manga" | "gorra";

export const PRENDAS_MAQUETA: { valor: PrendaMaqueta; texto: string }[] = [
  { valor: "playera", texto: "Playera" },
  { valor: "polo", texto: "Polo" },
  { valor: "camisa", texto: "Camisa" },
  { valor: "sudadera", texto: "Sudadera" },
  { valor: "chamarra", texto: "Chamarra" },
  { valor: "chaleco", texto: "Chaleco" },
  { valor: "bata", texto: "Bata" },
  { valor: "gorra", texto: "Gorra" },
];

export const NOMBRE_VISTA: Record<VistaMaqueta, string> = {
  frente: "Frente",
  espalda: "Espalda",
  manga: "Manga",
  gorra: "Gorra",
};

export interface Zona {
  vista: VistaMaqueta;
  x: number;
  y: number;
  anchoCm: number;
}

export interface Silueta {
  piezas: { d: string; tono?: number }[];
  costuras: string[];
  pxPorCm: number;
}

type Manga = "corta" | "larga" | "ninguna";

const CONFIG: Record<Exclude<PrendaMaqueta, "gorra">, { manga: Manga; bajo: number }> = {
  playera: { manga: "corta", bajo: 520 },
  polo: { manga: "corta", bajo: 520 },
  camisa: { manga: "larga", bajo: 525 },
  sudadera: { manga: "larga", bajo: 515 },
  chamarra: { manga: "larga", bajo: 515 },
  chaleco: { manga: "ninguna", bajo: 515 },
  bata: { manga: "larga", bajo: 552 },
};

/** Prenda sugerida según el tipo de prenda del producto y su nombre. */
export function prendaDeProducto(tipoPrenda: string, nombre: string): PrendaMaqueta {
  const n = nombre.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  if (/gorr|cachucha|visera/.test(n)) return "gorra";
  if (/polo/.test(n)) return "polo";
  if (/sudadera|hoodie/.test(n)) return "sudadera";
  if (/chamarra|softshell|chaqueta/.test(n)) return "chamarra";
  if (/chaleco/.test(n)) return "chaleco";
  if (/bata/.test(n)) return "bata";
  if (/camisa|blusa/.test(n)) return "camisa";
  switch (tipoPrenda) {
    case "camisa":
    case "uniforme":
    case "overol":
      return "camisa";
    case "sudadera":
      return "sudadera";
    case "chamarra":
      return "chamarra";
    case "chaleco":
      return "chaleco";
    case "bata":
      return "bata";
    default:
      return "playera";
  }
}

export function vistasDe(prenda: PrendaMaqueta): VistaMaqueta[] {
  if (prenda === "gorra") return ["gorra"];
  return CONFIG[prenda].manga === "ninguna" ? ["frente", "espalda"] : ["frente", "espalda", "manga"];
}

/** Dónde va cada ubicación del logo (la vista y el ancho sugerido). */
export function zonaDe(ubicacion: UbicacionLogo | null | undefined, prenda: PrendaMaqueta): Zona {
  if (prenda === "gorra") return ubicacion === "gorra_lateral" ? { vista: "gorra", x: 330, y: 255, anchoCm: 6 } : { vista: "gorra", x: 250, y: 235, anchoCm: 10 };
  const conManga = CONFIG[prenda].manga !== "ninguna";
  switch (ubicacion) {
    case "pecho_izq": // izquierdo de quien la viste = derecha de quien la mira
      return { vista: "frente", x: 305, y: 178, anchoCm: 9 };
    case "pecho_der":
      return { vista: "frente", x: 195, y: 178, anchoCm: 9 };
    case "espalda":
      return { vista: "espalda", x: 250, y: 255, anchoCm: 28 };
    case "espalda_alta":
      return { vista: "espalda", x: 250, y: 130, anchoCm: 24 };
    case "cuello":
      return { vista: "espalda", x: 250, y: 92, anchoCm: 7 };
    case "manga_izq":
    case "manga_der":
      return conManga ? { vista: "manga", x: 250, y: 175, anchoCm: 8 } : { vista: "frente", x: 305, y: 178, anchoCm: 9 };
    case "frente":
      return { vista: "frente", x: 250, y: 245, anchoCm: 25 };
    default:
      return { vista: "frente", x: 250, y: 245, anchoCm: 12 };
  }
}

// ------------------------------------------------------------------ geometría del torso
type Punto = [number, number];
type Tramo = { p: Punto; c?: Punto };

const espejo = ([x, y]: Punto): Punto => [ANCHO_VISTA - x, y];
const pt = ([x, y]: Punto) => `${x} ${y}`;

/** Contorno del torso: mitad derecha y su espejo. */
function torso(manga: Manga, bajo: number, escote: string): string {
  const hombro: Punto = manga === "ninguna" ? [348, 80] : [362, 82];
  const derecha: Tramo[] = [{ p: hombro }];
  if (manga === "corta") derecha.push({ p: [446, 160] }, { p: [410, 198] }, { p: [370, 172] });
  else if (manga === "larga") derecha.push({ p: [420, 196] }, { p: [458, 468] }, { p: [414, 478] }, { p: [372, 192] });
  else derecha.push({ c: [352, 145], p: [372, 182] });
  derecha.push({ p: [376, bajo] });

  // Ida por la derecha (desde el cuello), vuelta por la izquierda en espejo.
  const inicio: Punto = [295, 62];
  let d = `M 205 62 ${escote} `;
  let previo = inicio;
  for (const t of derecha) {
    d += t.c ? `Q ${pt(t.c)} ${pt(t.p)} ` : `L ${pt(t.p)} `;
    previo = t.p;
  }
  const puntos: Punto[] = [inicio, ...derecha.map((t) => t.p)];
  d += `L ${pt(espejo(previo))} `;
  for (let k = derecha.length - 1; k >= 0; k--) {
    const destino = espejo(puntos[k]);
    const c = derecha[k].c;
    d += c ? `Q ${pt(espejo(c))} ${pt(destino)} ` : `L ${pt(destino)} `;
  }
  return d + "Z";
}

const circulo = (x: number, y: number, r: number) => `M ${x - r} ${y} a ${r} ${r} 0 1 0 ${2 * r} 0 a ${r} ${r} 0 1 0 ${-2 * r} 0`;

export function silueta(prenda: PrendaMaqueta, vista: VistaMaqueta): Silueta {
  if (prenda === "gorra") {
    return {
      piezas: [
        { d: "M 115 330 Q 112 125 250 110 Q 388 125 385 330 Z" },
        { d: "M 80 332 Q 250 296 420 332 Q 424 382 250 396 Q 76 382 80 332 Z", tono: -0.08 },
      ],
      costuras: [
        "M 250 112 L 250 326",
        "M 178 120 Q 150 220 160 328",
        "M 322 120 Q 350 220 340 328",
        circulo(250, 112, 7),
        "M 100 342 Q 250 314 400 342",
      ],
      pxPorCm: 12,
    };
  }
  const { manga, bajo } = CONFIG[prenda];

  if (vista === "manga") {
    const largo = manga === "larga" ? 500 : 330;
    return {
      piezas: [{ d: `M 160 90 Q 250 48 340 90 L ${manga === "larga" ? 330 : 362} ${largo} L ${manga === "larga" ? 170 : 138} ${largo} Z` }],
      costuras: [manga === "larga" ? `M 172 ${largo - 30} L 328 ${largo - 30}` : `M 140 ${largo - 16} L 360 ${largo - 16}`],
      pxPorCm: 8,
    };
  }

  const frente = vista === "frente";
  const escotes: Record<string, string> = {
    redondo: frente ? "Q 250 116 295 62" : "Q 250 78 295 62",
    v: frente ? "L 250 150 L 295 62" : "Q 250 78 295 62",
  };
  // Solo la playera lleva el escote redondo hondo; las de cuello, capucha o cierre van con
  // el escote plano para que la pieza del cuello lo tape sin dejar hueco.
  const escote = !frente ? escotes.redondo : prenda === "chaleco" ? escotes.v : prenda === "playera" ? escotes.redondo : "Q 250 80 295 62";
  const piezas: Silueta["piezas"] = [{ d: torso(manga, bajo, escote) }];
  const costuras: string[] = [`M 128 ${bajo - 14} L 372 ${bajo - 14}`];

  if (manga === "larga") costuras.push("M 451 446 L 412 455", "M 49 446 L 88 455");
  if (manga === "corta") costuras.push("M 436 168 L 402 203", "M 64 168 L 98 203");

  if (frente) {
    if (prenda === "playera") costuras.push("M 212 66 Q 250 106 288 66");
    if (prenda === "polo" || prenda === "camisa" || prenda === "bata") {
      piezas.push({ d: "M 205 62 L 226 112 L 250 96 L 274 112 L 295 62 Q 250 74 205 62 Z", tono: 0.06 });
      const fin = prenda === "polo" ? 175 : bajo;
      costuras.push(`M 244 98 L 244 ${fin}`, `M 256 98 L 256 ${fin}`);
      for (let y = 125; y < fin - 10; y += prenda === "polo" ? 25 : 52) costuras.push(circulo(250, y, 3.5));
    }
    if (prenda === "bata") costuras.push("M 150 330 L 215 330 L 215 400 L 150 400 Z", "M 285 330 L 350 330 L 350 400 L 285 400 Z");
    if (prenda === "chamarra") {
      piezas.push({ d: "M 205 62 L 210 34 Q 250 28 290 34 L 295 62 Q 250 74 205 62 Z", tono: -0.06 });
      costuras.push(`M 250 68 L 250 ${bajo}`, `M 246 68 L 246 ${bajo}`, "M 160 360 L 205 330", "M 340 360 L 295 330");
    }
    if (prenda === "sudadera") {
      piezas.push({ d: "M 198 64 Q 250 18 302 64 Q 250 98 198 64 Z", tono: -0.1 });
      costuras.push("M 175 382 L 325 382 L 348 478 L 152 478 Z", "M 238 96 L 235 165", "M 262 96 L 265 165");
    }
    if (prenda === "chaleco") costuras.push(`M 250 150 L 250 ${bajo}`, "M 160 380 L 210 380", "M 290 380 L 340 380");
  } else {
    if (prenda === "sudadera") piezas.push({ d: "M 196 64 Q 186 160 250 182 Q 314 160 304 64 Q 250 80 196 64 Z", tono: -0.1 });
    if (prenda === "camisa" || prenda === "bata") costuras.push("M 142 122 L 358 122");
    if (prenda === "polo") piezas.push({ d: "M 205 62 L 208 48 Q 250 44 292 48 L 295 62 Q 250 76 205 62 Z", tono: 0.06 });
  }
  return { piezas, costuras, pxPorCm: 4.5 };
}

// ------------------------------------------------------------------ colores
const COLORES: [string, string][] = [
  ["azul marino", "#1e2a4a"],
  ["marino", "#1e2a4a"],
  ["azul rey", "#1d4ed8"],
  ["azul cielo", "#7dd3fc"],
  ["azul claro", "#93c5fd"],
  ["gris jaspe", "#b8bcc2"],
  ["jaspe", "#b8bcc2"],
  ["gris oxford", "#4b5563"],
  ["oxford", "#4b5563"],
  ["verde botella", "#1b4332"],
  ["verde militar", "#4d5d36"],
  ["verde limon", "#84cc16"],
  ["blanco", "#f8f8f6"],
  ["negro", "#1f1f1f"],
  ["gris", "#9ca3af"],
  ["azul", "#2563eb"],
  ["rojo", "#c62828"],
  ["vino", "#6b1d2a"],
  ["guinda", "#6b1d2a"],
  ["verde", "#2e7d32"],
  ["amarillo", "#facc15"],
  ["naranja", "#f97316"],
  ["rosa", "#f9a8d4"],
  ["morado", "#6d28d9"],
  ["lila", "#c4b5fd"],
  ["beige", "#d6c7a1"],
  ["caqui", "#c3b091"],
  ["kaki", "#c3b091"],
  ["arena", "#d6c7a1"],
  ["cafe", "#6b4423"],
  ["turquesa", "#14b8a6"],
  ["mostaza", "#d4a017"],
];

/** Color aproximado a partir del nombre ("Azul marino" → #1e2a4a). Blanco si no se reconoce. */
export function colorDeNombre(nombre: string | null | undefined): string {
  const n = (nombre ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  return COLORES.find(([k]) => n.includes(k))?.[1] ?? "#f8f8f6";
}

/** Aclara (+) u oscurece (−) un color hexadecimal. */
export function tono(hex: string, delta: number): string {
  const n = parseInt(hex.replace("#", ""), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) =>
    Math.round(Math.min(255, Math.max(0, delta >= 0 ? v + (255 - v) * delta : v * (1 + delta))))
  );
  return `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

export const esOscuro = (hex: string) => {
  const n = parseInt(hex.replace("#", ""), 16);
  return 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) < 120;
};
