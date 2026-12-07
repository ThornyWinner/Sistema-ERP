/// <reference types="vite/client" />

/** Variables de entorno que lee el navegador (ver .env.example). */
interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL: string;
  readonly VITE_SUPABASE_PUBLISHABLE_KEY: string;
  /** Opcional: dirección pública del sistema para los enlaces a clientes (lib/urlPublica.ts). */
  readonly VITE_URL_PUBLICA?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
