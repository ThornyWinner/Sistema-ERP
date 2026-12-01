-- =============================================================================
-- entradas_material_prenomina.sql — Compras de material con costo promedio,
-- conteo físico de inventario, prenóminas guardadas y capacidad de talleres.
-- Depende de costeo_ordenes.sql, carga_talleres.sql y asistencia.sql.
--
-- 1. Entradas de material (compras): suben la existencia y recalculan el precio del
--    material como promedio ponderado:
--      nuevo precio = (existencia × precio actual + cantidad × costo de compra)
--                     ÷ (existencia + cantidad)
--    Las salidas a órdenes toman ese precio, así el costeo refleja lo que se pagó.
-- 2. Ajuste por conteo físico: fija la existencia contada y deja el movimiento
--    'ajuste' en el kárdex con la diferencia (no cambia el precio).
-- 3. Prenóminas: cada semana se guarda (borrador) o se cierra con sus importes por
--    persona. Una semana cerrada ya no se edita salvo que se reabra.
-- 4. Capacidad de taller: sin capacidad fija, se toma la mayor entre lo reportado en
--    la tableta y lo terminado (mientras no todos reporten, la tableta se queda corta).
-- 5. Quita idx_produccion_taller (lo cubre idx_produccion_taller_detalle_taller).
-- =============================================================================

-- ---------------------------------------------------------------- 1. Entradas
alter table public.movimientos_material
  add column if not exists proveedor_id uuid references public.proveedores(id) on delete set null,
  add column if not exists referencia text;
comment on column public.movimientos_material.referencia is 'Factura o remisión de la compra.';
create index if not exists idx_movimientos_material_proveedor on public.movimientos_material (proveedor_id);
create index if not exists idx_movimientos_material_fecha on public.movimientos_material (created_at desc);

create or replace function public.registrar_entrada_material(
  p_material uuid, p_cantidad numeric, p_costo_unitario numeric,
  p_proveedor uuid default null, p_referencia text default null, p_notas text default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_mat record;
  v_nuevo_stock numeric;
  v_nuevo_precio numeric;
  v_id uuid;
begin
  if private.current_user_role() is distinct from 'admin_primario' then
    raise exception 'Solo el administrador primario registra compras de material' using errcode = '42501';
  end if;
  if p_cantidad is null or p_cantidad <= 0 then
    raise exception 'La cantidad debe ser mayor que cero';
  end if;
  if p_costo_unitario is null or p_costo_unitario < 0 then
    raise exception 'El costo unitario no puede ser negativo';
  end if;

  select id, nombre, coalesce(stock_actual, 0) as stock, coalesce(precio_unitario, 0) as precio, proveedor_id
    into v_mat from public.materiales where id = p_material for update;
  if not found then raise exception 'El material no existe'; end if;

  v_nuevo_stock := v_mat.stock + p_cantidad;
  v_nuevo_precio := round((v_mat.stock * v_mat.precio + p_cantidad * p_costo_unitario) / v_nuevo_stock, 2);

  update public.materiales
     set stock_actual = v_nuevo_stock, precio_unitario = v_nuevo_precio,
         proveedor_id = coalesce(proveedor_id, p_proveedor)
   where id = p_material;

  insert into public.movimientos_material
    (material_id, usuario_id, tipo_movimiento, cantidad, stock_anterior, stock_nuevo, motivo,
     costo_unitario, proveedor_id, referencia)
  values (p_material, private.mi_usuario_id(), 'entrada', p_cantidad, v_mat.stock, v_nuevo_stock,
          concat_ws(' · ', 'Compra', nullif(trim(p_referencia), ''), nullif(trim(p_notas), '')),
          p_costo_unitario, coalesce(p_proveedor, v_mat.proveedor_id), nullif(trim(p_referencia), ''))
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'stock', v_nuevo_stock, 'precio_anterior', v_mat.precio,
                            'precio', v_nuevo_precio);
end;
$$;

-- ------------------------------------------------------------ 2. Conteo físico
create or replace function public.ajustar_existencia_material(p_material uuid, p_stock numeric, p_motivo text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_mat record;
  v_id uuid;
begin
  if private.current_user_role() is distinct from 'admin_primario' then
    raise exception 'Solo el administrador primario ajusta el inventario' using errcode = '42501';
  end if;
  if p_stock is null or p_stock < 0 then
    raise exception 'La existencia contada no puede ser negativa';
  end if;
  if nullif(trim(p_motivo), '') is null then
    raise exception 'Indica el motivo del ajuste';
  end if;

  select id, coalesce(stock_actual, 0) as stock, coalesce(precio_unitario, 0) as precio
    into v_mat from public.materiales where id = p_material for update;
  if not found then raise exception 'El material no existe'; end if;
  if v_mat.stock = p_stock then
    raise exception 'La existencia contada es igual a la registrada';
  end if;

  update public.materiales set stock_actual = p_stock where id = p_material;
  insert into public.movimientos_material
    (material_id, usuario_id, tipo_movimiento, cantidad, stock_anterior, stock_nuevo, motivo, costo_unitario)
  values (p_material, private.mi_usuario_id(), 'ajuste', abs(p_stock - v_mat.stock), v_mat.stock, p_stock,
          'Conteo físico · ' || trim(p_motivo), v_mat.precio)
  returning id into v_id;
  return v_id;
end;
$$;

revoke execute on function public.registrar_entrada_material(uuid, numeric, numeric, uuid, text, text) from public, anon;
revoke execute on function public.ajustar_existencia_material(uuid, numeric, text) from public, anon;
grant execute on function public.registrar_entrada_material(uuid, numeric, numeric, uuid, text, text) to authenticated;
grant execute on function public.ajustar_existencia_material(uuid, numeric, text) to authenticated;

-- ---------------------------------------------------------------- 3. Prenóminas
create table if not exists public.prenominas (
  id uuid primary key default gen_random_uuid(),
  inicio date not null unique,
  fin date not null,
  estado text not null default 'borrador' check (estado in ('borrador', 'cerrada')),
  pagar_horas_extra boolean not null default false,
  -- { "<empleado_id>": 150.00, ... } bonos (+) o descuentos (−) capturados a mano.
  ajustes jsonb not null default '{}'::jsonb,
  -- Foto de lo calculado al guardar: [{ empleado_id, nombre, puesto, salario_diario,
  -- pagados, laborables, faltas, retardos, horas_extra, conceptos:[...], ajuste, total }]
  filas jsonb not null default '[]'::jsonb,
  total numeric(12,2) not null default 0,
  notas text,
  creado_por uuid references public.usuarios(id) on delete set null,
  actualizado_por uuid references public.usuarios(id) on delete set null,
  cerrada_por uuid references public.usuarios(id) on delete set null,
  cerrada_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (fin = inicio + 6)
);
comment on table public.prenominas is 'Prenómina semanal guardada o cerrada (importes brutos, sin ISR ni IMSS).';

alter table public.prenominas enable row level security;
drop policy if exists lectura on public.prenominas;
create policy lectura on public.prenominas for select to authenticated
  using ((select private.current_user_role()) = 'admin_primario');
-- Sin políticas de escritura: solo por las funciones de abajo.

create or replace function public.guardar_prenomina(
  p_inicio date, p_pagar_horas_extra boolean, p_ajustes jsonb, p_filas jsonb,
  p_notas text default null, p_cerrar boolean default false)
returns public.prenominas language plpgsql security definer set search_path = ''
as $$
declare
  v_row public.prenominas;
  v_yo uuid := private.mi_usuario_id();
  v_total numeric;
begin
  if private.current_user_role() is distinct from 'admin_primario' then
    raise exception 'Solo el administrador primario guarda la prenómina' using errcode = '42501';
  end if;
  if jsonb_typeof(coalesce(p_filas, '[]'::jsonb)) <> 'array' then
    raise exception 'Las filas deben ser una lista';
  end if;

  select * into v_row from public.prenominas where inicio = p_inicio for update;
  if found and v_row.estado = 'cerrada' then
    raise exception 'La prenómina de esta semana ya está cerrada; reábrela para cambiarla';
  end if;

  select coalesce(sum((f ->> 'total')::numeric), 0) into v_total
  from jsonb_array_elements(coalesce(p_filas, '[]'::jsonb)) f;

  insert into public.prenominas as p
    (inicio, fin, estado, pagar_horas_extra, ajustes, filas, total, notas, creado_por, actualizado_por,
     cerrada_por, cerrada_at)
  values (p_inicio, p_inicio + 6, case when p_cerrar then 'cerrada' else 'borrador' end,
          coalesce(p_pagar_horas_extra, false), coalesce(p_ajustes, '{}'::jsonb), coalesce(p_filas, '[]'::jsonb),
          round(v_total, 2), nullif(trim(p_notas), ''), v_yo, v_yo,
          case when p_cerrar then v_yo end, case when p_cerrar then now() end)
  on conflict (inicio) do update set
    estado = excluded.estado,
    pagar_horas_extra = excluded.pagar_horas_extra,
    ajustes = excluded.ajustes,
    filas = excluded.filas,
    total = excluded.total,
    notas = excluded.notas,
    actualizado_por = v_yo,
    cerrada_por = excluded.cerrada_por,
    cerrada_at = excluded.cerrada_at,
    updated_at = now()
  returning * into v_row;
  return v_row;
end;
$$;

create or replace function public.reabrir_prenomina(p_inicio date)
returns public.prenominas language plpgsql security definer set search_path = ''
as $$
declare v_row public.prenominas;
begin
  if private.current_user_role() is distinct from 'admin_primario' then
    raise exception 'Solo el administrador primario reabre la prenómina' using errcode = '42501';
  end if;
  update public.prenominas
     set estado = 'borrador', cerrada_por = null, cerrada_at = null,
         actualizado_por = private.mi_usuario_id(), updated_at = now()
   where inicio = p_inicio and estado = 'cerrada'
  returning * into v_row;
  if not found then raise exception 'No hay una prenómina cerrada en esa semana'; end if;
  return v_row;
end;
$$;

revoke execute on function public.guardar_prenomina(date, boolean, jsonb, jsonb, text, boolean) from public, anon;
revoke execute on function public.reabrir_prenomina(date) from public, anon;
grant execute on function public.guardar_prenomina(date, boolean, jsonb, jsonb, text, boolean) to authenticated;
grant execute on function public.reabrir_prenomina(date) to authenticated;

-- ------------------------------------------------- 4. Capacidad de los talleres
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

-- ---------------------------------------------------------------- 5. Índices
drop index if exists public.idx_produccion_taller;
