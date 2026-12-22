-- =====================================================================
-- mfa_obligatorio_primario.sql — El administrador primario necesita la verificación en
-- dos pasos para tener sus permisos. Idempotente.
-- =====================================================================
-- APLICAR SOLO CUANDO:
--   1. La app ya tiene la pantalla de verificación (Login pide el código), y
--   2. TODOS los administradores primarios activaron su verificación en dos pasos
--      (en /bitacora → «Seguridad de las cuentas» aparece «Activada» en cada uno).
-- Si se aplica antes, el primario sin verificación entra pero no ve ni cambia nada
-- hasta activarla (la app lo lleva a activarla al iniciar sesión).
--
-- Cómo funciona: private.current_user_role() es la regla única de permisos (la usan
-- todas las políticas RLS y las funciones). Para un admin primario devuelve su rol solo
-- si el token de la sesión es de nivel aal2 (contraseña + código). Con solo la
-- contraseña devuelve null = sin permisos, también si alguien usa la API directamente.
-- Así, quien conozca la contraseña de un primario no obtiene nada sin el teléfono.
--
-- Los scripts de prueba (sql/probar_*.sql) simulan sesiones con request.jwt.claims sin
-- "aal": esos se siguen aceptando, porque un token real de Supabase siempre trae "aal"
-- (va firmado y no se puede quitar); solo el SQL Editor puede simular uno sin él.
--
-- Deshacer (volver a solo contraseña): ejecutar la definición original de
-- private.current_user_role() que está en sql/rls_por_rol.sql.
-- =====================================================================

create or replace function private.current_user_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
           when r.nombre = 'admin_primario'
                and coalesce((select auth.jwt()) ->> 'aal', 'aal2') <> 'aal2'
             then null
           else r.nombre
         end
  from public.usuarios u join public.roles r on r.id = u.rol_id
  where u.auth_user_id = (select auth.uid()) and u.estado = 'activo'
$$;
