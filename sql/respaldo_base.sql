-- =============================================================================
-- respaldo_base.sql — Saca una copia completa de los DATOS de la base a un esquema
-- nuevo dentro del mismo proyecto: respaldo_AAAAMMDD_HHMM (hora de Ciudad de México).
--
-- QUÉ SE COPIA:
--   · Todas las tablas de los esquemas public y private (datos tal cual, fila por fila).
--   · Las cuentas de acceso: auth.users y auth.identities (para poder reconstruir
--     quién es quién). Se pueden excluir poniendo c_incluir_auth := false.
--   · El último valor de cada secuencia (folios, consecutivos), en la tabla _secuencias.
--   · Un resumen con fecha y número de filas por tabla, en la tabla _resumen.
--
-- QUÉ NO SE COPIA:
--   · Los ARCHIVOS de Storage (imágenes, PDF, diseños): SQL no puede leerlos.
--     Solo se copia su lista (storage.objects) para saber qué había.
--   · Índices, llaves, triggers, políticas RLS y funciones: la estructura ya vive en
--     los scripts de esta carpeta sql/. El respaldo es de los datos.
--
-- IMPORTANTE: este respaldo vive DENTRO del mismo proyecto. Sirve para deshacer un
-- error (un borrado, un script mal corrido), NO para el caso de perder el proyecto.
-- Para un respaldo fuera de Supabase usa además, desde la terminal:
--     npx supabase db dump --db-url "<cadena de conexión>" -f respaldo_esquema.sql
--     npx supabase db dump --db-url "<cadena de conexión>" -f respaldo_datos.sql --data-only
-- (la cadena está en Supabase → Project Settings → Database → Connection string).
--
-- Uso: Supabase → SQL Editor → pegar y correr TODO el archivo. Corre en una sola
-- transacción: si algo falla, no se crea nada. Al final muestra el resumen.
--
-- RESTAURAR UNA TABLA (ejemplo con clientes; ajusta el nombre del esquema):
--     begin;
--     truncate public.clientes cascade;   -- ojo: cascade vacía también lo que la referencia
--     insert into public.clientes overriding system value
--       select * from respaldo_20261215_1030.public__clientes;
--     commit;
--   y después regresar su secuencia con el valor guardado en _secuencias:
--     select setval('public.clientes_id_seq', <ultimo_valor>, true);
--
-- VER RESPALDOS:   select nspname from pg_namespace where nspname like 'respaldo\_%' order by 1;
-- BORRAR UNO:      drop schema respaldo_20261215_1030 cascade;
-- =============================================================================

set statement_timeout = 0;

do $respaldo$
declare
  c_incluir_auth constant boolean := true;
  c_esquemas constant text[] := array['public', 'private'];
  v_destino text := 'respaldo_' || to_char(now() at time zone 'America/Mexico_City', 'YYYYMMDD_HH24MI');
  v_nombre text;
  v_filas bigint;
  v_tablas integer := 0;
  r record;
begin
  if exists (select 1 from pg_namespace where nspname = v_destino) then
    raise exception 'Ya existe el esquema %. Espera un minuto o bórralo antes de repetir.', v_destino;
  end if;

  execute format('create schema %I', v_destino);
  -- Que nadie lo vea desde la app ni desde la API.
  execute format('revoke all on schema %I from public, anon, authenticated', v_destino);

  execute format(
    'create table %I._resumen (esquema text, tabla text, copia text, filas bigint, respaldado_en timestamptz default now())',
    v_destino);
  execute format(
    'create table %I._secuencias (esquema text, secuencia text, ultimo_valor bigint, respaldado_en timestamptz default now())',
    v_destino);

  -- 1. Tablas a copiar: las de public/private (sin particiones hijas) + auth y la lista de Storage.
  for r in
    select n.nspname::text as esquema, c.relname::text as tabla
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where c.relkind in ('r', 'p')
       and not c.relispartition
       and (
             n.nspname = any (c_esquemas)
          or (c_incluir_auth and n.nspname = 'auth' and c.relname in ('users', 'identities'))
          or (n.nspname = 'storage' and c.relname in ('buckets', 'objects'))
       )
     order by 1, 2
  loop
    v_nombre := left(r.esquema || '__' || r.tabla, 63);

    execute format('create table %I.%I as table %I.%I', v_destino, v_nombre, r.esquema, r.tabla);
    get diagnostics v_filas = row_count;

    execute format('revoke all on table %I.%I from public, anon, authenticated', v_destino, v_nombre);
    execute format('insert into %I._resumen (esquema, tabla, copia, filas) values ($1, $2, $3, $4)', v_destino)
      using r.esquema, r.tabla, v_nombre, v_filas;

    v_tablas := v_tablas + 1;
  end loop;

  -- 2. Secuencias (folios, ids): último valor entregado.
  execute format(
    'insert into %I._secuencias (esquema, secuencia, ultimo_valor)
       select schemaname, sequencename, last_value
         from pg_sequences
        where schemaname = any ($1)', v_destino)
    using c_esquemas;

  execute format('revoke all on table %I._resumen, %I._secuencias from public, anon, authenticated',
                 v_destino, v_destino);

  raise notice 'Respaldo listo en el esquema % (% tablas).', v_destino, v_tablas;
end
$respaldo$;

reset statement_timeout;

-- Resumen del respaldo recién creado (el más reciente).
do $mostrar$
declare v_ultimo text;
begin
  select nspname into v_ultimo from pg_namespace where nspname like 'respaldo\_%' order by nspname desc limit 1;
  execute format('create or replace temp view _ultimo_respaldo as select * from %I._resumen', v_ultimo);
end
$mostrar$;

select * from _ultimo_respaldo order by esquema, tabla;
