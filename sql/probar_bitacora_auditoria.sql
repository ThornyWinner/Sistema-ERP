-- =====================================================================
-- probar_bitacora_auditoria.sql — Prueba de sql/bitacora_auditoria.sql (NO deja datos)
-- =====================================================================
-- Ejecútalo en el SQL Editor DESPUÉS de aplicar el script.
-- Recorre: un cambio desde la app queda con quién, vía y antes/después; un cambio sin
-- efecto no se registra; altas y bajas guardan la fila; el PIN se oculta; nadie edita,
-- borra ni vacía la bitácora; el inicio de sesión de un administrador se registra y
-- avisa a los primarios la primera vez desde ese equipo (la segunda no); el cambio de
-- rol avisa; solo el primario consulta; nadie se quita su propia verificación.
-- Termina SIEMPRE con el error "PRUEBA TERMINADA (no se guardó nada)".
-- Ninguna línea debe decir "(mal)".
-- =====================================================================
begin;

create temp table resultados (n serial, prueba text, resultado text) on commit drop;
grant all on resultados to authenticated, anon;
grant usage on sequence resultados_n_seq to authenticated, anon;

-- Un vendedor con una orden suya, un primario y el admin secundario.
select set_config('prueba.orden', o.id::text, true),
       set_config('prueba.vendedor', json_build_object('sub', u.auth_user_id, 'role', 'authenticated',
                                                       'session_id', gen_random_uuid(), 'aal', 'aal1')::text, true),
       set_config('prueba.vendedor_nombre', u.nombre, true)
from public.ordenes o
join public.usuarios u on u.id = o.vendedor_id
join public.roles r on r.id = u.rol_id
where r.nombre = 'vendedor' and u.estado = 'activo' and u.auth_user_id is not null
order by o.created_at desc
limit 1;

select set_config('prueba.primario', json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text, true),
       set_config('prueba.primario_auth', u.auth_user_id::text, true),
       set_config('prueba.primario_id', u.id::text, true)
from public.usuarios u join public.roles r on r.id = u.rol_id
where r.nombre = 'admin_primario' and u.estado = 'activo' and u.auth_user_id is not null
order by u.nombre limit 1;

select set_config('prueba.secundario_auth', u.auth_user_id::text, true),
       set_config('prueba.secundario_id', u.id::text, true)
from public.usuarios u join public.roles r on r.id = u.rol_id
where r.nombre = 'admin_secundario' and u.estado = 'activo' and u.auth_user_id is not null
order by u.nombre limit 1;

select set_config('prueba.inicio', coalesce((select max(id) from private.bitacora), 0)::text, true);

-- ------------------------------------------------------------------ cambio desde la app
set local role authenticated;
select set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
select set_config('request.headers', '{"x-forwarded-for": "201.10.20.30, 10.0.0.1", "user-agent": "Prueba/1.0"}', true);
update public.ordenes set notas = coalesce(notas, '') || ' [prueba bitácora]' where id = current_setting('prueba.orden')::uuid;
update public.ordenes set notas = notas where id = current_setting('prueba.orden')::uuid;  -- sin efecto
reset role;
select set_config('request.jwt.claims', '', true);
select set_config('request.headers', '', true);

do $t$
declare
  b record;
  n int;
begin
  select * into b from private.bitacora
  where id > current_setting('prueba.inicio')::bigint and tabla = 'ordenes'
    and registro_id = current_setting('prueba.orden') order by id limit 1;
  insert into resultados (prueba, resultado) values ('01 cambio registrado con quién',
    coalesce(b.usuario_nombre, 'nadie') || case when b.usuario_nombre = current_setting('prueba.vendedor_nombre') then ' (bien)' else ' (mal)' end);
  insert into resultados (prueba, resultado) values ('02 vía, IP y equipo',
    concat_ws(' / ', b.origen, b.ip, b.equipo, b.aal)
    || case when b.origen = 'app' and b.ip = '201.10.20.30' and b.equipo = 'Prueba/1.0' and b.aal = 'aal1' and b.sesion_id is not null
            then ' (bien)' else ' (mal)' end);
  insert into resultados (prueba, resultado) values ('03 solo el campo que cambió, con antes y después',
    coalesce((select string_agg(k, ',') from jsonb_object_keys(b.datos) k), 'nada')
    || case when b.datos ? 'notas' and b.datos -> 'notas' ? 'antes' and b.datos -> 'notas' ? 'despues'
             and (select count(*) from jsonb_object_keys(b.datos)) = 1 then ' (bien)' else ' (mal)' end);
  select count(*) into n from private.bitacora
  where id > current_setting('prueba.inicio')::bigint and tabla = 'ordenes' and registro_id = current_setting('prueba.orden');
  insert into resultados (prueba, resultado) values ('04 el cambio sin efecto no se registra',
    n || ' renglón(es)' || case when n = 1 then ' (bien)' else ' (mal)' end);
end
$t$;

-- ------------------------------------------------------------------ PIN oculto, alta y baja
do $t$
declare
  b record;
  v_id uuid;
begin
  -- Un material de prueba: alta y baja.
  insert into public.materiales (nombre, tipo, unidad, stock_actual, precio_unitario)
  select 'Material de prueba bitácora', m.tipo, m.unidad, 0, 0 from public.materiales m limit 1
  returning id into v_id;
  delete from public.materiales where id = v_id;
  insert into resultados (prueba, resultado) values ('05 alta y baja guardan la fila',
    (select count(*) || ' renglones' from private.bitacora where tabla = 'materiales' and registro_id = v_id::text
       and datos ->> 'nombre' = 'Material de prueba bitácora')
    || case when (select count(*) from private.bitacora where tabla = 'materiales' and registro_id = v_id::text) = 2
            then ' (bien)' else ' (mal)' end);

  update public.empleado_pin set pin_hash = pin_hash || 'x' where empleado_id = (select empleado_id from public.empleado_pin limit 1);
  select * into b from private.bitacora where tabla = 'empleado_pin' and id > current_setting('prueba.inicio')::bigint order by id desc limit 1;
  insert into resultados (prueba, resultado) values ('06 el PIN queda oculto',
    coalesce(b.datos -> 'pin_hash' ->> 'despues', 'sin registro')
    || case when b.datos -> 'pin_hash' ->> 'despues' like '[oculto %' then ' (bien)' else ' (mal)' end);
exception when others then
  insert into resultados (prueba, resultado) values ('05/06 error', sqlerrm || ' (mal)');
end
$t$;

-- ------------------------------------------------------------------ inalterable
do $t$
begin
  begin
    update private.bitacora set usuario_nombre = 'otro' where id = (select max(id) from private.bitacora);
    insert into resultados (prueba, resultado) values ('07 nadie la edita', 'se editó (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('07 nadie la edita', sqlerrm || ' (bien)');
  end;
  begin
    delete from private.bitacora where id = (select max(id) from private.bitacora);
    insert into resultados (prueba, resultado) values ('08 nadie la borra', 'se borró (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('08 nadie la borra', sqlerrm || ' (bien)');
  end;
  begin
    truncate private.bitacora;
    insert into resultados (prueba, resultado) values ('09 nadie la vacía', 'se vació (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('09 nadie la vacía', sqlerrm || ' (bien)');
  end;
end
$t$;

set local role authenticated;
select set_config('request.jwt.claims', current_setting('prueba.primario'), true);
do $t$
begin
  begin
    perform 1 from private.bitacora limit 1;
    insert into resultados (prueba, resultado) values ('10 la app no la lee directo', 'la leyó (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('10 la app no la lee directo', 'rechazado (bien)');
  end;
end
$t$;
reset role;
select set_config('request.jwt.claims', '', true);

-- ------------------------------------------------------------------ sesiones
-- (desde el SQL Editor la vía sale "base_directa"; cuando inicia sesión alguien de verdad,
-- Supabase Auth la crea y sale "auth")
do $t$
declare
  v_avisos_antes int;
  v_avisos int;
  b record;
  v_equipo text := 'Navegador de prueba ' || gen_random_uuid();
begin
  select count(*) into v_avisos_antes from public.notificaciones where titulo like '%equipo nuevo%';
  insert into auth.sessions (id, user_id, created_at, updated_at, aal, user_agent, ip)
  values (gen_random_uuid(), current_setting('prueba.secundario_auth')::uuid, now(), now(), 'aal1', v_equipo, '189.1.2.3');
  select * into b from private.bitacora where accion = 'inicio_sesion' and equipo = v_equipo order by id desc limit 1;
  insert into resultados (prueba, resultado) values ('11 inicio de sesión registrado por el servidor',
    concat_ws(' / ', b.usuario_nombre, b.origen, b.ip) || case when b.origen in ('auth', 'base_directa') and b.ip = '189.1.2.3' then ' (bien)' else ' (mal)' end);
  select count(*) - v_avisos_antes into v_avisos from public.notificaciones where titulo like '%equipo nuevo%';
  insert into resultados (prueba, resultado) values ('12 equipo nuevo: aviso a cada primario',
    v_avisos || ' aviso(s)' || case when v_avisos = (select count(*) from public.usuarios u join public.roles r on r.id = u.rol_id
                                                     where r.nombre = 'admin_primario' and u.estado = 'activo') and v_avisos > 0
                                    then ' (bien)' else ' (mal)' end);

  insert into auth.sessions (id, user_id, created_at, updated_at, aal, user_agent, ip)
  values (gen_random_uuid(), current_setting('prueba.secundario_auth')::uuid, now(), now(), 'aal1', v_equipo, '189.1.2.3');
  select count(*) - v_avisos_antes - v_avisos into v_avisos from public.notificaciones where titulo like '%equipo nuevo%';
  insert into resultados (prueba, resultado) values ('13 mismo equipo otra vez: sin aviso',
    v_avisos || ' aviso(s)' || case when v_avisos = 0 then ' (bien)' else ' (mal)' end);
exception when others then
  insert into resultados (prueba, resultado) values ('11-13 error', sqlerrm || ' (mal)');
end
$t$;

-- ------------------------------------------------------------------ cambio de rol
do $t$
declare
  v_antes int;
  v_despues int;
begin
  select count(*) into v_antes from public.notificaciones where titulo like 'Cambió el rol de%';
  update public.usuarios set rol_id = (select id from public.roles where nombre = 'admin_primario')
  where id = current_setting('prueba.secundario_id')::uuid;
  select count(*) into v_despues from public.notificaciones where titulo like 'Cambió el rol de%';
  insert into resultados (prueba, resultado) values ('14 el cambio de rol avisa a los primarios',
    (v_despues - v_antes) || ' aviso(s)' || case when v_despues > v_antes then ' (bien)' else ' (mal)' end);
end
$t$;

-- ------------------------------------------------------------------ consultas
set local role authenticated;
select set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
do $t$
begin
  begin
    perform * from public.consultar_bitacora();
    insert into resultados (prueba, resultado) values ('15 el vendedor no consulta', 'consultó (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('15 el vendedor no consulta', sqlerrm || ' (bien)');
  end;
end
$t$;
select set_config('request.jwt.claims', current_setting('prueba.primario'), true);
do $t$
declare
  n int;
  v_dos boolean;
begin
  select count(*) into n from public.consultar_bitacora(p_tabla => 'ordenes', p_registro => current_setting('prueba.orden'));
  insert into resultados (prueba, resultado) values ('16 el primario consulta', n || ' renglón(es)' || case when n >= 1 then ' (bien)' else ' (mal)' end);
  select count(*) into n from public.estado_seguridad_usuarios();
  insert into resultados (prueba, resultado) values ('17 estado de seguridad de las cuentas', n || ' usuarios' || case when n > 0 then ' (bien)' else ' (mal)' end);
  insert into resultados (prueba, resultado) values ('18 el primario requiere verificación',
    case when public.requiere_mfa() then 'sí (bien)' else 'no (mal)' end);
  begin
    perform public.restablecer_mfa(current_setting('prueba.primario_id')::uuid, 'prueba de bitácora');
    insert into resultados (prueba, resultado) values ('19 nadie se quita su propia verificación', 'se la quitó (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('19 nadie se quita su propia verificación', sqlerrm || ' (bien)');
  end;
end
$t$;
select set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
do $t$
begin
  insert into resultados (prueba, resultado) values ('20 el vendedor no requiere verificación',
    case when public.requiere_mfa() then 'sí (mal)' else 'no (bien)' end);
end
$t$;
reset role;
select set_config('request.jwt.claims', '', true);

-- ------------------------------------------------------------------ resultado
do $t$
declare
  v text;
begin
  select string_agg(lpad(n::text, 2, '0') || '. ' || prueba || ': ' || resultado, E'\n' order by n) into v from resultados;
  raise exception E'PRUEBA TERMINADA (no se guardó nada)\n%', v;
end
$t$;
