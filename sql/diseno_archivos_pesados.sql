-- diseno_archivos_pesados.sql — Archivos finales de Diseño que no caben en el ERP.
--
-- Los .cdr de Diseño pesan hasta 6 GB y el bucket `disenos` acepta 50 MB por archivo.
-- Además, la impresora de sublimación (Epson SC-F6470, vía Edge Print) y el plotter de
-- corte están conectados a la PC de Diseño: el archivo pesado no necesita viajar.
--
-- Ahora un archivo final puede ser:
--   - SUBIDO (como hasta hoy): archivo_path en el bucket `disenos`.
--   - EN LA PC DE DISEÑO: `ubicacion` = ruta en esa PC (p. ej. F:\...\pedido.cdr), con
--     nombre y tamaño; opcionalmente una VISTA PREVIA ligera (PNG/JPG/PDF) en
--     `vista_path` para que el taller vea qué se imprimió o cortó. Se guarda como
--     <orden>/<detalle>/final-vista-… para que apliquen los mismos permisos del bucket
--     que los archivos finales (sin tocar las políticas de Storage).
-- Cuenta igual para completar Diseño (private.talleres_sin_archivo_final no cambia).
--
-- Idempotente: se puede ejecutar más de una vez.

alter table public.archivos_produccion
  add column if not exists ubicacion text,
  add column if not exists vista_path text;

alter table public.archivos_produccion alter column archivo_path drop not null;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'archivos_produccion_origen_check') then
    alter table public.archivos_produccion
      add constraint archivos_produccion_origen_check
      check (archivo_path is not null or ubicacion is not null);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'archivos_produccion_ubicacion_check') then
    alter table public.archivos_produccion
      add constraint archivos_produccion_ubicacion_check
      check (ubicacion is null or char_length(ubicacion) between 3 and 400);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'archivos_produccion_vista_path_key') then
    alter table public.archivos_produccion
      add constraint archivos_produccion_vista_path_key unique (vista_path);
  end if;
end $$;

comment on column public.archivos_produccion.ubicacion is
  'Ruta del archivo en la PC de Diseño cuando no se subió (archivos pesados). Null si archivo_path está en el bucket disenos.';
comment on column public.archivos_produccion.vista_path is
  'Vista previa ligera (PNG/JPG/PDF) en el bucket disenos, opcional, para archivos que se quedan en la PC de Diseño.';

-- Registrar un archivo que se queda en la PC de Diseño (mismos permisos y reglas que
-- registrar_archivo_produccion).
create or replace function public.registrar_archivo_produccion_local(
  p_detalle uuid,
  p_nombre text,
  p_tamano bigint,
  p_ubicacion text,
  p_talleres text[],
  p_notas text default null,
  p_vista text default null
)
returns uuid
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_orden uuid;
  v_talleres text[];
  v_ubicacion text := btrim(coalesce(p_ubicacion, ''), ' "''');
  v_id uuid;
begin
  select orden_id into v_orden from public.orden_detalles where id = p_detalle;
  if v_orden is null then
    raise exception 'El producto de la orden no existe';
  end if;
  if not (private.current_user_role() = 'admin_primario'
          or (private.current_user_role() = 'disenador' and private.taller_ve_orden(v_orden))) then
    raise exception 'Solo Diseño registra los archivos finales' using errcode = '42501';
  end if;
  if char_length(v_ubicacion) < 3 or char_length(v_ubicacion) > 400 then
    raise exception 'Escribe dónde está el archivo en la PC de Diseño' using errcode = '22023';
  end if;
  if p_tamano is not null and p_tamano < 0 then
    raise exception 'Tamaño inválido' using errcode = '22023';
  end if;
  if p_vista is not null and p_vista not like v_orden::text || '/' || p_detalle::text || '/final-vista-%' then
    raise exception 'Ruta de vista previa inválida';
  end if;
  select coalesce(array_agg(distinct x), '{}') into v_talleres
  from unnest(coalesce(p_talleres, '{}')) x
  where exists (select 1 from public.produccion_taller pt join public.talleres t on t.id = pt.taller_id
                where pt.orden_detalle_id = p_detalle and t.nombre = x and x <> 'diseno');
  if cardinality(v_talleres) = 0 then
    raise exception 'Indica para qué taller es el archivo';
  end if;
  if (select count(*) from public.archivos_produccion where orden_detalle_id = p_detalle) >= 30 then
    raise exception 'Máximo 30 archivos finales por producto';
  end if;
  insert into public.archivos_produccion (orden_detalle_id, orden_id, archivo_path, ubicacion, vista_path, nombre, tamano, talleres, notas, subido_por)
  values (p_detalle, v_orden, null, v_ubicacion, p_vista,
          left(coalesce(nullif(btrim(p_nombre), ''), 'archivo'), 200), p_tamano,
          v_talleres, left(nullif(btrim(coalesce(p_notas, '')), ''), 300), private.mi_usuario_id())
  returning id into v_id;
  return v_id;
end;
$function$;

revoke all on function public.registrar_archivo_produccion_local(uuid, text, bigint, text, text[], text, text) from public, anon;
grant execute on function public.registrar_archivo_produccion_local(uuid, text, bigint, text, text[], text, text) to authenticated;

-- Borrar: ahora devuelve TODAS las rutas del bucket a limpiar (archivo y/o vista previa).
drop function if exists public.borrar_archivo_produccion(uuid);
create function public.borrar_archivo_produccion(p_id uuid)
returns text[]
language plpgsql
security definer
set search_path to ''
as $function$
declare
  r public.archivos_produccion%rowtype;
begin
  select * into r from public.archivos_produccion where id = p_id;
  if not found then
    raise exception 'El archivo no existe';
  end if;
  if not (private.current_user_role() = 'admin_primario'
          or (private.current_user_role() = 'disenador' and private.taller_ve_orden(r.orden_id))) then
    raise exception 'Solo Diseño borra los archivos finales' using errcode = '42501';
  end if;
  delete from public.archivos_produccion where id = p_id;
  return array_remove(array[r.archivo_path, r.vista_path], null);
end;
$function$;

revoke all on function public.borrar_archivo_produccion(uuid) from public, anon;
grant execute on function public.borrar_archivo_produccion(uuid) to authenticated;
