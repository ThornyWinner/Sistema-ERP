-- =============================================================================
-- pruebas_mayoreo_precio_minimo.sql — Pruebas de sql/mayoreo_precio_por_rango.sql
-- (commit 7035be1)
-- =============================================================================
-- Revisa: precios por rango de piezas, guardar_mayoreo_producto (validaciones y
-- permisos), el bloqueo de partidas debajo del precio mínimo y el flujo completo de
-- autorización (vendedor solicita → admin aprueba → la orden ya se puede guardar).
--
-- Usa una partida real de una orden de un vendedor y le pone al producto un precio
-- mínimo temporal. NO deja cambios: cada escenario se deshace al final.
-- Correr en Supabase → SQL Editor. El resultado es la tabla final (✅ / ❌).
-- =============================================================================

create temp table if not exists resultado_pruebas (
  n serial, prueba text, resultado text, detalle text);
truncate resultado_pruebas restart identity;

create or replace function pg_temp.registrar(p_prueba text, p_ok boolean, p_detalle text default null)
returns void language sql as $$
  insert into resultado_pruebas (prueba, resultado, detalle)
  values (p_prueba, case when p_ok then '✅ OK' else '❌ FALLA' end, p_detalle);
$$;

create or replace function pg_temp.como(p_rol text, p_usuario uuid default null)
returns uuid language plpgsql as $$
declare v_id uuid; v_auth uuid;
begin
  select u.id, u.auth_user_id into v_id, v_auth
    from public.usuarios u join public.roles r on r.id = u.rol_id
   where u.estado = 'activo' and u.auth_user_id is not null
     and (u.id = p_usuario or (p_usuario is null and r.nombre = p_rol))
   order by u.created_at limit 1;
  perform set_config('request.jwt.claims',
                     coalesce(json_build_object('sub', v_auth, 'role', 'authenticated')::text, ''), false);
  return v_id;
end;
$$;

create or replace function pg_temp.como_nadie()
returns void language sql as $$ select set_config('request.jwt.claims', '', false); $$;

-- Lo que la orden queda debajo de los mínimos si la partida p_partida cuesta p_precio
-- (mismo cálculo que el trigger).
create or replace function pg_temp.falta_minimo(p_partida uuid, p_precio numeric)
returns numeric language sql as $$
  select coalesce(sum(round((d.cantidad - d.cantidad_devuelta)
                            * (p.precio_minimo - case when d.id = p_partida then p_precio
                                                      else coalesce(d.precio_unitario, 0) end), 2)), 0)
    from public.orden_detalles d
    join public.productos p on p.id = d.producto_id
   where d.orden_id = (select orden_id from public.orden_detalles where id = p_partida)
     and p.precio_minimo is not null
     and case when d.id = p_partida then p_precio else coalesce(d.precio_unitario, 0) end < p.precio_minimo;
$$;

do $$
declare
  d record;                 -- partida de prueba
  v_cliente text;
  v_ok boolean;
  v_det text;
  v_hint text;
  v_n integer;
  v_falta numeric;
  v_aut uuid;
  v_precio numeric;
  a public.autorizaciones_venta%rowtype;
begin
  -- M1. Columnas nuevas ---------------------------------------------------------------
  select count(*) into v_n from information_schema.columns
   where table_schema = 'public'
     and (table_name, column_name) in (('escalas_mayoreo', 'precio'), ('productos', 'precio_minimo'),
                                       ('autorizaciones_venta', 'bajo_minimo'));
  perform pg_temp.registrar('M1. Existen escalas_mayoreo.precio, productos.precio_minimo y autorizaciones_venta.bajo_minimo',
                            v_n = 3, format('%s de 3 columnas', v_n));

  -- M2. Ya no quedan escalas en porcentaje ------------------------------------------
  select count(*) into v_n from public.escalas_mayoreo where precio is null;
  perform pg_temp.registrar('M2. No quedan escalas de mayoreo en %', v_n = 0, format('%s escalas en %%', v_n));

  -- Partida de prueba: de un vendedor activo, con producto, cliente y piezas vigentes.
  select od.id, od.orden_id, od.producto_id, od.precio_unitario, od.cantidad - od.cantidad_devuelta as piezas,
         o.folio, o.cliente_id, o.vendedor_id, p.nombre as producto
    into d
    from public.orden_detalles od
    join public.ordenes o on o.id = od.orden_id
    join public.estados_orden e on e.id = o.estado_id
    join public.productos p on p.id = od.producto_id
    join public.usuarios u on u.id = o.vendedor_id
    join public.roles r on r.id = u.rol_id
   where r.nombre = 'vendedor' and u.estado = 'activo' and u.auth_user_id is not null
     and e.nombre <> 'Cancelada' and o.cliente_id is not null
     and od.precio_unitario > 20 and od.cantidad > od.cantidad_devuelta
   order by o.created_at desc limit 1;
  if d.id is null then
    perform pg_temp.registrar('M0. Hay una partida de vendedor para probar', false,
                              'No hay datos: corre sql/datos_demo_al_dia.sql');
    return;
  end if;
  select razon_social into v_cliente from public.clientes where id = d.cliente_id;
  v_precio := d.precio_unitario - 10;   -- precio "negociado" para las pruebas

  -- M3. Reglas de la tabla de escalas ------------------------------------------------
  for v_n in 1..2 loop
    v_det := null;
    begin
      if v_n = 1 then
        insert into public.escalas_mayoreo (producto_id, cantidad_min, precio) values (null, 10, 100);
      else
        insert into public.escalas_mayoreo (producto_id, cantidad_min, precio) values (d.producto_id, 10, 0);
      end if;
      v_ok := false; v_det := 'se guardó (no debía)';
      raise exception using errcode = 'P0099';
    exception
      when sqlstate 'P0099' then null;
      when check_violation then v_ok := true; v_det := 'rechazada por la BD';
    end;
    perform pg_temp.registrar(case v_n when 1 then 'M3a. No se permiten escalas generales (sin producto)'
                                       else 'M3b. No se permiten precios en cero' end, v_ok, v_det);
  end loop;

  -- M4. Solo el admin primario guarda mayoreo ---------------------------------------
  begin
    perform pg_temp.como('vendedor');
    perform public.guardar_mayoreo_producto(d.producto_id, '[{"cantidad_min": 1, "precio": 100}]', null);
    v_ok := false; v_det := 'se guardó (no debía)';
    raise exception using errcode = 'P0099';
  exception
    when sqlstate 'P0099' then null;
    when insufficient_privilege then v_ok := true; v_det := sqlerrm;
    when others then v_ok := false; v_det := 'otro error: ' || sqlerrm;
  end;
  perform pg_temp.registrar('M4. Un vendedor no puede cambiar el mayoreo', v_ok, v_det);

  -- M5–M7. Validaciones al guardar (como admin primario) -------------------------------
  for v_n in 1..3 loop
    begin
      perform pg_temp.como('admin_primario');
      perform public.guardar_mayoreo_producto(
        d.producto_id,
        case v_n when 1 then '[{"cantidad_min": 1, "precio": 200}, {"cantidad_min": 12, "precio": 220}]'
                 when 2 then '[{"cantidad_min": 1, "precio": 200}, {"cantidad_min": 12, "precio": 150}]'
                 else '[{"cantidad_min": 1, "precio": 200}]' end::jsonb,
        case v_n when 1 then null when 2 then 180 else 0 end);
      v_ok := false; v_det := 'se guardó (no debía)';
      raise exception using errcode = 'P0099';
    exception
      when sqlstate 'P0099' then null;
      when others then v_ok := true; v_det := sqlerrm;
    end;
    perform pg_temp.registrar(case v_n
        when 1 then 'M5. Rechaza que a más piezas suba el precio'
        when 2 then 'M6. Rechaza un rango debajo del precio mínimo'
        else 'M7. Rechaza precio mínimo en cero' end, v_ok, v_det);
  end loop;

  -- M8. Guardado correcto: rangos y mínimo quedan en la BD (se deshace) -------------
  begin
    perform pg_temp.como('admin_primario');
    perform public.guardar_mayoreo_producto(
      d.producto_id,
      '[{"cantidad_min": 1, "precio": 300}, {"cantidad_min": 12, "precio": 280}, {"cantidad_min": 50, "precio": 250}]',
      240);
    select string_agg(cantidad_min || '+ $' || precio, ', ' order by cantidad_min) into v_det
      from public.escalas_mayoreo where producto_id = d.producto_id;
    v_det := v_det || ' · mínimo $' || (select precio_minimo from public.productos where id = d.producto_id);
    raise exception using errcode = 'P0099';
  exception
    when sqlstate 'P0099' then null;
    when others then v_det := 'ERROR: ' || sqlerrm;
  end;
  perform pg_temp.registrar('M8. Admin guarda 3 rangos y el mínimo',
                            v_det = '1+ $300.00, 12+ $280.00, 50+ $250.00 · mínimo $240.00', v_det);

  -- M9. Vendedor baja el precio debajo del mínimo → bloqueado ------------------------
  begin
    update public.productos set precio_minimo = d.precio_unitario where id = d.producto_id;
    perform pg_temp.como(null, d.vendedor_id);
    update public.orden_detalles set precio_unitario = v_precio where id = d.id;
    v_ok := false; v_det := 'se guardó (no debía)';
    raise exception using errcode = 'P0099';
  exception
    when sqlstate 'P0099' then null;
    when others then
      get stacked diagnostics v_hint = pg_exception_hint;
      v_ok := v_hint = 'politica_precio_minimo';
      v_det := sqlerrm;
  end;
  perform pg_temp.registrar(format('M9. Vendedor: %s a $%s con mínimo $%s → bloqueado', d.producto, v_precio, d.precio_unitario),
                            v_ok, v_det);

  -- M10. Vendedor negocia un precio que respeta el mínimo → se guarda ---------------
  begin
    update public.productos set precio_minimo = v_precio - 5 where id = d.producto_id;
    perform pg_temp.como(null, d.vendedor_id);
    update public.orden_detalles set precio_unitario = v_precio where id = d.id;
    v_ok := true; v_det := format('guardado a $%s (mínimo $%s)', v_precio, v_precio - 5);
    raise exception using errcode = 'P0099';
  exception
    when sqlstate 'P0099' then null;
    when others then v_ok := false; v_det := 'ERROR: ' || sqlerrm;
  end;
  perform pg_temp.registrar('M10. Vendedor: precio negociado arriba del mínimo se guarda', v_ok, v_det);

  -- M11. El admin primario puede vender debajo del mínimo ----------------------------
  begin
    update public.productos set precio_minimo = d.precio_unitario where id = d.producto_id;
    perform pg_temp.como('admin_primario');
    update public.orden_detalles set precio_unitario = v_precio where id = d.id;
    v_ok := true; v_det := 'guardado';
    raise exception using errcode = 'P0099';
  exception
    when sqlstate 'P0099' then null;
    when others then v_ok := false; v_det := 'ERROR: ' || sqlerrm;
  end;
  perform pg_temp.registrar('M11. Admin primario no tiene restricción de mínimo', v_ok, v_det);

  -- M12. Nueva partida debajo del mínimo (alta de orden) → bloqueada -----------------
  begin
    update public.productos set precio_minimo = d.precio_unitario where id = d.producto_id;
    perform pg_temp.como(null, d.vendedor_id);
    insert into public.orden_detalles (orden_id, producto_id, cantidad, precio_unitario, tipo_produccion)
    values (d.orden_id, d.producto_id, 5, v_precio, 'fabricacion');
    v_ok := false; v_det := 'se guardó (no debía)';
    raise exception using errcode = 'P0099';
  exception
    when sqlstate 'P0099' then null;
    when others then
      get stacked diagnostics v_hint = pg_exception_hint;
      v_ok := v_hint = 'politica_precio_minimo';
      v_det := sqlerrm;
  end;
  perform pg_temp.registrar('M12. Vendedor: nueva partida debajo del mínimo → bloqueada', v_ok, v_det);

  -- M13. Flujo completo: solicita → admin aprueba → se guarda y la autorización se usa.
  --      M14: una autorización por MENOS de lo que falta no alcanza.
  for v_n in 1..2 loop
    v_det := null; a := null;
    begin
      update public.productos set precio_minimo = d.precio_unitario where id = d.producto_id;
      v_falta := pg_temp.falta_minimo(d.id, v_precio);

      perform pg_temp.como(null, d.vendedor_id);
      v_aut := public.solicitar_autorizacion_venta(
        v_cliente, null, null, 1000, 1160, 'Precio debajo del mínimo', 'Prueba automatizada',
        '{}'::jsonb, case v_n when 1 then v_falta else v_falta - 1 end);

      perform pg_temp.como('admin_primario');
      perform public.resolver_autorizacion_venta(v_aut, true, 'Prueba');

      perform pg_temp.como(null, d.vendedor_id);
      begin
        update public.orden_detalles set precio_unitario = v_precio where id = d.id;
        v_ok := v_n = 1;
        v_det := 'se guardó';
      exception when others then
        v_ok := v_n = 2;
        v_det := 'bloqueado: ' || sqlerrm;
      end;
      select * into a from public.autorizaciones_venta where id = v_aut;
      v_det := format('falta $%s, autorizado $%s, estado %s, ligada a la orden: %s → %s',
                      v_falta, a.bajo_minimo, a.estado,
                      case when a.orden_id = d.orden_id then 'sí' else 'no' end, v_det);
      if v_n = 1 then
        v_ok := v_ok and a.estado = 'aprobada' and a.orden_id = d.orden_id and a.usada_at is not null;
      end if;
      raise exception using errcode = 'P0099';
    exception
      when sqlstate 'P0099' then null;
      when others then v_ok := false; v_det := 'ERROR: ' || sqlerrm;
    end;
    perform pg_temp.registrar(case v_n
        when 1 then 'M13. Con autorización aprobada por lo que falta, el vendedor guarda el precio'
        else 'M14. Autorización por menos de lo que falta no alcanza' end, v_ok, v_det);
  end loop;

  -- M15. El aviso al admin menciona el monto debajo del mínimo ----------------------
  begin
    perform pg_temp.como(null, d.vendedor_id);
    v_aut := public.solicitar_autorizacion_venta(
      v_cliente, null, null, 1000, 1160, 'Precio debajo del mínimo', 'Prueba automatizada', '{}'::jsonb, 123.45);
    select count(*) into v_n from public.notificaciones
     where mensaje like '%Debajo del precio mínimo: $123.45%' and created_at >= now() - interval '1 minute';
    v_ok := v_n > 0;
    v_det := format('%s avisos a administradores', v_n);
    raise exception using errcode = 'P0099';
  exception
    when sqlstate 'P0099' then null;
    when others then v_ok := false; v_det := 'ERROR: ' || sqlerrm;
  end;
  perform pg_temp.registrar('M15. La solicitud avisa al admin con el monto debajo del mínimo', v_ok, v_det);

  -- M16. No se puede pedir autorización sin decir qué se autoriza -------------------
  begin
    perform pg_temp.como(null, d.vendedor_id);
    perform public.solicitar_autorizacion_venta(
      v_cliente, null, null, 1000, 1160, 'Nada', 'Prueba automatizada', '{}'::jsonb, null);
    v_ok := false; v_det := 'se guardó (no debía)';
    raise exception using errcode = 'P0099';
  exception
    when sqlstate 'P0099' then null;
    when others then v_ok := true; v_det := sqlerrm;
  end;
  perform pg_temp.registrar('M16. Solicitud vacía se rechaza', v_ok, v_det);

  perform pg_temp.como_nadie();
end;
$$;

select pg_temp.como_nadie();
select prueba, resultado, detalle from resultado_pruebas order by n;
