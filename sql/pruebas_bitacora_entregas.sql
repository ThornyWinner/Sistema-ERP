-- =============================================================================
-- pruebas_bitacora_entregas.sql — Pruebas de sql/bitacora_entregas.sql
-- =============================================================================
-- Revisa: tablas de solo lectura por la API, permisos, el flujo completo de un pedido
-- (taller → vendedor → otro vendedor → cliente en dos entregas), los PIN (incorrecto,
-- correcto, contador de intentos), las alertas de la bitácora (entregó otra persona,
-- llegaron menos piezas), los límites de piezas, las firmas inválidas, que la orden pase
-- a Entregada al completar y que solo el administrador principal asigna PIN.
--
-- Usa una orden real «Lista para Entrega» y personas reales (con PIN temporal).
-- NO deja cambios: el escenario se deshace al final.
-- Correr en Supabase → SQL Editor DESPUÉS de bitacora_entregas.sql. Resultado: tabla final.
-- =============================================================================

create temp table if not exists resultado_pruebas (
  n serial, prueba text, resultado text, detalle text);
truncate resultado_pruebas restart identity;

create or replace function pg_temp.registrar(p_prueba text, p_ok boolean, p_detalle text default null)
returns void language sql as $$
  insert into resultado_pruebas (prueba, resultado, detalle)
  values (p_prueba, case when p_ok then '✅ OK' else '❌ FALLA' end, p_detalle);
$$;

-- Sesión como un usuario concreto (por id de usuarios).
create or replace function pg_temp.como_usuario(p_usuario uuid)
returns void language plpgsql as $$
declare v_auth uuid;
begin
  select auth_user_id into v_auth from public.usuarios where id = p_usuario;
  perform set_config('request.jwt.claims',
                     coalesce(json_build_object('sub', v_auth, 'role', 'authenticated')::text, ''), false);
end;
$$;

create or replace function pg_temp.como_nadie()
returns void language sql as $$ select set_config('request.jwt.claims', '', false); $$;

do $$
declare
  c_firma constant text := 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  v_res jsonb := '[]'::jsonb;   -- resultados del escenario (sobreviven al rollback)
  r jsonb;
  v_n integer;
  v_ok boolean;
  v_det text;
  v_orden uuid;
  v_folio text;
  v_sede uuid;
  v_sede2 uuid;
  -- Personas: T = taller, V y K = vendedores, X = otro vendedor ajeno.
  v_t uuid; v_t_usr uuid;
  v_v uuid; v_v_usr uuid;
  v_k uuid; v_k_usr uuid;
  v_x_usr uuid;
  v_partidas jsonb;
  v_menos jsonb;
  v_mitad jsonb;
  v_resto jsonb;
  v_resp jsonb;
  v_bit jsonb;
  v_estado text;
  v_total integer;
begin
  -- B1. Estructura -----------------------------------------------------------------------
  select count(*) into v_n from information_schema.tables
   where table_schema = 'public' and table_name in ('orden_movimientos', 'orden_movimiento_partidas');
  perform pg_temp.registrar('B1. Existen las tablas de la bitácora', v_n = 2, format('%s de 2', v_n));

  select count(*) into v_n from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname in ('empleados_para_firma', 'sedes_entrega', 'registrar_movimiento_orden',
         'bitacora_orden', 'buscar_pedido_entrega', 'pedidos_en_resguardo');
  select count(*) into v_total from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname in ('cambiar_mi_pin', 'tengo_pin');
  perform pg_temp.registrar('B2. Existen las 6 funciones y ya no está «Mi PIN»', v_n = 6 and v_total = 0,
    format('%s de 6; %s función(es) de Mi PIN', v_n, v_total));

  v_ok := not has_table_privilege('authenticated', 'public.orden_movimientos', 'INSERT')
      and not has_table_privilege('authenticated', 'public.orden_movimientos', 'UPDATE')
      and not has_table_privilege('authenticated', 'public.orden_movimientos', 'DELETE')
      and not has_table_privilege('authenticated', 'public.orden_movimiento_partidas', 'INSERT');
  perform pg_temp.registrar('B3. Nadie escribe directo en la bitácora (ni edita ni borra)', v_ok);

  v_ok := not has_function_privilege('authenticated', 'public.marcar_orden_entregada(uuid, text)', 'EXECUTE');
  perform pg_temp.registrar('B4. Ya no se puede marcar Entregada sin la bitácora', v_ok);

  -- Datos del escenario ------------------------------------------------------------------
  select o.id, o.folio into v_orden, v_folio
    from public.ordenes o join public.estados_orden eo on eo.id = o.estado_id
   where eo.nombre = 'Lista para Entrega'
     and exists (select 1 from public.orden_detalles d where d.orden_id = o.id and private.piezas_partida(d.id) >= 2)
     and not exists (select 1 from public.orden_movimientos m where m.orden_id = o.id)
     and not exists (select 1 from public.produccion_taller pt join public.orden_detalles d on d.id = pt.orden_detalle_id
                      where d.orden_id = o.id and coalesce(pt.estado, 'pending') <> 'completed')
   order by o.created_at limit 1;

  select e.id, e.usuario_id into v_t, v_t_usr
    from public.empleados e join public.usuarios u on u.id = e.usuario_id join public.roles ro on ro.id = u.rol_id
   where e.activo and u.auth_user_id is not null and ro.nombre in ('costurera', 'bordador', 'cortador', 'sublimador')
   order by e.nombre limit 1;
  select e.id, e.usuario_id into v_v, v_v_usr
    from public.empleados e join public.usuarios u on u.id = e.usuario_id join public.roles ro on ro.id = u.rol_id
   where e.activo and u.auth_user_id is not null and ro.nombre = 'vendedor'
   order by (u.id = (select vendedor_id from public.ordenes where id = v_orden)) desc, e.nombre limit 1;
  select e.id, e.usuario_id into v_k, v_k_usr
    from public.empleados e join public.usuarios u on u.id = e.usuario_id join public.roles ro on ro.id = u.rol_id
   where e.activo and u.auth_user_id is not null and ro.nombre = 'vendedor' and e.id <> v_v
   order by e.nombre limit 1;
  select u.id into v_x_usr
    from public.usuarios u join public.roles ro on ro.id = u.rol_id
   where u.estado = 'activo' and u.auth_user_id is not null and ro.nombre = 'vendedor'
     and u.id not in (v_v_usr, coalesce(v_k_usr, v_v_usr), (select vendedor_id from public.ordenes where id = v_orden))
   limit 1;
  select id into v_sede from public.sedes where activo order by nombre limit 1;
  select id into v_sede2 from public.sedes where activo and id <> v_sede order by nombre limit 1;

  if v_orden is null or v_t is null or v_v is null or v_k is null or v_sede is null then
    perform pg_temp.registrar('B5+. Escenario', false,
      format('Faltan datos: orden lista=%s, taller=%s, vendedor=%s, otro vendedor=%s, sede=%s',
             v_orden is not null, v_t is not null, v_v is not null, v_k is not null, v_sede is not null));
    return;
  end if;

  select jsonb_agg(jsonb_build_object('orden_detalle_id', d.id, 'cantidad', private.piezas_partida(d.id)))
    into v_partidas from public.orden_detalles d where d.orden_id = v_orden and private.piezas_partida(d.id) > 0;
  select sum(private.piezas_partida(d.id)) into v_total from public.orden_detalles d where d.orden_id = v_orden;
  -- La primera partida con una pieza menos (para la alerta de faltantes).
  select jsonb_agg(jsonb_build_object('orden_detalle_id', x ->> 'orden_detalle_id',
                   'cantidad', case when i = 1 then (x ->> 'cantidad')::int - 1 else (x ->> 'cantidad')::int end))
    into v_menos from jsonb_array_elements(v_partidas) with ordinality as t(x, i);
  -- Entrega al cliente en dos partes: primero 1 pieza de la primera partida, luego el resto.
  v_mitad := jsonb_build_array(jsonb_build_object('orden_detalle_id', v_partidas -> 0 ->> 'orden_detalle_id', 'cantidad', 1));
  select jsonb_agg(jsonb_build_object('orden_detalle_id', x ->> 'orden_detalle_id',
                   'cantidad', case when i = 1 then (x ->> 'cantidad')::int - 1 else (x ->> 'cantidad')::int end))
    into v_resto from jsonb_array_elements(v_partidas) with ordinality as t(x, i);

  begin
    -- PIN temporales (se deshacen al final).
    insert into public.empleado_pin (empleado_id, pin_hash) values
      (v_t, extensions.crypt('2580', extensions.gen_salt('bf', 4))),
      (v_v, extensions.crypt('3691', extensions.gen_salt('bf', 4))),
      (v_k, extensions.crypt('4826', extensions.gen_salt('bf', 4)))
    on conflict (empleado_id) do update set pin_hash = excluded.pin_hash, intentos = 0, bloqueado_hasta = null;

    -- B5. Listas para el diálogo.
    perform pg_temp.como_usuario(v_v_usr);
    select count(*) into v_n from public.empleados_para_firma();
    v_ok := v_n > 0;
    select count(*) into v_n from public.sedes_entrega();
    v_res := v_res || jsonb_build_object('p', 'B5. Un vendedor ve personas y sedes para firmar', 'ok', v_ok and v_n > 0,
                                         'd', format('%s sede(s)', v_n));

    -- B6. Sin sesión no hay nada.
    perform pg_temp.como_nadie();
    select count(*) into v_n from public.empleados_para_firma();
    v_res := v_res || jsonb_build_object('p', 'B6. Sin sesión no se listan personas', 'ok', v_n = 0, 'd', format('%s', v_n));

    -- B7. El taller entrega al vendedor con PIN equivocado: no se registra y cuenta el intento.
    perform pg_temp.como_usuario(v_t_usr);
    v_resp := public.registrar_movimiento_orden(jsonb_build_object(
      'orden_id', v_orden, 'tipo', 'traspaso', 'sede_id', v_sede, 'entrega_empleado_id', v_t,
      'recibe_empleado_id', v_v, 'recibe_pin', '0001', 'partidas', v_partidas,
      'firma_entrega', c_firma, 'firma_recibe', c_firma));
    select intentos into v_n from public.empleado_pin where empleado_id = v_v;
    v_res := v_res || jsonb_build_object('p', 'B7. PIN incorrecto de quien recibe: no se registra y suma un intento',
      'ok', (v_resp ->> 'ok')::boolean = false and v_resp ->> 'campo' = 'recibe_pin' and v_n = 1
            and not exists (select 1 from public.orden_movimientos where orden_id = v_orden),
      'd', v_resp ->> 'error');

    -- B8. Con el PIN correcto queda registrado y el vendedor tiene el pedido.
    v_resp := public.registrar_movimiento_orden(jsonb_build_object(
      'orden_id', v_orden, 'tipo', 'traspaso', 'sede_id', v_sede, 'entrega_empleado_id', v_t,
      'recibe_empleado_id', v_v, 'recibe_pin', '3691', 'partidas', v_partidas,
      'firma_entrega', c_firma, 'firma_recibe', c_firma, 'notas', 'Prueba: anaquel 2'));
    v_bit := public.bitacora_orden(v_orden);
    v_res := v_res || jsonb_build_object('p', 'B8. Taller → vendedor con PIN: queda registrado y lo tiene el vendedor',
      'ok', (v_resp ->> 'ok')::boolean and (v_bit -> 'custodia' ->> 'empleado_id')::uuid = v_v
            and (v_bit -> 'movimientos' -> 0 ->> 'entrega_verificacion') = 'sesion'
            and (v_bit -> 'movimientos' -> 0 ->> 'recibe_verificacion') = 'pin',
      'd', format('lo tiene %s', v_bit -> 'custodia' ->> 'empleado'));

    -- B9. El vendedor pasa a otro con una pieza menos: alerta de faltante.
    perform pg_temp.como_usuario(v_v_usr);
    v_resp := public.registrar_movimiento_orden(jsonb_build_object(
      'orden_id', v_orden, 'tipo', 'traspaso', 'sede_id', coalesce(v_sede2, v_sede), 'entrega_empleado_id', v_v,
      'recibe_empleado_id', v_k, 'recibe_pin', '4826', 'partidas', v_menos,
      'firma_entrega', c_firma, 'firma_recibe', c_firma));
    v_bit := public.bitacora_orden(v_orden);
    v_res := v_res || jsonb_build_object('p', 'B9. Llegan menos piezas que en el paso anterior: la bitácora lo marca',
      'ok', (v_resp ->> 'ok')::boolean and jsonb_array_length(v_bit -> 'movimientos' -> 1 -> 'faltantes') = 1
            and not (v_bit -> 'movimientos' -> 1 ->> 'alerta_no_lo_tenia')::boolean,
      'd', (v_bit -> 'movimientos' -> 1 -> 'faltantes')::text);

    -- B10. Entrega al cliente alguien que no lo tenía (el taller, con su PIN): alerta.
    perform pg_temp.como_usuario(v_v_usr);
    v_resp := public.registrar_movimiento_orden(jsonb_build_object(
      'orden_id', v_orden, 'tipo', 'entrega_cliente', 'sede_id', v_sede, 'entrega_empleado_id', v_t,
      'entrega_pin', '2580', 'recibe_cliente_nombre', 'Cliente de prueba', 'partidas', v_mitad,
      'firma_entrega', c_firma, 'firma_recibe', c_firma));
    v_bit := public.bitacora_orden(v_orden);
    select eo.nombre into v_estado from public.ordenes o join public.estados_orden eo on eo.id = o.estado_id where o.id = v_orden;
    v_res := v_res || jsonb_build_object('p', 'B10. Entrega parcial por quien no lo tenía: alerta y la orden sigue abierta',
      'ok', (v_resp ->> 'ok')::boolean and (v_bit -> 'movimientos' -> 2 ->> 'alerta_no_lo_tenia')::boolean
            and not (v_resp ->> 'orden_entregada')::boolean and v_estado <> 'Entregada',
      'd', format('estado %s; lo tenía %s', v_estado, v_bit -> 'movimientos' -> 2 ->> 'quien_lo_tenia'));

    -- B11. No se pueden entregar más piezas de las que faltan.
    begin
      perform public.registrar_movimiento_orden(jsonb_build_object(
        'orden_id', v_orden, 'tipo', 'entrega_cliente', 'sede_id', v_sede, 'entrega_empleado_id', v_v,
        'recibe_cliente_nombre', 'Cliente de prueba', 'partidas', v_partidas,
        'firma_entrega', c_firma, 'firma_recibe', c_firma));
      v_ok := false; v_det := 'se registró (no debía)';
    exception when others then v_ok := sqlerrm like 'Son más piezas%'; v_det := sqlerrm;
    end;
    v_res := v_res || jsonb_build_object('p', 'B11. Rechaza entregar más piezas de las que faltan', 'ok', v_ok, 'd', v_det);

    -- B12. Firma inválida (no es PNG).
    begin
      perform public.registrar_movimiento_orden(jsonb_build_object(
        'orden_id', v_orden, 'tipo', 'entrega_cliente', 'sede_id', v_sede, 'entrega_empleado_id', v_v,
        'recibe_cliente_nombre', 'Cliente de prueba', 'partidas', v_mitad,
        'firma_entrega', 'data:image/png;base64,"><script>', 'firma_recibe', c_firma));
      v_ok := false; v_det := 'se registró (no debía)';
    exception when others then v_ok := sqlerrm like 'Faltan las firmas%'; v_det := sqlerrm;
    end;
    v_res := v_res || jsonb_build_object('p', 'B12. Rechaza una firma que no es imagen PNG', 'ok', v_ok, 'd', v_det);

    -- B13. Otro vendedor que no participó no ve la bitácora.
    if v_x_usr is not null then
      perform pg_temp.como_usuario(v_x_usr);
      begin
        perform public.bitacora_orden(v_orden);
        v_ok := false; v_det := 'la vio (no debía)';
      exception when insufficient_privilege then v_ok := true; v_det := sqlerrm;
      end;
      v_res := v_res || jsonb_build_object('p', 'B13. Un vendedor ajeno que no participó no ve la bitácora',
        'ok', v_ok, 'd', v_det);
      -- …pero sí la encuentra por folio para entregarla (sin precios).
      v_resp := public.buscar_pedido_entrega(regexp_replace(v_folio, '^.*-0*', ''));
      v_res := v_res || jsonb_build_object('p', 'B14. Cualquier vendedor encuentra el pedido por número de folio',
        'ok', v_resp ->> 'folio' = v_folio and not (v_resp ? 'total'), 'd', v_resp ->> 'folio');
    end if;

    -- B15. El resto al cliente: la orden queda Entregada con su historial.
    perform pg_temp.como_usuario(v_k_usr);
    v_resp := public.registrar_movimiento_orden(jsonb_build_object(
      'orden_id', v_orden, 'tipo', 'entrega_cliente', 'sede_id', v_sede, 'entrega_empleado_id', v_k,
      'recibe_cliente_nombre', 'Cliente de prueba', 'recibe_cliente_identificacion', 'INE',
      'partidas', v_resto, 'firma_entrega', c_firma, 'firma_recibe', c_firma));
    select eo.nombre into v_estado from public.ordenes o join public.estados_orden eo on eo.id = o.estado_id where o.id = v_orden;
    v_res := v_res || jsonb_build_object('p', 'B15. Al entregar todas las piezas la orden pasa a Entregada',
      'ok', (v_resp ->> 'orden_entregada')::boolean and v_estado = 'Entregada'
            and exists (select 1 from public.historial_ordenes h where h.orden_id = v_orden and h.comentario like '%bitácora de entregas%'),
      'd', format('estado %s (%s piezas)', v_estado, v_total));

    -- B16. Una orden Entregada ya no admite movimientos.
    begin
      perform public.registrar_movimiento_orden(jsonb_build_object(
        'orden_id', v_orden, 'tipo', 'traspaso', 'sede_id', v_sede, 'entrega_empleado_id', v_k,
        'recibe_empleado_id', v_v, 'recibe_pin', '3691', 'partidas', v_mitad,
        'firma_entrega', c_firma, 'firma_recibe', c_firma));
      v_ok := false; v_det := 'se registró (no debía)';
    exception when others then v_ok := sqlerrm like '%ya se entregó%'; v_det := sqlerrm;
    end;
    v_res := v_res || jsonb_build_object('p', 'B16. Una orden entregada ya no admite movimientos', 'ok', v_ok, 'd', v_det);

    -- B17. Lo firmado no se puede editar ni borrar (ni con sesión de admin primario).
    perform pg_temp.como_usuario((select u.id from public.usuarios u join public.roles ro on ro.id = u.rol_id
                                  where ro.nombre = 'admin_primario' and u.auth_user_id is not null limit 1));
    begin
      set local role authenticated;
      update public.orden_movimientos set notas = 'cambiada' where orden_id = v_orden;
      v_ok := false; v_det := 'se editó (no debía)';
      reset role;
    exception when insufficient_privilege then v_ok := true; v_det := sqlerrm; reset role;
    end;
    v_res := v_res || jsonb_build_object('p', 'B17. Nadie edita un movimiento firmado (ni el admin)', 'ok', v_ok, 'd', v_det);

    -- B18. Un vendedor no puede ponerse ni cambiarse el PIN: solo el administrador principal.
    perform pg_temp.como_usuario(v_k_usr);
    begin
      perform public.asignar_pin_empleado(private.mi_empleado_id(), '7319');
      v_ok := false; v_det := 'el vendedor cambió su PIN (no debía)';
    exception when insufficient_privilege then v_ok := true; v_det := sqlerrm;
    end;
    v_res := v_res || jsonb_build_object('p', 'B18. Solo el administrador principal asigna PIN', 'ok', v_ok, 'd', v_det);

    raise exception using errcode = 'P0099';
  exception
    when sqlstate 'P0099' then null;
    when others then
      v_res := v_res || jsonb_build_object('p', 'Error inesperado en el escenario', 'ok', false, 'd', sqlerrm);
  end;
  perform pg_temp.como_nadie();

  for r in select * from jsonb_array_elements(v_res) loop
    perform pg_temp.registrar(r ->> 'p', (r ->> 'ok')::boolean, r ->> 'd');
  end loop;

  select count(*) into v_n from public.orden_movimientos where orden_id = v_orden;
  perform pg_temp.registrar('B19. No quedó nada de la prueba', v_n = 0, format('%s movimiento(s)', v_n));
end;
$$;

select n, prueba, resultado, detalle from resultado_pruebas order by n;
