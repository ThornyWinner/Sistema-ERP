-- diseno_marca_agua_vivo.sql — Mejoras del área de Diseño (plan del 2 de diciembre de 2026):
--
--   #5 Marca de agua en el boceto que ve el cliente.
--      Al enviar un boceto (imagen), la app genera una copia con marca de agua
--      («BOCETO · <empresa> · no válido para producción») y la guarda junto al original
--      como  <orden>/<detalle>/cliente-<id de la propuesta>.jpg. El cliente solo recibe
--      enlaces a esa copia: preparar_enlace_aprobacion() ya no acepta el original de una
--      imagen. Los PDF se siguen mandando tal cual (no se pueden marcar en el navegador).
--
--   #8 Tablero de Diseño en vivo.
--      Agrega a la publicación de Supabase Realtime las tablas que mueven el tablero
--      (bocetos, solicitudes, revisión técnica, logos ligados y avance por taller). Los
--      eventos respetan RLS: cada quien solo recibe cambios de lo que puede ver.
--
-- Requiere: aprobacion_disenos.sql, aprobacion_enlace_revision.sql y diseno_organizacion.sql.
-- Se puede ejecutar más de una vez.

-- ------------------------------------------------------------------ 1. tipo de archivo
create or replace function private.tipo_archivo_diseno(p_nombre text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when split_part(p_nombre, '/', 3) like 'ref-%' then 'referencia'
              when split_part(p_nombre, '/', 3) like 'muestra-%' then 'muestra'
              when split_part(p_nombre, '/', 3) like 'cliente-%' then 'vista_cliente'
              else 'boceto' end
$$;
grant execute on function private.tipo_archivo_diseno(text) to authenticated;
grant execute on function private.puede_editar_orden(uuid) to authenticated;

-- La copia con marca de agua la sube quien manda el boceto al cliente (vendedor de la
-- orden, admin primario) o Diseño. Solo JPG.
drop policy if exists disenos_alta on storage.objects;
create policy disenos_alta on storage.objects for insert to authenticated
  with check (
    bucket_id = 'disenos'
    and private.orden_de_ruta_diseno(name) is not null
    and case private.tipo_archivo_diseno(name)
      when 'boceto' then
        name ~* '\.(png|jpe?g|webp|pdf)$'
        and ((select private.current_user_role()) = 'admin_primario'
             or ((select private.current_user_role()) = 'disenador'
                 and (select private.taller_ve_orden(private.orden_de_ruta_diseno(name)))))
      when 'referencia' then
        name ~* '\.(png|jpe?g|webp|gif|heic|pdf|ai|cdr|eps|svg|psd|zip|dst|pes|emb)$'
        and (select private.puede_ligar_logos(private.orden_de_ruta_diseno(name)))
      when 'muestra' then
        name ~* '\.(png|jpe?g|webp|heic)$'
        and ((select private.current_user_role()) = 'admin_primario'
             or ((select private.current_user_role()) in ('bordador', 'disenador')
                 and (select private.taller_ve_orden(private.orden_de_ruta_diseno(name)))))
      when 'vista_cliente' then
        name ~* '\.jpe?g$'
        and ((select private.puede_editar_orden(private.orden_de_ruta_diseno(name)))
             or ((select private.current_user_role()) = 'disenador'
                 and (select private.taller_ve_orden(private.orden_de_ruta_diseno(name)))))
    end);

-- ------------------------------------------------------------------ 2. enlace con marca
-- Ruta de la copia con marca de agua de una propuesta (misma carpeta que el original).
create or replace function private.ruta_vista_cliente(p_archivo text, p_propuesta uuid)
returns text
language sql
immutable
set search_path = ''
as $$
  select regexp_replace(p_archivo, '[^/]+$', '') || 'cliente-' || p_propuesta::text || '.jpg'
$$;

create or replace function public.preparar_enlace_aprobacion(p_id uuid, p_url text, p_segundos integer)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.propuestas_diseno%rowtype;
  v_token uuid;
  v_ruta text;
begin
  select * into v from public.propuestas_diseno where id = p_id;
  if not found then
    raise exception 'La propuesta no existe';
  end if;
  if not private.puede_editar_orden(v.orden_id) then
    raise exception 'Sin permiso para esta orden' using errcode = '42501';
  end if;
  if v.estado not in ('por_enviar', 'enviada') then
    raise exception 'Esta versión ya no está pendiente (estado: %)', v.estado;
  end if;
  -- Imagen: el enlace debe ser de la copia con marca de agua. PDF: del archivo original.
  v_ruta := case when lower(v.archivo_path) like '%.pdf' then v.archivo_path
                 else private.ruta_vista_cliente(v.archivo_path, v.id) end;
  if p_url is null or position('/storage/v1/object/sign/disenos/' || v_ruta || '?' in p_url) = 0 then
    raise exception 'El enlace debe ser del boceto con marca de agua; actualiza la página e inténtalo de nuevo';
  end if;
  if p_segundos is null or p_segundos < 3600 or p_segundos > 60 * 24 * 3600 then
    raise exception 'Vigencia inválida';
  end if;

  insert into public.enlaces_aprobacion as e (propuesta_id, orden_id, url_archivo, url_expira, creado_por)
  values (p_id, v.orden_id, p_url, now() + make_interval(secs => p_segundos), private.mi_usuario_id())
  on conflict (propuesta_id) do update
    set url_archivo = excluded.url_archivo, url_expira = excluded.url_expira, updated_at = now()
  returning e.token into v_token;
  return v_token;
end;
$$;
revoke execute on function public.preparar_enlace_aprobacion(uuid, text, integer) from public, anon;
grant execute on function public.preparar_enlace_aprobacion(uuid, text, integer) to authenticated;

-- ------------------------------------------------------------------ 3. tiempo real
do $$
declare
  t text;
begin
  foreach t in array array['propuestas_diseno', 'solicitudes_diseno', 'revisiones_diseno',
                           'orden_detalle_logos', 'produccion_taller']
  loop
    if to_regclass('public.' || t) is not null
       and not exists (select 1 from pg_publication_tables
                       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end;
$$;
