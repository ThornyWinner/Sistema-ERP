-- =====================================================================
-- diseno_motivos_rechazo.sql — Motivos de rechazo estructurados
-- (plan de Diseño del 7 de diciembre de 2026, mejora #7).
-- =====================================================================
-- Cuando el cliente pide cambios a un boceto —desde su enlace o por medio del vendedor—
-- además del texto elige uno o más motivos:
--   colores · tamano · tipografia · posicion · texto · logo · prenda · no_es_lo_que_pidio · otro
--
--   1. propuestas_diseno.respuesta_motivos (text[]).
--   2. responder_propuesta_publica y responder_propuesta_diseno reciben p_motivos (opcional,
--      para que las pantallas anteriores sigan funcionando); se guardan solo al pedir cambios.
--   3. motivos_rechazo_diseno(desde, hasta): qué motivos generan más rondas, por diseñador
--      (quien subió la versión) y por cliente. Admin y Diseño ven todo; el vendedor, sus órdenes.
--
-- Requiere: aprobacion_disenos.sql, aprobacion_enlace_revision.sql y
-- diseno_marcas_errores_tiempos.sql. Se puede ejecutar más de una vez.
-- Prueba: sql/probar_diseno_motivos_rechazo.sql
-- =====================================================================
begin;

-- =================================================================== 1. columna
alter table public.propuestas_diseno add column if not exists respuesta_motivos text[];

alter table public.propuestas_diseno drop constraint if exists propuestas_diseno_respuesta_motivos_check;
alter table public.propuestas_diseno
  add constraint propuestas_diseno_respuesta_motivos_check check (
    respuesta_motivos is null
    or respuesta_motivos <@ array['colores', 'tamano', 'tipografia', 'posicion', 'texto', 'logo', 'prenda',
                                  'no_es_lo_que_pidio', 'otro']::text[]);

comment on column public.propuestas_diseno.respuesta_motivos is
  'Motivos por los que el cliente pidió cambios (sql/diseno_motivos_rechazo.sql).';

-- Solo motivos conocidos, sin repetir, en un orden fijo; vacío = null.
create or replace function private.limpiar_motivos_rechazo(p_motivos text[])
returns text[]
language sql
immutable
set search_path = ''
as $$
  select nullif(array(
    select m from unnest(array['colores', 'tamano', 'tipografia', 'posicion', 'texto', 'logo', 'prenda',
                               'no_es_lo_que_pidio', 'otro']) with ordinality as t(m, n)
    where m = any(coalesce(p_motivos, '{}'))
    order by n), '{}'::text[])
$$;
revoke execute on function private.limpiar_motivos_rechazo(text[]) from public, anon, authenticated;

-- =================================================================== 2. respuestas
-- Igual que en aprobacion_disenos.sql, más p_motivos.
drop function if exists public.responder_propuesta_diseno(uuid, boolean, text, text, date, text);
create or replace function public.responder_propuesta_diseno(
  p_id uuid, p_aprobada boolean, p_quien text, p_canal text,
  p_fecha date default null, p_comentarios text default null, p_motivos text[] default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.propuestas_diseno%rowtype;
  v_folio text;
  v_fecha date := coalesce(p_fecha, (private.ahora_local())::date);
begin
  select * into v from public.propuestas_diseno where id = p_id for update;
  if not found then
    raise exception 'La propuesta no existe';
  end if;
  if not private.puede_editar_orden(v.orden_id) then
    raise exception 'Sin permiso para esta orden' using errcode = '42501';
  end if;
  if v.estado not in ('por_enviar', 'enviada') then
    raise exception 'Esta versión ya no está pendiente (estado: %)', v.estado;
  end if;
  if p_aprobada and nullif(btrim(coalesce(p_quien, '')), '') is null then
    raise exception 'Indica quién aprobó el diseño por parte del cliente';
  end if;
  if not p_aprobada and nullif(btrim(coalesce(p_comentarios, '')), '') is null then
    raise exception 'Indica qué cambios pidió el cliente';
  end if;
  if v_fecha > (private.ahora_local())::date or v_fecha < (v.subida_at at time zone 'America/Monterrey')::date then
    raise exception 'La fecha de respuesta debe estar entre la subida del boceto y hoy';
  end if;

  update public.propuestas_diseno
  set estado = case when p_aprobada then 'aprobada' else 'rechazada' end,
      enviada_at = coalesce(enviada_at, now()),
      enviada_por = coalesce(enviada_por, private.mi_usuario_id()),
      respuesta_fecha = v_fecha,
      respuesta_quien = nullif(btrim(coalesce(p_quien, '')), ''),
      respuesta_canal = nullif(btrim(coalesce(p_canal, '')), ''),
      respuesta_comentarios = nullif(btrim(coalesce(p_comentarios, '')), ''),
      respuesta_motivos = case when p_aprobada then null else private.limpiar_motivos_rechazo(p_motivos) end,
      respuesta_registrada_por = private.mi_usuario_id(),
      respuesta_registrada_at = now()
  where id = p_id;

  select folio into v_folio from public.ordenes where id = v.orden_id;
  perform private.avisar_diseno(array[v.subida_por], array['disenador'],
    case when p_aprobada then format('Diseño aprobado: %s (v%s)', v_folio, v.version)
         else format('El cliente pidió cambios: %s (v%s)', v_folio, v.version) end,
    case when p_aprobada then format('Aprobado por %s el %s. Ya puede terminarse en Diseño.',
                                     btrim(p_quien), to_char(v_fecha, 'DD/MM/YYYY'))
         else 'Cambios pedidos: ' || btrim(p_comentarios) end,
    '/talleres/diseno');
end;
$$;
revoke execute on function public.responder_propuesta_diseno(uuid, boolean, text, text, date, text, text[]) from public, anon;
grant execute on function public.responder_propuesta_diseno(uuid, boolean, text, text, date, text, text[]) to authenticated;

-- Igual que en diseno_marcas_errores_tiempos.sql, más p_motivos.
drop function if exists public.responder_propuesta_publica(uuid, boolean, text, text, jsonb);
create or replace function public.responder_propuesta_publica(
  p_token uuid, p_aprobada boolean, p_nombre text, p_comentarios text default null,
  p_marcas jsonb default null, p_motivos text[] default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  e public.enlaces_aprobacion%rowtype;
  p public.propuestas_diseno%rowtype;
  v_nombre text := regexp_replace(btrim(coalesce(p_nombre, '')), '\s+', ' ', 'g');
  v_coment text := nullif(btrim(coalesce(p_comentarios, '')), '');
  v_marcas jsonb;
  v_orden record;
begin
  select * into e from public.enlaces_aprobacion where token = p_token;
  if not found then
    raise exception 'El enlace no es válido';
  end if;
  select * into p from public.propuestas_diseno where id = e.propuesta_id for update;
  if p.estado = 'reemplazada' then
    raise exception 'Hay una versión más nueva de este diseño. Pide el enlace actualizado a tu vendedor.';
  end if;
  if p.estado not in ('por_enviar', 'enviada') then
    raise exception 'Este diseño ya fue respondido. Si necesitas otro cambio, comunícate con tu vendedor.';
  end if;
  if e.url_expira <= now() then
    raise exception 'El enlace venció. Pide a tu vendedor que te lo vuelva a enviar.';
  end if;
  if p_aprobada is null then
    raise exception 'Elige si apruebas el diseño o pides cambios';
  end if;
  if char_length(v_nombre) < 2 or char_length(v_nombre) > 120 then
    raise exception 'Escribe tu nombre completo';
  end if;
  -- Las marcas solo acompañan una petición de cambios.
  v_marcas := case when p_aprobada then null else private.limpiar_marcas(p_marcas) end;
  if not p_aprobada and v_coment is null then
    raise exception 'Cuéntanos qué cambios necesitas';
  end if;
  if char_length(coalesce(v_coment, '')) > 2000 then
    raise exception 'El comentario es muy largo (máximo 2000 caracteres)';
  end if;

  select o.folio, o.vendedor_id, eo.nombre as estado into v_orden
  from public.ordenes o left join public.estados_orden eo on eo.id = o.estado_id
  where o.id = p.orden_id;
  if coalesce(v_orden.estado, '') = 'Cancelada' then
    raise exception 'El pedido está cancelado. Comunícate con tu vendedor.';
  end if;

  update public.propuestas_diseno
  set estado = case when p_aprobada then 'aprobada' else 'rechazada' end,
      enviada_at = coalesce(enviada_at, e.created_at),
      respuesta_fecha = (private.ahora_local())::date,
      respuesta_quien = v_nombre,
      respuesta_canal = 'enlace',
      respuesta_comentarios = v_coment,
      respuesta_marcas = v_marcas,
      respuesta_motivos = case when p_aprobada then null else private.limpiar_motivos_rechazo(p_motivos) end,
      respuesta_registrada_por = null,
      respuesta_registrada_at = now()
  where id = p.id;

  perform private.avisar_diseno(array[v_orden.vendedor_id, p.subida_por], array['disenador'],
    case when p_aprobada then format('El cliente aprobó el diseño: %s (v%s)', v_orden.folio, p.version)
         else format('El cliente pidió cambios: %s (v%s)', v_orden.folio, p.version) end,
    case when p_aprobada then format('%s lo aprobó desde el enlace. Ya puede terminarse en Diseño (tras la revisión técnica).', v_nombre)
         else format('%s pidió desde el enlace%s: %s', v_nombre,
                     case when v_marcas is not null then format(' (%s marca(s) sobre el boceto)', jsonb_array_length(v_marcas)) else '' end,
                     v_coment) end,
    '/ordenes/' || p.orden_id);

  return jsonb_build_object('estado', case when p_aprobada then 'aprobada' else 'rechazada' end, 'nombre', v_nombre);
end;
$$;
revoke execute on function public.responder_propuesta_publica(uuid, boolean, text, text, jsonb, text[]) from public;
grant execute on function public.responder_propuesta_publica(uuid, boolean, text, text, jsonb, text[]) to anon, authenticated;

-- =================================================================== 3. estadística
-- Cambios pedidos en el periodo (por fecha de registro de la respuesta). Diseñador = quien
-- subió la versión. El vendedor solo ve sus órdenes.
-- Solo cuentan las versiones «rechazada»: una versión con cambios pedidos se queda así al
-- subir la siguiente; las «reemplazada» con respuesta son aprobadas que luego se cambiaron.
create or replace function public.motivos_rechazo_diseno(p_desde date, p_hasta date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_rol text := private.current_user_role();
begin
  if v_rol not in ('admin_primario', 'admin_secundario', 'disenador', 'vendedor') then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  return (
    with r as (
      select p.id, p.respuesta_motivos as motivos, p.subida_por,
             coalesce(c.nombre_comercial, c.razon_social, 'Sin cliente') as cliente
      from public.propuestas_diseno p
      join public.ordenes o on o.id = p.orden_id
      left join public.clientes c on c.id = o.cliente_id
      where p.respuesta_registrada_at is not null
        and p.estado = 'rechazada'
        and (p.respuesta_registrada_at at time zone 'America/Monterrey')::date between p_desde and p_hasta
        and (v_rol <> 'vendedor' or o.vendedor_id = private.mi_usuario_id())
    ),
    m as (select r.*, unnest(r.motivos) as motivo from r where r.motivos is not null)
    select jsonb_build_object(
      'rechazos', (select count(*) from r),
      'sin_motivo', (select count(*) from r where r.motivos is null),
      'por_motivo', (select coalesce(jsonb_agg(jsonb_build_object('motivo', x.motivo, 'n', x.n) order by x.n desc, x.motivo), '[]'::jsonb)
                     from (select motivo, count(*) as n from m group by motivo) x),
      'por_disenador', (
        select coalesce(jsonb_agg(jsonb_build_object('nombre', x.nombre, 'rechazos', x.rechazos, 'motivos', x.motivos)
                                  order by x.rechazos desc, x.nombre), '[]'::jsonb)
        from (
          select coalesce(u.nombre, 'Sin registrar') as nombre,
                 count(distinct r.id) as rechazos,
                 (select coalesce(jsonb_object_agg(y.motivo, y.n), '{}'::jsonb)
                  from (select m.motivo, count(*) as n from m where m.subida_por is not distinct from r.subida_por group by m.motivo) y) as motivos
          from r left join public.usuarios u on u.id = r.subida_por
          group by r.subida_por, u.nombre) x),
      'por_cliente', (
        select coalesce(jsonb_agg(jsonb_build_object('cliente', x.cliente, 'rechazos', x.rechazos, 'motivos', x.motivos)
                                  order by x.rechazos desc, x.cliente), '[]'::jsonb)
        from (
          select r.cliente, count(distinct r.id) as rechazos,
                 (select coalesce(jsonb_object_agg(y.motivo, y.n), '{}'::jsonb)
                  from (select m.motivo, count(*) as n from m where m.cliente = r.cliente group by m.motivo) y) as motivos
          from r group by r.cliente
          order by count(distinct r.id) desc
          limit 10) x)
    )
  );
end;
$$;
revoke execute on function public.motivos_rechazo_diseno(date, date) from public, anon;
grant execute on function public.motivos_rechazo_diseno(date, date) to authenticated;

commit;
