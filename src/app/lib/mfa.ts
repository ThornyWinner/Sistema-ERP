/**
 * mfa.ts — Verificación en dos pasos (contraseña + código de una app de autenticación).
 *
 * Usa el MFA TOTP de Supabase Auth: el usuario escanea un QR con Google Authenticator,
 * Microsoft Authenticator o similar, y al entrar escribe el código de 6 dígitos que
 * cambia cada 30 segundos. Con el código, la sesión sube de nivel aal1 a aal2.
 *
 * Quién la usa:
 *  - El administrador primario DEBE activarla (RPC requiere_mfa, sql/bitacora_auditoria.sql).
 *    Con sql/mfa_obligatorio_primario.sql la base además le niega sus permisos mientras
 *    la sesión no sea aal2, aunque alguien use la API directamente.
 *  - Cualquier otro usuario que la tenga activa también debe escribir el código.
 */
import type { AuthError } from '@supabase/supabase-js';
import { supabase } from './supabase';

/**
 * ¿Se obliga al administrador primario a activar la verificación al entrar?
 * Apagado mientras el proyecto sigue en desarrollo y pruebas: solo se pide el código a
 * quien ya la activó. Al terminar el proyecto: ponerlo en true, desplegar y luego aplicar
 * sql/mfa_obligatorio_primario.sql (cuando todos los primarios ya la tengan activa).
 */
export const MFA_OBLIGATORIO_PRIMARIO = false;

/** Qué falta para entrar: escribir el código, o activar la verificación por primera vez. */
export type PasoMfa = 'verificar' | 'activar';

/** Datos para activar: el QR a escanear y la clave para escribirla a mano. */
export interface ActivacionMfa {
  factorId: string;
  /** Imagen SVG como data URL (se usa directo en <img src>). */
  qr: string;
  secreto: string;
}

const mensaje = (error: AuthError | Error) => {
  const texto = error.message ?? '';
  if (/invalid.*(totp|code)|code.*(invalid|expired)/i.test(texto)) return 'Código incorrecto o vencido. Escribe el que muestra la app ahora.';
  if (/rate|too many/i.test(texto)) return 'Demasiados intentos. Espera un minuto y vuelve a intentar.';
  return texto || 'No se pudo comprobar el código';
};

/**
 * ¿La sesión actual necesita la verificación? null = no, ya puede entrar.
 * Si el script de la base todavía no está instalado (PGRST202), no bloquea a nadie.
 */
export async function pasoMfaPendiente(): Promise<PasoMfa | null> {
  const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (error) throw new Error(error.message);
  if (data.currentLevel === 'aal2') return null;
  // Ya tiene una verificación activa: pedir el código.
  if (data.nextLevel === 'aal2') return 'verificar';
  if (!MFA_OBLIGATORIO_PRIMARIO) return null;
  const { data: requiere, error: rpcError } = await supabase.rpc('requiere_mfa');
  if (rpcError) {
    if (rpcError.code === 'PGRST202') return null;
    throw new Error(rpcError.message);
  }
  return requiere ? 'activar' : null;
}

/** Empieza la activación: descarta intentos a medias y genera un QR nuevo. */
export async function iniciarActivacion(): Promise<ActivacionMfa> {
  const { data: lista } = await supabase.auth.mfa.listFactors();
  for (const f of lista?.all ?? []) {
    if (f.status === 'unverified') await supabase.auth.mfa.unenroll({ factorId: f.id });
  }
  const { data, error } = await supabase.auth.mfa.enroll({
    factorType: 'totp',
    friendlyName: `Teléfono ${new Date().toLocaleString('es-MX')}`,
    issuer: 'ERP Uniformes',
  });
  if (error) throw new Error(mensaje(error));
  return { factorId: data.id, qr: data.totp.qr_code, secreto: data.totp.secret };
}

/** Comprueba el código contra una verificación (al activarla o al entrar). */
export async function comprobarCodigo(factorId: string, codigo: string): Promise<void> {
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: codigo.replace(/\D/g, '') });
  if (error) throw new Error(mensaje(error));
}

/** Al entrar: comprueba el código con la verificación activa del usuario. */
export async function verificarCodigo(codigo: string): Promise<void> {
  const { data, error } = await supabase.auth.mfa.listFactors();
  if (error) throw new Error(error.message);
  const factor = data.totp[0];
  if (!factor) throw new Error('Tu cuenta no tiene la verificación activa');
  await comprobarCodigo(factor.id, codigo);
}
