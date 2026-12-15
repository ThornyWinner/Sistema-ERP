-- =====================================================================
-- permisos_service_role_private.sql — Deja que la llave service_role use las funciones
-- del esquema private (las llaman valores por defecto y triggers de algunas tablas).
-- =====================================================================
-- Por qué: los scripts de datos de prueba (scripts/*.mjs) se conectan con la llave
-- service_role. Algunos triggers no son security definer y llaman a funciones de
-- private; con esa llave fallan con "permission denied for schema private":
--   * vacaciones          → trg_validar_vacaciones (private.validar_vacaciones)
--   * recepciones_prendas → trg_recepciones_prendas_proteger (private.mi_usuario_id)
--   * y los valores por defecto private.hoy_local() / private.mi_usuario_id().
--
-- Riesgo: bajo. service_role ya ignora RLS y puede leer y escribir todas las tablas;
-- esto solo le permite ejecutar las mismas funciones que corren los usuarios de la app.
-- anon y authenticated no cambian. La llave service_role nunca debe ir al navegador.
--
-- Ejecútalo una vez en el SQL Editor. Para quitarlo, corre el bloque del final.
-- =====================================================================
grant usage on schema private to service_role;
grant execute on all functions in schema private to service_role;
-- Las funciones que se creen después en private también quedan disponibles.
alter default privileges in schema private grant execute on functions to service_role;

-- Para revertir:
-- revoke execute on all functions in schema private from service_role;
-- alter default privileges in schema private revoke execute on functions from service_role;
-- revoke usage on schema private from service_role;
