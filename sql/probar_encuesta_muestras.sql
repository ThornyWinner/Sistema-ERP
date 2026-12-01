-- =====================================================================
-- probar_encuesta_muestras.sql — Prueba de sql/encuesta_muestras.sql (NO deja datos)
-- =====================================================================
-- Ejecútalo en el SQL Editor DESPUÉS de aplicar encuesta_muestras.sql (elige "Run
-- without RLS": la tabla `resultados` es temporal). Recorre:
--   · Encuesta: no aparece antes de entregar; el cliente (sin sesión) califica una vez
--     con 2 de 5; el vendedor no puede contestarla por él; avisos al vendedor y al
--     administrador; la calificación baja sale en Mis pendientes.
--   · Muestras: el vendedor presta una (se liga al cliente del catálogo), aparece como
--     vencida en Mis pendientes, no puede registrarla a nombre de otro, regresa
--     incompleta y deja de aparecer; un rol de taller no puede prestar.
-- Si no hay órdenes entregadas, la prueba marca una como entregada (se deshace al final).
-- Termina SIEMPRE con el error "PRUEBA TERMINADA (no se guardó nada)", que deshace todo.
-- Ninguna línea debe decir "(mal)".
-- =====================================================================
begin;

create temp table resultados (n serial, prueba text, resultado text) on commit drop;
grant all on resultados to authenticated, anon;
grant usage on sequence resultados_n_seq to authenticated, anon;

-- Orden de un vendedor activo, sin encuesta (de preferencia ya entregada).
select set_config('prueba.orden', o.id::text, true),
       set_config('prueba.token', o.token_seguimiento::text, true),
       set_config('prueba.folio', o.folio, true),
       set_config('prueba.vendedor_id', u.id::text, true),
       set_config('prueba.vendedor', json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text, true)
from public.ordenes o
join public.estados_orden eo on eo.id = o.estado_id
join public.usuarios u on u.id = o.vendedor_id
join public.roles r on r.id = u.rol_id
where r.nombre = 'vendedor' and u.estado = 'activo' and u.auth_user_id is not null
  and eo.nombre <> 'Cancelada'
  and not exists (select 1 from public.encuestas_entrega e where e.orden_id = o.id)
order by (eo.nombre = 'Entregada') desc, o.created_at desc
limit 1;

-- Otra orden sin entregar (la encuesta no debe aparecer).
select set_config('prueba.token_abierta', o.token_seguimiento::text, true)
from public.ordenes o
join public.estados_orden eo on eo.id = o.estado_id
where eo.nombre not in ('Entregada', 'Cancelada') and o.id <> current_setting('prueba.orden')::uuid
order by o.created_at desc limit 1;

-- La orden elegida queda entregada (si no lo estaba).
update public.ordenes
   set estado_id = (select id from public.estados_orden where nombre = 'Entregada')
 where id = current_setting('prueba.orden')::uuid;

select set_config('prueba.cliente', c.razon_social, true)
from public.clientes c where btrim(coalesce(c.razon_social, '')) <> '' order by c.created_at limit 1;

select set_config('prueba.otro_id', u.id::text, true)
from public.usuarios u join public.roles r on r.id = u.rol_id
where r.nombre = 'vendedor' and u.estado = 'activo' and u.id <> current_setting('prueba.vendedor_id')::uuid
order by u.nombre limit 1;

select set_config('prueba.otro', json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text, true)
from public.usuarios u where u.id::text = current_setting('prueba.otro_id', true) and u.auth_user_id is not null;

select set_config('prueba.taller', json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text, true)
from public.usuarios u join public.roles r on r.id = u.rol_id
where r.nombre not in ('admin_primario', 'admin_secundario', 'vendedor') and u.estado = 'activo' and u.auth_user_id is not null
order by u.nombre limit 1;

-- ------------------------------------------------------------------ 1. el cliente, sin sesión
set local role anon;
select set_config('request.jwt.claims', '{"role": "anon"}', true);

do $t$
declare
  v_tok uuid := current_setting('prueba.token')::uuid;
  v_abierta text := current_setting('prueba.token_abierta', true);
  v jsonb;
begin
  if coalesce(v_abierta, '') <> '' then
    v := public.seguimiento_orden(v_abierta::uuid);
    insert into resultados (prueba, resultado) values ('01 sin entregar no hay encuesta',
      case when coalesce(v -> 'encuesta', 'null'::jsonb) = 'null'::jsonb then 'bien' else (v -> 'encuesta')::text || ' (mal)' end);
    begin
      perform public.responder_encuesta_entrega(v_abierta::uuid, 5, null, null);
      insert into resultados (prueba, resultado) values ('02 calificar sin entregar', 'NO BLOQUEÓ (mal)');
    exception when others then
      insert into resultados (prueba, resultado) values ('02 calificar sin entregar', 'bloqueado (bien)');
    end;
  else
    insert into resultados (prueba, resultado) values ('01-02 sin entregar', 'no hay otra orden abierta (omitida)');
  end if;

  v := public.seguimiento_orden(v_tok);
  insert into resultados (prueba, resultado) values ('03 entregada pide la encuesta',
    coalesce(v -> 'encuesta' ->> 'respondida', 'null') || case when v -> 'encuesta' ->> 'respondida' = 'false' then ' (bien)' else ' (mal)' end);

  begin
    perform public.responder_encuesta_entrega(v_tok, 6, null, null);
    insert into resultados (prueba, resultado) values ('04 calificación fuera de 1-5', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('04 calificación fuera de 1-5', 'bloqueado (bien)');
  end;

  v := public.responder_encuesta_entrega(v_tok, 2, 'Prueba: el bordado salió chueco', 'Lic. Prueba');
  insert into resultados (prueba, resultado) values ('05 cliente califica con 2',
    v::text || case when (v ->> 'calificacion')::int = 2 then ' (bien)' else ' (mal)' end);

  begin
    perform public.responder_encuesta_entrega(v_tok, 5, 'Otra vez', null);
    insert into resultados (prueba, resultado) values ('06 calificar dos veces', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('06 calificar dos veces', 'bloqueado (bien)');
  end;

  v := public.seguimiento_orden(v_tok);
  insert into resultados (prueba, resultado) values ('07 el enlace muestra la calificación',
    coalesce(v -> 'encuesta' ->> 'calificacion', 'null') || case when v -> 'encuesta' ->> 'calificacion' = '2' then ' (bien)' else ' (mal)' end);
end
$t$;

-- ------------------------------------------------------------------ 2. el vendedor
reset role;
set local role authenticated;

do $t$
declare
  v_ord uuid := current_setting('prueba.orden')::uuid;
  v_hoy date := (now() at time zone 'America/Monterrey')::date;
  v jsonb;
  v_id uuid;
  cnt int;
  st text;
begin
  perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);

  begin
    perform public.responder_encuesta_entrega(current_setting('prueba.token')::uuid, 5, null, null);
    insert into resultados (prueba, resultado) values ('08 el vendedor no la contesta', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('08 el vendedor no la contesta', 'bloqueado (bien)');
  end;

  select count(*) into cnt from public.encuestas_entrega where orden_id = v_ord;
  insert into resultados (prueba, resultado) values ('09 el vendedor ve su calificación',
    cnt || case when cnt = 1 then ' (bien)' else ' (mal)' end);

  v := public.mis_pendientes();
  insert into resultados (prueba, resultado) values ('10 pendientes: calificación baja',
    case when v @> jsonb_build_array(jsonb_build_object('tipo', 'encuesta_baja', 'prioridad', 1, 'enlace', '/ordenes/' || v_ord))
         then 'aparece como urgente (bien)' else 'no aparece (mal)' end);

  -- Muestras
  insert into public.muestras_prestadas (cliente_nombre, descripcion, piezas, recibio, prestada_el, regresa_el)
  values (current_setting('prueba.cliente'), 'Muestrario de tallas (prueba)', 2, 'Recursos Humanos', v_hoy - 10, v_hoy - 1)
  returning id into v_id;
  perform set_config('prueba.muestra', v_id::text, true);
  select case when cliente_id is not null and vendedor_id = current_setting('prueba.vendedor_id')::uuid then 'ligada al cliente y al vendedor (bien)'
              else 'cliente_id=' || coalesce(cliente_id::text, 'null') || ' (mal)' end
    into st from public.muestras_prestadas where id = v_id;
  insert into resultados (prueba, resultado) values ('11 prestar muestra', st);

  v := public.mis_pendientes();
  insert into resultados (prueba, resultado) values ('12 pendientes: muestra vencida',
    case when v @> jsonb_build_array(jsonb_build_object('tipo', 'muestra_vencida', 'prioridad', 1)) then 'aparece como urgente (bien)' else 'no aparece (mal)' end);

  if current_setting('prueba.otro_id', true) is not null and current_setting('prueba.otro_id', true) <> '' then
    begin
      insert into public.muestras_prestadas (cliente_nombre, descripcion, regresa_el, vendedor_id)
      values ('Prueba', 'A nombre de otro', v_hoy + 5, current_setting('prueba.otro_id')::uuid);
      insert into resultados (prueba, resultado) values ('13 prestar a nombre de otro vendedor', 'NO BLOQUEÓ (mal)');
    exception when others then
      insert into resultados (prueba, resultado) values ('13 prestar a nombre de otro vendedor', 'bloqueado (bien)');
    end;
  else
    insert into resultados (prueba, resultado) values ('13 prestar a nombre de otro vendedor', 'no hay otro vendedor (omitida)');
  end if;

  begin
    update public.muestras_prestadas set devuelta_el = v_hoy, devueltas = 3 where id = v_id;
    insert into resultados (prueba, resultado) values ('14 devolver más piezas de las prestadas', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('14 devolver más piezas de las prestadas', 'bloqueado (bien)');
  end;

  update public.muestras_prestadas set devuelta_el = v_hoy, devueltas = 1 where id = v_id;
  v := public.mis_pendientes();
  insert into resultados (prueba, resultado) values ('15 regresa incompleta (1 de 2)',
    case when not (v @> jsonb_build_array(jsonb_build_object('tipo', 'muestra_vencida', 'enlace', '/muestras?q=' || current_setting('prueba.cliente'))))
         then 'ya no está en pendientes (bien)' else 'sigue en pendientes (mal)' end);

  -- Otro vendedor no la ve.
  if current_setting('prueba.otro', true) is not null and current_setting('prueba.otro', true) <> '' then
    perform set_config('request.jwt.claims', current_setting('prueba.otro'), true);
    select count(*) into cnt from public.muestras_prestadas where id = v_id;
    insert into resultados (prueba, resultado) values ('16 otro vendedor no la ve', cnt || case when cnt = 0 then ' (bien)' else ' (mal)' end);
  else
    insert into resultados (prueba, resultado) values ('16 otro vendedor no la ve', 'no hay otro vendedor con acceso (omitida)');
  end if;

  if current_setting('prueba.taller', true) is not null and current_setting('prueba.taller', true) <> '' then
    perform set_config('request.jwt.claims', current_setting('prueba.taller'), true);
    begin
      insert into public.muestras_prestadas (cliente_nombre, descripcion, regresa_el) values ('Prueba', 'Taller', v_hoy + 3);
      insert into resultados (prueba, resultado) values ('17 rol de taller no presta', 'NO BLOQUEÓ (mal)');
    exception when others then
      insert into resultados (prueba, resultado) values ('17 rol de taller no presta', 'bloqueado (bien)');
    end;
  else
    insert into resultados (prueba, resultado) values ('17 rol de taller no presta', 'sin usuario de taller (omitida)');
  end if;
end
$t$;

-- ------------------------------------------------------------------ 3. avisos y cierre
reset role;

do $t$
declare
  v_enlace text := '/ordenes/' || current_setting('prueba.orden');
  cnt int;
begin
  select count(*) into cnt from public.notificaciones
  where enlace = v_enlace and destinatario_id = current_setting('prueba.vendedor_id')::uuid and titulo like '%con 2 de 5%';
  insert into resultados (prueba, resultado) values ('18 aviso al vendedor', cnt || ' aviso(s)' || case when cnt = 1 then ' (bien)' else ' (mal)' end);

  select count(*) into cnt from public.notificaciones n
  join public.usuarios u on u.id = n.destinatario_id
  join public.roles r on r.id = u.rol_id
  where n.enlace = v_enlace and r.nombre = 'admin_primario' and n.titulo like '%con 2 de 5%';
  insert into resultados (prueba, resultado) values ('19 calificación baja avisa al admin primario',
    cnt || ' aviso(s)' || case when cnt >= 1 then ' (bien)' else ' (mal)' end);

  raise exception E'PRUEBA TERMINADA (no se guardó nada). Orden usada: %. Resultados:\n%',
    current_setting('prueba.folio'),
    (select string_agg(prueba || ' → ' || resultado, E'\n' order by n) from resultados);
end
$t$;
