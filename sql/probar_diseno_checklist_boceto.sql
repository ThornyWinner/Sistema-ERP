-- =====================================================================
-- probar_diseno_checklist_boceto.sql — Prueba de sql/diseno_checklist_boceto.sql
-- (NO deja datos)
-- =====================================================================
-- Ejecútalo en el SQL Editor DESPUÉS de aplicar diseno_checklist_boceto.sql (elige
-- "Run without RLS": la tabla `resultados` es temporal). Toma una partida en Diseño de
-- una orden abierta con vendedor activo, le agrega una versión nueva del boceto «por
-- enviar» y revisa:
--   1     la versión nueva requiere checklist;
--   2-4   sin checklist: el vendedor no la envía, no se registra la respuesta y no se
--         genera el enlace de aprobación;
--   5-8   el vendedor no llena el checklist; Diseño no puede dejarlo incompleto, con
--         casillas desconocidas ni con una casilla en «no»;
--   9-10  Diseño lo llena completo y el vendedor ya puede enviarla;
--   11    ya enviada, el checklist no se cambia;
--   12-13 Diseño ve el efecto del checklist; el vendedor no.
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

select set_config('prueba.disenador', json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text, true)
from public.usuarios u join public.roles r on r.id = u.rol_id
where r.nombre = 'disenador' and u.estado = 'activo' and u.auth_user_id is not null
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

-- Versión nueva «por enviar» (como si Diseño la acabara de subir).
with v as (
  insert into public.propuestas_diseno (orden_id, orden_detalle_id, version, archivo_path)
  select current_setting('prueba.orden')::uuid, current_setting('prueba.detalle')::uuid,
         coalesce(max(p.version), 0) + 1,
         current_setting('prueba.orden') || '/' || current_setting('prueba.detalle') || '/prueba-checklist.png'
  from public.propuestas_diseno p where p.orden_detalle_id = current_setting('prueba.detalle')::uuid
  returning id
)
select set_config('prueba.propuesta', id::text, true) from v;

-- 1
insert into resultados (prueba, resultado)
select '1 la versión nueva requiere checklist',
       case when p.requiere_checklist and p.checklist is null then 'ok' else '(mal)' end
from public.propuestas_diseno p where p.id = current_setting('prueba.propuesta')::uuid;

-- 3 y 4 (sin sesión: solo el admin primario puede saltarlo)
do $t$
declare
  v_id uuid := current_setting('prueba.propuesta')::uuid;
begin
  begin
    update public.propuestas_diseno set estado = 'aprobada' where id = v_id;
    insert into resultados (prueba, resultado) values ('3 registrar la respuesta sin checklist', '(mal) se permitió');
  exception when check_violation then
    insert into resultados (prueba, resultado) values ('3 registrar la respuesta sin checklist', 'ok (bloqueado)');
  end;
  begin
    insert into public.enlaces_aprobacion (propuesta_id, orden_id, url_archivo, url_expira)
    values (v_id, current_setting('prueba.orden')::uuid, 'https://ejemplo/prueba', now() + interval '1 day');
    insert into resultados (prueba, resultado) values ('4 generar el enlace de aprobación sin checklist', '(mal) se permitió');
  exception when check_violation then
    insert into resultados (prueba, resultado) values ('4 generar el enlace de aprobación sin checklist', 'ok (bloqueado)');
  end;
end;
$t$;

set local role authenticated;
do $t$
declare
  v_id uuid := current_setting('prueba.propuesta')::uuid;
  v jsonb;
begin
  -- 2
  perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
  begin
    perform public.marcar_propuesta_enviada(v_id, 'whatsapp');
    insert into resultados (prueba, resultado) values ('2 el vendedor la envía sin checklist', '(mal) se permitió');
  exception when check_violation then
    insert into resultados (prueba, resultado) values ('2 el vendedor la envía sin checklist', 'ok (bloqueado: ' || sqlerrm || ')');
  end;

  -- 5
  begin
    perform public.guardar_checklist_propuesta(v_id,
      '{"ortografia":{"ok":true},"colores":{"ok":true},"medida":{"ok":true},"posicion":{"ok":true},"prenda":{"ok":true}}');
    insert into resultados (prueba, resultado) values ('5 el vendedor llena el checklist', '(mal) se permitió');
  exception when insufficient_privilege then
    insert into resultados (prueba, resultado) values ('5 el vendedor llena el checklist', 'ok (rechazado)');
  end;

  perform set_config('request.jwt.claims', current_setting('prueba.disenador'), true);
  -- 6
  begin
    perform public.guardar_checklist_propuesta(v_id,
      '{"ortografia":{"ok":true},"colores":{"ok":true},"medida":{"ok":true},"prenda":{"ok":true}}');
    insert into resultados (prueba, resultado) values ('6 checklist sin la posición', '(mal) se permitió');
  exception when others then
    insert into resultados (prueba, resultado) values ('6 checklist sin la posición', 'ok (' || sqlerrm || ')');
  end;
  -- 7
  begin
    perform public.guardar_checklist_propuesta(v_id,
      '{"ortografia":{"ok":true},"colores":{"ok":true},"medida":{"ok":true},"posicion":{"ok":true},"prenda":{"ok":true},"inventada":{"ok":true}}');
    insert into resultados (prueba, resultado) values ('7 casilla desconocida', '(mal) se permitió');
  exception when others then
    insert into resultados (prueba, resultado) values ('7 casilla desconocida', 'ok (rechazada)');
  end;
  -- 8
  begin
    perform public.guardar_checklist_propuesta(v_id,
      '{"ortografia":{"ok":false},"colores":{"ok":true},"medida":{"ok":true},"posicion":{"ok":true},"prenda":{"ok":true}}');
    insert into resultados (prueba, resultado) values ('8 una casilla en «no»', '(mal) se permitió');
  exception when others then
    insert into resultados (prueba, resultado) values ('8 una casilla en «no»', 'ok (rechazado)');
  end;
  -- 9
  v := public.guardar_checklist_propuesta(v_id,
    '{"ortografia":{"ok":true},"colores":{"ok":true,"auto":true},"medida":{"ok":true},"posicion":{"ok":true},"prenda":{"ok":true},"espejo":{"ok":true}}');
  insert into resultados (prueba, resultado) values ('9 Diseño llena el checklist completo',
    case when (v -> 'colores' ->> 'auto')::boolean and (v -> 'espejo' ->> 'ok')::boolean
              and exists (select 1 from public.propuestas_diseno p where p.id = v_id and p.checklist is not null and p.checklist_at is not null)
         then 'ok' else '(mal) ' || v::text end);

  -- 10
  perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
  begin
    perform public.marcar_propuesta_enviada(v_id, 'whatsapp');
    insert into resultados (prueba, resultado) values ('10 con checklist el vendedor ya la envía', 'ok');
  exception when others then
    insert into resultados (prueba, resultado) values ('10 con checklist el vendedor ya la envía', '(mal) ' || sqlerrm);
  end;

  -- 11
  perform set_config('request.jwt.claims', current_setting('prueba.disenador'), true);
  begin
    perform public.guardar_checklist_propuesta(v_id,
      '{"ortografia":{"ok":true},"colores":{"ok":true},"medida":{"ok":true},"posicion":{"ok":true},"prenda":{"ok":true}}');
    insert into resultados (prueba, resultado) values ('11 cambiar el checklist ya enviada', '(mal) se permitió');
  exception when others then
    insert into resultados (prueba, resultado) values ('11 cambiar el checklist ya enviada', 'ok (rechazado)');
  end;

  -- 12
  v := public.efecto_checklist_diseno(current_date - 1, current_date + 1);
  insert into resultados (prueba, resultado) values ('12 Diseño ve el efecto del checklist',
    case when (v -> 'con' ->> 'enviados')::int >= 1 then 'ok (' || v::text || ')' else '(mal) ' || v::text end);

  -- 13
  perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
  begin
    perform public.efecto_checklist_diseno(current_date - 1, current_date + 1);
    insert into resultados (prueba, resultado) values ('13 el vendedor ve el efecto', '(mal) se permitió');
  exception when insufficient_privilege then
    insert into resultados (prueba, resultado) values ('13 el vendedor ve el efecto', 'ok (sin permiso)');
  end;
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
