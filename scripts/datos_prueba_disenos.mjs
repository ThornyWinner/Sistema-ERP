/**
 * datos_prueba_disenos.mjs — Datos de prueba para el área de Diseño (con archivos reales).
 *
 * Crea, con archivos subidos a Storage:
 *  - Catálogo de hilos (Madeira / Isacord), 2 ligados a hilos del inventario y 2
 *    materiales de prueba: uno agotado y otro con existencia baja.
 *  - Logos en la biblioteca de 3 clientes: vista PNG, editable SVG y ponchado DST;
 *    uno con cargo de vectorizado pendiente, otro bonificado y uno archivado.
 *  - Kit de marca (colores, tipografías, reglas y manual PDF) de 2 clientes.
 *  - 5 órdenes de prueba con distinta fecha de entrega (semáforo):
 *      A. 60 polos · Diseño en proceso, v1 rechazada y v2 aprobada, revisión técnica
 *         completa, ficha técnica, logo con cargo pendiente y muestra de bordado por aprobar.
 *      B. 25 camisas · esperando archivos del cliente (logo en baja y colores), 2 referencias.
 *      C. 40 gorras · boceto enviado hace 3 días sin respuesta (aviso de 48 h).
 *      D. 15 chamarras · entrega vencida, solicitud completa, sin boceto.
 *      E. 80 mandiles · solo Bordado: falta la muestra física y lleva un hilo agotado.
 *  Asigna diseñador a A, C y D (B queda sin asignar).
 *
 * Todo lleva la marca [PRUEBA DISEÑO] / [Prueba] / prueba- y se borra con --borrar
 * (también se borra solo al volver a correrlo, para no duplicar).
 *
 * Uso (PowerShell), desde la raíz del proyecto:
 *   $env:SUPABASE_SERVICE_ROLE_KEY = "<service_role key de Supabase → Settings → API>"
 *   node scripts/datos_prueba_disenos.mjs            # crea (borra antes los de prueba)
 *   node scripts/datos_prueba_disenos.mjs --borrar   # solo borra
 * La URL se toma de VITE_SUPABASE_URL en .env. La llave service_role NO se guarda en
 * ningún archivo: solo vive en la variable de la terminal.
 */
import { readFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

// ------------------------------------------------------------------ conexión
const env = Object.fromEntries(
  readFileSync(new URL("../.env", import.meta.url), "utf8")
    .split(/\r?\n/)
    .filter((l) => /^\s*[A-Z_]+\s*=/.test(l))
    .map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")];
    })
);
const URL_SUPABASE = process.env.SUPABASE_URL || env.VITE_SUPABASE_URL;
const LLAVE = process.env.SUPABASE_SERVICE_ROLE_KEY;
let sb;

const MARCA = "[PRUEBA DISEÑO]";
const PREFIJO_LOGO = "[Prueba] ";
const MATERIAL_PRUEBA = "[PRUEBA]";
const HILOS = [
  // marca, código, nombre, hex, material (clave)
  ["Madeira", "1800", "Negro", "#111111", "negro"],
  ["Madeira", "1801", "Blanco", "#f7f7f2", "blanco"],
  ["Madeira", "1147", "Rojo", "#c8102e", "rojo"],
  ["Madeira", "1076", "Azul rey", "#1f3f9a", "azul"],
  ["Madeira", "1169", "Verde bandera", "#00843d", null],
  ["Madeira", "1024", "Amarillo oro", "#f2a900", null],
  ["Madeira", "1011", "Gris plata", "#a7a8aa", null],
  ["Isacord", "0015", "Blanco óptico", "#ffffff", null],
  ["Isacord", "3554", "Azul marino", "#1b2a4a", null],
  ["Isacord", "1902", "Vino", "#6d1a36", null],
];

const ok = (r, que) => {
  if (r.error) throw new Error(`${que}: ${r.error.message}${r.error.details ? " — " + r.error.details : ""}`);
  return r.data;
};
const dias = (n) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d;
};
const fecha = (n) => dias(n).toISOString().slice(0, 10);
const hace = (horas) => new Date(Date.now() - horas * 3600_000).toISOString();

// ------------------------------------------------------------------ archivos: PNG
const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

// Fuente de 5×7 para rotular las imágenes.
const FUENTE = {
  A: "01110100011000111111100011000110001", B: "11110100011000111110100011000111110", C: "01110100011000010000100001000101110",
  D: "11110100011000110001100011000111110", E: "11111100001000011110100001000011111", F: "11111100001000011110100001000010000",
  G: "01110100011000010111100011000101111", H: "10001100011000111111100011000110001", I: "01110001000010000100001000010001110",
  J: "00111000100001000010000101001001100", K: "10001100101010011000101001001010001", L: "10000100001000010000100001000011111",
  M: "10001110111010110101100011000110001", N: "10001110011010110011100011000110001", O: "01110100011000110001100011000101110",
  P: "11110100011000111110100001000010000", Q: "01110100011000110001101011001001101", R: "11110100011000111110101001001010001",
  S: "01111100001000001110000010000111110", T: "11111001000010000100001000010000100", U: "10001100011000110001100011000101110",
  V: "10001100011000110001100010101000100", W: "10001100011000110101101011010101010", X: "10001100010101000100010101000110001",
  Y: "10001100010101000100001000010000100", Z: "11111000010001000100010001000011111", 0: "01110100011001110101110011000101110",
  1: "00100011000010000100001000010001110", 2: "01110100010000100010001000100011111", 3: "11111000100010000010000011000101110",
  4: "00010001100101010010111110001000010", 5: "11111100001111000001000011000101110", 6: "00110010001000011110100011000101110",
  7: "11111000010001000100010000100001000", 8: "01110100011000101110100011000101110", 9: "01110100011000101111000010001001100",
  " ": "00000000000000000000000000000000000", "-": "00000000000000011111000000000000000", ".": "00000000000000000000000000110001100",
};

function lienzo(w, h, fondo = "#ffffff") {
  const px = new Uint8Array(w * h * 4);
  const [r, g, b] = hex(fondo);
  for (let i = 0; i < w * h; i++) px.set([r, g, b, 255], i * 4);
  const punto = (x, y, c) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    px.set([...c, 255], (y * w + x) * 4);
  };
  return {
    w,
    h,
    rect(x, y, rw, rh, color) {
      const c = hex(color);
      for (let j = y; j < y + rh; j++) for (let i = x; i < x + rw; i++) punto(i, j, c);
    },
    circulo(cx, cy, radio, color, grosor = 0) {
      const c = hex(color);
      for (let j = cy - radio; j <= cy + radio; j++)
        for (let i = cx - radio; i <= cx + radio; i++) {
          const d = Math.hypot(i - cx, j - cy);
          if (d <= radio && (!grosor || d >= radio - grosor)) punto(i, j, c);
        }
    },
    texto(t, x, y, escala, color) {
      const c = hex(color);
      [...t.toUpperCase()].forEach((ch, k) => {
        const g = FUENTE[ch] ?? FUENTE[" "];
        for (let fila = 0; fila < 7; fila++)
          for (let col = 0; col < 5; col++)
            if (g[fila * 5 + col] === "1")
              for (let a = 0; a < escala; a++) for (let b2 = 0; b2 < escala; b2++) punto(x + (k * 6 + col) * escala + a, y + fila * escala + b2, c);
      });
    },
    centrado(t, y, escala, color) {
      this.texto(t, Math.round((w - t.length * 6 * escala) / 2), y, escala, color);
    },
    png() {
      const crudo = Buffer.alloc((w * 4 + 1) * h);
      for (let y = 0; y < h; y++) {
        crudo[y * (w * 4 + 1)] = 0;
        Buffer.from(px.buffer, y * w * 4, w * 4).copy(crudo, y * (w * 4 + 1) + 1);
      }
      const bloque = (tipo, datos) => {
        const len = Buffer.alloc(4);
        len.writeUInt32BE(datos.length);
        const td = Buffer.concat([Buffer.from(tipo), datos]);
        const crc = Buffer.alloc(4);
        crc.writeUInt32BE(crc32(td));
        return Buffer.concat([len, td, crc]);
      };
      const ihdr = Buffer.alloc(13);
      ihdr.writeUInt32BE(w, 0);
      ihdr.writeUInt32BE(h, 4);
      ihdr.set([8, 6, 0, 0, 0], 8);
      return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        bloque("IHDR", ihdr),
        bloque("IDAT", deflateSync(crudo)),
        bloque("IEND", Buffer.alloc(0)),
      ]);
    },
  };
}

/** Logotipo de prueba: escudo de colores con las iniciales y un rótulo. */
function pngLogo(iniciales, rotulo, c1, c2) {
  const L = lienzo(480, 480);
  L.circulo(240, 210, 170, c1);
  L.circulo(240, 210, 150, c2, 14);
  L.centrado(iniciales, 160, 14, "#ffffff");
  L.centrado(rotulo, 410, 5, c1);
  return L.png();
}

/** Boceto: la prenda (rectángulo) con el logo en su lugar y la versión. */
function pngBoceto(prenda, version, c1, c2, nota) {
  const L = lienzo(800, 600, "#f4f4f5");
  L.rect(220, 90, 360, 440, "#dfe3e8");
  L.rect(140, 90, 80, 200, "#dfe3e8");
  L.rect(580, 90, 80, 200, "#dfe3e8");
  L.rect(340, 90, 120, 30, "#c9ced6");
  L.circulo(470, 200, 45, c1);
  L.circulo(470, 200, 38, c2, 6);
  L.texto(`BOCETO V${version}`, 20, 20, 5, "#333333");
  L.centrado(prenda, 545, 5, "#333333");
  if (nota) L.centrado(nota, 575, 3, "#b42318");
  return L.png();
}

/** Foto "del cliente" en baja resolución (pixelada) o de muestra cosida. */
function pngFoto(texto, color, pequena = false) {
  const L = lienzo(pequena ? 160 : 640, pequena ? 120 : 480, "#e8e2d8");
  if (pequena) {
    L.circulo(80, 55, 38, color);
    L.centrado(texto, 100, 2, "#444444");
  } else {
    L.rect(80, 60, 480, 360, "#3b4a5a");
    L.circulo(320, 220, 90, color);
    L.circulo(320, 220, 78, "#f2f2f2", 6);
    L.centrado(texto, 440, 4, "#333333");
  }
  return L.png();
}

// ------------------------------------------------------------------ archivos: SVG, PDF, DST
const svgLogo = (nombre, c1, c2) =>
  Buffer.from(
    `<?xml version="1.0" encoding="UTF-8"?>
<!-- Archivo editable de prueba (${nombre}). Textos convertidos a curvas. -->
<svg xmlns="http://www.w3.org/2000/svg" width="90mm" height="45mm" viewBox="0 0 900 450">
  <rect width="900" height="450" fill="none"/>
  <circle cx="225" cy="225" r="200" fill="${c1}"/>
  <circle cx="225" cy="225" r="170" fill="none" stroke="${c2}" stroke-width="24"/>
  <path d="M470 150h360v40H470zM470 230h300v30H470zM470 290h220v24H470z" fill="${c1}"/>
</svg>`
  );

function pdfTexto(titulo, lineas) {
  const esc = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[()\\]/g, "\\$&");
  const contenido = [
    "BT /F1 22 Tf 60 770 Td (" + esc(titulo) + ") Tj ET",
    ...lineas.map((l, i) => `BT /F1 12 Tf 60 ${730 - i * 20} Td (${esc(l)}) Tj ET`),
  ].join("\n");
  const objetos = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${Buffer.byteLength(contenido)} >>\nstream\n${contenido}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [];
  objetos.forEach((o, i) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((o) => String(o).padStart(10, "0") + " 00000 n \n").join("");
  pdf += `trailer\n<< /Size ${objetos.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}

/** Ponchado Tajima .dst de prueba: encabezado de 512 bytes y unas puntadas. */
function dst(nombre, puntadas) {
  const enc = `LA:${nombre.slice(0, 16).padEnd(16)}\rST:${String(puntadas).padStart(7)}\rCO:  3\r+X:  450\r-X:  450\r+Y:  225\r-Y:  225\rAX:+    0\rAY:+    0\rMX:+    0\rMY:+    0\rPD:******\r\x1a`;
  const cab = Buffer.alloc(512, 0x20);
  cab.write(enc, 0, "latin1");
  const cuerpo = [];
  for (let i = 0; i < 60; i++) cuerpo.push(0x01, 0x01, 0x03);
  cuerpo.push(0x00, 0x00, 0xf3);
  return Buffer.concat([cab, Buffer.from(cuerpo)]);
}

async function subir(bucket, ruta, datos, tipo) {
  ok(await sb.storage.from(bucket).upload(ruta, datos, { contentType: tipo, upsert: true }), `subir ${bucket}/${ruta}`);
  return ruta;
}

// ------------------------------------------------------------------ borrar
async function listarRecursivo(bucket, carpeta) {
  const { data, error } = await sb.storage.from(bucket).list(carpeta, { limit: 1000 });
  if (error || !data) return [];
  const rutas = [];
  for (const f of data) {
    const r = `${carpeta}/${f.name}`;
    if (f.id === null || f.metadata === null) rutas.push(...(await listarRecursivo(bucket, r)));
    else rutas.push(r);
  }
  return rutas;
}

async function quitarArchivos(bucket, rutas) {
  for (let i = 0; i < rutas.length; i += 100) await sb.storage.from(bucket).remove(rutas.slice(i, i + 100));
}

async function borrar() {
  const ordenes = ok(await sb.from("ordenes").select("id,folio").like("notas", `${MARCA}%`), "buscar órdenes de prueba");
  for (const o of ordenes) await quitarArchivos("disenos", await listarRecursivo("disenos", o.id));
  if (ordenes.length) ok(await sb.from("ordenes").delete().in("id", ordenes.map((o) => o.id)), "borrar órdenes");

  const logos = ok(await sb.from("logos_cliente").select("id,cliente_id").like("nombre", `${PREFIJO_LOGO}%`), "buscar logos");
  for (const l of logos) await quitarArchivos("logos_clientes", await listarRecursivo("logos_clientes", `${l.cliente_id}/${l.id}`));
  if (logos.length) ok(await sb.from("logos_cliente").delete().in("id", logos.map((l) => l.id)), "borrar logos");

  const archivos = ok(await sb.from("archivos_marca").select("id,archivo_path").like("nombre", "prueba-%"), "buscar archivos de marca");
  await quitarArchivos("logos_clientes", archivos.map((a) => a.archivo_path));
  if (archivos.length) ok(await sb.from("archivos_marca").delete().in("id", archivos.map((a) => a.id)), "borrar archivos de marca");
  ok(await sb.from("kits_marca").delete().like("notas", `${MARCA}%`), "borrar kits");

  for (const [marca, codigo] of HILOS) ok(await sb.from("hilos_catalogo").delete().eq("marca", marca).eq("codigo", codigo), "borrar hilos");
  ok(await sb.from("materiales").delete().like("nombre", `%${MATERIAL_PRUEBA}%`), "borrar materiales de prueba");

  console.log(`Borrado: ${ordenes.length} orden(es), ${logos.length} logo(s), ${archivos.length} archivo(s) de marca, hilos y materiales de prueba.`);
}

// ------------------------------------------------------------------ crear
async function crear() {
  // Catálogos y usuarios
  const ids = async (tabla, nombre) => ok(await sb.from(tabla).select("id").eq("nombre", nombre).maybeSingle(), tabla)?.id;
  const estadoPendiente = await ids("estados_orden", "Pendiente");
  const tipoFab = await ids("tipos_venta", "Fabricacion");
  const metodo = await ids("metodos_pago", "Transferencia");
  const pagoPend = await ids("estados_pago", "Pendiente");
  const talleres = Object.fromEntries(ok(await sb.from("talleres").select("id,nombre"), "talleres").map((t) => [t.nombre, t.id]));
  const usuarios = ok(await sb.from("usuarios").select("id,nombre,estado,roles(nombre)").eq("estado", "activo"), "usuarios");
  const vendedor = usuarios.find((u) => u.roles?.nombre === "vendedor");
  const disenador = usuarios.find((u) => u.roles?.nombre === "disenador");
  const bordador = usuarios.find((u) => u.roles?.nombre === "bordador");
  if (!vendedor) throw new Error("No hay un vendedor activo.");
  const clientes = ok(await sb.from("clientes").select("id,razon_social,nombre_comercial").order("razon_social").limit(3), "clientes");
  if (clientes.length < 3) throw new Error("Se necesitan al menos 3 clientes en el catálogo.");
  const nombreCli = (c) => c.nombre_comercial || c.razon_social;

  // Hilos e inventario
  const mats = ok(await sb.from("materiales").select("id,nombre").eq("tipo", "hilo"), "materiales");
  const matNegro = mats.find((m) => /negro/i.test(m.nombre));
  const matBlanco = mats.find((m) => /blanco/i.test(m.nombre));
  const [matRojo, matAzul] = ok(
    await sb
      .from("materiales")
      .insert([
        { nombre: `Hilo Madeira 1147 Rojo ${MATERIAL_PRUEBA}`, tipo: "hilo", unidad: "cono", stock_actual: 0, stock_minimo: 4, precio_unitario: 95 },
        { nombre: `Hilo Madeira 1076 Azul rey ${MATERIAL_PRUEBA}`, tipo: "hilo", unidad: "cono", stock_actual: 2, stock_minimo: 4, precio_unitario: 95 },
      ])
      .select("id"),
    "materiales de prueba"
  );
  const materialDe = { negro: matNegro?.id, blanco: matBlanco?.id, rojo: matRojo.id, azul: matAzul.id };
  ok(
    await sb.from("hilos_catalogo").insert(
      HILOS.map(([marca, codigo, nombre, hx, mat]) => ({ marca, codigo, nombre, hex: hx, material_id: mat ? materialDe[mat] ?? null : null }))
    ),
    "hilos"
  );
  const H = (codigo) => {
    const h = HILOS.find((x) => x[1] === codigo);
    return `${h[0]} ${h[1]} ${h[2]}`;
  };

  // Logos de la biblioteca (con archivos)
  const ts = Date.now();
  async function logo(cliente, datos, colores, archivos) {
    const id = randomUUID();
    const base = `${cliente.id}/${id}`;
    const fila = { id, cliente_id: cliente.id, ...datos, nombre: PREFIJO_LOGO + datos.nombre };
    const ini = nombreCli(cliente).replace(/[^A-Za-z ]/g, "").split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join("") || "LG";
    fila.archivo_vista = await subir("logos_clientes", `${base}/vista-${ts}.png`, pngLogo(ini, datos.nombre.slice(0, 18), colores[0], colores[1]), "image/png");
    if (archivos.fuente) {
      fila.archivo_fuente = await subir("logos_clientes", `${base}/fuente-${ts}.svg`, svgLogo(datos.nombre, colores[0], colores[1]), "image/svg+xml");
      fila.archivo_fuente_nombre = `${datos.nombre.replace(/\s+/g, "_")}.svg`;
    }
    if (archivos.ponchado) {
      fila.archivo_ponchado = await subir("logos_clientes", `${base}/ponchado-${ts}.dst`, dst(datos.nombre, datos.puntadas ?? 6000), "application/octet-stream");
      fila.archivo_ponchado_nombre = `${datos.nombre.replace(/\s+/g, "_")}.dst`;
    }
    ok(await sb.from("logos_cliente").insert(fila), `logo ${datos.nombre}`);
    return id;
  }
  const [c1, c2, c3] = clientes;
  const logoPecho = await logo(
    c1,
    {
      nombre: "Logo pecho bordado", tecnica: "bordado", ubicacion: "pecho_izq", ancho_cm: 9, alto_cm: 4.5,
      posicion: "A 8 cm bajo el hombro y 6 cm de la tapeta", hilos: [H("1800"), H("1147")], colores: ["Pantone 186 C"],
      puntadas: 8500, programa: "corel", notas: "Respaldo tear-away; en prendas oscuras cambiar el negro por gris 1011.",
      cargo_desarrollo: 350, concepto_desarrollo: "vectorizado",
    },
    ["#c8102e", "#111111"],
    { fuente: true, ponchado: true }
  );
  await logo(
    c1,
    { nombre: "Logo anterior 2024", tecnica: "bordado", ubicacion: "pecho_izq", ancho_cm: 8, alto_cm: 4, hilos: [H("1800")], activo: false, programa: "corel" },
    ["#555555", "#999999"],
    { ponchado: true }
  );
  const logoEspalda = await logo(
    c2,
    {
      nombre: "Logo espalda sublimado", tecnica: "sublimacion", ubicacion: "espalda", ancho_cm: 28, alto_cm: 20,
      posicion: "Centrado, a 10 cm del cuello", colores: ["Pantone 286 C", "Pantone 123 C", "Blanco"], programa: "illustrator",
      notas: "Exportar en espejo a 150 dpi, perfil del papel 100 g.",
    },
    ["#0033a0", "#ffc72c"],
    { fuente: true }
  );
  const logoGorra = await logo(
    c3,
    {
      nombre: "Logo gorra frente", tecnica: "bordado", ubicacion: "gorra_frente", ancho_cm: 10, alto_cm: 5,
      hilos: [H("1801"), H("1076")], puntadas: 6200, programa: "illustrator",
      cargo_desarrollo: 450, concepto_desarrollo: "ponchado", cargo_exento: true, cargo_nota: "Cliente frecuente (prueba)",
    },
    ["#1f3f9a", "#f7f7f2"],
    { fuente: true, ponchado: true }
  );

  // Kit de marca
  for (const [cli, colores, tipos, reglas] of [
    [c1, [{ nombre: "Rojo corporativo", pantone: "186 C", hex: "#c8102e" }, { nombre: "Negro", pantone: "Black 6 C", hex: "#111111" }], ["Montserrat Bold (títulos)", "Open Sans (textos)"], "Área de respeto de 1 cm. Nunca sobre fondo rojo; en prendas oscuras usar la versión en blanco."],
    [c2, [{ nombre: "Azul", pantone: "286 C", hex: "#0033a0" }, { nombre: "Amarillo", pantone: "123 C", hex: "#ffc72c" }], ["Poppins SemiBold"], "El logo no se deforma ni se gira. Tamaño mínimo 3 cm de ancho."],
  ]) {
    ok(await sb.from("kits_marca").upsert({ cliente_id: cli.id, colores, tipografias: tipos, notas: `${MARCA} ${reglas}` }), "kit de marca");
    const ruta = await subir(
      "logos_clientes",
      `${cli.id}/marca/manual-${ts}.pdf`,
      pdfTexto(`Manual de marca - ${nombreCli(cli)}`, [
        "Documento de prueba generado para el ERP.",
        ...colores.map((c) => `Color: ${c.nombre} - Pantone ${c.pantone} - ${c.hex}`),
        ...tipos.map((t) => `Tipografia: ${t}`),
        reglas,
      ]),
      "application/pdf"
    );
    ok(
      await sb.from("archivos_marca").insert({ cliente_id: cli.id, tipo: "manual", archivo_path: ruta, nombre: "prueba-manual-de-marca.pdf", tamano: 2000 }),
      "archivo de marca"
    );
  }

  // Órdenes de prueba
  async function orden({ cliente, entrega, descripcion, prenda, color, cantidad, precio, flujo, estados, asignar, bordado }) {
    const o = ok(
      await sb
        .from("ordenes")
        .insert({
          cliente_id: cliente.id, vendedor_id: vendedor.id, fecha_entrega: fecha(entrega), estado_id: estadoPendiente,
          tipo_venta_id: tipoFab, metodo_pago_id: metodo, estado_pago_id: pagoPend, anticipo: 0, descuento: 0,
          notas: `${MARCA} Orden de prueba para Diseño.`,
        })
        .select("id,folio")
        .single(),
      "orden"
    );
    const d = ok(
      await sb
        .from("orden_detalles")
        .insert({ orden_id: o.id, cantidad, precio_unitario: precio, tipo_produccion: "fabricacion", descripcion, tipo_prenda: prenda, color })
        .select("id")
        .single(),
      "partida"
    );
    ok(
      await sb.from("produccion_taller").insert(
        flujo.map((t) => ({
          orden_detalle_id: d.id, taller_id: talleres[t], estado: estados?.[t] ?? "pending",
          fecha_inicio: estados?.[t] === "in-progress" ? hace(30) : null,
          usuario_id: t === "diseno" && asignar ? disenador?.id ?? null : null,
        }))
      ),
      "talleres"
    );
    if (bordado) {
      const p = ok(
        await sb.from("personalizaciones").insert({ orden_detalle_id: d.id, lugar_bordado: bordado.lugar, notas: bordado.notas ?? null }).select("id").single(),
        "personalización"
      );
      ok(await sb.from("personalizacion_hilos").insert(bordado.hilos.map((h) => ({ personalizacion_id: p.id, color_hilo: h }))), "hilos de la orden");
    }
    return { ...o, detalle: d.id };
  }
  async function propuesta(o, version, datos, png) {
    const ruta = await subir("disenos", `${o.id}/${o.detalle}/${ts}-v${version}.png`, png, "image/png");
    return ok(
      await sb
        .from("propuestas_diseno")
        .insert({ orden_id: o.id, orden_detalle_id: o.detalle, version, archivo_path: ruta, subida_por: disenador?.id ?? null, ...datos })
        .select("id")
        .single(),
      "propuesta"
    ).id;
  }
  const ligar = async (o, logoId) =>
    ok(await sb.from("orden_detalle_logos").insert({ orden_detalle_id: o.detalle, logo_id: logoId, orden_id: o.id }), "ligar logo");
  const solicitud = async (o, datos) =>
    ok(await sb.from("solicitudes_diseno").insert({ orden_detalle_id: o.detalle, orden_id: o.id, ...datos }), "solicitud");
  async function referencia(o, nombre, png) {
    const ruta = await subir("disenos", `${o.id}/${o.detalle}/ref-${ts}-${nombre}`, png, "image/png");
    ok(await sb.from("referencias_diseno").insert({ orden_detalle_id: o.detalle, orden_id: o.id, archivo_path: ruta, nombre: `prueba-${nombre}`, tamano: png.length }), "referencia");
  }

  // A. Polos: diseño aprobado y revisado, muestra de bordado por aprobar.
  const A = await orden({
    cliente: c1, entrega: 2, descripcion: "Playera polo piqué", prenda: "playera", color: "Blanco", cantidad: 60, precio: 185,
    flujo: ["diseno", "bordado", "costura"], estados: { diseno: "in-progress" }, asignar: true,
    bordado: { lugar: "bolsillo", hilos: [H("1800"), H("1147")], notas: "Logo pecho izquierdo" },
  });
  await solicitud(A, { descripcion: "Logo al pecho izquierdo, igual que su uniforme anterior.", calidad_logo: "baja", colores: "Rojo y negro corporativos", faltantes: [] });
  await referencia(A, "foto-uniforme.png", pngFoto("FOTO CLIENTE", "#c8102e", true));
  await propuesta(A, 1, { notas: "Primera propuesta", estado: "rechazada", enviada_at: hace(80), primer_envio_at: hace(80), veces_enviada: 1, canal_envio: "mensaje", respuesta_fecha: hace(70), respuesta_quien: "Ana López", respuesta_canal: "whatsapp", respuesta_comentarios: "El rojo más oscuro y el logo un poco más chico.", respuesta_registrada_at: hace(70) }, pngBoceto("PLAYERA POLO", 1, "#e03a3e", "#111111"));
  const v2 = await propuesta(A, 2, { notas: "Rojo 186 C y 9 cm de ancho", estado: "aprobada", enviada_at: hace(30), primer_envio_at: hace(30), veces_enviada: 1, canal_envio: "mensaje", respuesta_fecha: hace(20), respuesta_quien: "Ana López", respuesta_canal: "enlace", respuesta_registrada_at: hace(20) }, pngBoceto("PLAYERA POLO", 2, "#c8102e", "#111111"));
  ok(await sb.from("revisiones_diseno").insert({ orden_detalle_id: A.detalle, orden_id: A.id, propuesta_id: v2, marcados: ["curvas", "escala", "ortografia", "colores", "editable", "ponchado", "letra", "puntadas"], notas: "Ponchado probado en retazo.", completa: true, revisado_por: disenador?.id ?? null }), "revisión");
  ok(await sb.from("fichas_tecnicas").insert({ orden_detalle_id: A.detalle, orden_id: A.id, tela: "Piqué 100% algodón 220 g, blanco", notas_bordado: "Aro de 12 cm, respaldo tear-away, orden: negro y después rojo.", notas_generales: "Revisar que el logo quede derecho respecto a la tapeta." }), "ficha técnica");
  await ligar(A, logoPecho);
  const fotoA = await subir("disenos", `${A.id}/${A.detalle}/muestra-${ts}.png`, pngFoto("MUESTRA BORDADA", "#c8102e"), "image/png");
  ok(await sb.from("muestras_bordado").insert({ orden_detalle_id: A.detalle, orden_id: A.id, foto_path: fotoA, notas: `${MARCA} Muestra bordada en retazo de la misma tela.`, subida_por: bordador?.id ?? null, subida_at: hace(5) }), "muestra");

  // B. Camisas: esperando archivos del cliente.
  const B = await orden({ cliente: c2, entrega: 6, descripcion: "Camisa ejecutiva manga larga", prenda: "camisa", color: "Azul cielo", cantidad: 25, precio: 320, flujo: ["diseno", "sublimacion", "corte", "costura"] });
  await solicitud(B, { descripcion: "Logo sublimado en la espalda y nombre del colaborador en el pecho.", calidad_logo: "baja", colores: "Azul y amarillo de su marca", faltantes: ["logo", "colores"], esperando_desde: hace(26) });
  await referencia(B, "logo-whatsapp.png", pngFoto("LOGO WA", "#0033a0", true));
  await referencia(B, "captura-pagina-web.png", pngFoto("CAPTURA WEB", "#ffc72c", true));
  await ligar(B, logoEspalda);

  // C. Gorras: boceto enviado hace 3 días sin respuesta.
  const C = await orden({ cliente: c3, entrega: 12, descripcion: "Gorra de gabardina", prenda: "gorra", color: "Azul marino", cantidad: 40, precio: 140, flujo: ["diseno", "bordado"], estados: { diseno: "in-progress" }, asignar: true, bordado: { lugar: "frente", hilos: [H("1801"), H("1076")] } });
  await solicitud(C, { descripcion: "Repite el logo de la gorra del año pasado.", calidad_logo: "biblioteca", faltantes: [] });
  await propuesta(C, 1, { notas: "Mismo logo de la biblioteca", estado: "enviada", enviada_at: hace(72), primer_envio_at: hace(72), veces_enviada: 1, canal_envio: "mensaje" }, pngBoceto("GORRA FRENTE", 1, "#1f3f9a", "#f7f7f2"));
  await ligar(C, logoGorra);

  // D. Chamarras: entrega vencida, solicitud completa y sin boceto.
  const D = await orden({ cliente: c1, entrega: -1, descripcion: "Chamarra rompevientos", prenda: "chamarra", color: "Negro", cantidad: 15, precio: 560, flujo: ["diseno", "bordado", "costura"], asignar: true, bordado: { lugar: "espalda", hilos: [H("1801")] } });
  await solicitud(D, { descripcion: "Logo grande en la espalda, en blanco.", calidad_logo: "vector", colores: "Blanco", faltantes: [] });
  await referencia(D, "logo-vector.png", pngFoto("VECTOR", "#111111", true));

  // E. Mandiles: solo Bordado, falta la muestra física y lleva un hilo agotado.
  const E = await orden({ cliente: c2, entrega: 20, descripcion: "Mandil de gabardina", prenda: "mandil", color: "Negro", cantidad: 80, precio: 150, flujo: ["bordado"], bordado: { lugar: "frente", hilos: [H("1147"), H("1801")], notas: "Nombre del restaurante al frente" } });

  console.log("Datos de prueba creados:");
  for (const [k, o, txt] of [
    ["A", A, "60 polos · aprobado y revisado · muestra por aprobar · cargo pendiente"],
    ["B", B, "25 camisas · esperando archivos del cliente"],
    ["C", C, "40 gorras · boceto sin respuesta hace 72 h"],
    ["D", D, "15 chamarras · entrega vencida, sin boceto"],
    ["E", E, "80 mandiles · solo Bordado, falta muestra, hilo agotado"],
  ])
    console.log(`  ${k}. ${o.folio} — ${txt}`);
  console.log(`  Logos: 4 en ${clientes.map(nombreCli).join(", ")} · Kits de marca: 2 · Hilos: ${HILOS.length}`);
  if (!disenador) console.log("  (No hay diseñador activo: las órdenes quedan sin asignar.)");
}

// ------------------------------------------------------------------ main
// --muestras <carpeta>: solo escribe ejemplos de los archivos (sin tocar la base de datos).
const iMuestras = process.argv.indexOf("--muestras");
if (iMuestras > 0) {
  const { mkdirSync, writeFileSync } = await import("node:fs");
  const dir = process.argv[iMuestras + 1] || "muestras_disenos";
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/logo.png`, pngLogo("PL", "LOGO PECHO", "#c8102e", "#111111"));
  writeFileSync(`${dir}/boceto.png`, pngBoceto("PLAYERA POLO", 2, "#c8102e", "#111111"));
  writeFileSync(`${dir}/foto-cliente.png`, pngFoto("FOTO CLIENTE", "#0033a0", true));
  writeFileSync(`${dir}/muestra.png`, pngFoto("MUESTRA BORDADA", "#c8102e"));
  writeFileSync(`${dir}/logo.svg`, svgLogo("Logo", "#c8102e", "#111111"));
  writeFileSync(`${dir}/manual.pdf`, pdfTexto("Manual de marca - Prueba", ["Color: Rojo - Pantone 186 C", "Tipografia: Montserrat"]));
  writeFileSync(`${dir}/ponchado.dst`, dst("Logo", 8500));
  console.log(`Archivos de ejemplo en ${dir}`);
  process.exit(0);
}

if (!URL_SUPABASE || !LLAVE) {
  console.error("Falta VITE_SUPABASE_URL en .env o la variable SUPABASE_SERVICE_ROLE_KEY.");
  process.exit(1);
}
sb = createClient(URL_SUPABASE, LLAVE, { auth: { persistSession: false, autoRefreshToken: false } });

try {
  await borrar();
  if (!process.argv.includes("--borrar")) await crear();
} catch (err) {
  console.error("Error:", err.message);
  process.exit(1);
}
