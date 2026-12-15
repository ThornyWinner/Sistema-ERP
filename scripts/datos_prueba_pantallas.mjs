/**
 * datos_prueba_pantallas.mjs — Completa los datos de prueba para que ninguna pantalla
 * quede vacía (revisión del 2026-12-04).
 *
 * Qué crea (todo con archivos reales en Storage cuando la tabla lo pide):
 *  1. Plantillas de prenda (Diseño → Plantillas): 8 plantillas en PDF/AI/CDR/DXF/SVG de
 *     distintos tipos de prenda; la de playera con versión 2 y la 1 archivada.
 *  2. Rondas de corrección (cargos_rondas_diseno): 3 órdenes en Diseño con 3 bocetos
 *     rechazados cada una: una con la ronda extra COBRADA (partida de $250), otra
 *     BONIFICADA y otra con la ronda PENDIENTE de cobro (aviso en la tarjeta).
 *     Cronómetro del diseñador corriendo en la primera.
 *  3. Tablero de órdenes: una orden en «Control de Calidad», una en «Lista para Entrega»
 *     (pagada) y una «Cancelada» (las tres columnas estaban vacías).
 *  4. Ventas de diciembre: 5 órdenes nuevas del 1 al 4 de diciembre con anticipos/pagos,
 *     y metas de diciembre para los vendedores (Dashboard, Comisiones, Reportes).
 *  5. Asistencia: checadas desde el 1-dic hasta hoy según el horario de cada empleado y
 *     se quitan las faltas automáticas del cron de esos días (había 24 falsas).
 *  6. Producción por persona: reportes de la tableta del 30-nov a hoy contra los
 *     trabajos en proceso de cada taller (sin pasarse de las piezas de la partida).
 *  7. Vacaciones programadas a futuro (2): «Próximas vacaciones» estaba vacía.
 *  8. Bordado (sql/bordado_mejoras.sql): servicios de mantenimiento de las máquinas,
 *     prendas que trae el cliente (una recepción abierta y otra cerrada), piezas dañadas
 *     en varios talleres (2 de prenda del cliente) y consumo de hilo registrado, que
 *     descuenta del inventario y se regresa al almacén con --borrar.
 *
 * Las fechas se calculan desde el día en que se corre: si pasan días sin uso, vuelve a
 * correrlo para que asistencia, producción y ventas del mes lleguen hasta hoy.
 *
 * Todo lo creado lleva la marca [PRUEBA PANTALLAS] (en notas) y se borra con --borrar;
 * al volver a correrlo primero borra lo anterior para no duplicar.
 * NO se revierte con --borrar: las metas de diciembre (solo se crean si no existían) y
 * las faltas automáticas que se quitaron (eran falsas: el empleado sí checó).
 *
 * Uso (PowerShell), desde la raíz del proyecto:
 *   $env:SUPABASE_SERVICE_ROLE_KEY = "<service_role key de Supabase → Settings → API>"
 *   node scripts/datos_prueba_pantallas.mjs            # crea (borra antes los de prueba)
 *   node scripts/datos_prueba_pantallas.mjs --borrar   # solo borra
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

const MARCA = "[PRUEBA PANTALLAS]";
const ZONA = "America/Monterrey";
const OFFSET = "-06:00"; // Monterrey no cambia de horario desde 2022.

const ok = (r, que) => {
  if (r.error) throw new Error(`${que}: ${r.error.message}${r.error.details ? " — " + r.error.details : ""}`);
  return r.data;
};

// ------------------------------------------------------------------ fechas (hora local)
const hoyLocal = () => new Intl.DateTimeFormat("en-CA", { timeZone: ZONA }).format(new Date()); // AAAA-MM-DD
const horaLocal = () =>
  new Intl.DateTimeFormat("en-GB", { timeZone: ZONA, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date()); // HH:MM
const sumarDias = (iso, n) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const isoDow = (iso) => {
  const d = new Date(`${iso}T12:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
};
const rango = (desde, hasta) => {
  const out = [];
  for (let d = desde; d <= hasta; d = sumarDias(d, 1)) out.push(d);
  return out;
};
const marcaTiempo = (fecha, hhmm, minutos = 0) => {
  const [h, m] = hhmm.split(":").map(Number);
  const total = h * 60 + m + minutos;
  const hh = String(Math.floor(total / 60)).padStart(2, "0");
  const mm = String(total % 60).padStart(2, "0");
  return `${fecha}T${hh}:${mm}:00${OFFSET}`;
};
const hace = (horas) => new Date(Date.now() - horas * 3600_000).toISOString();
/** Número estable 0..n-1 a partir de un texto (para variar minutos sin azar). */
const hash = (s, n) => {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h % n;
};

// ------------------------------------------------------------------ archivos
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
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

/** Boceto PNG sencillo: silueta de prenda, logo en el pecho y una franja por versión. */
function pngBoceto(version, c1, c2) {
  const w = 800;
  const h = 600;
  const px = new Uint8Array(w * h * 4);
  const pinta = (x, y, color) => {
    if (x >= 0 && y >= 0 && x < w && y < h) px.set([...color, 255], (y * w + x) * 4);
  };
  const rect = (x, y, rw, rh, c) => {
    const col = rgb(c);
    for (let j = y; j < y + rh; j++) for (let i = x; i < x + rw; i++) pinta(i, j, col);
  };
  const circulo = (cx, cy, r, c) => {
    const col = rgb(c);
    for (let j = cy - r; j <= cy + r; j++) for (let i = cx - r; i <= cx + r; i++) if (Math.hypot(i - cx, j - cy) <= r) pinta(i, j, col);
  };
  rect(0, 0, w, h, "#f4f4f5");
  rect(220, 90, 360, 440, "#dfe3e8");
  rect(140, 90, 80, 200, "#dfe3e8");
  rect(580, 90, 80, 200, "#dfe3e8");
  rect(340, 90, 120, 30, "#c9ced6");
  circulo(470, 200, 45, c1);
  circulo(470, 200, 30, c2);
  for (let v = 0; v < version; v++) rect(20 + v * 40, 20, 30, 30, "#333333");

  const crudo = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) Buffer.from(px.buffer, y * w * 4, w * 4).copy(crudo, y * (w * 4 + 1) + 1);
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
}

function pdfTexto(titulo, lineas) {
  const esc = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[()\\]/g, "\\$&");
  const contenido = [
    "BT /F1 22 Tf 60 770 Td (" + esc(titulo) + ") Tj ET",
    ...lineas.map((l, i) => `BT /F1 12 Tf 60 ${730 - i * 20} Td (${esc(l)}) Tj ET`),
    "0.2 0.2 0.2 RG 2 w 160 120 m 450 120 l 450 520 l 400 600 l 210 600 l 160 520 l h S",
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

const svgMolde = (nombre) =>
  Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<!-- Plantilla de prueba: ${nombre} -->
<svg xmlns="http://www.w3.org/2000/svg" width="600mm" height="800mm" viewBox="0 0 600 800">
  <path d="M150 60 L250 40 L350 40 L450 60 L560 180 L480 240 L450 200 L450 760 L150 760 L150 200 L120 240 L40 180 Z" fill="none" stroke="#111" stroke-width="2"/>
  <path d="M250 40 Q300 90 350 40" fill="none" stroke="#111" stroke-width="2"/>
  <rect x="330" y="150" width="90" height="45" fill="none" stroke="#c8102e" stroke-dasharray="6 4"/>
</svg>`);

/** Trazo DXF mínimo (polilínea del contorno) que abren los programas de corte. */
const dxfMolde = () =>
  Buffer.from(
    ["0", "SECTION", "2", "ENTITIES", "0", "LWPOLYLINE", "8", "CONTORNO", "90", "6", "70", "1",
     ...[[0, 0], [420, 0], [420, 1050], [300, 1100], [120, 1100], [0, 1050]].flatMap(([x, y]) => ["10", String(x), "20", String(y)]),
     "0", "ENDSEC", "0", "EOF"].join("\n"),
    "latin1"
  );
const cdrFalso = (nombre) => Buffer.from(`RIFF\x00\x00\x00\x00CDRvvrsn plantilla de prueba ${nombre}`, "latin1");

async function subir(bucket, ruta, datos, tipo) {
  ok(await sb.storage.from(bucket).upload(ruta, datos, { contentType: tipo, upsert: true }), `subir ${bucket}/${ruta}`);
  return ruta;
}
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

// ------------------------------------------------------------------ borrar
async function borrar() {
  // Órdenes (en cascada: partidas, pagos, bocetos, rondas, cronómetro, historial…).
  const ordenes = ok(await sb.from("ordenes").select("id").like("notas", `${MARCA}%`), "buscar órdenes");

  // Consumo de bordado: antes de borrar la orden se regresa al almacén lo que descontó.
  if (ordenes.length) {
    const consumos = ok(await sb.from("consumos_bordado").select("movimientos").in("orden_id", ordenes.map((o) => o.id)), "buscar consumos");
    const idsMov = consumos.flatMap((c) => c.movimientos ?? []);
    if (idsMov.length) {
      const movs = ok(await sb.from("movimientos_material").select("id,material_id,cantidad").in("id", idsMov), "movimientos del consumo");
      for (const m of movs) {
        const { stock_actual } = ok(await sb.from("materiales").select("stock_actual").eq("id", m.material_id).single(), "existencia");
        ok(await sb.from("materiales").update({ stock_actual: Number(stock_actual) + Number(m.cantidad) }).eq("id", m.material_id), "regresar existencia");
      }
      ok(await sb.from("movimientos_material").delete().in("id", idsMov), "borrar salidas del consumo");
    }
  }
  const mermas = ok(await sb.from("mermas_produccion").delete().like("descripcion", `${MARCA}%`).select("id"), "borrar piezas dañadas");
  const servicios = ok(await sb.from("servicios_maquina").delete().like("descripcion", `${MARCA}%`).select("id"), "borrar servicios de máquina");
  if (mermas.length || servicios.length) console.log(`  ${mermas.length} pieza(s) dañada(s) y ${servicios.length} servicio(s) de máquina borrados.`);
  for (const o of ordenes) await quitarArchivos("disenos", await listarRecursivo("disenos", o.id));
  if (ordenes.length) ok(await sb.from("ordenes").delete().in("id", ordenes.map((o) => o.id)), "borrar órdenes");

  // Plantillas (primero las versiones nuevas: la anterior se referencia con anterior_id).
  const plantillas = ok(await sb.from("plantillas_prenda").select("id,archivo_path").like("notas", `${MARCA}%`), "buscar plantillas");
  await quitarArchivos("plantillas_prenda", plantillas.map((p) => p.archivo_path));
  if (plantillas.length) ok(await sb.from("plantillas_prenda").delete().in("id", plantillas.map((p) => p.id)), "borrar plantillas");

  // Reportes de producción (las partidas primero: recalculan las piezas del taller).
  const reportes = ok(await sb.from("reportes_produccion").select("id").like("notas", `${MARCA}%`), "buscar reportes");
  if (reportes.length) {
    const idsR = reportes.map((r) => r.id);
    ok(await sb.from("reporte_produccion_partidas").delete().in("reporte_id", idsR), "borrar partidas de reportes");
    ok(await sb.from("reportes_produccion").delete().in("id", idsR), "borrar reportes");
  }

  const checadas = ok(await sb.from("checadas").delete().like("notas", `${MARCA}%`).select("id"), "borrar checadas");
  const vacaciones = ok(await sb.from("vacaciones").delete().like("notas", `${MARCA}%`).select("id"), "borrar vacaciones");

  console.log(
    `Borrado: ${ordenes.length} orden(es), ${plantillas.length} plantilla(s), ${reportes.length} reporte(s) de producción, ` +
      `${checadas.length} checada(s), ${vacaciones.length} vacación(es).`
  );
}

// ------------------------------------------------------------------ crear
async function crear() {
  const hoy = hoyLocal();
  const ahora = horaLocal();
  const ts = Date.now();

  // ---- catálogos y personas
  const porNombre = async (tabla) => Object.fromEntries(ok(await sb.from(tabla).select("id,nombre"), tabla).map((r) => [r.nombre, r.id]));
  const estados = await porNombre("estados_orden");
  const tiposVenta = await porNombre("tipos_venta");
  const metodos = await porNombre("metodos_pago");
  const estadosPago = await porNombre("estados_pago");
  const talleres = await porNombre("talleres");
  for (const [mapa, nombre] of [[estados, "Pendiente"], [estados, "En Diseño"], [estados, "Control de Calidad"], [estados, "Lista para Entrega"], [estados, "Cancelada"], [tiposVenta, "Fabricacion"], [metodos, "Transferencia"], [estadosPago, "Pendiente"]])
    if (!mapa[nombre]) throw new Error(`Falta el catálogo «${nombre}».`);

  const usuarios = ok(await sb.from("usuarios").select("id,nombre,username,roles(nombre)").eq("estado", "activo"), "usuarios");
  const vendedores = usuarios.filter((u) => u.roles?.nombre === "vendedor");
  const disenador = usuarios.find((u) => u.roles?.nombre === "disenador");
  const admin = usuarios.find((u) => u.roles?.nombre === "admin_primario");
  if (!vendedores.length) throw new Error("No hay vendedores activos.");
  const clientes = ok(await sb.from("clientes").select("id,razon_social,nombre_comercial").order("razon_social"), "clientes");
  const cli = (texto) => clientes.find((c) => c.razon_social.toLowerCase().includes(texto.toLowerCase())) ?? clientes[0];

  // ---- utilerías de órdenes
  async function orden({ cliente, vendedor, estado = "Pendiente", creada = hoy, entrega, partidas, notas, metodo = "Transferencia", conFactura = false }) {
    const o = ok(
      await sb
        .from("ordenes")
        .insert({
          cliente_id: cliente.id, vendedor_id: vendedor.id, fecha_creacion: creada, created_at: `${creada}T10:${String(hash(notas, 50) + 10)}:00${OFFSET}`,
          fecha_entrega: entrega, estado_id: estados[estado], tipo_venta_id: tiposVenta.Fabricacion, metodo_pago_id: metodos[metodo],
          estado_pago_id: estadosPago.Pendiente, anticipo: 0, descuento: 0, con_factura: conFactura, notas: `${MARCA} ${notas}`,
        })
        .select("id,folio")
        .single(),
      `orden (${notas})`
    );
    const det = ok(
      await sb
        .from("orden_detalles")
        .insert(partidas.map((p) => ({ orden_id: o.id, tipo_produccion: "fabricacion", ...p })))
        .select("id,cantidad,descripcion"),
      "partidas"
    );
    const { total } = ok(await sb.from("ordenes").select("total").eq("id", o.id).single(), "total");
    return { ...o, total: Number(total), detalles: det };
  }
  async function pago(o, monto, fecha, metodo = "Transferencia", referencia = null) {
    ok(
      await sb.from("pagos").insert({ orden_id: o.id, fecha, monto: Math.round(monto * 100) / 100, metodo_pago: metodo, metodo_pago_id: metodos[metodo], referencia }),
      `pago ${o.folio}`
    );
  }

  // =================================================================== 1. Plantillas de prenda
  const PLANTILLAS = [
    // nombre, tipo, tallas, formato, generador, notas, días atrás
    ["Playera cuello redondo unisex", "playera", "CH a XG", "pdf", (n) => pdfTexto(n, ["Molde base delantero, espalda y manga.", "Escala 1:1, costura incluida de 1 cm."]), "Versión 1: manga corta recta.", 120],
    ["Polo piqué dama", "playera", "CH a G", "ai", (n) => pdfTexto(n, ["Archivo de Illustrator (compatible PDF).", "Ubicación de logo marcada en pecho izquierdo."]), "Entallada; aberturas laterales de 4 cm.", 90],
    ["Camisa industrial manga larga", "camisa", "34 a 46", "cdr", cdrFalso, "Con bolsas de parche y presillas.", 80],
    ["Pantalón cargo reforzado", "pantalon", "28 a 40", "dxf", dxfMolde, "Trazo para el plotter de corte.", 60],
    ["Overol completo", "overol", "CH a 3XG", "pdf", (n) => pdfTexto(n, ["Molde de overol con cierre frontal.", "Refuerzo en rodillas y codos."]), null, 45],
    ["Chaleco reflectivo", "chaleco", "Unitalla", "svg", svgMolde, "Cinta reflejante de 5 cm a dos alturas.", 30],
    ["Sudadera con capucha", "sudadera", "CH a XG", "cdr", cdrFalso, "Bolsa canguro; capucha de dos piezas.", 20],
    ["Bata médica", "bata", "CH a XG", "pdf", (n) => pdfTexto(n, ["Bata clínica cruzada.", "Bolsa en pecho para bordado del hospital."]), null, 15],
  ];
  const tiposMime = { pdf: "application/pdf", ai: "application/pdf", svg: "image/svg+xml", cdr: "application/octet-stream", dxf: "application/dxf" };
  let playeraV1 = null;
  for (const [nombre, tipo, tallas, formato, gen, notas, dias] of PLANTILLAS) {
    const datos = gen(nombre);
    const ruta = await subir("plantillas_prenda", `plantillas/${ts}-${hash(nombre, 99999)}.${formato}`, datos, tiposMime[formato]);
    const fila = ok(
      await sb
        .from("plantillas_prenda")
        .insert({
          nombre, tipo_prenda: tipo, tallas, formato, archivo_path: ruta, nombre_archivo: `${nombre.replace(/\s+/g, "_")}.${formato}`,
          tamano: datos.length, notas: `${MARCA}${notas ? " " + notas : ""}`, subido_por: disenador?.id ?? null, created_at: hace(dias * 24),
        })
        .select("id")
        .single(),
      `plantilla ${nombre}`
    );
    if (tipo === "playera" && !playeraV1) playeraV1 = { id: fila.id, nombre, tallas };
  }
  // Versión 2 de la playera: la 1 queda archivada (como hace «Reemplazar archivo»).
  {
    const datos = pdfTexto(`${playeraV1.nombre} v2`, ["Manga corta con caída ajustada.", "Se agregó molde de cuello de 2.5 cm."]);
    const ruta = await subir("plantillas_prenda", `plantillas/${ts}-v2.pdf`, datos, "application/pdf");
    ok(
      await sb.from("plantillas_prenda").insert({
        nombre: playeraV1.nombre, tipo_prenda: "playera", tallas: playeraV1.tallas, formato: "pdf", archivo_path: ruta,
        nombre_archivo: `${playeraV1.nombre.replace(/\s+/g, "_")}_v2.pdf`, tamano: datos.length, notas: `${MARCA} Versión 2: manga ajustada.`,
        version: 2, anterior_id: playeraV1.id, subido_por: disenador?.id ?? null, created_at: hace(10 * 24),
      }),
      "plantilla v2"
    );
    ok(await sb.from("plantillas_prenda").update({ activa: false }).eq("id", playeraV1.id), "archivar v1");
  }
  console.log(`  Plantillas de prenda: ${PLANTILLAS.length + 1}`);

  // =================================================================== 2. Rondas de corrección
  const { data: param } = await sb.from("parametros_diseno").select("rondas_incluidas,precio_ronda_extra").maybeSingle();
  const incluidas = Number(param?.rondas_incluidas ?? 2);
  const precioRonda = Number(param?.precio_ronda_extra ?? 250);
  const rechazos = incluidas + 1; // una ronda extra

  async function ordenConRondas({ cliente, vendedor, descripcion, prenda, cantidad, precio, colores, entrega, ultimo }) {
    const o = await orden({
      cliente, vendedor, estado: "En Diseño", creada: sumarDias(hoy, -12), entrega: sumarDias(hoy, entrega),
      partidas: [{ cantidad, precio_unitario: precio, descripcion, tipo_prenda: prenda }], notas: `Rondas de cambios: ${descripcion}`,
    });
    const det = o.detalles[0];
    ok(
      await sb.from("produccion_taller").insert([
        { orden_detalle_id: det.id, taller_id: talleres.diseno, estado: "in-progress", fecha_inicio: hace(24 * 10), usuario_id: disenador?.id ?? null },
        { orden_detalle_id: det.id, taller_id: talleres.costura, estado: "pending" },
      ]),
      "talleres de la orden"
    );
    ok(
      await sb.from("solicitudes_diseno").insert({
        orden_detalle_id: det.id, orden_id: o.id, descripcion: `Logo al pecho y nombre en la espalda (${descripcion}).`,
        calidad_logo: "alta", colores: colores.join(" y "), faltantes: [], creado_por: vendedor.id,
      }),
      "solicitud"
    );
    const comentarios = ["Logo más grande", "Cambiar el tono del azul", "Mover el nombre más abajo", "Otra tipografía"];
    for (let v = 1; v <= rechazos + 1; v++) {
      const ruta = await subir("disenos", `${o.id}/${det.id}/${ts}-v${v}.png`, pngBoceto(v, colores[0], colores[1]), "image/png");
      const base = { orden_id: o.id, orden_detalle_id: det.id, version: v, archivo_path: ruta, subida_por: disenador?.id ?? null, subida_at: hace(24 * (11 - v * 2)) };
      const fila =
        v <= rechazos
          ? {
              ...base, notas: `Propuesta ${v}`, estado: "rechazada", enviada_at: hace(24 * (10 - v * 2)), primer_envio_at: hace(24 * (10 - v * 2)),
              veces_enviada: 1, canal_envio: "mensaje", respuesta_fecha: sumarDias(hoy, -(9 - v * 2)), respuesta_quien: "Contacto del cliente",
              respuesta_canal: "whatsapp", respuesta_comentarios: comentarios[v - 1], respuesta_registrada_at: hace(24 * (9 - v * 2)),
            }
          : { ...base, notas: `Propuesta ${v} con los cambios`, estado: ultimo, ...(ultimo === "enviada" ? { enviada_at: hace(20), primer_envio_at: hace(20), veces_enviada: 1, canal_envio: "mensaje" } : {}) };
      ok(await sb.from("propuestas_diseno").insert(fila), `boceto v${v}`);
    }
    return { o, det };
  }

  const [vA, vB, vC] = [vendedores[0], vendedores[1 % vendedores.length], vendedores[2 % vendedores.length]];
  const R1 = await ordenConRondas({ cliente: cli("Agroindustrias"), vendedor: vA, descripcion: "Camisa de campo bordada", prenda: "camisa", cantidad: 30, precio: 480, colores: ["#00843d", "#f2b705"], entrega: 9, ultimo: "por_enviar" });
  const R2 = await ordenConRondas({ cliente: cli("Cervecer"), vendedor: vB, descripcion: "Playera promocional", prenda: "playera", cantidad: 80, precio: 210, colores: ["#f26a21", "#111111"], entrega: 12, ultimo: "enviada" });
  const R3 = await ordenConRondas({ cliente: cli("Constructora"), vendedor: vC, descripcion: "Chaleco con logo en espalda", prenda: "chaleco", cantidad: 40, precio: 330, colores: ["#f2b705", "#000000"], entrega: 7, ultimo: "por_enviar" });

  // R1: ronda extra COBRADA (igual que agregar_cargo_rondas: partida de servicio + registro).
  {
    const partida = ok(
      await sb
        .from("orden_detalles")
        .insert({
          orden_id: R1.o.id, cantidad: 1, precio_unitario: precioRonda, tipo_produccion: "directa", tipo_prenda: "servicio_diseno",
          descripcion: `Ronda extra de cambios de diseño (${R1.det.descripcion}, ronda ${incluidas + 1})`,
          notas: `Incluye ${incluidas} ronda(s) de cambios; desde la ${incluidas + 1}.ª se cobra cada ronda.`,
        })
        .select("id")
        .single(),
      "partida de ronda extra"
    );
    ok(
      await sb.from("cargos_rondas_diseno").insert({
        orden_detalle_id: R1.det.id, orden_id: R1.o.id, rondas: 1, estado: "cobrado", monto: precioRonda, cargo_detalle_id: partida.id, registrado_por: vA.id,
      }),
      "cargo de ronda cobrado"
    );
  }
  // R2: ronda extra BONIFICADA por el administrador.
  ok(
    await sb.from("cargos_rondas_diseno").insert({
      orden_detalle_id: R2.det.id, orden_id: R2.o.id, rondas: 1, estado: "bonificado", monto: 0,
      nota: "Cliente frecuente: se bonifica la tercera ronda (prueba).", registrado_por: admin?.id ?? null,
    }),
    "cargo de ronda bonificado"
  );
  // R3 queda con la ronda PENDIENTE de cobro.

  // Cronómetro del diseñador corriendo en R1 (si no tiene otro abierto).
  if (disenador) {
    const abiertos = ok(await sb.from("tiempos_diseno").select("id").eq("usuario_id", disenador.id).is("fin", null), "cronómetro");
    const cerrados = [
      { orden_detalle_id: R1.det.id, orden_id: R1.o.id, usuario_id: disenador.id, inicio: hace(30), fin: hace(28.5) },
      { orden_detalle_id: R2.det.id, orden_id: R2.o.id, usuario_id: disenador.id, inicio: hace(26), fin: hace(25) },
      { orden_detalle_id: R3.det.id, orden_id: R3.o.id, usuario_id: disenador.id, inicio: hace(6), fin: hace(4.75) },
    ];
    if (!abiertos.length) cerrados.push({ orden_detalle_id: R1.det.id, orden_id: R1.o.id, usuario_id: disenador.id, inicio: hace(0.6), fin: null });
    ok(await sb.from("tiempos_diseno").insert(cerrados), "tiempos de diseño");
  }
  console.log(`  Rondas de cambios: ${R1.o.folio} (cobrada), ${R2.o.folio} (bonificada), ${R3.o.folio} (pendiente)`);

  // =================================================================== 3. Columnas vacías del tablero
  const cc = await orden({
    cliente: cli("Hospital"), vendedor: vA, estado: "Control de Calidad", creada: sumarDias(hoy, -18), entrega: sumarDias(hoy, 2),
    partidas: [{ cantidad: 24, precio_unitario: 390, descripcion: "Bata médica bordada", tipo_prenda: "bata", talla: "M", color: "Blanco" }],
    notas: "Revisión final de bordado y costuras",
  });
  await pago(cc, cc.total * 0.5, sumarDias(hoy, -18), "Transferencia", "Anticipo 50 %");

  const lista = await orden({
    cliente: cli("Hotel"), vendedor: vB, estado: "Lista para Entrega", creada: sumarDias(hoy, -21), entrega: sumarDias(hoy, 1),
    partidas: [{ cantidad: 18, precio_unitario: 450, descripcion: "Camisa ejecutiva con logo bordado", tipo_prenda: "camisa", color: "Blanco" }],
    notas: "Empacada; el cliente recoge en mostrador",
  });
  await pago(lista, lista.total * 0.5, sumarDias(hoy, -21), "Transferencia", "Anticipo 50 %");
  await pago(lista, lista.total - Math.round(lista.total * 0.5 * 100) / 100, sumarDias(hoy, -1), "Tarjeta Débito", "Liquidación");

  await orden({
    cliente: cli("Transportes"), vendedor: vC, estado: "Cancelada", creada: sumarDias(hoy, -15), entrega: sumarDias(hoy, 10),
    partidas: [{ cantidad: 50, precio_unitario: 280, descripcion: "Gorra bordada", tipo_prenda: "accesorio", color: "Azul marino" }],
    notas: "Cancelada por el cliente: cambió de proveedor",
  });
  console.log("  Tablero: Control de Calidad, Lista para Entrega y Cancelada con una orden cada una");

  // =================================================================== 4. Ventas del mes y metas
  const inicioMes = `${hoy.slice(0, 7)}-01`;
  const diasMes = rango(inicioMes, hoy);
  const VENTAS = [
    ["Escuela Técnica", "Playera polo escolar", "playera", 120, 230, 0.5],
    ["Minera", "Overol con reflejante", "overol", 20, 880, 0.4],
    ["Restaurante", "Mandil de gabardina bordado", "accesorio", 15, 260, 1],
    ["Magna", "Camisa industrial manga larga", "camisa", 45, 520, 0.5],
    ["Taller Mecánico", "Pantalón cargo reforzado", "pantalon", 8, 620, 0],
  ];
  for (const [i, [c, desc, prenda, cant, precio, pct]] of VENTAS.entries()) {
    const creada = diasMes[Math.min(i, diasMes.length - 1)];
    const v = vendedores[i % vendedores.length];
    const o = await orden({
      cliente: cli(c), vendedor: v, creada, entrega: sumarDias(creada, 18 + i * 3),
      partidas: [{ cantidad: cant, precio_unitario: precio, descripcion: desc, tipo_prenda: prenda }], notas: `Venta de diciembre: ${desc}`,
      conFactura: i % 2 === 0,
    });
    if (pct > 0) await pago(o, o.total * pct, creada, i % 2 ? "Efectivo" : "Transferencia", pct === 1 ? "Pago total" : `Anticipo ${pct * 100} %`);
  }

  const metasNov = ok(await sb.from("metas_vendedor").select("vendedor_id,meta,comision_pct").eq("periodo", sumarDias(inicioMes, -30).slice(0, 7) + "-01"), "metas anteriores");
  const baseMetas = metasNov.length ? metasNov : vendedores.map((v) => ({ vendedor_id: v.id, meta: 60000, comision_pct: null }));
  ok(
    await sb.from("metas_vendedor").upsert(
      baseMetas.map((m) => ({ vendedor_id: m.vendedor_id, periodo: inicioMes, meta: Math.round(Number(m.meta) * 1.1), comision_pct: m.comision_pct })),
      { onConflict: "vendedor_id,periodo", ignoreDuplicates: true }
    ),
    "metas del mes"
  );
  console.log(`  Ventas del mes: ${VENTAS.length} órdenes con pagos; metas de ${inicioMes.slice(0, 7)}`);

  // =================================================================== 5. Asistencia
  const empleados = ok(
    await sb.from("empleados").select("id,nombre,salario_diario,fecha_ingreso,taller_id,horario_id,asistencia_desde").eq("activo", true).not("asistencia_desde", "is", null).not("horario_id", "is", null),
    "empleados"
  );
  const horarioDias = ok(await sb.from("horario_dias").select("horario_id,dia_semana,hora_entrada,hora_salida"), "horarios");
  const inhabiles = new Set(ok(await sb.from("dias_inhabiles").select("fecha"), "días inhábiles").map((d) => d.fecha));
  const desdeAsis = "2026-12-01" < inicioMes ? inicioMes : "2026-12-01";
  const existentes = ok(await sb.from("checadas").select("empleado_id,fecha,tipo,sede_id,fecha_hora").gte("fecha", sumarDias(desdeAsis, -14)), "checadas");
  const ya = new Set(existentes.map((c) => `${c.empleado_id}|${c.fecha}|${c.tipo}`));
  const sedeDe = {};
  for (const c of existentes.sort((a, b) => a.fecha_hora.localeCompare(b.fecha_hora))) sedeDe[c.empleado_id] = c.sede_id;

  const nuevas = [];
  for (const e of empleados) {
    for (const f of rango(desdeAsis, hoy)) {
      if (inhabiles.has(f) || f < e.asistencia_desde) continue;
      const hd = horarioDias.find((h) => h.horario_id === e.horario_id && h.dia_semana === isoDow(f));
      if (!hd) continue;
      const ent = hd.hora_entrada.slice(0, 5);
      const sal = hd.hora_salida.slice(0, 5);
      const k = `${e.id}${f}`;
      const retardo = hash(k + "r", 13) === 0 ? 14 : 0; // de vez en cuando un retardo
      if (!ya.has(`${e.id}|${f}|entrada`) && (f < hoy || ahora >= ent))
        nuevas.push({ empleado_id: e.id, sede_id: sedeDe[e.id] ?? null, tipo: "entrada", fecha: f, fecha_hora: marcaTiempo(f, ent, -hash(k, 9) + retardo), origen: "qr", precision_m: 10, distancia_m: 12, notas: MARCA });
      if (!ya.has(`${e.id}|${f}|salida`) && (f < hoy || ahora >= sal))
        nuevas.push({ empleado_id: e.id, sede_id: sedeDe[e.id] ?? null, tipo: "salida", fecha: f, fecha_hora: marcaTiempo(f, sal, hash(k + "s", 8)), origen: "qr", precision_m: 10, distancia_m: 12, notas: MARCA });
    }
  }
  for (let i = 0; i < nuevas.length; i += 200) ok(await sb.from("checadas").insert(nuevas.slice(i, i + 200)), "checadas");

  // Faltas automáticas del cron en días que ahora sí tienen entrada.
  const faltas = ok(
    await sb.from("incidencias").select("id,empleado_id,fecha_inicio").eq("origen", "checador").eq("tipo", "falta_injustificada").gte("fecha_inicio", desdeAsis),
    "faltas automáticas"
  );
  const conEntrada = new Set([...ya, ...nuevas.map((c) => `${c.empleado_id}|${c.fecha}|${c.tipo}`)]);
  const falsas = faltas.filter((x) => conEntrada.has(`${x.empleado_id}|${x.fecha_inicio}|entrada`)).map((x) => x.id);
  if (falsas.length) ok(await sb.from("incidencias").delete().in("id", falsas), "quitar faltas automáticas");
  console.log(`  Asistencia: ${nuevas.length} checadas (${desdeAsis} a ${hoy}); ${falsas.length} falta(s) automática(s) quitadas`);

  // =================================================================== 6. Producción por persona
  const nombreTaller = Object.fromEntries(Object.entries(talleres).map(([n, id]) => [id, n]));
  const enProceso = ok(
    await sb
      .from("produccion_taller")
      .select("id,taller_id,piezas_hechas,orden_detalle_id,orden_detalles(cantidad,descripcion,orden_id,ordenes(folio,clientes(razon_social,nombre_comercial)))")
      .eq("estado", "in-progress"),
    "trabajos en proceso"
  ).filter((p) => ["corte", "costura", "bordado", "sublimacion"].includes(nombreTaller[p.taller_id]));
  const restante = Object.fromEntries(enProceso.map((p) => [p.id, (p.orden_detalles?.cantidad ?? 0) - (p.piezas_hechas ?? 0) - 1]));
  let nReportes = 0;
  const desdeProd = sumarDias(hoy, -((isoDow(hoy) + 6) % 7)); // lunes de esta semana
  for (const f of rango(sumarDias(desdeProd, -7) < "2026-11-30" ? "2026-11-30" : sumarDias(desdeProd, -7), hoy)) {
    if (isoDow(f) === 7 || inhabiles.has(f)) continue;
    for (const e of empleados.filter((x) => x.taller_id && nombreTaller[x.taller_id] !== "diseno")) {
      const trabajos = enProceso.filter((p) => p.taller_id === e.taller_id && restante[p.id] > 0);
      if (!trabajos.length) continue;
      const partidas = trabajos.slice(0, 2).map((p, j) => {
        const cant = Math.max(1, Math.min(restante[p.id], 1 + hash(e.id + f + j, 3)));
        restante[p.id] -= cant;
        const od = p.orden_detalles;
        const c = od?.ordenes?.clientes;
        return {
          tipo: "piezas", produccion_taller_id: p.id, orden_id: od?.orden_id ?? null, cantidad: cant,
          cliente: (c?.nombre_comercial || c?.razon_social || "").toUpperCase().slice(0, 40),
          descripcion: `${od?.ordenes?.folio ?? ""} · ${od?.descripcion ?? "Producto"}`,
        };
      });
      const rep = ok(
        await sb
          .from("reportes_produccion")
          .insert({ clave: randomUUID(), empleado_id: e.id, taller_id: e.taller_id, fecha: f, origen: "tableta", notas: MARCA, created_at: `${f}T17:30:00${OFFSET}` })
          .select("id")
          .single(),
        "reporte de producción"
      );
      ok(await sb.from("reporte_produccion_partidas").insert(partidas.map((p) => ({ ...p, reporte_id: rep.id }))), "partidas del reporte");
      nReportes++;
    }
  }
  console.log(`  Producción por persona: ${nReportes} reporte(s) de la tableta`);

  // =================================================================== 7. Vacaciones programadas
  const empleadoPorNombre = (txt) => empleados.find((e) => e.nombre.toLowerCase().includes(txt.toLowerCase()));
  // Años cumplidos a la fecha de inicio: validar_vacaciones exige que el aniversario
  // de ese año ya haya pasado (año N = a partir de ingreso + N años).
  const anioServicio = (ingreso, fecha) => {
    const [ai, mi, di] = ingreso.split("-").map(Number);
    const [af, mf, df] = fecha.split("-").map(Number);
    return Math.max(1, af - ai - (mf < mi || (mf === mi && df < di) ? 1 : 0));
  };
  const VAC = [
    ["Ramón", sumarDias(hoy, 17), 6, "Vacaciones de fin de año."],
    ["Karla", sumarDias(hoy, 38), 6, "Viaje familiar en enero."],
  ];
  let nVac = 0;
  for (const [quien, inicio, dias, nota] of VAC) {
    const e = empleadoPorNombre(quien) ?? empleados[nVac];
    if (!e) continue;
    const { error } = await sb.from("vacaciones").insert({
      empleado_id: e.id, anio_servicio: anioServicio(e.fecha_ingreso, inicio), fecha_inicio: inicio, fecha_fin: sumarDias(inicio, dias - 1), dias,
      prima_vacacional: Math.round(dias * Number(e.salario_diario) * 0.25 * 100) / 100, notas: `${MARCA} ${nota}`, registrado_por: admin?.id ?? null,
    });
    // El trigger validar_vacaciones usa funciones de private: requiere sql/permisos_service_role_private.sql.
    if (error) {
      const permiso = /permission denied/i.test(error.message) ? " Aplica sql/permisos_service_role_private.sql." : "";
      console.warn(`  (No se programaron las vacaciones de ${e.nombre}: ${error.message}.${permiso})`);
    }
    else nVac++;
  }
  console.log(`  Vacaciones programadas: ${nVac}`);

  // =================================================================== 8. Bordado
  const maquinas = ok(await sb.from("maquinas").select("id,nombre,taller_id").eq("activo", true), "máquinas");
  const maqDe = (taller) => maquinas.filter((m) => m.taller_id === talleres[taller]);
  const [maqGrande, maqMediana, maqChica] = maqDe("bordado");
  const personalDe = async (taller) =>
    ok(await sb.from("empleados").select("id,nombre").eq("taller_id", talleres[taller]).eq("activo", true).is("fecha_baja", null), `personal de ${taller}`);
  const bordadores = await personalDe("bordado");

  // 8a. Mantenimiento de máquinas (contador de puntadas desde el último servicio).
  const SERVICIOS = [
    [maqGrande, -40, "servicio", "Servicio preventivo completo: lubricación, ajuste de tensiones y gancho.", 1850, 4, true],
    [maqGrande, -12, "agujas", "Cambio de agujas 75/11 en las 6 cabezas.", 180, 0.5, false],
    [maqMediana, -25, "reparacion", "Se cambió el sensor de hilo roto de la cabeza 3.", 950, 6, false],
    [maqMediana, -5, "limpieza", "Limpieza de pelusa en el área del gancho y la bobina.", null, 1, false],
    [maqChica, -60, "servicio", "Servicio anual del técnico de Tajima.", 1500, 3, true],
    [maqDe("costura")[0], -8, "otro", "Cambio de banda del motor.", 320, 2, false],
  ].filter(([m]) => m);
  ok(
    await sb.from("servicios_maquina").insert(
      SERVICIOS.map(([m, dias, tipo, desc, costo, horas, reinicia]) => ({
        maquina_id: m.id, fecha: sumarDias(hoy, dias), tipo, descripcion: `${MARCA} ${desc}`, costo, horas_paro: horas, reinicia_contador: reinicia,
        registrado_por: admin?.id ?? null, // explícito: el valor por defecto usa private.mi_usuario_id()
      }))
    ),
    "servicios de máquina"
  );

  // 8b. Prendas que trae el cliente: una orden en Bordado con recepción abierta y otra
  //     entregada con la recepción cerrada (bordadas, sobrantes y dañadas).
  const bordarCliente = await orden({
    cliente: cli("Agroindustrias"), vendedor: vA, creada: sumarDias(hoy, -6), entrega: sumarDias(hoy, 5),
    partidas: [{ cantidad: 50, precio_unitario: 65, descripcion: "Bordado de logo en polo del cliente", tipo_prenda: "playera", color: "Verde" }],
    notas: "Bordado sobre prendas que trajo el cliente",
  });
  const detBordado = bordarCliente.detalles[0];
  const ptBordado = ok(
    await sb
      .from("produccion_taller")
      .insert({ orden_detalle_id: detBordado.id, taller_id: talleres.bordado, estado: "in-progress", fecha_inicio: hace(30), usuario_id: null })
      .select("id")
      .single(),
    "bordado de la orden"
  );
  // El trigger proteger_recepcion llama a private.mi_usuario_id(): con la llave
  // service_role solo funciona si se aplicó sql/permisos_service_role_private.sql.
  const recepcion = async (fila, que) => {
    const { error } = await sb.from("recepciones_prendas").insert({ ...fila, recibido_por: admin?.id ?? null });
    if (!error) return true;
    console.warn(`  (No se creó la ${que}: ${error.message}. Aplica sql/permisos_service_role_private.sql y vuelve a correr el script.)`);
    return false;
  };
  const nRecepciones = [
    await recepcion(
      {
        orden_id: bordarCliente.id, fecha: sumarDias(hoy, -6), descripcion: "Playeras polo verdes del cliente (sin bordar)", cantidad: 52,
        entrego: "Ing. Martínez (almacén del cliente)", notas: "Traen 2 de más por si se daña alguna.",
      },
      "recepción abierta"
    ),
  ];

  const entregadaCliente = await orden({
    cliente: cli("Hotel"), vendedor: vB, estado: "Entregada", creada: sumarDias(hoy, -30), entrega: sumarDias(hoy, -16),
    partidas: [{ cantidad: 30, precio_unitario: 70, descripcion: "Bordado de corona en filipina del cliente", tipo_prenda: "camisa", color: "Blanco" }],
    notas: "Prendas del cliente ya entregadas",
  });
  await pago(entregadaCliente, entregadaCliente.total, sumarDias(hoy, -16), "Efectivo", "Pago al entregar");
  nRecepciones.push(
    await recepcion(
      {
        orden_id: entregadaCliente.id, fecha: sumarDias(hoy, -30), descripcion: "Filipinas blancas de cocina", cantidad: 32, entrego: "Chef ejecutivo",
        entregadas: 30, sobrantes: 1, danadas: 1, fecha_cierre: sumarDias(hoy, -16), recibio_cierre: "Gerente de alimentos",
        notas: "Una filipina se dañó en la máquina; el cliente aceptó la reposición con descuento.",
      },
      "recepción cerrada"
    )
  );

  // 8c. Piezas dañadas en varios talleres (una de prenda del cliente).
  const otrosTrabajos = enProceso.filter((p) => ["corte", "costura", "sublimacion"].includes(nombreTaller[p.taller_id]));
  const personalPor = {};
  for (const t of ["corte", "costura", "sublimacion"]) personalPor[t] = await personalDe(t);
  const mermas = [
    {
      taller: "bordado", orden_detalle_id: detBordado.id, orden_id: bordarCliente.id, produccion_taller_id: ptBordado.id, empleado_id: bordadores[0]?.id ?? null,
      maquina_id: maqGrande?.id ?? null, cantidad: 1, causa: "registro", prenda_cliente: true, fecha: sumarDias(hoy, -2),
      descripcion: `${MARCA} El aro se movió y el logo quedó desfasado.`,
    },
    {
      taller: "bordado", orden_detalle_id: detBordado.id, orden_id: bordarCliente.id, produccion_taller_id: ptBordado.id, empleado_id: bordadores[1]?.id ?? bordadores[0]?.id ?? null,
      maquina_id: maqMediana?.id ?? null, cantidad: 1, causa: "perforada", prenda_cliente: true, fecha: sumarDias(hoy, -1),
      descripcion: `${MARCA} La aguja perforó la tela delgada.`,
    },
  ];
  const causas = { corte: ["mancha", "Mancha de gis en el delantero."], costura: ["otro", "Costura torcida en el cuello; se descosió."], sublimacion: ["posicion", "El papel se movió en la plancha."] };
  for (const p of otrosTrabajos.slice(0, 3)) {
    const t = nombreTaller[p.taller_id];
    mermas.push({
      taller: t, orden_detalle_id: p.orden_detalle_id, orden_id: p.orden_detalles?.orden_id ?? null, produccion_taller_id: p.id,
      empleado_id: personalPor[t]?.[0]?.id ?? null, maquina_id: maqDe(t)[0]?.id ?? null, cantidad: 1 + hash(p.id, 2), causa: causas[t][0],
      fecha: sumarDias(hoy, -(1 + hash(p.id, 5))), descripcion: `${MARCA} ${causas[t][1]}`, origen: "captura",
    });
  }
  // Todas las filas con las mismas columnas: en un insert múltiple supabase-js manda
  // NULL en las que falten (no usa el valor por defecto) y origen es NOT NULL.
  ok(
    await sb.from("mermas_produccion").insert(mermas.map((m) => ({ origen: "tableta", prenda_cliente: false, ...m }))),
    "piezas dañadas"
  );

  // 8d. Consumo de hilo registrado (igual que registrar_consumo_bordado: salidas del kárdex).
  const hilosInv = ok(await sb.from("materiales").select("id,nombre,unidad,stock_actual,precio_unitario").eq("tipo", "hilo").gt("stock_actual", 5).not("nombre", "ilike", "%[PRUEBA]%").limit(2), "hilos del inventario");
  const movimientos = [];
  const detalleConsumo = [];
  for (const [i, h] of hilosInv.entries()) {
    const cant = i === 0 ? 3 : 1;
    const stock = Number(h.stock_actual);
    ok(await sb.from("materiales").update({ stock_actual: stock - cant }).eq("id", h.id), "descontar hilo");
    const nota = i === 0 ? "Relleno del logo · 2,650 m" : "Contorno y letras · 610 m";
    const mov = ok(
      await sb
        .from("movimientos_material")
        .insert({
          material_id: h.id, tipo_movimiento: "salida", cantidad: cant, stock_anterior: stock, stock_nuevo: stock - cant,
          motivo: `Consumo ${bordarCliente.folio} · Bordado · ${nota}`, orden_id: bordarCliente.id, costo_unitario: Number(h.precio_unitario ?? 0),
        })
        .select("id")
        .single(),
      "salida de hilo"
    );
    movimientos.push(mov.id);
    detalleConsumo.push({ material_id: h.id, material: h.nombre, cantidad: cant, unidad: h.unidad, nota });
  }
  if (movimientos.length)
    ok(
      await sb.from("consumos_bordado").insert({ orden_detalle_id: detBordado.id, orden_id: bordarCliente.id, movimientos, detalle: detalleConsumo, registrado_por: admin?.id ?? null }),
      "consumo de bordado"
    );
  console.log(
    `  Bordado: ${SERVICIOS.length} servicio(s) de máquina, ${nRecepciones.filter(Boolean).length} recepción(es) de prendas del cliente (${bordarCliente.folio} abierta, ${entregadaCliente.folio} cerrada), ` +
      `${mermas.length} pieza(s) dañada(s), consumo de hilo ${movimientos.length ? "registrado" : "omitido (sin hilo en existencia)"}`
  );
}

// ------------------------------------------------------------------ main
async function main() {
  if (!URL_SUPABASE) throw new Error("Falta VITE_SUPABASE_URL en .env");
  if (!LLAVE) throw new Error('Falta la llave: $env:SUPABASE_SERVICE_ROLE_KEY = "<service_role key>"');
  sb = createClient(URL_SUPABASE, LLAVE, { auth: { persistSession: false, autoRefreshToken: false } });

  console.log("Borrando datos de prueba anteriores…");
  await borrar();
  if (process.argv.includes("--borrar")) return;
  console.log("Creando datos de prueba…");
  await crear();
  console.log("Listo.");
}

main().catch((e) => {
  console.error("ERROR:", e.message);
  process.exit(1);
});
