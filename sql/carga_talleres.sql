-- =============================================================================
-- carga_talleres.sql — Carga actual de cada taller y fecha de entrega sugerida.
--
-- Cola de un taller: lo que falta por hacer en sus partidas no terminadas de órdenes
-- vivas (ni entregadas ni canceladas). En Diseño se cuenta por diseño (partida); en los
-- demás talleres, por pieza (cantidad − devueltas − piezas ya hechas).
--
-- Capacidad diaria (piezas o diseños por día), en este orden:
--   1. La que el admin primario fije a mano en talleres.capacidad_diaria.
--   2. Si no hay, la mayor de estas dos (mientras no todos reporten, la tableta se queda corta):
--      a. Lo reportado en la tableta los últimos 30 días ÷ días en que hubo reporte
--         (mínimo 3 días con reporte para tomarla en cuenta).
--      b. Las partidas terminadas en el taller los últimos 30 días ÷ días con terminadas.
-- Se divide entre días con actividad (no entre días hábiles) para no castigar la
-- capacidad cuando el taller estuvo parado por falta de trabajo.
--
-- Fecha sugerida: la orden recorre sus talleres en secuencia (Diseño → Sublimación →
-- Corte → Costura → Bordado) y, por FIFO, en cada uno entra detrás de lo que ya está en
-- cola: empieza cuando llega del taller anterior o cuando se vacía la cola, lo que pase
-- después, y tarda sus piezas ÷ capacidad. Al final se suman los días de colchón
-- (parametros_produccion) y se cuentan días hábiles: sin domingos ni días inhábiles.
-- Depende de sql/costeo_ordenes.sql (tabla parametros_produccion).
-- =============================================================================

alter table public.talleres
  add column if not exists capacidad_diaria numeric(10,2) check (capacidad_diaria is null or capacidad_diaria > 0);
comment on column public.talleres.capacidad_diaria is
  'Capacidad fijada a mano (piezas por día; en Diseño, diseños por día). Si es nula se calcula con lo reportado.';

-- Fecha local de la empresa (Saltillo, UTC−6).
create or replace function private.hoy_local()
returns date language sql stable set search_path = ''
as $$ select (now() at time zone 'America/Monterrey')::date $$;

-- p_desde + p_dias días hábiles (sin domingos ni días inhábiles). 0 → p_desde.
create or replace function private.sumar_dias_habiles(p_desde date, p_dias integer)
returns date language plpgsql stable security definer set search_path = ''
as $$
declare
  v_fecha date := p_desde;
  v_n integer := 0;
begin
  while v_n < greatest(p_dias, 0) loop
    v_fecha := v_fecha + 1;
    if extract(isodow from v_fecha) <> 7
       and not exists (select 1 from public.dias_inhabiles i where i.fecha = v_fecha) then
      v_n := v_n + 1;
    end if;
  end loop;
  return v_fecha;
end;
$$;

create or replace function private.carga_talleres()
returns table (
  taller_id uuid, taller text, unidad text, partidas_pendientes integer, pendiente numeric,
  capacidad_reportada numeric, dias_reportados integer, capacidad_terminadas numeric, dias_terminadas integer,
  capacidad_manual numeric, capacidad numeric, fuente text, dias_cola numeric)
language sql stable security definer set search_path = ''
as $$
  with hoy as (select private.hoy_local() as d),
  cola as (
    select pt.taller_id,
           count(*)::integer as partidas,
           sum(greatest(d.cantidad - d.cantidad_devuelta - coalesce(pt.piezas_hechas, 0), 0))::numeric as piezas
    from public.produccion_taller pt
    join public.orden_detalles d on d.id = pt.orden_detalle_id
    join public.ordenes o on o.id = d.orden_id
    left join public.estados_orden eo on eo.id = o.estado_id
    where coalesce(pt.estado, 'pending') <> 'completed'
      and coalesce(eo.nombre, '') not in ('Cancelada', 'Entregada')
    group by pt.taller_id
  ),
  reportado as (
    select r.taller_id, sum(p.cantidad)::numeric as piezas, count(distinct r.fecha)::integer as dias
    from public.reportes_produccion r
    join public.reporte_produccion_partidas p on p.reporte_id = r.id
    cross join hoy
    where r.fecha >= hoy.d - 30 and r.fecha < hoy.d and p.tipo = 'piezas'
    group by r.taller_id
  ),
  terminadas as (
    select pt.taller_id,
           count(*)::numeric as partidas,
           sum(d.cantidad - d.cantidad_devuelta)::numeric as piezas,
           count(distinct (pt.fecha_fin at time zone 'America/Monterrey')::date)::integer as dias
    from public.produccion_taller pt
    join public.orden_detalles d on d.id = pt.orden_detalle_id
    cross join hoy
    where pt.estado = 'completed' and pt.fecha_fin is not null
      and (pt.fecha_fin at time zone 'America/Monterrey')::date >= hoy.d - 30
    group by pt.taller_id
  ),
  calc as (
    select t.id, t.nombre, t.capacidad_diaria,
           case when t.nombre = 'diseno' then 'diseños' else 'piezas' end as unidad,
           coalesce(c.partidas, 0) as partidas,
           case when t.nombre = 'diseno' then coalesce(c.partidas, 0)::numeric else coalesce(c.piezas, 0) end as pendiente,
           case when t.nombre <> 'diseno' and r.dias >= 3 then round(r.piezas / r.dias, 1) end as cap_rep,
           coalesce(r.dias, 0) as dias_rep,
           case when tm.dias > 0 then round((case when t.nombre = 'diseno' then tm.partidas else tm.piezas end) / tm.dias, 1) end as cap_term,
           coalesce(tm.dias, 0) as dias_term
    from public.talleres t
    left join cola c on c.taller_id = t.id
    left join reportado r on r.taller_id = t.id
    left join terminadas tm on tm.taller_id = t.id
  ),
  -- Sin capacidad fija: la mayor de las dos medidas (greatest ignora nulos).
  elegida as (
    select calc.*, coalesce(capacidad_diaria, greatest(cap_rep, cap_term)) as cap
    from calc
  )
  select id, nombre, unidad, partidas, pendiente, cap_rep, dias_rep, cap_term, dias_term, capacidad_diaria,
         cap,
         case when capacidad_diaria is not null then 'manual'
              when cap_rep is not null and cap_rep >= coalesce(cap_term, 0) then 'tableta'
              when cap_term is not null then 'terminadas' end,
         case when cap > 0 then round(pendiente / cap, 1) end
  from elegida
  order by array_position(array['diseno','sublimacion','corte','costura','bordado'], nombre)
$$;
revoke execute on function private.carga_talleres() from public, anon, authenticated;
revoke execute on function private.sumar_dias_habiles(date, integer) from public, anon, authenticated;

-- Carga de talleres para la pantalla de administración (incluye cuándo se vacía la cola).
create or replace function public.carga_talleres()
returns table (
  taller_id uuid, taller text, unidad text, partidas_pendientes integer, pendiente numeric,
  capacidad_reportada numeric, dias_reportados integer, capacidad_terminadas numeric, dias_terminadas integer,
  capacidad_manual numeric, capacidad numeric, fuente text, dias_cola numeric, libre_el date)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if private.current_user_role() not in ('admin_primario', 'admin_secundario') then
    raise exception 'Solo los administradores consultan la carga de los talleres' using errcode = '42501';
  end if;
  return query
  select c.*, case when c.dias_cola is not null
                   then private.sumar_dias_habiles(private.hoy_local(), ceil(c.dias_cola)::integer) end
  from private.carga_talleres() c;
end;
$$;

-- Fecha de entrega sugerida para una orden nueva.
-- p_partidas: [{ "talleres": ["corte","costura"], "cantidad": 20 }, …]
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

revoke execute on function public.carga_talleres() from public, anon;
revoke execute on function public.sugerir_fecha_entrega(jsonb) from public, anon;
grant execute on function public.carga_talleres() to authenticated;
grant execute on function public.sugerir_fecha_entrega(jsonb) to authenticated;
