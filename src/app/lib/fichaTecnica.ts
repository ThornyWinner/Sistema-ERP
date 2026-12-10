/**
 * fichaTecnica.ts — Ficha técnica del diseño para Corte, Sublimación y Bordado
 * (sql/diseno_biblioteca_fichas.sql, tabla fichas_tecnicas).
 *
 * Diseño anota la tela y las indicaciones para cada taller; el PDF se arma en el
 * navegador (diálogo de impresión → "Guardar como PDF") con:
 *  - datos de la orden y del producto, y el desglose de tallas del mismo producto/color;
 *  - el boceto aprobado (quién y cuándo lo aprobó). Sin aprobación sale como BORRADOR;
 *  - los logos ligados al producto: técnica, ubicación, medidas, posición, colores,
 *    hilos, puntadas y nombre de los archivos de Corel/Illustrator y de ponchado;
 *  - una sección por cada taller por el que pasa el producto, y firmas.
 */
import { supabase } from "./supabase";
import { escaparHtml as esc, imprimirHtml } from "./impresion";
import { formatFecha } from "./fechas";
import { FECHA_LARGA, detallePartida } from "./notaOrden";
import { NOMBRE_EMPRESA } from "./documentoVenta";
import { enlaceArchivo, esPdf, textoRespuesta, type PropuestaDiseno } from "./disenos";
import {
  PROGRAMAS,
  TECNICAS,
  UBICACIONES,
  enlaceLogo,
  esPdfRuta,
  type LogoCliente,
} from "./logosCliente";
import type { Orden, ProductoOrden, Taller } from "../data/modelo";

export interface FichaTecnica {
  detalleId: string;
  tela: string;
  notasCorte: string;
  notasSublimacion: string;
  notasBordado: string;
  notasGenerales: string;
  updatedAt: string | null;
}

export const fichaVacia = (detalleId: string): FichaTecnica => ({
  detalleId,
  tela: "",
  notasCorte: "",
  notasSublimacion: "",
  notasBordado: "",
  notasGenerales: "",
  updatedAt: null,
});

/** Ficha guardada del producto (o vacía). Lanza error si la tabla no existe. */
export async function cargarFicha(detalleId: string): Promise<FichaTecnica> {
  const { data, error } = await supabase
    .from("fichas_tecnicas")
    .select("orden_detalle_id,tela,notas_corte,notas_sublimacion,notas_bordado,notas_generales,updated_at")
    .eq("orden_detalle_id", detalleId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return fichaVacia(detalleId);
  return {
    detalleId,
    tela: data.tela ?? "",
    notasCorte: data.notas_corte ?? "",
    notasSublimacion: data.notas_sublimacion ?? "",
    notasBordado: data.notas_bordado ?? "",
    notasGenerales: data.notas_generales ?? "",
    updatedAt: data.updated_at,
  };
}

export async function guardarFicha(f: FichaTecnica) {
  const { error } = await supabase.rpc("guardar_ficha_tecnica", {
    p_detalle: f.detalleId,
    p_tela: f.tela,
    p_notas_corte: f.notasCorte,
    p_notas_sublimacion: f.notasSublimacion,
    p_notas_bordado: f.notasBordado,
    p_notas_generales: f.notasGenerales,
  });
  if (error) throw error;
}

/** Tallas del mismo producto y color en la orden (para Corte): [["CH", 10], ["M", 25]…]. */
export function desgloseTallas(orden: Orden, producto: ProductoOrden): [string, number][] {
  const clave = (p: ProductoOrden) => `${p.nombre.trim().toLowerCase()}|${(p.color || "").trim().toLowerCase()}`;
  const mapa = new Map<string, number>();
  for (const p of orden.productos) {
    if (clave(p) !== clave(producto) || p.cantidad <= 0) continue;
    const t = p.talla || "Sin talla";
    mapa.set(t, (mapa.get(t) ?? 0) + p.cantidad);
  }
  return [...mapa.entries()];
}

const TALLER_TEXTO: Record<Taller, string> = {
  diseno: "Diseño",
  sublimacion: "Sublimación",
  corte: "Corte",
  costura: "Costura",
  bordado: "Bordado",
};

const parrafo = (t: string | null | undefined) =>
  t ? `<p class="nota">${esc(t).replace(/\n/g, "<br>")}</p>` : "";

const lista = (xs: string[]) => (xs.length ? xs.map((x) => `<span class="chip">${esc(x)}</span>`).join(" ") : "—");

/** Arma e imprime la ficha técnica (PDF desde el diálogo de impresión). */
export async function imprimirFichaTecnica(d: {
  orden: Orden;
  producto: ProductoOrden;
  aprobada?: PropuestaDiseno;
  ultima?: PropuestaDiseno;
  logos: LogoCliente[];
  ficha: FichaTecnica;
  disenador?: string;
  /** Revisión técnica del archivo final (sql/aprobacion_enlace_revision.sql). */
  revision?: { completa: boolean; revisadoPor: string | null; revisadoAt: string | null } | null;
}) {
  const { orden, producto, ficha } = d;
  const boceto = d.aprobada ?? d.ultima;
  const urlBoceto = boceto ? await enlaceArchivo(boceto.archivoPath, 3600).catch(() => null) : null;
  const vistas = await Promise.all(
    d.logos.map((l) => (l.archivoVista && !esPdfRuta(l.archivoVista) ? enlaceLogo(l.archivoVista).catch(() => null) : null))
  );

  const tallas = desgloseTallas(orden, producto);
  const totalTallas = tallas.reduce((s, [, n]) => s + n, 0);
  const pers = producto.personalizacion;
  const pasa = (t: Taller) => producto.talleres.includes(t);
  const logosDe = (...tecnicas: string[]) => d.logos.filter((l) => tecnicas.includes(l.tecnica));

  const bocetoHtml = !boceto
    ? `<div class="vacio">Sin boceto</div>`
    : esPdf(boceto) || !urlBoceto
    ? `<div class="vacio">Boceto v${boceto.version} en PDF: se anexa impreso.</div>`
    : `<img class="boceto" src="${esc(urlBoceto)}" alt="Boceto aprobado">`;

  const filasLogos = d.logos
    .map((l, i) => {
      const vista = vistas[i]
        ? `<img src="${esc(vistas[i]!)}" alt="">`
        : `<div class="mini">${l.archivoVista ? "PDF" : "—"}</div>`;
      return `<tr>
        <td class="v">${vista}</td>
        <td><b>${esc(l.nombre)}</b><br><small>${esc(TECNICAS[l.tecnica])}${l.programa ? ` · ${esc(PROGRAMAS[l.programa])}` : ""}</small></td>
        <td>${l.ubicacion ? esc(UBICACIONES[l.ubicacion]) : "—"}${l.posicion ? `<br><small>${esc(l.posicion)}</small>` : ""}</td>
        <td class="n">${l.anchoCm ?? "—"} × ${l.altoCm ?? "—"}</td>
        <td>${l.tecnica === "bordado" ? lista(l.hilos) : lista(l.colores)}</td>
        <td>${
          l.puntadas
            ? l.puntadas.toLocaleString("es-MX")
            : l.puntadasEstimadas
            ? `≈ ${l.puntadasEstimadas.toLocaleString("es-MX")} (estimado)`
            : "—"
        }</td>
        <td><small>${esc(l.archivoPonchadoNombre ?? (l.archivoPonchado ? "Sí" : "—"))}<br>${esc(l.archivoFuenteNombre ?? "")}</small></td>
      </tr>`;
    })
    .join("");

  const seccion = (titulo: string, cuerpo: string) =>
    `<section class="taller"><h3>${esc(titulo)}</h3>${cuerpo || '<p class="nota muted">Sin indicaciones.</p>'}</section>`;

  const secciones: string[] = [];
  if (pasa("corte")) {
    secciones.push(
      seccion(
        "Corte",
        `${ficha.tela ? `<p><b>Tela:</b> ${esc(ficha.tela)}</p>` : ""}
         <p><b>Prenda:</b> ${esc(producto.tipoPrenda || producto.nombre)}${producto.corte ? ` · corte ${esc(producto.corte)}` : ""}${producto.manga ? ` · manga ${esc(producto.manga)}` : ""} · color ${esc(producto.color || "—")}</p>
         ${parrafo(ficha.notasCorte)}`
      )
    );
  }
  if (pasa("sublimacion")) {
    const subl = logosDe("sublimacion", "dtf", "vinil", "serigrafia");
    const colores = [...new Set(subl.flatMap((l) => l.colores))];
    secciones.push(
      seccion(
        "Sublimación / impresión",
        `${colores.length ? `<p><b>Colores:</b> ${lista(colores)}</p>` : ""}
         ${subl.length ? `<p><b>Aplicaciones:</b> ${subl.map((l) => esc(`${l.nombre} (${l.ubicacion ? UBICACIONES[l.ubicacion] : "—"}, ${l.anchoCm ?? "?"}×${l.altoCm ?? "?"} cm)`)).join("; ")}</p>` : ""}
         ${parrafo(ficha.notasSublimacion)}`
      )
    );
  }
  if (pasa("bordado") || pers?.lugarBordado || pers?.coloresHilo?.length) {
    const bord = logosDe("bordado");
    const hilos = [...new Set([...bord.flatMap((l) => l.hilos), ...(pers?.coloresHilo ?? [])])];
    secciones.push(
      seccion(
        "Bordado",
        `${pers?.lugarBordado ? `<p><b>Lugar (de la orden):</b> ${esc(pers.lugarBordado)}</p>` : ""}
         ${hilos.length ? `<p><b>Hilos:</b> ${lista(hilos)}</p>` : ""}
         ${bord.length ? `<p><b>Ponchados:</b> ${bord.map((l) => esc(`${l.nombre}: ${l.archivoPonchadoNombre ?? "sin archivo"}${l.puntadas ? `, ${l.puntadas.toLocaleString("es-MX")} puntadas` : ""}`)).join("; ")}</p>` : ""}
         ${parrafo(pers?.notas)}
         ${parrafo(ficha.notasBordado)}`
      )
    );
  }

  const aprobacion = d.aprobada
    ? `<span class="ok">APROBADO</span> v${d.aprobada.version} · ${esc(textoRespuesta(d.aprobada) ?? "")}`
    : `<span class="borrador">BORRADOR — el cliente aún no aprueba el diseño</span>`;

  const revisionHtml = !d.revision
    ? ""
    : d.revision.completa
    ? `<br><small>Revisión técnica completa${d.revision.revisadoPor ? ` · ${esc(d.revision.revisadoPor)}` : ""}${
        d.revision.revisadoAt ? ` · ${esc(formatFecha(d.revision.revisadoAt, FECHA_LARGA))}` : ""
      }</small>`
    : `<br><small><b>Revisión técnica pendiente</b></small>`;

  const impreso = formatFecha(new Date().toISOString(), { ...FECHA_LARGA, hour: "2-digit", minute: "2-digit" });

  imprimirHtml(`<!doctype html><html lang="es"><head><meta charset="utf-8">
  <title>Ficha técnica — ${esc(orden.numero)} — ${esc(producto.nombre)}</title>
  <style>
    @page{size:letter;margin:12mm}
    body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;color:#111;font-size:11.5px;margin:0}
    header{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #111;padding-bottom:6px;margin-bottom:10px}
    h1{font-size:17px;margin:0}h2{font-size:12px;font-weight:500;color:#444;margin:2px 0 0}
    h3{font-size:12.5px;margin:0 0 6px;text-transform:uppercase;letter-spacing:.04em}
    .estado{text-align:right;font-size:11px}.ok{background:#0a7d32;color:#fff;padding:2px 8px;border-radius:4px;font-weight:600}
    .borrador{background:#b42318;color:#fff;padding:2px 8px;border-radius:4px;font-weight:600}
    .grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}
    table{border-collapse:collapse;width:100%}
    .datos td{padding:2px 8px 2px 0;vertical-align:top}.datos td:first-child{color:#555;white-space:nowrap}
    .tallas th,.tallas td,.logos th,.logos td{border:1px solid #ccc;padding:4px 6px;text-align:left;vertical-align:top}
    .tallas th,.logos th{background:#f2f2f2;font-weight:600}
    .tallas td.n,.logos td.n{text-align:center;white-space:nowrap}
    img.boceto{display:block;max-width:100%;max-height:330px;margin:0 auto;border:1px solid #ddd;border-radius:6px}
    .logos td.v{width:58px}.logos img{width:54px;height:54px;object-fit:contain}
    .mini,.vacio{border:1px dashed #999;color:#666;text-align:center}.mini{width:54px;height:54px;line-height:54px}
    .vacio{padding:50px 10px}
    .chip{display:inline-block;border:1px solid #bbb;border-radius:10px;padding:0 6px;margin:1px 0}
    .taller{border:1px solid #ccc;border-radius:6px;padding:8px 10px;margin-top:10px;break-inside:avoid}
    .nota{margin:4px 0;line-height:1.45}.muted{color:#777}
    .bloque{margin-top:10px}
    .firmas{display:flex;gap:28px;margin-top:34px}.firma{flex:1;border-top:1px solid #111;padding-top:4px;text-align:center;color:#444}
    small{color:#555}
  </style></head><body>
  <header>
    <div>
      <h1>${esc(NOMBRE_EMPRESA)}</h1>
      <h2>Ficha técnica de producción · Orden ${esc(orden.numero)}</h2>
    </div>
    <div class="estado">${aprobacion}${revisionHtml}<br><small>Impresa el ${esc(impreso)}</small></div>
  </header>

  <div class="grid">
    <div>
      <table class="datos">
        <tr><td>Cliente</td><td><b>${esc(orden.cliente)}</b></td></tr>
        <tr><td>Producto</td><td><b>${esc(producto.nombre)}</b>${producto.marca ? ` · ${esc(producto.marca)}` : ""}</td></tr>
        <tr><td>Detalle</td><td>${esc(detallePartida(producto) || "—")}</td></tr>
        ${ficha.tela ? `<tr><td>Tela</td><td>${esc(ficha.tela)}</td></tr>` : ""}
        <tr><td>Entrega</td><td>${esc(formatFecha(orden.fechaEntrega, FECHA_LARGA))}</td></tr>
        <tr><td>Vendedor</td><td>${esc(orden.vendedor)}</td></tr>
        ${d.disenador ? `<tr><td>Diseñó</td><td>${esc(d.disenador)}</td></tr>` : ""}
        <tr><td>Ruta</td><td>${producto.talleres.map((t) => esc(TALLER_TEXTO[t])).join(" → ") || "—"}</td></tr>
      </table>
      <div class="bloque">
        <table class="tallas">
          <tr><th>Talla</th>${tallas.map(([t]) => `<th class="n">${esc(t)}</th>`).join("")}<th class="n">Total</th></tr>
          <tr><td>Piezas</td>${tallas.map(([, n]) => `<td class="n">${n}</td>`).join("")}<td class="n"><b>${totalTallas}</b></td></tr>
        </table>
        <small>Todas las tallas de "${esc(producto.nombre)}" color ${esc(producto.color || "—")} en esta orden.</small>
      </div>
      ${boceto?.notas ? `<div class="bloque"><b>Notas del diseño:</b>${parrafo(boceto.notas)}</div>` : ""}
      ${producto.notas ? `<div class="bloque"><b>Notas de la partida:</b>${parrafo(producto.notas)}</div>` : ""}
      ${ficha.notasGenerales ? `<div class="bloque"><b>Indicaciones generales:</b>${parrafo(ficha.notasGenerales)}</div>` : ""}
    </div>
    <div>${bocetoHtml}</div>
  </div>

  ${
    d.logos.length
      ? `<div class="bloque"><h3>Logos y aplicaciones</h3>
    <table class="logos">
      <tr><th></th><th>Logo</th><th>Ubicación / posición</th><th class="n">Ancho × alto (cm)</th><th>Colores / hilos</th><th>Puntadas</th><th>Archivos</th></tr>
      ${filasLogos}
    </table></div>`
      : ""
  }

  ${secciones.join("")}

  <div class="firmas">
    <div class="firma">Diseño</div>
    <div class="firma">Revisó</div>
    <div class="firma">Recibe taller</div>
  </div>
  </body></html>`);
}
