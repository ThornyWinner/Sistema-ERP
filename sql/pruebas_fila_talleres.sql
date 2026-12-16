-- =============================================================================
-- pruebas_fila_talleres.sql — Pruebas de sql/fila_talleres_orden.sql (commit 8397e1d)
-- =============================================================================
-- Revisa public.fila_talleres_orden(orden): lugar en la fila de cada taller, quién
-- puede verla y que detecte cuando un taller atiende antes un pedido creado después
-- (regla FIFO). Para eso simula, y luego deshace, que un pedido posterior empezó antes.
--
-- NO deja cambios: cada escenario corre dentro de un bloque que se deshace al final.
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

-- Pasos de producción de las órdenes abiertas (para elegir los casos de prueba).
drop table if exists pasos_prueba;
create temp table pasos_prueba as
select pt.id, pt.orden_detalle_id, od.orden_id, o.folio, o.created_at as creada, o.vendedor_id,
       t.nombre as taller, coalesce(pt.estado, 'pending') as estado, pt.fecha_inicio,
       array_position(array['diseno', 'sublimacion', 'corte', 'costura', 'bordado'], t.nombre) as paso
  from public.produccion_taller pt
  join public.talleres t on t.id = pt.taller_id
  join public.orden_detalles od on od.id = pt.orden_detalle_id
  join public.ordenes o on o.id = od.orden_id
  join public.estados_orden e on e.id = o.estado_id
 where e.nombre not in ('Cancelada', 'Entregada');

do $$
declare
  v_orden uuid;
  v_folio text;
  v_vendedor uuid;
  v_n integer;
  v_m integer;
  v_ok boolean;
  v_det text;
  a record;
  b record;
  r record;
begin
  -- Orden de muestra: la orden abierta más antigua con pasos pendientes.
  select orden_id, folio, vendedor_id into v_orden, v_folio, v_vendedor
    from pasos_prueba where estado <> 'completed' order by creada limit 1;
  if v_orden is null then
    perform pg_temp.registrar('F0. Hay órdenes abiertas con producción pendiente', false,
                              'No hay datos para probar: corre sql/datos_demo_al_dia.sql');
    return;
  end if;

  -- F1. El admin ve un renglón por cada paso de la orden ---------------------------
  perform pg_temp.como('admin_primario');
  select count(*) into v_n from public.fila_talleres_orden(v_orden);
  select count(*) into v_m from public.produccion_taller pt
    join public.orden_detalles od on od.id = pt.orden_detalle_id where od.orden_id = v_orden;
  perform pg_temp.registrar('F1. Admin: un renglón por cada taller de cada producto', v_n = v_m and v_n > 0,
                            format('%s: %s renglones, %s pasos de producción', v_folio, v_n, v_m));

  -- F2. Pasos terminados sin lugar; pendientes con lugar entre 1 y el total --------
  select count(*) filter (where estado = 'completed' and lugar is not null)
       + count(*) filter (where estado <> 'completed' and (lugar is null or lugar < 1 or lugar > en_fila))
    into v_n from public.fila_talleres_orden(v_orden);
  perform pg_temp.registrar('F2. Lugar en la fila coherente (terminados sin lugar; pendientes 1..total)', v_n = 0,
                            format('%s renglones incoherentes', v_n));

  -- F3. En cada taller, los lugares de todas las órdenes van 1, 2, 3… sin repetirse,
  --     en el orden en que se crearon las órdenes.
  v_det := '';
  v_ok := true;
  for r in
    with todos as (
      select distinct f.taller, f.lugar, f.en_fila, o.created_at, o.folio
        from (select distinct orden_id from pasos_prueba where estado <> 'completed') x
        cross join lateral public.fila_talleres_orden(x.orden_id) f
        join public.ordenes o on o.id = x.orden_id
       where f.lugar is not null)
    select taller, count(*) as n, max(en_fila) as en_fila, count(distinct lugar) as distintos, max(lugar) as maximo,
           bool_and(lugar = esperado) as en_orden
      from (select *, (row_number() over (partition by taller order by created_at, folio))::int as esperado from todos) y
     group by taller
  loop
    if not (r.n = r.en_fila and r.distintos = r.n and r.maximo = r.n and r.en_orden) then
      v_ok := false;
    end if;
    v_det := v_det || format('%s: %s en fila; ', r.taller, r.n);
  end loop;
  perform pg_temp.registrar('F3. Cada taller numera su fila 1..N por fecha de creación', v_ok, v_det);

  -- F4. Permisos: el vendedor de la orden la ve; otro vendedor y alguien sin sesión no.
  perform pg_temp.como(null, v_vendedor);
  select count(*) into v_n from public.fila_talleres_orden(v_orden);
  perform pg_temp.registrar('F4a. El vendedor de la orden ve la fila', v_n > 0, format('%s renglones', v_n));

  perform pg_temp.como(null, (select u.id from public.usuarios u join public.roles ro on ro.id = u.rol_id
                               where ro.nombre = 'vendedor' and u.estado = 'activo' and u.auth_user_id is not null
                                 and u.id is distinct from v_vendedor limit 1));
  select count(*) into v_n from public.fila_talleres_orden(v_orden);
  perform pg_temp.registrar('F4b. Otro vendedor NO ve la fila de esa orden', v_n = 0, format('%s renglones', v_n));

  perform pg_temp.como_nadie();
  select count(*) into v_n from public.fila_talleres_orden(v_orden);
  perform pg_temp.registrar('F4c. Sin sesión no se ve nada', v_n = 0, format('%s renglones', v_n));

  -- F5. Órdenes canceladas no aparecen ---------------------------------------------
  perform pg_temp.como('admin_primario');
  select count(*) into v_n
    from public.ordenes o join public.estados_orden e on e.id = o.estado_id
    cross join lateral public.fila_talleres_orden(o.id) f
   where e.nombre = 'Cancelada';
  perform pg_temp.registrar('F5. Las órdenes canceladas no tienen fila', v_n = 0, format('%s renglones', v_n));

  -- F6. Estado actual: pedidos que se adelantaron hoy en los datos (informativo) ----
  select count(*), string_agg(distinct x.folio || ' en ' || f.taller, ', ')
    into v_n, v_det
    from (select distinct orden_id, folio from pasos_prueba) x
    cross join lateral public.fila_talleres_orden(x.orden_id) f
   where jsonb_array_length(f.adelantadas) > 0;
  perform pg_temp.registrar('F6. (Informativo) pasos a los que se les adelantó otro pedido', true,
                            case when v_n = 0 then 'Ninguno: se respeta el orden de llegada'
                                 else format('%s: %s', v_n, v_det) end);

  -- F7. Simulación: un pedido creado DESPUÉS empieza antes en el mismo taller -------
  -- A = paso pendiente y ya disponible (sus talleres anteriores terminaron).
  -- B = paso pendiente de otra orden creada después, en el mismo taller.
  select p.* into a from pasos_prueba p
   where p.estado = 'pending'
     and not exists (select 1 from pasos_prueba q where q.orden_detalle_id = p.orden_detalle_id
                       and q.paso < p.paso and q.estado <> 'completed')
     and exists (select 1 from pasos_prueba q where q.taller = p.taller and q.creada > p.creada
                   and q.estado = 'pending' and q.fecha_inicio is null)
   order by p.creada limit 1;
  if a.id is null then
    perform pg_temp.registrar('F7. Detecta pedido adelantado', false,
                              'No hay dos órdenes pendientes en el mismo taller para simularlo');
  else
    select q.* into b from pasos_prueba q
     where q.taller = a.taller and q.creada > a.creada and q.estado = 'pending' and q.fecha_inicio is null
     order by q.creada limit 1;
    v_det := null;
    begin
      update public.produccion_taller set fecha_inicio = now() where id = b.id;
      select count(*) into v_n
        from public.fila_talleres_orden(a.orden_id) f
       where f.orden_detalle_id = a.orden_detalle_id and f.taller = a.taller
         and f.adelantadas @> jsonb_build_array(jsonb_build_object('folio', b.folio));
      v_det := format('%s (%s) empezó antes que %s → %s', b.folio, a.taller, a.folio,
                      case when v_n > 0 then 'aparece como adelantado' else 'NO aparece' end);
      raise exception using errcode = 'P0099';
    exception
      when sqlstate 'P0099' then null;
      when others then v_n := 0; v_det := 'ERROR: ' || sqlerrm;
    end;
    perform pg_temp.registrar('F7. Detecta pedido adelantado (simulado y deshecho)', v_n > 0, v_det);

    -- F8. Al revés: si el pedido MÁS ANTIGUO empieza, no cuenta como adelantado a B.
    begin
      update public.produccion_taller set fecha_inicio = now() where id = a.id;
      select count(*) into v_n
        from public.fila_talleres_orden(b.orden_id) f
       where f.taller = b.taller
         and f.adelantadas @> jsonb_build_array(jsonb_build_object('folio', a.folio));
      v_det := format('%s empezó primero (es más antiguo) → %s', a.folio,
                      case when v_n = 0 then 'no se marca' else 'se marcó por error' end);
      raise exception using errcode = 'P0099';
    exception
      when sqlstate 'P0099' then null;
      when others then v_n := 1; v_det := 'ERROR: ' || sqlerrm;
    end;
    perform pg_temp.registrar('F8. Atender al más antiguo primero no se marca', v_n = 0, v_det);
  end if;

  perform pg_temp.como_nadie();
end;
$$;

select pg_temp.como_nadie();
select prueba, resultado, detalle from resultado_pruebas order by n;
