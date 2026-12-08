-- =====================================================================
-- probar_diseno_estampado_confirmacion.sql — Prueba de sql/diseno_estampado_confirmacion.sql
-- (NO deja datos)
-- =====================================================================
-- Ejecútalo en el SQL Editor DESPUÉS de aplicar diseno_estampado_confirmacion.sql (elige
-- "Run without RLS": la tabla `resultados` es temporal). Toma una orden abierta que pasa
-- por Diseño, con vendedor y enlace de seguimiento, y le liga una lista de tallas de
-- prueba con una playera con nombre y número (Ana, Jose) y una gorra sin estampado.
--   1-2   Diseño ve la prenda «pendiente» y la orden en «sin confirmar»;
--   3-6   Diseño guarda los datos; el vendedor no puede; la gorra y un alto de 50 cm no;
--   7     otro vendedor no puede registrar la confirmación;
--   8-11  el cliente ve la lista; corregir sin texto no; corrige (aviso al vendedor); confirma;
--   12    si después cambia un nombre, vuelve a pedir confirmación;
--   13    el vendedor de la orden registra que el cliente confirmó por WhatsApp;
--   14-15 un enlace falso no sirve; el cliente no lee la tabla directo.
-- Termina SIEMPRE con el error "PRUEBA TERMINADA (no se guardó nada)", que deshace todo.
-- Ninguna línea debe decir "(mal)".
-- =====================================================================
begin;

create temp table resultados (n serial, prueba text, resultado text) on commit drop;
grant all on resultados to authenticated, anon;
grant usage on sequence resultados_n_seq to authenticated, anon;

-- Orden abierta con partida en Diseño, vendedor y token de seguimiento.
select set_config('prueba.orden', o.id::text, true),
       set_config('prueba.token', o.token_seguimiento::text, true),
       set_config('prueba.vendedor_id', o.vendedor_id::text, true),
       set_config('prueba.vendedor', json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text, true)
from public.ordenes o
join public.usuarios u on u.id = o.vendedor_id and u.estado = 'activo' and u.auth_user_id is not null
left join public.estados_orden eo on eo.id = o.estado_id
where o.token_seguimiento is not null
  and coalesce(eo.nombre, '') not in ('Cancelada', 'Entregada')
  and exists (select 1 from public.orden_detalles d
              join public.produccion_taller pt on pt.orden_detalle_id = d.id
              join public.talleres t on t.id = pt.taller_id and t.nombre = 'diseno'
              where d.orden_id = o.id)
order by o.fecha_creacion desc
limit 1;

-- Un diseñador activo y otro vendedor activo (que no es el de la orden).
select set_config('prueba.disenador', json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text, true)
from public.usuarios u join public.roles r on r.id = u.rol_id
where r.nombre = 'disenador' and u.estado = 'activo' and u.auth_user_id is not null
limit 1;
select set_config('prueba.otro_vendedor', json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text, true)
from public.usuarios u join public.roles r on r.id = u.rol_id
where r.nombre = 'vendedor' and u.estado = 'activo' and u.auth_user_id is not null
  and u.id::text <> current_setting('prueba.vendedor_id', true)
limit 1;

do $p$
begin
  if current_setting('prueba.orden', true) is null or current_setting('prueba.orden', true) = '' then
    raise exception 'No hay una orden abierta con Diseño, vendedor y enlace de seguimiento para probar';
  end if;
  if coalesce(current_setting('prueba.disenador', true), '') = '' then
    raise exception 'No hay un diseñador activo para probar';
  end if;
  if coalesce(current_setting('prueba.otro_vendedor', true), '') = '' then
    raise exception 'Se necesita otro vendedor activo para probar';
  end if;
end;
$p$;

-- Lista de prueba ligada a la orden.
with l as (
  insert into public.listas_tallas (vendedor_id, cliente_nombre, titulo, productos, orden_id)
  values (current_setting('prueba.vendedor_id')::uuid, 'Prueba', '[PRUEBA] nombres',
          '[{"clave":"p1","nombre":"Playera prueba","color":"Negro","tallas":["CH","M"],"estampaNombre":true,"estampaNumero":true},
            {"clave":"p2","nombre":"Gorra prueba","color":"","tallas":["U"]}]'::jsonb,
          current_setting('prueba.orden')::uuid)
  returning id
)
select set_config('prueba.lista', id::text, true) from l;

insert into public.listas_tallas_respuestas (lista_id, nombre, tallas, estampado)
values (current_setting('prueba.lista')::uuid, 'Ana López', '{"p1":"M","p2":"U"}', '{"p1":{"nombre":"Ana","numero":"7"}}'),
       (current_setting('prueba.lista')::uuid, 'José Ruiz', '{"p1":"CH"}', '{"p1":{"nombre":"Jose","numero":"10"}}');

-- ===================================================================== 1-7 dentro del sistema
set local role authenticated;
do $t$
declare
  v_lista uuid := current_setting('prueba.lista')::uuid;
  v_orden uuid := current_setting('prueba.orden')::uuid;
  v jsonb;
begin
  perform set_config('request.jwt.claims', current_setting('prueba.disenador'), true);

  -- 1
  select l -> 'config' into v
  from jsonb_array_elements(public.estampado_orden(v_orden)) l where (l ->> 'lista_id')::uuid = v_lista;
  insert into resultados (prueba, resultado) values ('1 Diseño ve la playera por confirmar y la gorra no',
    case when v -> 'p1' ->> 'estado' = 'pendiente' and (v -> 'p1' ->> 'personas')::int = 2 and not (v ? 'p2')
         then 'ok' else '(mal) ' || coalesce(v::text, 'sin datos') end);

  -- 2
  insert into resultados (prueba, resultado) values ('2 la orden sale en «sin confirmar»',
    case when exists (select 1 from public.ordenes_estampado_sin_confirmar() x where x = v_orden) then 'ok' else '(mal)' end);

  -- 3
  v := public.guardar_estampado_prenda(v_lista, 'p1',
         '{"tecnica":"bordado","fuente":"Arial Black","alto_cm":"2,5","posicion":"Pecho derecho","color":"Blanco"}');
  insert into resultados (prueba, resultado) values ('3 Diseño guarda técnica, fuente y alto (2,5 → 2.5)',
    case when v ->> 'tecnica' = 'bordado' and (v ->> 'alto_cm')::numeric = 2.5 and v ->> 'estado' = 'pendiente'
         then 'ok' else '(mal) ' || v::text end);

  -- 5
  begin
    perform public.guardar_estampado_prenda(v_lista, 'p2', '{"fuente":"Arial"}');
    insert into resultados (prueba, resultado) values ('5 datos para la gorra (sin estampado)', '(mal) se permitió');
  exception when others then
    insert into resultados (prueba, resultado) values ('5 datos para la gorra (sin estampado)', 'ok (rechazado: ' || sqlerrm || ')');
  end;

  -- 6
  begin
    perform public.guardar_estampado_prenda(v_lista, 'p1', '{"alto_cm":"50"}');
    insert into resultados (prueba, resultado) values ('6 alto de 50 cm', '(mal) se permitió');
  exception when others then
    insert into resultados (prueba, resultado) values ('6 alto de 50 cm', 'ok (rechazado)');
  end;

  -- 4
  perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
  begin
    perform public.guardar_estampado_prenda(v_lista, 'p1', '{"fuente":"Comic Sans"}');
    insert into resultados (prueba, resultado) values ('4 el vendedor cambia los datos del estampado', '(mal) se permitió');
  exception when insufficient_privilege then
    insert into resultados (prueba, resultado) values ('4 el vendedor cambia los datos del estampado', 'ok (rechazado)');
  end;

  -- 7
  perform set_config('request.jwt.claims', current_setting('prueba.otro_vendedor'), true);
  begin
    perform public.confirmar_estampado_interno(v_lista, 'p1', 'intento');
    insert into resultados (prueba, resultado) values ('7 otro vendedor registra la confirmación', '(mal) se permitió');
  exception when insufficient_privilege then
    insert into resultados (prueba, resultado) values ('7 otro vendedor registra la confirmación', 'ok (rechazado)');
  end;
end;
$t$;
reset role;
select set_config('request.jwt.claims', '{}', true);

-- ===================================================================== 8-11 el cliente (sin sesión)
set local role anon;
do $t$
declare
  v_token uuid := current_setting('prueba.token')::uuid;
  v_lista uuid := current_setting('prueba.lista')::uuid;
  v jsonb;
  p jsonb;
begin
  -- 8
  v := public.estampado_publico(v_token);
  select x into p from jsonb_array_elements(v -> 'prendas') x where (x ->> 'lista_id')::uuid = v_lista;
  insert into resultados (prueba, resultado) values ('8 el cliente ve la playera con 2 personas',
    case when p is not null and jsonb_array_length(p -> 'personas') = 2
              and not exists (select 1 from jsonb_array_elements(v -> 'prendas') x
                              where (x ->> 'lista_id')::uuid = v_lista and x ->> 'clave' = 'p2')
         then 'ok' else '(mal) ' || coalesce(p::text, 'no aparece') end);

  -- 9
  begin
    perform public.confirmar_estampado_publico(v_token, v_lista, 'p1', false, 'Laura', '');
    insert into resultados (prueba, resultado) values ('9 corregir sin decir qué', '(mal) se permitió');
  exception when others then
    insert into resultados (prueba, resultado) values ('9 corregir sin decir qué', 'ok (rechazado)');
  end;

  -- 10
  v := public.confirmar_estampado_publico(v_token, v_lista, 'p1', false, 'Laura', 'Jose lleva acento: José');
  insert into resultados (prueba, resultado) values ('10 el cliente pide corregir',
    case when v ->> 'estado' = 'observado' and v ->> 'observacion' like 'Laura: Jose lleva acento%' then 'ok' else '(mal) ' || v::text end);

  -- 11
  v := public.confirmar_estampado_publico(v_token, v_lista, 'p1', true, 'Laura');
  insert into resultados (prueba, resultado) values ('11 el cliente confirma',
    case when v ->> 'estado' = 'confirmado' and v ->> 'observacion' is null and v ->> 'confirmado_por' = 'Cliente: Laura'
         then 'ok' else '(mal) ' || v::text end);

  -- 14
  begin
    perform public.confirmar_estampado_publico(gen_random_uuid(), v_lista, 'p1', true, 'Laura');
    insert into resultados (prueba, resultado) values ('14 enlace falso', '(mal) se permitió');
  exception when others then
    insert into resultados (prueba, resultado) values ('14 enlace falso', 'ok (rechazado)');
  end;

  -- 15
  begin
    perform 1 from public.estampado_prendas limit 1;
    insert into resultados (prueba, resultado) values ('15 el cliente lee la tabla directo', '(mal) se permitió');
  exception when insufficient_privilege then
    insert into resultados (prueba, resultado) values ('15 el cliente lee la tabla directo', 'ok (sin permiso)');
  end;
end;
$t$;
reset role;

-- Avisos de la corrección y la confirmación al vendedor.
insert into resultados (prueba, resultado)
select '10b avisos al vendedor (corregir y confirmado)',
       case when count(*) filter (where n.titulo like 'Corregir nombres:%') >= 1
             and count(*) filter (where n.titulo like 'Nombres confirmados:%') >= 1
            then 'ok' else format('(mal) %s avisos', count(*)) end
from public.notificaciones n
where n.destinatario_id = current_setting('prueba.vendedor_id')::uuid
  and n.created_at >= now() - interval '1 minute';

-- ===================================================================== 12 la lista cambia
update public.listas_tallas_respuestas
   set estampado = '{"p1":{"nombre":"José","numero":"10"}}'
 where lista_id = current_setting('prueba.lista')::uuid and nombre = 'José Ruiz';

set local role authenticated;
do $t$
declare
  v_lista uuid := current_setting('prueba.lista')::uuid;
  v_orden uuid := current_setting('prueba.orden')::uuid;
  v jsonb;
begin
  perform set_config('request.jwt.claims', current_setting('prueba.disenador'), true);
  select l -> 'config' -> 'p1' into v
  from jsonb_array_elements(public.estampado_orden(v_orden)) l where (l ->> 'lista_id')::uuid = v_lista;
  insert into resultados (prueba, resultado) values ('12 cambió un nombre después de confirmar',
    case when v ->> 'estado' = 'cambio'
              and exists (select 1 from public.ordenes_estampado_sin_confirmar() x where x = v_orden)
         then 'ok' else '(mal) ' || coalesce(v::text, 'sin datos') end);

  -- 13
  perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
  v := public.confirmar_estampado_interno(v_lista, 'p1', 'por WhatsApp');
  insert into resultados (prueba, resultado) values ('13 el vendedor registra que el cliente confirmó',
    case when v ->> 'estado' = 'confirmado' and v ->> 'confirmado_por' like 'Registrado por %por WhatsApp'
         then 'ok' else '(mal) ' || v::text end);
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
