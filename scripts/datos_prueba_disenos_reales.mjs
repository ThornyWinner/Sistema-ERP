/**
 * datos_prueba_disenos_reales.mjs — Datos de prueba de Diseño con trabajos REALES de la
 * computadora de Diseño (carpeta Disenos_Extraidos, fuera del repositorio).
 *
 * Qué crea, según Disenos_Extraidos/manifiesto_demo.json:
 *  - Clientes nuevos (con giro y permiso de galería) y uno existente (p. ej. Público en general).
 *  - Logos en la biblioteca con su vista y su archivo editable (CDR/AI/PDF reales). Los que el
 *    manifiesto marca "colores": "auto" llevan los colores medidos (Pantone aproximado); los
 *    de bordado con "estimar" llevan cobertura y puntadas estimadas. Los que no, quedan sin
 *    colores ni puntadas para probar el cálculo desde la app.
 *  - Órdenes con sus partidas, talleres, solicitud de diseño, referencias del cliente
 *    (fotos de WhatsApp, ideas de ChatGPT/Gemini), versiones del boceto (rechazadas con
 *    motivos, enviadas, por enviar con checklist, aprobadas con calificación), revisión
 *    técnica, archivos finales, listas de tallas con nombre y número, conversación por
 *    producto con menciones y adjuntos, diseños tomados como base (galería) y enlaces de
 *    aprobación del cliente.
 *  - Plantillas de prenda (talleros reales en CDR) y recursos de diseño (pantoneras,
 *    pictogramas y la fuente Anton del repositorio).
 *
 * Antes hay que preparar los archivos (miniaturas de los .cdr, imágenes reducidas):
 *   python scripts/preparar_disenos_reales.py
 *
 * Uso (PowerShell), desde la raíz del proyecto:
 *   $env:SUPABASE_SERVICE_ROLE_KEY = "<service_role key de Supabase → Settings → API>"
 *   node scripts/datos_prueba_disenos_reales.mjs            # crea (borra antes lo suyo)
 *   node scripts/datos_prueba_disenos_reales.mjs --borrar   # solo borra
 *   node scripts/datos_prueba_disenos_reales.mjs --simular  # revisa el manifiesto sin tocar la base
 * Opcional: --carpeta <ruta> (por omisión Disenos_Extraidos).
 *
 * Todo lo que crea lleva la marca del manifiesto (notas de clientes y órdenes) o la ruta
 * plantillas/demo-real-… y recursos/demo-real-… en Storage, y se borra con --borrar
 * (también se borra solo al volver a correrlo). No toca lo de scripts/datos_prueba_disenos.mjs.
 * La llave service_role NO se guarda en ningún archivo: solo vive en la variable de la terminal.
 */
import { existsSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

// ------------------------------------------------------------------ conexión y archivos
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
const iCarpeta = process.argv.indexOf("--carpeta");
const CARPETA = path.resolve(iCarpeta > 0 ? process.argv[iCarpeta + 1] : "Disenos_Extraidos");
const PREPARADO = path.join(CARPETA, "_preparado");
const PREFIJO_PLANTILLA = "plantillas/demo-real-";
const PREFIJO_RECURSO = "recursos/demo-real-";

let sb;
let M; // manifiesto
let A; // archivos preparados
let MARCA;

const ok = ({ data, error }, que) => {
  if (error) throw new Error(`${que}: ${error.message}`);
  return data;
};
const hace = (dias) => new Date(Date.now() - dias * 86400000).toISOString();
const fecha = (diasAdelante) => new Date(Date.now() + diasAdelante * 86400000).toISOString().slice(0, 10);

/** Archivo preparado de una referencia del manifiesto: { datos, tipo, nombre, ext, info }. */
function archivo(ref) {
  const info = A[ref];
  if (!info) throw new Error(`Falta preparar "${ref}". Corre: python scripts/preparar_disenos_reales.py`);
  const ext = path.extname(info.archivo).slice(1).toLowerCase();
  return { datos: readFileSync(path.join(PREPARADO, info.archivo)), tipo: info.tipo, nombre: info.nombre, ext, info };
}

async function subir(bucket, ruta, a) {
  ok(await sb.storage.from(bucket).upload(ruta, a.datos, { contentType: a.tipo, upsert: true }), `subir ${bucket}/${ruta}`);
  return ruta;
}

// ------------------------------------------------------------------ colores (Pantone aproximado)
// Misma tabla que usa la app (src/app/lib/pantone.ts) y la misma regla de Blanco/Negro.
const hexARgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
function lab(hex) {
  const [r, g, b] = hexARgb(hex).map((c) => {
    c /= 255;
    return c > 0.04045 ? ((c + 0.055) / 1.055) ** 2.4 : c / 12.92;
  });
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = f((r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047);
  const y = f(r * 0.2126 + g * 0.7152 + b * 0.0722);
  const z = f((r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883);
  return { L: 116 * y - 16, a: 500 * (x - y), b: 200 * (y - z) };
}
const PANTONES = [...readFileSync(new URL("../src/app/lib/pantone.ts", import.meta.url), "utf8").matchAll(/\["([^"]+)",\s*"(#[0-9A-Fa-f]{6})"\]/g)].map(
  ([, codigo, hex]) => ({ codigo, lab: lab(hex) })
);
function nombreColor(hex) {
  const l = lab(hex);
  const croma = Math.hypot(l.a, l.b);
  if (croma < 6 && l.L > 93) return "Blanco";
  if (croma < 6 && l.L < 12) return "Negro";
  let mejor = null;
  for (const p of PANTONES) {
    const d = Math.hypot(l.L - p.lab.L, l.a - p.lab.a, l.b - p.lab.b);
    if (!mejor || d < mejor.d) mejor = { d, codigo: p.codigo };
  }
  return mejor ? `Pantone ${mejor.codigo}` : null;
}

// ------------------------------------------------------------------ borrar
async function listarRecursivo(bucket, carpeta) {
  const { data, error } = await sb.storage.from(bucket).list(carpeta, { limit: 1000 });
  if (error || !data) return [];
  const rutas = [];
  for (const f of data) {
    const r = carpeta ? `${carpeta}/${f.name}` : f.name;
    if (f.id === null || f.metadata === null) rutas.push(...(await listarRecursivo(bucket, r)));
    else rutas.push(r);
  }
  return rutas;
}
async function quitarArchivos(bucket, rutas) {
  for (let i = 0; i < rutas.length; i += 100) await sb.storage.from(bucket).remove(rutas.slice(i, i + 100));
}

async function borrar() {
  const ordenes = ok(await sb.from("ordenes").select("id").like("notas", `${MARCA}%`), "buscar órdenes");
  const idsO = ordenes.map((o) => o.id);
  for (const id of idsO) {
    await quitarArchivos("disenos", await listarRecursivo("disenos", id));
    ok(await sb.from("notificaciones").delete().like("enlace", `%${id}%`), "borrar avisos");
  }
  if (idsO.length) {
    ok(await sb.from("listas_tallas").delete().in("orden_id", idsO), "borrar listas de tallas");
    ok(await sb.from("reporte_produccion_partidas").delete().in("orden_id", idsO), "borrar piezas reportadas");
    ok(await sb.from("ordenes").delete().in("id", idsO), "borrar órdenes");
  }

  const clientes = ok(await sb.from("clientes").select("id").like("notas", `${MARCA}%`), "buscar clientes");
  const idsC = clientes.map((c) => c.id);
  if (idsC.length) {
    const logos = ok(await sb.from("logos_cliente").select("id,cliente_id").in("cliente_id", idsC), "buscar logos");
    for (const l of logos) await quitarArchivos("logos_clientes", await listarRecursivo("logos_clientes", `${l.cliente_id}/${l.id}`));
    ok(await sb.from("logos_cliente").delete().in("cliente_id", idsC), "borrar logos");
    ok(await sb.from("kits_marca").delete().in("cliente_id", idsC), "borrar kits");
    ok(await sb.from("clientes").delete().in("id", idsC), "borrar clientes");
  }

  const plantillas = ok(await sb.from("plantillas_prenda").select("id,archivo_path").like("archivo_path", `${PREFIJO_PLANTILLA}%`), "buscar plantillas");
  if (plantillas.length) {
    ok(await sb.from("plantillas_prenda").delete().in("id", plantillas.map((p) => p.id)), "borrar plantillas");
    await quitarArchivos("plantillas_prenda", plantillas.map((p) => p.archivo_path));
  }
  const recursos = ok(await sb.from("recursos_diseno").select("id,archivo_path").like("archivo_path", `${PREFIJO_RECURSO}%`), "buscar recursos");
  if (recursos.length) {
    ok(await sb.from("recursos_diseno").delete().in("id", recursos.map((r) => r.id)), "borrar recursos");
    await quitarArchivos("recursos_diseno", recursos.map((r) => r.archivo_path));
  }
  console.log(`Borrado: ${idsO.length} orden(es), ${idsC.length} cliente(s), ${plantillas.length} plantilla(s), ${recursos.length} recurso(s).`);
}

// ------------------------------------------------------------------ crear
async function crear() {
  const ts = Date.now();
  let n = 0;
  const unico = () => `${ts}-${++n}`;

  // Catálogos y usuarios
  const idDe = async (tabla, nombre) => ok(await sb.from(tabla).select("id").eq("nombre", nombre).maybeSingle(), tabla)?.id;
  const estadoPendiente = await idDe("estados_orden", "Pendiente");
  const estadoEntregada = await idDe("estados_orden", "Entregada");
  const tipoFab = await idDe("tipos_venta", "Fabricacion");
  const metodo = await idDe("metodos_pago", "Transferencia");
  const pagoPend = await idDe("estados_pago", "Pendiente");
  const talleres = Object.fromEntries(ok(await sb.from("talleres").select("id,nombre"), "talleres").map((t) => [t.nombre, t.id]));
  const usuarios = ok(await sb.from("usuarios").select("id,username,nombre,estado,roles(nombre)").eq("estado", "activo"), "usuarios");
  const usuario = (username) => {
    const u = usuarios.find((x) => x.username === username);
    if (!u) throw new Error(`No hay un usuario activo "${username}" (manifiesto).`);
    return u;
  };
  const disenador = usuarios.find((u) => u.roles?.nombre === "disenador");
  const admins = usuarios.filter((u) => u.roles?.nombre === "admin_primario");

  // Clientes
  const clientes = {};
  for (const c of M.clientes) {
    if (c.existente) {
      const fila = ok(await sb.from("clientes").select("id,razon_social,nombre_comercial").ilike("razon_social", c.existente).limit(1), "cliente existente")[0];
      if (!fila) throw new Error(`No existe el cliente "${c.existente}".`);
      clientes[c.clave] = fila;
      continue;
    }
    clientes[c.clave] = ok(
      await sb
        .from("clientes")
        .insert({
          razon_social: c.razon_social, nombre_comercial: c.nombre_comercial, giro: c.giro, permiso_galeria: c.permiso_galeria ?? null,
          contacto: c.contacto ?? null, telefono: c.telefono ?? null, notas: `${MARCA} Cliente con diseños reales de prueba.`,
        })
        .select("id,razon_social,nombre_comercial")
        .single(),
      `cliente ${c.razon_social}`
    );
  }

  // Logos de la biblioteca
  const logos = {};
  for (const l of M.logos) {
    const cli = clientes[l.cliente];
    const id = randomUUID();
    const base = `${cli.id}/${id}`;
    const vista = archivo(l.vista);
    const fila = {
      id, cliente_id: cli.id, nombre: l.nombre, tecnica: l.tecnica, ubicacion: l.ubicacion ?? null, ancho_cm: l.ancho_cm ?? null, alto_cm: l.alto_cm ?? null,
      programa: l.programa ?? null, notas: l.notas ?? null, puntadas: l.puntadas ?? null, colores: [], hilos: [],
      cargo_desarrollo: l.cargo_desarrollo ?? null, concepto_desarrollo: l.concepto_desarrollo ?? null, creado_por: disenador?.id ?? null,
    };
    fila.archivo_vista = await subir("logos_clientes", `${base}/vista-${unico()}.${vista.ext}`, vista);
    if (l.fuente) {
      const f = archivo(l.fuente);
      fila.archivo_fuente = await subir("logos_clientes", `${base}/fuente-${unico()}.${f.ext}`, f);
      fila.archivo_fuente_nombre = f.nombre;
    }
    if (l.colores === "auto") fila.colores = [...new Set((vista.info.colores ?? []).map(nombreColor).filter(Boolean))];
    else if (Array.isArray(l.colores)) fila.colores = l.colores;
    if (l.estimar && vista.info.cobertura && l.ancho_cm && l.alto_cm) {
      fila.cobertura = vista.info.cobertura;
      fila.estimado_base = 310;
      // Igual que la app (lib/estimadoPuntadas.ts): redondeado a centenas, mínimo 100.
      fila.puntadas_estimadas = Math.max(100, Math.round((l.ancho_cm * l.alto_cm * vista.info.cobertura * 310) / 100) * 100);
      fila.estimado_at = hace(1);
    }
    ok(await sb.from("logos_cliente").insert(fila), `logo ${l.nombre}`);
    logos[l.nombre] = { id, tecnica: l.tecnica };
  }

  // Órdenes
  const creadas = {}; // clave → { orden, partidas: [{detalle, aprobada, ultima}] }
  const enlaces = [];
  const avisos = [];
  for (const o of M.ordenes) {
    const vendedor = usuario(o.vendedor);
    const cli = clientes[o.cliente];
    const orden = ok(
      await sb
        .from("ordenes")
        .insert({
          cliente_id: cli.id, vendedor_id: vendedor.id, fecha_entrega: fecha(o.entrega), estado_id: estadoPendiente,
          tipo_venta_id: tipoFab, metodo_pago_id: metodo, estado_pago_id: pagoPend, anticipo: 0, descuento: 0,
          notas: `${MARCA} Diseños reales de la computadora de Diseño.`, created_at: hace(o.hace), fecha_creacion: hace(o.hace).slice(0, 10),
        })
        .select("id,folio")
        .single(),
      `orden ${o.clave}`
    );
    const reg = { orden, partidas: [] };
    creadas[o.clave] = reg;

    for (const p of o.partidas) {
      const det = ok(
        await sb
          .from("orden_detalles")
          .insert({
            orden_id: orden.id, cantidad: p.cantidad, precio_unitario: p.precio, tipo_produccion: "fabricacion",
            descripcion: p.descripcion, tipo_prenda: p.prenda, color: p.color, created_at: hace(o.hace),
          })
          .select("id")
          .single(),
        `partida ${p.descripcion}`
      ).id;
      const ruta = `${orden.id}/${det}`;
      const partida = { detalle: det, descripcion: p.descripcion, aprobada: null, aprobadaRef: null };
      reg.partidas.push(partida);

      // Talleres: estado de cada uno y quién lleva el diseño.
      const asignado = p.disenador ? disenador?.id ?? null : null;
      ok(
        await sb.from("produccion_taller").insert(
          p.flujo.map((t) => {
            const estado = p.estados?.[t] ?? "pending";
            return {
              orden_detalle_id: det, taller_id: talleres[t], estado, usuario_id: t === "diseno" ? asignado : null,
              fecha_inicio: estado === "pending" ? null : hace(Math.max(0.5, o.hace - 2)),
              fecha_fin: estado === "completed" ? hace(Math.max(0.2, o.hace - 6)) : null,
              piezas_hechas: estado === "completed" ? p.cantidad : 0,
            };
          })
        ),
        "talleres"
      );

      if (p.solicitud) {
        const s = p.solicitud;
        ok(
          await sb.from("solicitudes_diseno").insert({
            orden_detalle_id: det, orden_id: orden.id, descripcion: s.descripcion ?? null, calidad_logo: s.calidad_logo ?? null,
            colores: s.colores ?? null, faltantes: s.faltantes ?? [], esperando_desde: s.esperando_desde != null ? hace(s.esperando_desde) : null,
            creado_por: vendedor.id, created_at: hace(o.hace),
          }),
          "solicitud"
        );
      }
      for (const ref of p.referencias ?? []) {
        const a = archivo(ref);
        const r = await subir("disenos", `${ruta}/ref-${unico()}.${a.ext}`, a);
        ok(await sb.from("referencias_diseno").insert({ orden_detalle_id: det, orden_id: orden.id, archivo_path: r, nombre: a.nombre, tamano: a.datos.length, subido_por: vendedor.id, created_at: hace(o.hace) }), "referencia");
      }
      for (const nombre of p.logos ?? []) {
        if (!logos[nombre]) throw new Error(`El logo "${nombre}" no está en el manifiesto.`);
        ok(await sb.from("orden_detalle_logos").insert({ orden_detalle_id: det, logo_id: logos[nombre].id, orden_id: orden.id }), "ligar logo");
      }

      // Diseño tomado como base (galería): se registra y su boceto queda como referencia.
      if (p.base) {
        const origen = creadas[p.base.orden]?.partidas[p.base.partida];
        if (!origen?.aprobada) throw new Error(`La base de "${p.descripcion}" no tiene versión aprobada (¿va antes en el manifiesto?).`);
        ok(await sb.from("disenos_base").insert({ orden_detalle_id: det, propuesta_base_id: origen.aprobada, usado_por: disenador?.id ?? null, usado_at: hace(Math.max(0.5, o.hace - 1)) }), "diseño base");
        const a = archivo(origen.aprobadaRef);
        const r = await subir("disenos", `${ruta}/ref-${unico()}.${a.ext}`, a);
        ok(await sb.from("referencias_diseno").insert({ orden_detalle_id: det, orden_id: orden.id, archivo_path: r, nombre: `base-${creadas[p.base.orden].orden.folio}.${a.ext}`, tamano: a.datos.length, subido_por: disenador?.id ?? null }), "referencia base");
      }

      // Versiones del boceto
      const tecnicas = new Set([...(p.logos ?? []).map((x) => logos[x].tecnica), ...p.flujo]);
      const clavesChecklist = ["ortografia", "colores", "medida", "posicion", "prenda", ...(tecnicas.has("sublimacion") ? ["espejo"] : []), ...(tecnicas.has("bordado") ? ["letra_minima"] : []), "archivo"];
      for (const [i, v] of (p.versiones ?? []).entries()) {
        const a = archivo(v.archivo);
        const r = await subir("disenos", `${ruta}/${unico()}-v${i + 1}.${a.ext}`, a);
        const enviada = v.enviada != null;
        const respondida = v.respuesta != null;
        const fila = {
          orden_id: orden.id, orden_detalle_id: det, version: i + 1, archivo_path: r, notas: v.notas ?? null, estado: v.estado,
          subida_por: disenador?.id ?? null, subida_at: hace((v.enviada ?? 0.2) + 0.15), oculta_galeria: !!v.oculta_galeria,
          requiere_checklist: !!v.checklist,
        };
        if (enviada)
          Object.assign(fila, {
            enviada_at: hace(v.enviada), primer_envio_at: hace(v.enviada), veces_enviada: 1, enviada_por: vendedor.id,
            canal_envio: v.canal_envio ?? (v.canal === "enlace" ? "enlace" : "mensaje"),
          });
        if (respondida)
          Object.assign(fila, {
            respuesta_fecha: hace(v.respuesta), respuesta_quien: v.quien ?? null, respuesta_canal: v.canal ?? null,
            respuesta_comentarios: v.comentarios ?? null, respuesta_motivos: v.motivos ?? null, respuesta_marcas: v.marcas ?? null,
            respuesta_registrada_at: hace(v.respuesta), respuesta_registrada_por: v.canal === "enlace" ? null : vendedor.id,
          });
        // "pendiente": versión subida que Diseño aún no palomea (el vendedor no la puede enviar).
        // La app solo guarda el checklist completo, así que no hay checklist a medias.
        if (v.checklist && v.checklist !== "pendiente") {
          if (v.checklist !== "completo") throw new Error(`Versión ${i + 1} de ${p.descripcion}: checklist va "completo" o "pendiente".`);
          fila.checklist = Object.fromEntries(clavesChecklist.map((k) => [k, { ok: true, auto: false }]));
          fila.checklist_por = disenador?.id ?? null;
          fila.checklist_at = hace((v.enviada ?? 0.1) + 0.05);
        }
        if (v.calificacion) Object.assign(fila, { calificacion: v.calificacion, calificacion_comentario: v.calificacion_comentario ?? null, calificacion_at: hace(Math.max(0.1, v.respuesta - 1)) });
        const prop = ok(await sb.from("propuestas_diseno").insert(fila).select("id").single(), `versión ${i + 1} de ${p.descripcion}`).id;

        if (v.estado === "aprobada") {
          partida.aprobada = prop;
          partida.aprobadaRef = v.archivo;
        }
        if (v.revision) {
          const marcados = ["curvas", "escala", "ortografia", "colores", "editable", ...(tecnicas.has("bordado") ? ["ponchado", "letra", "puntadas"] : [])];
          ok(await sb.from("revisiones_diseno").insert({ orden_detalle_id: det, orden_id: orden.id, propuesta_id: prop, marcados, notas: "Revisado antes de producción.", completa: true, revisado_por: disenador?.id ?? null, revisado_at: hace(Math.max(0.1, (v.respuesta ?? 1) - 0.5)) }), "revisión");
        }
        if (v.enlace) {
          const firmado = ok(await sb.storage.from("disenos").createSignedUrl(r, 30 * 24 * 3600), "enlace firmado");
          const e = ok(
            await sb.from("enlaces_aprobacion").insert({ propuesta_id: prop, orden_id: orden.id, url_archivo: firmado.signedUrl, url_expira: hace(-30), creado_por: vendedor.id }).select("token").single(),
            "enlace de aprobación"
          );
          enlaces.push(`${orden.folio} · ${p.descripcion} · v${i + 1} (${v.estado}): /aprobar-diseno/${e.token}`);
        }
        if (v.calificacion && v.calificacion <= 2) {
          const titulo = `El cliente calificó el diseño: ${orden.folio} (v${i + 1}) ${"★".repeat(v.calificacion)}${"☆".repeat(5 - v.calificacion)}`;
          for (const u of [vendedor, ...(disenador ? [disenador] : []), ...admins])
            avisos.push({ destinatario: u, titulo, mensaje: v.calificacion_comentario ?? "", enlace: `/ordenes/${orden.id}`, at: hace(Math.max(0.1, v.respuesta - 1)) });
        }
      }

      for (const f of p.finales ?? []) {
        const a = archivo(f.archivo);
        const r = await subir("disenos", `${ruta}/final-${unico()}.${a.ext}`, a);
        ok(
          await sb.from("archivos_produccion").insert({ orden_detalle_id: det, orden_id: orden.id, archivo_path: r, nombre: a.nombre, tamano: a.datos.length, talleres: f.talleres, notas: f.notas ?? null, subido_por: disenador?.id ?? null }),
          "archivo final"
        );
      }

      // Lista de tallas con nombre y número a estampar
      if (p.lista_tallas) {
        const lt = p.lista_tallas;
        // La base no deja repetir nombre (sin importar mayúsculas) dentro de una lista.
        const vistos = new Set();
        for (const [nombre] of lt.jugadores) {
          const k = nombre.trim().toLowerCase();
          if (vistos.has(k)) throw new Error(`Lista "${lt.titulo}": el nombre "${nombre}" está repetido (cada persona va una vez).`);
          vistos.add(k);
        }
        const conNombre = lt.jugadores.some((j) => j[2]);
        const conNumero = lt.jugadores.some((j) => j[3]);
        const lista = ok(
          await sb
            .from("listas_tallas")
            .insert({
              // La base liga el cliente buscando cliente_nombre en la razón social.
              vendedor_id: vendedor.id, cliente_id: cli.id, cliente_nombre: cli.razon_social, titulo: lt.titulo, orden_id: orden.id,
              productos: [{ clave: "p", nombre: lt.producto, color: p.color, tallas: lt.tallas, estampaNombre: conNombre, estampaNumero: conNumero, precioUnitario: p.precio }],
            })
            .select("id")
            .single(),
          "lista de tallas"
        );
        ok(
          await sb.from("listas_tallas_respuestas").insert(
            lt.jugadores.map(([nombre, talla, estampa, numero]) => ({
              lista_id: lista.id, nombre, tallas: { p: talla },
              estampado: { p: { ...(estampa ? { nombre: estampa } : {}), ...(numero ? { numero } : {}) } },
            }))
          ),
          "respuestas de tallas"
        );
      }

      // Conversación por producto
      if (p.mensajes?.length) {
        const ultimoPropio = {};
        for (const m of p.mensajes) {
          const autor = usuario(m.autor);
          const menciones = (m.menciones ?? []).map((x) => usuario(x).id);
          let adjunto = {};
          if (m.adjunto) {
            const a = archivo(m.adjunto);
            const limpio = a.nombre.replace(/[^\w.\-]+/g, "_").slice(-80);
            adjunto = { adjunto_path: await subir("disenos", `${ruta}/msg-${unico()}-${limpio}`, a), adjunto_nombre: a.nombre, adjunto_tipo: a.tipo };
          }
          const at = new Date(Date.now() - m.hace_horas * 3600000).toISOString();
          ok(
            await sb.from("mensajes_partida").insert({ orden_id: orden.id, orden_detalle_id: det, autor_id: autor.id, autor_nombre: autor.nombre, autor_rol: autor.roles?.nombre ?? null, texto: m.texto, menciones, created_at: at, ...adjunto }),
            "mensaje"
          );
          ultimoPropio[autor.id] = at;
          for (const uid of menciones) {
            const u = usuarios.find((x) => x.id === uid);
            const enlace = u.roles?.nombre === "disenador" ? `/talleres/diseno/orden/${orden.id}?conversacion=${det}` : `/ordenes/${orden.id}?conversacion=${det}`;
            avisos.push({ destinatario: u, remitente: autor, titulo: `${autor.nombre} te mencionó · ${orden.folio} · ${p.descripcion}`.slice(0, 120), mensaje: m.texto, enlace, at });
          }
        }
        // Cada quien leyó hasta su último mensaje: lo que escribió el otro después queda «sin leer».
        ok(await sb.from("mensajes_partida_lecturas").insert(Object.entries(ultimoPropio).map(([usuario_id, leido_at]) => ({ usuario_id, orden_detalle_id: det, leido_at }))), "lecturas");
      }
    }

    if (o.entregada) ok(await sb.from("ordenes").update({ estado_id: estadoEntregada }).eq("id", orden.id), "orden entregada");
  }

  if (avisos.length)
    ok(
      await sb.from("notificaciones").insert(
        avisos.map((a) => ({
          envio_id: randomUUID(), destinatario_id: a.destinatario.id, destinatario_nombre: a.destinatario.nombre,
          remitente_id: a.remitente?.id ?? null, remitente_nombre: a.remitente?.nombre ?? "Aviso automático",
          titulo: a.titulo, mensaje: a.mensaje, enlace: a.enlace, created_at: a.at,
        }))
      ),
      "avisos"
    );

  // Plantillas de prenda
  for (const pl of M.plantillas ?? []) {
    const a = archivo(pl.archivo);
    const r = await subir("plantillas_prenda", `${PREFIJO_PLANTILLA}${unico()}.${a.ext}`, a);
    ok(
      await sb.from("plantillas_prenda").insert({ nombre: pl.nombre, tipo_prenda: pl.tipo_prenda, tallas: pl.tallas ?? null, formato: a.ext, archivo_path: r, nombre_archivo: a.nombre, tamano: a.datos.length, notas: pl.notas ?? null, subido_por: disenador?.id ?? null }),
      `plantilla ${pl.nombre}`
    );
  }

  // Recursos de diseño (el archivo se sube antes: la base revisa que exista)
  for (const rc of M.recursos ?? []) {
    const a = archivo(rc.archivo);
    const r = await subir("recursos_diseno", `${PREFIJO_RECURSO}${unico()}.${a.ext}`, a);
    ok(
      await sb.from("recursos_diseno").insert({
        categoria: rc.categoria, subcategoria: rc.categoria === "elemento" ? rc.subcategoria : null, nombre: rc.nombre, etiquetas: rc.etiquetas ?? [],
        licencia: rc.categoria === "fuente" ? rc.licencia ?? "revisar" : null, cliente_id: rc.cliente ? clientes[rc.cliente].id : null,
        notas: rc.notas ?? null, formato: a.ext, archivo_path: r, nombre_archivo: a.nombre, tamano: a.datos.length, subido_por: disenador?.id ?? null,
      }),
      `recurso ${rc.nombre}`
    );
  }

  // Resumen
  console.log("Datos de prueba con diseños reales creados:");
  for (const o of M.ordenes) {
    const c = creadas[o.clave];
    const mc = M.clientes.find((x) => x.clave === o.cliente);
    console.log(`  ${c.orden.folio} · ${mc.nombre_comercial || mc.existente} · ${c.partidas.map((x) => x.descripcion).join(" / ")}`);
  }
  console.log(`  Clientes: ${M.clientes.filter((c) => !c.existente).length} nuevos · Logos: ${M.logos.length} · Plantillas: ${(M.plantillas ?? []).length} · Recursos: ${(M.recursos ?? []).length}`);
  if (enlaces.length) {
    console.log("  Enlaces del cliente (ábrelos en una ventana de incógnito):");
    for (const e of enlaces) console.log(`    ${e}`);
  }
  if (!disenador) console.log("  (No hay diseñador activo: todo quedó sin asignar.)");
}

// ------------------------------------------------------------------ simulación
// --simular: recorre todo el manifiesto con una base falsa que revisa las mismas reglas
// (CHECK) que las tablas reales. No necesita la llave ni toca Supabase.
function clienteSimulado() {
  const enLista = (v, lista) => v == null || lista.includes(v);
  const reglas = {
    clientes: (r) => enLista(r.permiso_galeria, ["permitido", "privado"]) && (!r.giro || r.giro.length <= 60),
    logos_cliente: (r) =>
      enLista(r.tecnica, ["bordado", "sublimacion", "vinil", "serigrafia", "dtf", "otro"]) &&
      enLista(r.ubicacion, ["pecho_izq", "pecho_der", "frente", "espalda", "espalda_alta", "manga_izq", "manga_der", "cuello", "gorra_frente", "gorra_lateral", "otra"]) &&
      enLista(r.programa, ["corel", "illustrator", "otro"]) && enLista(r.concepto_desarrollo, ["vectorizado", "ponchado", "ambos"]) &&
      (!r.archivo_vista || /\.(png|jpe?g|webp|pdf)$/i.test(r.archivo_vista)) && (!r.archivo_fuente || /\.(cdr|ai|eps|svg|pdf)$/i.test(r.archivo_fuente)) &&
      r.colores.length <= 30 && r.nombre.trim().length <= 120,
    solicitudes_diseno: (r) =>
      enLista(r.calidad_logo, ["vector", "alta", "baja", "sin_logo", "biblioteca"]) &&
      (r.faltantes ?? []).every((f) => ["logo", "colores", "textos", "ubicacion", "referencia", "tallas"].includes(f)),
    propuestas_diseno: (r) =>
      ["por_enviar", "enviada", "aprobada", "rechazada", "reemplazada"].includes(r.estado) &&
      enLista(r.respuesta_canal, ["whatsapp", "correo", "telefono", "presencial", "enlace", "otro"]) &&
      (r.respuesta_motivos ?? []).every((m) => ["colores", "tamano", "tipografia", "posicion", "texto", "logo", "prenda", "no_es_lo_que_pidio", "otro"].includes(m)) &&
      (!r.calificacion || (r.calificacion >= 1 && r.calificacion <= 5)) && (!r.notas || r.notas.length <= 1000),
    produccion_taller: (r) => !!r.taller_id && ["pending", "in-progress", "completed"].includes(r.estado),
    recursos_diseno: (r) =>
      ["fuente", "elemento"].includes(r.categoria) && /^[a-z0-9]{1,10}$/.test(r.formato) && r.archivo_path.startsWith("recursos/") &&
      ((r.categoria === "fuente" && r.subcategoria == null) ||
        (r.categoria === "elemento" && ["escudo", "bandera", "seguridad", "icono", "textura", "otro"].includes(r.subcategoria) && r.licencia == null)),
    plantillas_prenda: (r) => /^[a-z0-9]{1,10}$/.test(r.formato) && r.tipo_prenda.length <= 40 && (!r.tallas || r.tallas.length <= 80),
  };
  const filas = {};
  const consulta = (tabla) => {
    let tipo = "select";
    let datos = null;
    const q = {
      select: () => q, eq: () => q, ilike: () => q, like: () => q, in: () => q, not: () => q, is: () => q, limit: () => q, order: () => q,
      maybeSingle: () => q, single: () => q, update: () => ((tipo = "update"), q), delete: () => ((tipo = "delete"), q),
      insert: (r) => {
        tipo = "insert";
        datos = Array.isArray(r) ? r : [r];
        return q;
      },
      then: (res, rej) => Promise.resolve(responder()).then(res, rej),
    };
    const id = () => randomUUID();
    function responder() {
      if (tipo === "insert") {
        for (const r of datos)
          if (reglas[tabla] && !reglas[tabla](r)) return { data: null, error: { message: `regla de ${tabla} no se cumple: ${JSON.stringify(r).slice(0, 300)}` } };
        filas[tabla] = (filas[tabla] ?? 0) + datos.length;
        const r = { id: id(), folio: `ORD-SIM-${String(filas[tabla]).padStart(3, "0")}`, token: id() };
        return { data: datos.length === 1 ? r : datos.map(() => ({ id: id() })), error: null };
      }
      if (tipo !== "select") return { data: [], error: null };
      if (["estados_orden", "tipos_venta", "metodos_pago", "estados_pago"].includes(tabla)) return { data: { id: id() }, error: null };
      if (tabla === "talleres") return { data: ["diseno", "sublimacion", "corte", "costura", "bordado"].map((nombre) => ({ id: id(), nombre })), error: null };
      if (tabla === "usuarios")
        return {
          data: [["Karla", "vendedor"], ["Fer", "vendedor"], ["Ángel", "vendedor"], ["Rosy", "disenador"], ["Dany", "admin_primario"]].map(([username, rol]) => ({ id: id(), username, nombre: username, estado: "activo", roles: { nombre: rol } })),
          error: null,
        };
      if (tabla === "clientes") return { data: [{ id: id(), razon_social: "EXISTENTE", nombre_comercial: null }], error: null };
      return { data: [], error: null };
    }
    return q;
  };
  const storage = {
    from: () => ({
      upload: async () => ({ data: {}, error: null }), list: async () => ({ data: [], error: null }), remove: async () => ({ data: [], error: null }),
      createSignedUrl: async () => ({ data: { signedUrl: "https://simulado" }, error: null }),
    }),
  };
  return { cliente: { from: consulta, storage }, filas };
}

// ------------------------------------------------------------------ main
const simular = process.argv.includes("--simular");
if (!simular && (!URL_SUPABASE || !LLAVE)) {
  console.error("Falta VITE_SUPABASE_URL en .env o la variable SUPABASE_SERVICE_ROLE_KEY.");
  process.exit(1);
}
const rutaManifiesto = path.join(CARPETA, "manifiesto_demo.json");
if (!existsSync(rutaManifiesto)) {
  console.error(`No encuentro ${rutaManifiesto}.`);
  process.exit(1);
}
M = JSON.parse(readFileSync(rutaManifiesto, "utf8"));
MARCA = M.marca || "[PRUEBA DISEÑO REAL]";
const borrarSolo = process.argv.includes("--borrar");
if (!borrarSolo) {
  const rutaArchivos = path.join(PREPARADO, "archivos.json");
  if (!existsSync(rutaArchivos)) {
    console.error("Faltan los archivos preparados. Corre antes: python scripts/preparar_disenos_reales.py");
    process.exit(1);
  }
  A = JSON.parse(readFileSync(rutaArchivos, "utf8"));
}
let sim = null;
if (simular) {
  sim = clienteSimulado();
  sb = sim.cliente;
} else sb = createClient(URL_SUPABASE, LLAVE, { auth: { persistSession: false, autoRefreshToken: false } });

try {
  await borrar();
  if (!borrarSolo) await crear();
  if (sim) console.log("\nSimulación correcta (no se tocó la base). Filas que se crearían:", sim.filas);
} catch (err) {
  console.error("Error:", err.message);
  process.exit(1);
}
