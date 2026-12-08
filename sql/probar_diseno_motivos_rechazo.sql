-- =====================================================================
-- probar_diseno_motivos_rechazo.sql — Prueba de sql/diseno_motivos_rechazo.sql
-- (NO deja datos)
-- =====================================================================
-- Ejecútalo en el SQL Editor DESPUÉS de aplicar diseno_motivos_rechazo.sql (elige
-- "Run without RLS": la tabla `resultados` es temporal). Toma una partida en Diseño de
-- una orden abierta con vendedor activo, le agrega versiones de prueba ya enviadas y revisa:
--   1   el vendedor registra cambios con motivos: se guardan sin repetir y sin los
--       desconocidos;
--   2   la tabla no acepta un motivo inventado;
--   3   el cliente pide cambios desde su enlace con motivos;
--   4   al aprobar (llamada sin motivos, como las pantallas anteriores) no quedan motivos;
--   5   Diseño ve la estadística con esos motivos;
--   6   el vendedor ve la de sus órdenes;
--   7   un usuario de taller no la ve.
-- Termina SIEMPRE con el error "PRUEBA TERMINADA (no se guardó nada)", que deshace todo.
-- Ninguna línea debe decir "(mal)".
-- =====================================================================
begin;

create temp table resultados (n serial, prueba text, resultado text) on commit drop;
grant all on resultados to authenticated, anon;
grant usage on sequence resultados_n_seq to authenticated, anon;

-- Partida en Diseño (sin terminar) de una orden abierta con vendedor activo.
select set_config('prueba.detalle', d.id::text, true),
       set_config('prueba.orden', o.id::text, true),
       set_config('prueba.vendedor', json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text, true)
from public.orden_detalles d
join public.ordenes o on o.id = d.orden_id
join public.usuarios u on u.id = o.vendedor_id and u.estado = 'activo' and u.auth_user_id is not null
join public.produccion_taller pt on pt.orden_detalle_id = d.id
join public.talleres t on t.id = pt.taller_id and t.nombre = 'diseno'
left join public.estados_orden eo on eo.id = o.estado_id
where coalesce(pt.estado, 'pending') <> 'completed'
  and coalesce(eo.nombre, '') not in ('Cancelada', 'Entregada')
order by o.fecha_creacion desc
limit 1;

select set_config('prueba.disenador', json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text, true),
       set_config('prueba.disenador_id', u.id::text, true)
from public.usuarios u join public.roles r on r.id = u.rol_id
where r.nombre = 'disenador' and u.estado = 'activo' and u.auth_user_id is not null
limit 1;

-- Alguien sin acceso a la estadística (un taller), si lo hay.
select set_config('prueba.otro', json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text, true)
from public.usuarios u join public.roles r on r.id = u.rol_id
where r.nombre not in ('admin_primario', 'admin_secundario', 'disenador', 'vendedor')
  and u.estado = 'activo' and u.auth_user_id is not null
limit 1;

do $p$
begin
  if coalesce(current_setting('prueba.detalle', true), '') = '' then
    raise exception 'No hay una partida en Diseño de una orden abierta con vendedor activo para probar';
  end if;
  if coalesce(current_setting('prueba.disenador', true), '') = '' then
    raise exception 'No hay un diseñador activo para probar';
  end if;
end;
$p$;

-- Crea una versión ya enviada (sin checklist: la prueba es de las respuestas).
create or replace function pg_temp.nueva_version(p_nombre text)
returns uuid
language plpgsql
as $f$
declare
  v_id uuid;
begin
  insert into public.propuestas_diseno (orden_id, orden_detalle_id, version, archivo_path, estado,
                                        requiere_checklist, subida_por, enviada_at)
  select current_setting('prueba.orden')::uuid, current_setting('prueba.detalle')::uuid,
         coalesce(max(p.version), 0) + 1,
         current_setting('prueba.orden') || '/' || current_setting('prueba.detalle') || '/' || p_nombre || '.png',
         'enviada', false, current_setting('prueba.disenador_id')::uuid, now()
  from public.propuestas_diseno p where p.orden_detalle_id = current_setting('prueba.detalle')::uuid
  returning id into v_id;
  return v_id;
end;
$f$;

select set_config('prueba.a', pg_temp.nueva_version('prueba-motivos-a')::text, true);

-- 1
set local role authenticated;
do $t$
declare
  v_id uuid := current_setting('prueba.a')::uuid;
begin
  perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
  perform public.responder_propuesta_diseno(v_id, false, null, 'whatsapp', null, 'Cambiar el texto y el azul',
                                            array['texto', 'colores', 'colores', 'inventado']);
end;
$t$;
reset role;
select set_config('request.jwt.claims', '{}', true);

insert into resultados (prueba, resultado)
select '1 el vendedor registra cambios con motivos',
       case when p.estado = 'rechazada' and p.respuesta_motivos = array['colores', 'texto']
            then 'ok (' || array_to_string(p.respuesta_motivos, ', ') || ')'
            else '(mal) ' || p.estado || ' ' || coalesce(p.respuesta_motivos::text, 'null') end
from public.propuestas_diseno p where p.id = current_setting('prueba.a')::uuid;

-- 2
do $t$
begin
  begin
    update public.propuestas_diseno set respuesta_motivos = array['inventado']
    where id = current_setting('prueba.a')::uuid;
    insert into resultados (prueba, resultado) values ('2 motivo inventado directo en la tabla', '(mal) se permitió');
  exception when check_violation then
    insert into resultados (prueba, resultado) values ('2 motivo inventado directo en la tabla', 'ok (rechazado)');
  end;
end;
$t$;

-- 3 (versión nueva con su enlace; responde el cliente sin sesión)
select set_config('prueba.b', pg_temp.nueva_version('prueba-motivos-b')::text, true);
with e as (
  insert into public.enlaces_aprobacion (propuesta_id, orden_id, url_archivo, url_expira)
  values (current_setting('prueba.b')::uuid, current_setting('prueba.orden')::uuid, 'https://ejemplo/prueba', now() + interval '1 day')
  returning token
)
select set_config('prueba.token', token::text, true) from e;

set local role anon;
do $t$
begin
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  perform public.responder_propuesta_publica(current_setting('prueba.token')::uuid, false, 'Cliente de Prueba',
                                             'Más grande y más arriba', null, array['posicion', 'tamano']);
end;
$t$;
reset role;
select set_config('request.jwt.claims', '{}', true);

insert into resultados (prueba, resultado)
select '3 el cliente pide cambios desde su enlace con motivos',
       case when p.estado = 'rechazada' and p.respuesta_canal = 'enlace' and p.respuesta_motivos = array['tamano', 'posicion']
            then 'ok (' || array_to_string(p.respuesta_motivos, ', ') || ')'
            else '(mal) ' || p.estado || ' ' || coalesce(p.respuesta_motivos::text, 'null') end
from public.propuestas_diseno p where p.id = current_setting('prueba.b')::uuid;

-- 4 (aprobación con la llamada anterior, sin p_motivos)
select set_config('prueba.c', pg_temp.nueva_version('prueba-motivos-c')::text, true);
set local role authenticated;
do $t$
begin
  perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
  perform public.responder_propuesta_diseno(current_setting('prueba.c')::uuid, true, 'Cliente de Prueba', 'whatsapp');
end;
$t$;
reset role;
select set_config('request.jwt.claims', '{}', true);

insert into resultados (prueba, resultado)
select '4 al aprobar no quedan motivos',
       case when p.estado = 'aprobada' and p.respuesta_motivos is null then 'ok'
            else '(mal) ' || p.estado || ' ' || coalesce(p.respuesta_motivos::text, 'null') end
from public.propuestas_diseno p where p.id = current_setting('prueba.c')::uuid;

set local role authenticated;
do $t$
declare
  v jsonb;
  v_motivos text;
begin
  -- 5
  perform set_config('request.jwt.claims', current_setting('prueba.disenador'), true);
  v := public.motivos_rechazo_diseno(current_date - 1, current_date + 1);
  select string_agg(x ->> 'motivo', ',') into v_motivos from jsonb_array_elements(v -> 'por_motivo') x;
  insert into resultados (prueba, resultado) values ('5 Diseño ve la estadística',
    case when (v ->> 'rechazos')::int >= 2
              and ',' || v_motivos || ',' like '%,colores,%' and ',' || v_motivos || ',' like '%,tamano,%'
              and jsonb_array_length(v -> 'por_disenador') >= 1 and jsonb_array_length(v -> 'por_cliente') >= 1
         then 'ok (' || (v ->> 'rechazos') || ' cambios; ' || v_motivos || ')' else '(mal) ' || v::text end);

  -- 6
  perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
  v := public.motivos_rechazo_diseno(current_date - 1, current_date + 1);
  insert into resultados (prueba, resultado) values ('6 el vendedor ve la de sus órdenes',
    case when (v ->> 'rechazos')::int >= 2 then 'ok (' || (v ->> 'rechazos') || ' cambios)' else '(mal) ' || v::text end);

  -- 7
  if coalesce(current_setting('prueba.otro', true), '') = '' then
    insert into resultados (prueba, resultado) values ('7 un taller ve la estadística', 'ok (no hay usuario de taller para probar)');
  else
    perform set_config('request.jwt.claims', current_setting('prueba.otro'), true);
    begin
      perform public.motivos_rechazo_diseno(current_date - 1, current_date + 1);
      insert into resultados (prueba, resultado) values ('7 un taller ve la estadística', '(mal) se permitió');
    exception when insufficient_privilege then
      insert into resultados (prueba, resultado) values ('7 un taller ve la estadística', 'ok (sin permiso)');
    end;
  end if;
end;
$t$;
reset role;
select set_config('request.jwt.claims', '{}', true);

-- ===================================================================== resultado
do $t$
declare
  r record;
  txt text := '';
begin
  for r in select * from resultados order by n loop
    txt := txt || E'\n' || r.prueba || ': ' || r.resultado;
  end loop;
  raise exception E'PRUEBA TERMINADA (no se guardó nada)%', txt;
end;
$t$;
