-- =====================================================================
-- diseno_checklist_boceto.sql — Checklist antes de enviar el boceto
-- (plan de Diseño del 7 de diciembre de 2026, mejora #2).
-- =====================================================================
-- Antes de que un boceto salga al cliente, Diseño palomea una lista corta que depende de
-- la técnica: ortografía, colores, medida en cm, posición, prenda correcta y, en
-- sublimación, espejo. Algunas casillas las marca el sistema con lo que ya sabe (logos
-- ligados con medida, colores o ubicación; revisión automática del archivo).
--
--   1. propuestas_diseno.checklist: lo que se palomeó, quién y cuándo.
--      requiere_checklist: true en las versiones subidas desde que se aplica este script
--      (las que ya estaban por enviar no se bloquean).
--   2. guardar_checklist_propuesta(): Diseño o el admin primario, mientras la versión está
--      «por enviar». Exige las casillas básicas y todas en «sí».
--   3. Sin checklist, la versión no se puede marcar como enviada, ni registrar la
--      respuesta del cliente, ni generar su enlace de aprobación (el admin primario sí
--      puede saltarlo). Subir otra versión que la reemplace sí se puede.
--   4. efecto_checklist_diseno(): bocetos con y sin checklist, cuántos aprobó el cliente a
--      la primera y cuántos errores reportaron los talleres, para ver si sí ayudó.
--
-- Requiere: aprobacion_disenos.sql, aprobacion_enlace_revision.sql y
-- diseno_marcas_errores_tiempos.sql. Se puede ejecutar más de una vez.
-- Prueba: sql/probar_diseno_checklist_boceto.sql
-- =====================================================================
begin;

-- =================================================================== 1. columnas
alter table public.propuestas_diseno
  add column if not exists checklist jsonb,
  add column if not exists checklist_por uuid references public.usuarios (id) on delete set null,
  add column if not exists checklist_at timestamptz;

-- Las versiones que ya existían no lo requieren; las nuevas sí.
do $$
begin
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'propuestas_diseno' and column_name = 'requiere_checklist') then
    alter table public.propuestas_diseno add column requiere_checklist boolean not null default false;
    alter table public.propuestas_diseno alter column requiere_checklist set default true;
  end if;
end;
$$;

alter table public.propuestas_diseno drop constraint if exists propuestas_diseno_checklist_check;
alter table public.propuestas_diseno
  add constraint propuestas_diseno_checklist_check check (checklist is null or jsonb_typeof(checklist) = 'object');

comment on column public.propuestas_diseno.checklist is
  'Checklist antes de enviar: {clave: {ok, auto}}; auto = lo marcó el sistema (sql/diseno_checklist_boceto.sql).';
comment on column public.propuestas_diseno.requiere_checklist is
  'Las versiones subidas desde sql/diseno_checklist_boceto.sql no se envían sin checklist.';

-- =================================================================== 2. guardar
create or replace function public.guardar_checklist_propuesta(p_id uuid, p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.propuestas_diseno%rowtype;
  v_claves constant text[] := array['ortografia', 'colores', 'medida', 'posicion', 'prenda', 'espejo', 'archivo', 'letra_minima'];
  v_basicas constant text[] := array['ortografia', 'colores', 'medida', 'posicion', 'prenda'];
  v_limpio jsonb := '{}'::jsonb;
  k text;
  x jsonb;
begin
  if private.current_user_role() not in ('disenador', 'admin_primario') then
    raise exception 'Solo Diseño palomea el checklist del boceto' using errcode = '42501';
  end if;
  select * into v from public.propuestas_diseno where id = p_id for update;
  if not found then
    raise exception 'La propuesta no existe';
  end if;
  if not private.puede_ver_orden(v.orden_id) then
    raise exception 'Sin permiso para esta orden' using errcode = '42501';
  end if;
  if v.estado <> 'por_enviar' then
    raise exception 'El checklist se llena antes de enviar el boceto (esta versión está %)', v.estado;
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'object' then
    raise exception 'Checklist no válido';
  end if;

  for k, x in select * from jsonb_each(p_items) loop
    if not (k = any(v_claves)) then
      raise exception 'Casilla desconocida en el checklist: %', k;
    end if;
    if jsonb_typeof(x) <> 'object' or coalesce((x ->> 'ok')::boolean, false) is not true then
      raise exception 'Falta palomear: %', k;
    end if;
    v_limpio := v_limpio || jsonb_build_object(k, jsonb_build_object('ok', true, 'auto', coalesce((x ->> 'auto')::boolean, false)));
  end loop;

  foreach k in array v_basicas loop
    if not (v_limpio ? k) then
      raise exception 'Falta palomear: %', k;
    end if;
  end loop;

  update public.propuestas_diseno
     set checklist = v_limpio, checklist_por = private.mi_usuario_id(), checklist_at = now()
   where id = p_id;

  return v_limpio;
end;
$$;
revoke execute on function public.guardar_checklist_propuesta(uuid, jsonb) from public, anon;
grant execute on function public.guardar_checklist_propuesta(uuid, jsonb) to authenticated;

-- =================================================================== 3. bloqueo al enviar
create or replace function private.falta_checklist(p_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  -- Solo cuenta mientras la versión está por enviar: las ya enviadas (o cargadas así por
  -- un script) se pueden reenviar.
  select exists (select 1 from public.propuestas_diseno p
                 where p.id = p_id and p.estado = 'por_enviar' and p.requiere_checklist and p.checklist is null)
     and coalesce(private.current_user_role(), '') <> 'admin_primario'
$$;
revoke execute on function private.falta_checklist(uuid) from public, anon, authenticated;

create or replace function private.exigir_checklist_envio()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_table_name = 'propuestas_diseno' then
    if old.estado = 'por_enviar' and new.estado in ('enviada', 'aprobada', 'rechazada') and private.falta_checklist(new.id) then
      raise exception 'Diseño aún no completa el checklist del boceto v%; pídeselo antes de enviarlo al cliente', new.version
        using errcode = 'check_violation';
    end if;
  elsif private.falta_checklist(new.propuesta_id) then
    raise exception 'Diseño aún no completa el checklist de este boceto; pídeselo antes de enviarlo al cliente'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
revoke execute on function private.exigir_checklist_envio() from public, anon, authenticated;

drop trigger if exists trg_propuesta_checklist on public.propuestas_diseno;
create trigger trg_propuesta_checklist
  before update of estado on public.propuestas_diseno
  for each row execute function private.exigir_checklist_envio();

drop trigger if exists trg_enlace_aprobacion_checklist on public.enlaces_aprobacion;
create trigger trg_enlace_aprobacion_checklist
  before insert on public.enlaces_aprobacion
  for each row execute function private.exigir_checklist_envio();

-- =================================================================== 4. ¿sirvió?
-- Bocetos enviados en el periodo, con y sin checklist (sin = los de antes de este script
-- o los que el admin mandó sin él): cuántos aprobó el cliente y cuántos regresaron con
-- cambios, y los errores de diseño que reportaron los talleres (no descartados) en los
-- productos cuyo boceto aprobado tuvo o no checklist.
create or replace function public.efecto_checklist_diseno(p_desde date, p_hasta date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if private.current_user_role() not in ('admin_primario', 'admin_secundario', 'disenador') then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  return (
    with enviados as (
      select p.id, p.orden_detalle_id, p.estado, p.checklist is not null as con
      from public.propuestas_diseno p
      where p.primer_envio_at is not null
        and (p.primer_envio_at at time zone 'America/Monterrey')::date between p_desde and p_hasta
    ),
    bocetos as (
      select con,
             count(*) as enviados,
             count(*) filter (where estado = 'aprobada') as aprobados,
             count(*) filter (where estado in ('rechazada', 'reemplazada')) as con_cambios
      from enviados group by con
    ),
    productos as (
      select e.con, count(distinct e.orden_detalle_id) as productos,
             count(er.id) as errores
      from enviados e
      left join public.errores_diseno er on er.orden_detalle_id = e.orden_detalle_id and er.estado <> 'descartado'
      where e.estado = 'aprobada'
      group by e.con
    )
    select jsonb_build_object(
      'con', jsonb_build_object(
        'enviados', coalesce((select enviados from bocetos where con), 0),
        'aprobados', coalesce((select aprobados from bocetos where con), 0),
        'con_cambios', coalesce((select con_cambios from bocetos where con), 0),
        'productos', coalesce((select productos from productos where con), 0),
        'errores', coalesce((select errores from productos where con), 0)),
      'sin', jsonb_build_object(
        'enviados', coalesce((select enviados from bocetos where not con), 0),
        'aprobados', coalesce((select aprobados from bocetos where not con), 0),
        'con_cambios', coalesce((select con_cambios from bocetos where not con), 0),
        'productos', coalesce((select productos from productos where not con), 0),
        'errores', coalesce((select errores from productos where not con), 0)))
  );
end;
$$;
revoke execute on function public.efecto_checklist_diseno(date, date) from public, anon;
grant execute on function public.efecto_checklist_diseno(date, date) to authenticated;

commit;
