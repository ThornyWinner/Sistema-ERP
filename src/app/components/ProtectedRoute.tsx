/**
 * ProtectedRoute.tsx — Guarda de rutas: exige sesión iniciada y permiso del rol.
 *
 * - Mientras AuthContext restaura la sesión (loading), muestra "Cargando...".
 * - Si no hay usuario autenticado, redirige a /login guardando la ruta de origen
 *   en `state.from` para poder regresar a ella después de iniciar sesión.
 * - Si hay sesión pero el rol no puede abrir la URL actual (p. ej. una cuenta de taller
 *   que escribe /cobranza en la barra de direcciones), lo regresa a su página de inicio
 *   (/tableta para los talleres que reportan ahí, / para los demás).
 * - Si hay sesión y permiso, renderiza el contenido protegido.
 *
 * Como envuelve al layout principal y useLocation cambia en cada navegación, la
 * verificación se repite al pasar de una página a otra, no solo al entrar.
 */
import React, { useEffect } from 'react';
import { Navigate, useLocation } from 'react-router';
import { toast } from 'sonner';
import { useAuth } from '../context/AuthContext';
import { puedeAbrirRuta, rutaInicio } from '../utils/permissions';

interface ProtectedRouteProps {
  /** Contenido que solo debe verse con sesión iniciada. */
  children: React.ReactNode;
}

export default function ProtectedRoute({ children }: ProtectedRouteProps) {
  const { user, isAuthenticated, loading } = useAuth();
  // Ruta actual; se pasa a /login para volver a ella tras autenticarse.
  const location = useLocation();

  const permitido = !!user && puedeAbrirRuta(user.rol, location.pathname);
  const inicio = user ? rutaInicio(user.rol) : '/';
  // Si ni su página de inicio le está permitida (rol desconocido), no se redirige
  // para no entrar en un ciclo; se muestra un aviso.
  const inicioPermitido = !!user && puedeAbrirRuta(user.rol, inicio);
  const denegado = isAuthenticated && !permitido;

  useEffect(() => {
    if (denegado && inicioPermitido && location.pathname !== inicio) {
      toast.error('No tienes acceso a esa sección');
    }
  }, [denegado, inicioPermitido, inicio, location.pathname]);

  // Evita redirigir a /login antes de saber si existe una sesión guardada.
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-neutral-50 dark:bg-background text-muted-foreground">
        Cargando...
      </div>
    );
  }

  // `replace` sustituye la entrada del historial para que "Atrás" no regrese a la ruta protegida.
  if (!isAuthenticated) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  if (denegado) {
    if (inicioPermitido && location.pathname !== inicio) {
      return <Navigate to={inicio} replace />;
    }
    return (
      <div className="min-h-screen flex items-center justify-center bg-neutral-50 dark:bg-background text-muted-foreground px-4 text-center">
        Tu cuenta no tiene acceso a ninguna sección del sistema. Contacta al administrador.
      </div>
    );
  }

  return <>{children}</>;
}
