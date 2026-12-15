/**
 * vaciar_storage.mjs — Borra TODOS los archivos de todos los buckets de Storage
 * (bocetos y archivos de diseño, logos de clientes, comprobantes, plantillas de prenda,
 * recursos de diseño, etc.). Los buckets se quedan, vacíos. NO SE PUEDE DESHACER.
 *
 * Va junto con sql/vaciar_datos_prueba.sql (que vacía las tablas): córrelos los dos.
 *
 *   $env:SUPABASE_SERVICE_ROLE_KEY = "<service_role key de Supabase → Settings → API>"
 *   node scripts/vaciar_storage.mjs            # solo muestra qué se borraría
 *   node scripts/vaciar_storage.mjs --confirmar # borra
 *
 * La URL se toma de VITE_SUPABASE_URL en .env. La llave service_role NO se guarda en
 * ningún archivo: solo vive en la variable de la terminal.
 */
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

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
if (!URL_SUPABASE || !LLAVE) {
  console.error("Falta VITE_SUPABASE_URL en .env o la variable SUPABASE_SERVICE_ROLE_KEY.");
  process.exit(1);
}
const sb = createClient(URL_SUPABASE, LLAVE, { auth: { persistSession: false } });
const confirmar = process.argv.includes("--confirmar");

/** Lista todas las rutas de archivo de un bucket, recorriendo carpetas. */
async function listar(bucket, carpeta = "") {
  const rutas = [];
  for (let desde = 0; ; desde += 1000) {
    const { data, error } = await sb.storage.from(bucket).list(carpeta, { limit: 1000, offset: desde });
    if (error) throw new Error(`listar ${bucket}/${carpeta}: ${error.message}`);
    for (const item of data) {
      const ruta = carpeta ? `${carpeta}/${item.name}` : item.name;
      if (item.id === null) rutas.push(...(await listar(bucket, ruta))); // carpeta
      else rutas.push(ruta);
    }
    if (data.length < 1000) break;
  }
  return rutas;
}

const { data: buckets, error } = await sb.storage.listBuckets();
if (error) {
  console.error(`No se pudieron leer los buckets: ${error.message}`);
  process.exit(1);
}

let total = 0;
for (const b of buckets) {
  const rutas = await listar(b.id);
  total += rutas.length;
  if (!confirmar || !rutas.length) {
    console.log(`  ${b.id}: ${rutas.length} archivo(s)`);
    continue;
  }
  for (let i = 0; i < rutas.length; i += 100) {
    const { error: e } = await sb.storage.from(b.id).remove(rutas.slice(i, i + 100));
    if (e) throw new Error(`borrar en ${b.id}: ${e.message}`);
  }
  console.log(`  ${b.id}: ${rutas.length} archivo(s) borrado(s)`);
}

console.log(
  confirmar
    ? `Listo: ${total} archivo(s) borrado(s).`
    : `Se borrarían ${total} archivo(s). Para borrarlos corre: node scripts/vaciar_storage.mjs --confirmar`
);
