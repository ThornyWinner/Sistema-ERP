-- =====================================================================
-- diseno_calificacion_cliente.sql — Calificación del diseño por el cliente
-- (plan de Diseño del 7 de diciembre de 2026, mejora #9).
-- =====================================================================
-- Al aprobar en el enlace (/aprobar-diseno/:token), el cliente califica el diseño de 1 a
-- 5 estrellas con un comentario opcional. Puede omitirlo y volver al enlace después
-- (hasta 30 días desde la aprobación); se califica una sola vez.
--
--   1. propuestas_diseno: calificacion, calificacion_comentario, calificacion_at.
--   2. calificacion_diseno_publica() y calificar_diseno_publico() para la página pública
--      (sin sesión, por el token). Avisa al vendedor y a quien subió la versión; con 1 o
--      2 estrellas, también al administrador principal.
--   3. calificaciones_diseno(): promedio, distribución, por diseñador (quien subió la
--      versión aprobada) y los últimos comentarios, para Estadísticas de Diseño.
--
-- Requiere: aprobacion_enlace_revision.sql. Se puede ejecutar más de una vez.
-- Prueba: sql/probar_diseno_calificacion_cliente.sql
-- =====================================================================
begin;

-- =================================================================== 1. columnas
alter table public.propuestas_diseno
  add column if not exists calificacion smallint,
  add column if not exists calificacion_comentario text,
  add column if not exists calificacion_at timestamptz;

alter table public.propuestas_diseno drop constraint if exists propuestas_diseno_calificacion_check;
alter table public.propuestas_diseno
  add constraint propuestas_diseno_calificacion_check check (calificacion is null or calificacion between 1 and 5);
alter table public.propuestas_diseno drop constraint if exists propuestas_diseno_calificacion_comentario_check;
alter table public.propuestas_diseno
  add constraint propuestas_diseno_calificacion_comentario_check
  check (calificacion_comentario is null or char_length(calificacion_comentario) <= 500);

comment on column public.propuestas_diseno.calificacion is
  'Calificación del cliente (1–5) al aprobar desde el enlace (sql/diseno_calificacion_cliente.sql).';

-- =================================================================== 2. página pública
-- ¿Se puede calificar? (aprobada, sin calificar y dentro de los 30 días)
create or replace function private.puede_calificar_diseno(p public.propuestas_diseno)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p.estado = 'aprobada' and p.calificacion is null
     and coalesce(p.respuesta_registrada_at, p.subida_at) > now() - interval '30 days'
$$;
revoke execute on function private.puede_calificar_diseno(public.propuestas_diseno) from public, anon, authenticated;

create or replace function public.calificacion_diseno_publica(p_token uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  p public.propuestas_diseno%rowtype;
begin
  select x.* into p
  from public.enlaces_aprobacion e join public.propuestas_diseno x on x.id = e.propuesta_id
  where e.token = p_token;
  if not found then
    return null;
  end if;
  return jsonb_build_object(
    'puede', private.puede_calificar_diseno(p),
    'estrellas', p.calificacion,
    'comentario', p.calificacion_comentario);
end;
$$;
revoke execute on function public.calificacion_diseno_publica(uuid) from public;
grant execute on function public.calificacion_diseno_publica(uuid) to anon, authenticated;

create or replace function public.calificar_diseno_publico(p_token uuid, p_estrellas integer, p_comentario text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  p public.propuestas_diseno%rowtype;
  v_coment text := nullif(btrim(coalesce(p_comentario, '')), '');
  v_folio text;
  v_vendedor uuid;
  v_estrellas text;
begin
  select x.* into p
  from public.enlaces_aprobacion e join public.propuestas_diseno x on x.id = e.propuesta_id
  where e.token = p_token
  for update of x;
  if not found then
    raise exception 'El enlace no es válido';
  end if;
  if p.estado <> 'aprobada' then
    raise exception 'Solo se califica un diseño aprobado';
  end if;
  if p.calificacion is not null then
    raise exception 'Este diseño ya fue calificado. ¡Gracias!';
  end if;
  if not private.puede_calificar_diseno(p) then
    raise exception 'Ya pasó el tiempo para calificar este diseño';
  end if;
  if p_estrellas is null or p_estrellas not between 1 and 5 then
    raise exception 'Elige de 1 a 5 estrellas';
  end if;
  if char_length(coalesce(v_coment, '')) > 500 then
    raise exception 'El comentario es muy largo (máximo 500 caracteres)';
  end if;

  update public.propuestas_diseno
  set calificacion = p_estrellas, calificacion_comentario = v_coment, calificacion_at = now()
  where id = p.id;

  select o.folio, o.vendedor_id into v_folio, v_vendedor from public.ordenes o where o.id = p.orden_id;
  v_estrellas := repeat('★', p_estrellas) || repeat('☆', 5 - p_estrellas);
  perform private.avisar_diseno(
    array[v_vendedor, p.subida_por],
    case when p_estrellas <= 2 then array['admin_primario'] else '{}'::text[] end,
    format('El cliente calificó el diseño: %s (v%s) %s', v_folio, p.version, v_estrellas),
    coalesce(v_coment, format('%s de 5 estrellas, sin comentario.', p_estrellas)),
    '/ordenes/' || p.orden_id);

  return jsonb_build_object('estrellas', p_estrellas, 'comentario', v_coment);
end;
$$;
revoke execute on function public.calificar_diseno_publico(uuid, integer, text) from public;
grant execute on function public.calificar_diseno_publico(uuid, integer, text) to anon, authenticated;

-- =================================================================== 3. estadística
create or replace function public.calificaciones_diseno(p_desde date, p_hasta date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_rol text := private.current_user_role();
begin
  if coalesce(v_rol, '') not in ('admin_primario', 'admin_secundario', 'disenador', 'vendedor') then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  return (
    with base as (
      select p.*, o.folio, o.vendedor_id,
             coalesce(c.nombre_comercial, c.razon_social, 'Sin cliente') as cliente,
             coalesce(nullif(btrim(d.descripcion), ''), pr.nombre, d.tipo_prenda, 'Producto') as producto,
             coalesce(u.nombre, 'Sin registrar') as disenador
      from public.propuestas_diseno p
      join public.ordenes o on o.id = p.orden_id
      join public.orden_detalles d on d.id = p.orden_detalle_id
      left join public.productos pr on pr.id = d.producto_id
      left join public.clientes c on c.id = o.cliente_id
      left join public.usuarios u on u.id = p.subida_por
      where p.estado = 'aprobada'
        and (v_rol <> 'vendedor' or o.vendedor_id = private.mi_usuario_id())
    ),
    r as (
      select * from base
      where calificacion is not null
        and (calificacion_at at time zone 'America/Monterrey')::date between p_desde and p_hasta
    )
    select jsonb_build_object(
      'calificadas', (select count(*) from r),
      'promedio', (select round(avg(calificacion), 2) from r),
      -- Aprobadas desde el enlace en el periodo que no se calificaron.
      'sin_calificar', (select count(*) from base
                        where calificacion is null and respuesta_canal = 'enlace'
                          and (respuesta_registrada_at at time zone 'America/Monterrey')::date between p_desde and p_hasta),
      'distribucion', (select coalesce(jsonb_agg(jsonb_build_object('estrellas', s, 'n',
                                (select count(*) from r where r.calificacion = s)) order by s desc), '[]'::jsonb)
                       from generate_series(1, 5) s),
      'por_disenador', (
        select coalesce(jsonb_agg(jsonb_build_object('nombre', x.disenador, 'n', x.n, 'promedio', x.promedio, 'bajas', x.bajas)
                                  order by x.promedio desc, x.n desc), '[]'::jsonb)
        from (select disenador, count(*) as n, round(avg(calificacion), 2) as promedio,
                     count(*) filter (where calificacion <= 2) as bajas
              from r group by disenador) x),
      'ultimas', (
        select coalesce(jsonb_agg(jsonb_build_object(
                 'orden_id', x.orden_id, 'folio', x.folio, 'cliente', x.cliente, 'producto', x.producto,
                 'version', x.version, 'estrellas', x.calificacion, 'comentario', x.calificacion_comentario,
                 'fecha', x.calificacion_at, 'disenador', x.disenador) order by x.calificacion_at desc), '[]'::jsonb)
        from (select * from r order by calificacion_at desc limit 15) x)
    )
  );
end;
$$;
revoke execute on function public.calificaciones_diseno(date, date) from public, anon;
grant execute on function public.calificaciones_diseno(date, date) to authenticated;

commit;
