/**
 * urlPublica.ts — Dirección base de los enlaces que salen del sistema (clientes y empleados).
 *
 * Los enlaces que se mandan por WhatsApp o correo (aprobar diseño, seguimiento del pedido,
 * captura de tallas, cotización, catálogo, subir archivos) y el QR del checador deben
 * apuntar siempre al sistema publicado, aunque quien los genere esté usando la app en
 * `localhost` o en una dirección de pruebas.
 *
 *  - VITE_URL_PUBLICA (en .env), p. ej. https://erp.miempresa.com: se usa esa.
 *  - Sin definir (o con un valor que no empieza con http:// o https://): la dirección
 *    desde la que se abrió la app, como antes.
 *
 * Las imágenes que se imprimen (logo en PDF) siguen saliendo de la app abierta: se cargan
 * en ese momento y no se comparten.
 */
const configurada = (import.meta.env.VITE_URL_PUBLICA ?? "").trim().replace(/\/+$/, "");
const valida = /^https?:\/\/[^\s/]+/i.test(configurada);

if (configurada && !valida) {
  console.warn(`VITE_URL_PUBLICA no es una dirección válida («${configurada}»); se usa la dirección actual.`);
}

/** Dirección base sin diagonal al final, p. ej. "https://erp.miempresa.com". */
export const urlPublica = (): string => (valida ? configurada : window.location.origin);

/** Enlace público a una ruta de la app (la ruta empieza con "/"). */
export const enlacePublico = (ruta: string): string => `${urlPublica()}${ruta}`;
