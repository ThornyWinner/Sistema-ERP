-- =====================================================================
-- probar_diseno_conversacion_partida.sql — Prueba de sql/diseno_conversacion_partida.sql
-- (NO deja datos)
-- =====================================================================
-- Ejecútalo en el SQL Editor DESPUÉS de aplicar diseno_conversacion_partida.sql (elige
-- "Run without RLS": la tabla `resultados` es temporal). Toma un producto en Diseño de una
-- orden abierta con vendedor activo, el diseñador y alguien de un taller por el que NO
-- pasa ese producto, y revisa:
--   1   el vendedor ve como participantes al diseñador, pero no a esa persona;
--   2   el vendedor escribe mencionando a los dos: solo queda la mención válida;
--   3   al diseñador le llega «te mencionó» con enlace a su hoja de diseño;
--   4   el diseñador tiene 1 sin leer (con mención); el vendedor, 0;
--   5   el diseñador lee el hilo y queda en 0;
--   6   el diseñador contesta sin mencionar: al vendedor le llega el aviso (sigue la partida);
--   7   no se aceptan mensajes vacíos ni adjuntos fuera de la carpeta del producto;
--   8   el vendedor lee los 2 mensajes directo de la tabla (Realtime) pero no puede insertar;
--   9   alguien que no ve la orden no puede leer el hilo;
--   10  sin sesión no se puede escribir.
-- Termina SIEMPRE con el error "PRUEBA TERMINADA (no se guardó nada)", que deshace todo.
-- Ninguna línea debe decir "(mal)".
-- =====================================================================
begin;

create temp table resultados (n serial, prueba text, resultado text) on commit drop;
grant all on resultados to authenticated, anon;
grant usage on sequence resultados_n_seq to authenticated, anon;

-- Producto en Diseño (sin terminar) de una orden abierta con vendedor activo.
select set_config('prueba.detalle', d.id::text, true),
       set_config('prueba.orden', o.id::text, true),
       set_config('prueba.vendedor', json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text, true),
       set_config('prueba.vendedor_id', u.id::text, true)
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

-- Alguien de un taller por el que no pasa ningún producto de la orden (no la ve).
select set_config('prueba.ajeno', json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text, true),
       set_config('prueba.ajeno_id', u.id::text, true)
from public.usuarios u join public.roles r on r.id = u.rol_id
where r.nombre in ('sublimador', 'bordador', 'costurera', 'cortador') and u.estado = 'activo' and u.auth_user_id is not null
  and not exists (select 1 from public.orden_detalles d
                  join public.produccion_taller pt on pt.orden_detalle_id = d.id
                  join public.talleres t on t.id = pt.taller_id
                  where d.orden_id = current_setting('prueba.orden')::uuid
                    and t.nombre = private.taller_de_rol(r.nombre))
limit 1;

do $p$
begin
  if coalesce(current_setting('prueba.detalle', true), '') = '' then
    raise exception 'No hay un producto en Diseño de una orden abierta con vendedor activo para probar';
  end if;
  if coalesce(current_setting('prueba.disenador', true), '') = '' then
    raise exception 'No hay un diseñador activo para probar';
  end if;
end;
$p$;

set local role authenticated;
do $t$
declare
  v_det uuid := current_setting('prueba.detalle')::uuid;
  v_dis uuid := current_setting('prueba.disenador_id')::uuid;
  v_ajeno uuid := nullif(current_setting('prueba.ajeno_id', true), '')::uuid;
  v_men uuid[];
  r record;
begin
  perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);

  -- 1
  insert into resultados (prueba, resultado)
  select '1 participantes que ve el vendedor',
         case when bool_or(p.id = v_dis) and not coalesce(bool_or(p.id = v_ajeno), false)
              then 'ok (' || string_agg(p.nombre || ' · ' || p.rol, ', ') || ')' else '(mal) ' || coalesce(string_agg(p.nombre, ', '), 'nadie') end
  from public.participantes_partida(v_det) p;

  -- 2
  perform public.enviar_mensaje_partida(v_det, '¿Ya quedó el boceto con el logo nuevo?', array_remove(array[v_dis, v_ajeno], null));
  select m.menciones into v_men from public.mensajes_partida m where m.orden_detalle_id = v_det order by m.created_at desc limit 1;
  insert into resultados (prueba, resultado) values ('2 solo queda la mención válida',
    case when v_men = array[v_dis] then 'ok' else '(mal) ' || coalesce(v_men::text, 'null') end);

  -- 4 (vendedor)
  select * into r from public.mensajes_sin_leer(current_setting('prueba.orden')::uuid) s where s.orden_detalle_id = v_det;
  insert into resultados (prueba, resultado) values ('4a el vendedor no tiene pendientes de su propio mensaje',
    case when r.sin_leer = 0 and r.total = 1 then 'ok' else '(mal) ' || coalesce(row_to_json(r)::text, 'sin fila') end);

  -- 7
  begin
    perform public.enviar_mensaje_partida(v_det, '   ');
    insert into resultados (prueba, resultado) values ('7a mensaje vacío', '(mal) se permitió');
  exception when others then
    insert into resultados (prueba, resultado) values ('7a mensaje vacío', 'ok (rechazado)');
  end;
  begin
    perform public.enviar_mensaje_partida(v_det, 'mira', '{}', 'otra-orden/otra/msg-1.png', 'x.png', 'image/png');
    insert into resultados (prueba, resultado) values ('7b adjunto fuera de la carpeta', '(mal) se permitió');
  exception when others then
    insert into resultados (prueba, resultado) values ('7b adjunto fuera de la carpeta', 'ok (rechazado)');
  end;

  -- 4 y 5 (diseñador)
  perform set_config('request.jwt.claims', current_setting('prueba.disenador'), true);
  select * into r from public.mensajes_sin_leer(current_setting('prueba.orden')::uuid) s where s.orden_detalle_id = v_det;
  insert into resultados (prueba, resultado) values ('4b el diseñador tiene 1 sin leer con mención',
    case when r.sin_leer = 1 and r.menciones = 1 then 'ok' else '(mal) ' || coalesce(row_to_json(r)::text, 'sin fila') end);
  insert into resultados (prueba, resultado)
  select '5a el diseñador lee el hilo', case when count(*) = 1 and not bool_or(m.mio) then 'ok' else '(mal) ' || count(*) end
  from public.mensajes_partida(v_det) m;
  perform public.marcar_mensajes_leidos(v_det);
  select * into r from public.mensajes_sin_leer(current_setting('prueba.orden')::uuid) s where s.orden_detalle_id = v_det;
  insert into resultados (prueba, resultado) values ('5b después de leer',
    case when r.sin_leer = 0 then 'ok' else '(mal) ' || row_to_json(r)::text end);

  -- 6
  perform public.enviar_mensaje_partida(v_det, 'Sí, va en la versión 3 que sube hoy.');

  -- 8
  perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
  insert into resultados (prueba, resultado)
  select '8a el vendedor lee la tabla (Realtime)', case when count(*) = 2 then 'ok' else '(mal) ' || count(*) end
  from public.mensajes_partida m where m.orden_detalle_id = v_det;
  begin
    insert into public.mensajes_partida (orden_id, orden_detalle_id, autor_nombre, texto)
    values (current_setting('prueba.orden')::uuid, v_det, 'Intruso', 'hola');
    insert into resultados (prueba, resultado) values ('8b insertar directo en la tabla', '(mal) se permitió');
  exception when insufficient_privilege then
    insert into resultados (prueba, resultado) values ('8b insertar directo en la tabla', 'ok (sin permiso)');
  end;

  -- 9
  if v_ajeno is null then
    insert into resultados (prueba, resultado) values ('9 alguien que no ve la orden', 'ok (no hay usuario de otro taller para probar)');
  else
    perform set_config('request.jwt.claims', current_setting('prueba.ajeno'), true);
    begin
      perform count(*) from public.mensajes_partida(v_det);
      insert into resultados (prueba, resultado) values ('9 alguien que no ve la orden', '(mal) pudo leer');
    exception when insufficient_privilege then
      insert into resultados (prueba, resultado) values ('9 alguien que no ve la orden', 'ok (sin permiso)');
    end;
  end if;
end;
$t$;
reset role;

-- 10
set local role anon;
do $t$
begin
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  begin
    perform public.enviar_mensaje_partida(current_setting('prueba.detalle')::uuid, 'hola');
    insert into resultados (prueba, resultado) values ('10 sin sesión', '(mal) se permitió');
  exception when insufficient_privilege then
    insert into resultados (prueba, resultado) values ('10 sin sesión', 'ok (sin permiso)');
  end;
end;
$t$;
reset role;
select set_config('request.jwt.claims', '{}', true);

-- 3 y 6: avisos
insert into resultados (prueba, resultado)
select '3 aviso de mención al diseñador',
       case when count(*) = 1 then 'ok (' || min(n.titulo) || ' → ' || min(n.enlace) || ')' else '(mal) ' || count(*) || ' avisos' end
from public.notificaciones n
where n.destinatario_id = current_setting('prueba.disenador_id')::uuid
  and n.titulo like '%te mencionó%'
  and n.enlace = '/talleres/diseno/orden/' || current_setting('prueba.orden') || '?conversacion=' || current_setting('prueba.detalle')
  and n.created_at = now();

insert into resultados (prueba, resultado)
select '6 aviso al vendedor por la respuesta',
       case when count(*) = 1 then 'ok (' || min(n.titulo) || ' → ' || min(n.enlace) || ')' else '(mal) ' || count(*) || ' avisos' end
from public.notificaciones n
where n.destinatario_id = current_setting('prueba.vendedor_id')::uuid
  and n.titulo like 'Mensaje nuevo%'
  and n.enlace = '/ordenes/' || current_setting('prueba.orden') || '?conversacion=' || current_setting('prueba.detalle')
  and n.created_at = now();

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
