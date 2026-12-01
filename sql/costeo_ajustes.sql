-- =============================================================================
-- costeo_ajustes.sql — Correcciones a costeo_ordenes.sql y carga_talleres.sql
-- (para bases donde ya se aplicaron esos scripts; los originales ya traen estos cambios).
--
-- 1. Fabricación no toma el costo de compra vigente del producto: su costo sale de
--    materiales y mano de obra. Antes, una Camisa Ejecutiva fabricada desde tela sumaba
--    además lo que cuesta comprarla hecha (doble conteo). Si se borda una prenda comprada,
--    el costo de la prenda lisa se captura a mano en la partida.
-- 2. La mano de obra se calcula solo para las órdenes consultadas (antes recorría todos
--    los reportes de la tableta en cada consulta).
-- 3. La fecha de entrega sugerida calcula la carga de los talleres una sola vez (antes,
--    una por taller).
-- 4. Quita un índice duplicado de produccion_taller (usuario_id estaba indexado dos veces).
-- =============================================================================

create or replace function private.congelar_costo_partida()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_costo numeric;
begin
  if new.tipo_produccion is not distinct from 'fabricacion' then
    return null;
  end if;
  v_costo := private.costo_compra_vigente(new.producto_id, new.variante_id);
  if v_costo is not null then
    insert into public.costos_partida (orden_detalle_id, costo_unitario, origen)
    values (new.id, v_costo, 'automatico')
    on conflict (orden_detalle_id) do nothing;
  end if;
  return null;
end;
$$;

drop function if exists private.mano_obra_partidas();

create or replace function private.mano_obra_partidas(p_ordenes uuid[] default null)
returns table (orden_id uuid, empleado_id uuid, empleado text, taller text, fecha date,
               piezas numeric, piezas_dia numeric, costo_dia numeric, importe numeric)
language sql stable security definer set search_path = ''
as $$
  -- Solo los días (persona + fecha) en que se trabajó en alguna de las órdenes pedidas;
  -- de esos días se toman todos los renglones para repartir el salario completo.
  with dias_objetivo as (
    select distinct r.empleado_id, r.fecha
    from public.reportes_produccion r
    join public.reporte_produccion_partidas p on p.reporte_id = r.id
    where p_ordenes is null or p.orden_id = any (p_ordenes)
  ),
  renglones as (
    select r.empleado_id, r.fecha, r.taller_id, p.orden_id, p.cantidad::numeric as cantidad
    from public.reportes_produccion r
    join dias_objetivo o on o.empleado_id = r.empleado_id and o.fecha = r.fecha
    join public.reporte_produccion_partidas p on p.reporte_id = r.id
    where p.cantidad > 0
  ),
  dia as (
    select empleado_id, fecha, sum(cantidad) as piezas_dia from renglones group by 1, 2
  ),
  factor as (select factor_mano_obra from public.parametros_produccion where id)
  select r.orden_id, r.empleado_id, e.nombre, t.nombre, r.fecha,
         sum(r.cantidad), d.piezas_dia,
         round(e.salario_diario * f.factor_mano_obra, 2),
         round(e.salario_diario * f.factor_mano_obra * sum(r.cantidad) / d.piezas_dia, 2)
  from renglones r
  join dia d on d.empleado_id = r.empleado_id and d.fecha = r.fecha
  join public.empleados e on e.id = r.empleado_id
  join public.talleres t on t.id = r.taller_id
  cross join factor f
  where r.orden_id is not null and (p_ordenes is null or r.orden_id = any (p_ordenes))
  group by r.orden_id, r.empleado_id, e.nombre, t.nombre, r.fecha, d.piezas_dia, e.salario_diario, f.factor_mano_obra
$$;

revoke execute on function private.mano_obra_partidas(uuid[]) from public, anon, authenticated;

create or replace function public.costeo_ordenes(p_desde date, p_hasta date)
returns table (
  orden_id uuid, folio text, fecha date, cliente_id uuid, cliente text, vendedor text, estado text,
  tipo_venta text, piezas integer, venta numeric, costo_mercancia numeric, costo_materiales numeric,
  costo_mano_obra numeric, indirectos numeric, costo_total numeric, margen numeric, margen_pct numeric,
  partidas_sin_costo integer, costos_estimados integer)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if private.current_user_role() is distinct from 'admin_primario' then
    raise exception 'Solo el administrador primario consulta costos y márgenes' using errcode = '42501';
  end if;

  return query
  with ords as (
    select o.id, o.folio, coalesce(o.fecha_creacion, o.created_at::date) as fecha, o.cliente_id,
           c.razon_social, u.nombre as vendedor, eo.nombre as estado, tv.nombre as tipo_venta,
           coalesce(o.subtotal, 0) - coalesce(o.descuento, 0) as venta
    from public.ordenes o
    left join public.clientes c on c.id = o.cliente_id
    left join public.usuarios u on u.id = o.vendedor_id
    left join public.estados_orden eo on eo.id = o.estado_id
    left join public.tipos_venta tv on tv.id = o.tipo_venta_id
    where coalesce(o.fecha_creacion, o.created_at::date) between p_desde and p_hasta
      and coalesce(eo.nombre, '') <> 'Cancelada'
  ),
  merc as (
    select d.orden_id,
           sum(d.cantidad - d.cantidad_devuelta)::integer as piezas,
           sum((d.cantidad - d.cantidad_devuelta) * coalesce(cp.costo_unitario, v.vigente, 0)) as costo,
           count(*) filter (where d.tipo_produccion in ('comercializacion','directa')
                              and cp.costo_unitario is null and v.vigente is null)::integer as sin_costo,
           count(*) filter (where cp.costo_unitario is null and v.vigente is not null)::integer as estimados
    from public.orden_detalles d
    left join public.costos_partida cp on cp.orden_detalle_id = d.id
    -- El costo de compra vigente solo se supone en reventa (no en fabricación).
    cross join lateral (
      select case when d.tipo_produccion is distinct from 'fabricacion'
                  then private.costo_compra_vigente(d.producto_id, d.variante_id) end as vigente
    ) v
    where d.orden_id in (select id from ords)
    group by d.orden_id
  ),
  mat as (
    select m.orden_id,
           sum(case m.tipo_movimiento when 'salida' then 1 when 'entrada' then -1 else 0 end
               * m.cantidad * coalesce(m.costo_unitario, 0)) as costo
    from public.movimientos_material m
    where m.orden_id in (select id from ords)
    group by m.orden_id
  ),
  mo as (
    select x.orden_id, sum(x.importe) as costo
    from private.mano_obra_partidas((select coalesce(array_agg(id), '{}') from ords)) x
    group by x.orden_id
  ),
  base as (
    select o.*, coalesce(merc.piezas, 0) as piezas,
           round(coalesce(merc.costo, 0), 2) as c_merc,
           round(coalesce(mat.costo, 0), 2) as c_mat,
           round(coalesce(mo.costo, 0), 2) as c_mo,
           coalesce(merc.sin_costo, 0) as sin_costo,
           coalesce(merc.estimados, 0) as estimados
    from ords o
    left join merc on merc.orden_id = o.id
    left join mat on mat.orden_id = o.id
    left join mo on mo.orden_id = o.id
  ),
  con_ind as (
    select b.*, round((b.c_merc + b.c_mat + b.c_mo) * p.indirectos_pct / 100, 2) as c_ind
    from base b cross join public.parametros_produccion p where p.id
  )
  select x.id, x.folio, x.fecha, x.cliente_id, x.razon_social, x.vendedor, x.estado, x.tipo_venta,
         x.piezas, round(x.venta, 2), x.c_merc, x.c_mat, x.c_mo, x.c_ind,
         x.c_merc + x.c_mat + x.c_mo + x.c_ind,
         round(x.venta - (x.c_merc + x.c_mat + x.c_mo + x.c_ind), 2),
         case when x.venta > 0 then round((x.venta - (x.c_merc + x.c_mat + x.c_mo + x.c_ind)) * 100 / x.venta, 1) end,
         x.sin_costo, x.estimados
  from con_ind x
  order by x.fecha desc, x.folio desc;
end;
$$;

create or replace function public.costeo_orden(p_orden uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare v jsonb;
begin
  if private.current_user_role() is distinct from 'admin_primario' then
    raise exception 'Solo el administrador primario consulta costos y márgenes' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'resumen', (select to_jsonb(r) from public.costeo_ordenes(
                  (select coalesce(fecha_creacion, created_at::date) from public.ordenes where id = p_orden),
                  (select coalesce(fecha_creacion, created_at::date) from public.ordenes where id = p_orden)) r
                where r.orden_id = p_orden),
    'parametros', (select to_jsonb(p) - 'id' - 'updated_by' from public.parametros_produccion p where p.id),
    'partidas', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', d.id,
        'descripcion', coalesce(d.descripcion, pr.nombre, 'Producto'),
        'detalle', concat_ws(' · ', d.talla, d.color, d.marca),
        'tipo_produccion', d.tipo_produccion,
        'cantidad', d.cantidad - d.cantidad_devuelta,
        'precio_unitario', coalesce(d.precio_unitario, 0),
        'costo_unitario', coalesce(cp.costo_unitario, v.vigente),
        'origen', case when cp.costo_unitario is not null then cp.origen
                       when v.vigente is not null then 'estimado' end
      ) order by d.created_at, d.id)
      from public.orden_detalles d
      left join public.productos pr on pr.id = d.producto_id
      left join public.costos_partida cp on cp.orden_detalle_id = d.id
      cross join lateral (
        select case when d.tipo_produccion is distinct from 'fabricacion'
                    then private.costo_compra_vigente(d.producto_id, d.variante_id) end as vigente
      ) v
      where d.orden_id = p_orden), '[]'::jsonb),
    'materiales', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id, 'tipo', m.tipo_movimiento, 'material', mt.nombre, 'unidad', mt.unidad,
        'cantidad', m.cantidad, 'costo_unitario', coalesce(m.costo_unitario, 0),
        'importe', round(case m.tipo_movimiento when 'entrada' then -1 else 1 end * m.cantidad * coalesce(m.costo_unitario, 0), 2),
        'motivo', m.motivo, 'fecha', m.created_at, 'usuario', u.nombre,
        'devuelto', (select coalesce(sum(e.cantidad), 0) from public.movimientos_material e where e.salida_id = m.id)
      ) order by m.created_at)
      from public.movimientos_material m
      join public.materiales mt on mt.id = m.material_id
      left join public.usuarios u on u.id = m.usuario_id
      where m.orden_id = p_orden), '[]'::jsonb),
    'mano_obra', coalesce((
      select jsonb_agg(to_jsonb(x) - 'orden_id' - 'empleado_id' order by x.fecha, x.taller, x.empleado)
      from private.mano_obra_partidas(array[p_orden]) x), '[]'::jsonb)
  ) into v;
  return v;
end;
$$;

create or replace function public.sugerir_fecha_entrega(p_partidas jsonb)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_orden text[] := array['diseno','sublimacion','corte','costura','bordado'];
  v_taller text;
  v_nuevas numeric;
  v_c record;
  v_t numeric := 0;
  v_inicio numeric;
  v_fin numeric;
  v_cap numeric;
  v_sin_datos boolean;
  v_detalle jsonb := '[]'::jsonb;
  v_colchon integer;
  v_dias integer;
  v_carga jsonb;
begin
  if private.current_user_role() not in ('admin_primario', 'admin_secundario', 'vendedor') then
    raise exception 'Sin permiso para calcular fechas de entrega' using errcode = '42501';
  end if;
  select dias_colchon_entrega into v_colchon from public.parametros_produccion where id;
  v_colchon := coalesce(v_colchon, 1);
  -- La carga se calcula una sola vez (no una por taller).
  select jsonb_object_agg(c.taller, to_jsonb(c)) into v_carga from private.carga_talleres() c;

  foreach v_taller in array v_orden loop
    select case when v_taller = 'diseno' then count(*)::numeric
                else coalesce(sum(greatest((x ->> 'cantidad')::numeric, 0)), 0) end
      into v_nuevas
    from jsonb_array_elements(coalesce(p_partidas, '[]'::jsonb)) x
    where x -> 'talleres' ? v_taller;
    continue when v_nuevas is null or v_nuevas = 0;

    select v_carga -> v_taller ->> 'unidad' as unidad,
           (v_carga -> v_taller ->> 'pendiente')::numeric as pendiente,
           (v_carga -> v_taller ->> 'capacidad')::numeric as capacidad,
           v_carga -> v_taller ->> 'fuente' as fuente,
           (v_carga -> v_taller ->> 'dias_cola')::numeric as dias_cola
      into v_c;
    v_cap := v_c.capacidad;
    v_sin_datos := v_cap is null or v_cap <= 0;
    -- Sin capacidad conocida: se supone un día de trabajo y sin cola (se avisa en pantalla).
    v_inicio := greatest(v_t, case when v_sin_datos then 0 else coalesce(v_c.dias_cola, 0) end);
    v_fin := v_inicio + case when v_sin_datos then 1 else v_nuevas / v_cap end;
    v_t := v_fin;

    v_detalle := v_detalle || jsonb_build_object(
      'taller', v_taller, 'unidad', v_c.unidad, 'nuevas', v_nuevas,
      'pendiente', v_c.pendiente, 'capacidad', v_cap, 'fuente', v_c.fuente,
      'dias_cola', v_c.dias_cola, 'inicio', round(v_inicio, 1), 'fin', round(v_fin, 1),
      'sin_datos', v_sin_datos);
  end loop;

  v_dias := ceil(v_t)::integer + v_colchon;
  return jsonb_build_object(
    'fecha', private.sumar_dias_habiles(private.hoy_local(), v_dias),
    'dias_habiles', v_dias,
    'dias_produccion', round(v_t, 1),
    'colchon', v_colchon,
    'talleres', v_detalle);
end;
$$;

-- Índice duplicado (idx_produccion_usuario cubre la misma columna).
drop index if exists public.produccion_taller_usuario_idx;
