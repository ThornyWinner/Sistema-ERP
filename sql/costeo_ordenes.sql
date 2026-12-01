-- =============================================================================
-- costeo_ordenes.sql — Costo y margen real por orden y por cliente (admin primario).
--
-- Costo de una orden = mercancía + materiales consumidos + mano de obra + indirectos.
--
--  · Mercancía: costo de compra de la prenda (comercialización, venta directa o prenda
--    lisa que luego se borda). Se captura por producto y, si cambia, por variante en
--    `costos_compra`. Al crear cada partida se congela su costo en `costos_partida`
--    (si después sube el proveedor, las órdenes viejas no cambian). Si una partida no
--    tiene costo congelado se usa el costo de compra vigente (marcado "estimado").
--    Solo aplica a comercialización y venta directa: en fabricación el costo sale de
--    materiales y mano de obra (si se borda una prenda comprada, el admin captura a mano
--    el costo de la prenda lisa en la partida). Así no se cuenta dos veces.
--  · Materiales: salidas del kárdex (`movimientos_material`) ligadas a la orden, con el
--    costo unitario del material en el momento de la salida. Una devolución al almacén
--    (entrada ligada a la orden) resta.
--  · Mano de obra: reportes de la tableta. El salario del día de cada persona
--    (salario_diario × factor_mano_obra) se reparte entre las piezas que reportó ese
--    día, en proporción. Factor por omisión 7/6: incluye el séptimo día pagado.
--  · Indirectos: % opcional sobre la suma anterior (luz, renta, depreciación…).
--
-- Venta = subtotal − descuento (sin IVA; el subtotal ya descuenta devoluciones).
--
-- Los costos NO son visibles para vendedores ni talleres: tablas con RLS de admin y
-- funciones SECURITY DEFINER que exigen admin primario.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Parámetros (una sola fila): costeo y fecha de entrega sugerida.
-- ---------------------------------------------------------------------------
create table if not exists public.parametros_produccion (
  id boolean primary key default true check (id),
  factor_mano_obra numeric(6,4) not null default 1.1667 check (factor_mano_obra between 0.5 and 3),
  indirectos_pct numeric(5,2) not null default 0 check (indirectos_pct between 0 and 100),
  dias_colchon_entrega smallint not null default 1 check (dias_colchon_entrega between 0 and 30),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.usuarios (id) on delete set null
);
comment on table public.parametros_produccion is
  'Parámetros (una fila): factor de mano de obra (salario diario × factor = costo del día), % de indirectos del costeo y días de colchón de la fecha de entrega sugerida.';
insert into public.parametros_produccion (id) values (true) on conflict do nothing;

alter table public.parametros_produccion enable row level security;
drop policy if exists lectura on public.parametros_produccion;
create policy lectura on public.parametros_produccion for select to authenticated
  using ((select private.current_user_role()) in ('admin_primario','admin_secundario'));
drop policy if exists edicion_admin on public.parametros_produccion;
create policy edicion_admin on public.parametros_produccion for update to authenticated
  using ((select private.current_user_role()) = 'admin_primario')
  with check ((select private.current_user_role()) = 'admin_primario');

-- ---------------------------------------------------------------------------
-- 2. Costo de compra por producto (variante_id null) o por variante.
-- ---------------------------------------------------------------------------
create table if not exists public.costos_compra (
  id uuid primary key default gen_random_uuid(),
  producto_id uuid not null references public.productos (id) on delete cascade,
  variante_id uuid references public.variantes_producto (id) on delete cascade,
  costo numeric(12,2) not null check (costo >= 0),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.usuarios (id) on delete set null,
  unique nulls not distinct (producto_id, variante_id)
);
comment on table public.costos_compra is
  'Costo de compra (sin IVA) de cada producto; variante_id da un costo distinto a una talla/color. Solo admins.';
create index if not exists idx_costos_compra_variante on public.costos_compra (variante_id);

alter table public.costos_compra enable row level security;
drop policy if exists lectura on public.costos_compra;
create policy lectura on public.costos_compra for select to authenticated
  using ((select private.current_user_role()) in ('admin_primario','admin_secundario'));
drop policy if exists admin_todo on public.costos_compra;
create policy admin_todo on public.costos_compra for all to authenticated
  using ((select private.current_user_role()) = 'admin_primario')
  with check ((select private.current_user_role()) = 'admin_primario');

-- ---------------------------------------------------------------------------
-- 3. Costo unitario congelado de cada partida.
-- ---------------------------------------------------------------------------
create table if not exists public.costos_partida (
  orden_detalle_id uuid primary key references public.orden_detalles (id) on delete cascade,
  costo_unitario numeric(12,2) not null check (costo_unitario >= 0),
  origen text not null default 'automatico' check (origen in ('automatico','manual')),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.usuarios (id) on delete set null
);
comment on table public.costos_partida is
  'Costo unitario de la mercancía de cada partida, congelado al venderla (automatico) o corregido por el admin (manual).';

alter table public.costos_partida enable row level security;
drop policy if exists lectura on public.costos_partida;
create policy lectura on public.costos_partida for select to authenticated
  using ((select private.current_user_role()) in ('admin_primario','admin_secundario'));
drop policy if exists admin_todo on public.costos_partida;
create policy admin_todo on public.costos_partida for all to authenticated
  using ((select private.current_user_role()) = 'admin_primario')
  with check ((select private.current_user_role()) = 'admin_primario');

-- Costo de compra vigente de una partida (variante primero, luego producto).
create or replace function private.costo_compra_vigente(p_producto uuid, p_variante uuid)
returns numeric language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (select c.costo from public.costos_compra c where p_variante is not null and c.variante_id = p_variante),
    (select c.costo from public.costos_compra c
      where c.producto_id = coalesce(p_producto, (select v.producto_id from public.variantes_producto v where v.id = p_variante))
        and c.variante_id is null))
$$;

-- Al crear una partida, congela su costo de compra (si hay).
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
revoke execute on function private.congelar_costo_partida() from public, anon, authenticated;
revoke execute on function private.costo_compra_vigente(uuid, uuid) from public, anon, authenticated;

drop trigger if exists trg_orden_detalles_costo on public.orden_detalles;
create trigger trg_orden_detalles_costo after insert on public.orden_detalles
  for each row execute function private.congelar_costo_partida();

-- ---------------------------------------------------------------------------
-- 4. Consumo de material por orden (kárdex).
-- ---------------------------------------------------------------------------
alter table public.movimientos_material
  add column if not exists orden_id uuid references public.ordenes (id) on delete set null,
  add column if not exists costo_unitario numeric(12,4),
  add column if not exists salida_id uuid references public.movimientos_material (id) on delete set null;
comment on column public.movimientos_material.orden_id is
  'Orden a la que se cargó el material (salida) o de la que regresó al almacén (entrada).';
comment on column public.movimientos_material.costo_unitario is
  'Precio unitario del material en el momento del movimiento (para el costeo de la orden).';
comment on column public.movimientos_material.salida_id is
  'En una devolución al almacén: la salida (consumo de la orden) que se está regresando.';
create index if not exists idx_movimientos_material_orden on public.movimientos_material (orden_id);
create index if not exists idx_movimientos_material_salida on public.movimientos_material (salida_id);

-- Registra la salida de material para una orden y descuenta existencias.
create or replace function public.registrar_consumo_material(
  p_orden uuid, p_material uuid, p_cantidad numeric, p_notas text default null)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_mat record;
  v_folio text;
  v_id uuid;
begin
  if private.current_user_role() is distinct from 'admin_primario' then
    raise exception 'Solo el administrador primario registra consumos de material' using errcode = '42501';
  end if;
  if p_cantidad is null or p_cantidad <= 0 then
    raise exception 'La cantidad debe ser mayor que cero';
  end if;
  select folio into v_folio from public.ordenes where id = p_orden;
  if not found then raise exception 'La orden no existe'; end if;

  select id, nombre, unidad, coalesce(stock_actual, 0) as stock, coalesce(precio_unitario, 0) as precio
    into v_mat from public.materiales where id = p_material for update;
  if not found then raise exception 'El material no existe'; end if;
  if v_mat.stock < p_cantidad then
    raise exception 'Existencia insuficiente de %: hay % %', v_mat.nombre, v_mat.stock, v_mat.unidad;
  end if;

  update public.materiales set stock_actual = v_mat.stock - p_cantidad where id = p_material;
  insert into public.movimientos_material
    (material_id, usuario_id, tipo_movimiento, cantidad, stock_anterior, stock_nuevo, motivo, orden_id, costo_unitario)
  values (p_material, private.mi_usuario_id(), 'salida', p_cantidad, v_mat.stock, v_mat.stock - p_cantidad,
          concat_ws(' · ', 'Consumo ' || v_folio, nullif(trim(p_notas), '')), p_orden, v_mat.precio)
  returning id into v_id;
  return v_id;
end;
$$;

-- Regresa al almacén lo que se cargó a la orden en una salida (total o parcial).
create or replace function public.devolver_consumo_material(p_movimiento uuid, p_cantidad numeric default null)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_mov record;
  v_devuelto numeric;
  v_cant numeric;
  v_stock numeric;
  v_id uuid;
begin
  if private.current_user_role() is distinct from 'admin_primario' then
    raise exception 'Solo el administrador primario registra devoluciones de material' using errcode = '42501';
  end if;
  select m.*, o.folio into v_mov
  from public.movimientos_material m join public.ordenes o on o.id = m.orden_id
  where m.id = p_movimiento and m.tipo_movimiento = 'salida' for update of m;
  if not found then raise exception 'El consumo no existe'; end if;

  select coalesce(sum(cantidad), 0) into v_devuelto from public.movimientos_material
  where salida_id = p_movimiento;
  v_cant := coalesce(p_cantidad, v_mov.cantidad - v_devuelto);
  if v_cant <= 0 or v_cant > v_mov.cantidad - v_devuelto then
    raise exception 'Se pueden devolver como máximo % de ese consumo', v_mov.cantidad - v_devuelto;
  end if;

  select coalesce(stock_actual, 0) into v_stock from public.materiales where id = v_mov.material_id for update;
  update public.materiales set stock_actual = v_stock + v_cant where id = v_mov.material_id;
  insert into public.movimientos_material
    (material_id, usuario_id, tipo_movimiento, cantidad, stock_anterior, stock_nuevo, motivo, orden_id, costo_unitario, salida_id)
  values (v_mov.material_id, private.mi_usuario_id(), 'entrada', v_cant, v_stock, v_stock + v_cant,
          'Devolución de ' || v_mov.folio, v_mov.orden_id, v_mov.costo_unitario, p_movimiento)
  returning id into v_id;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Captura de costos.
-- ---------------------------------------------------------------------------
-- Costo de compra de un producto (p_variante null) o de una variante; p_costo null lo borra.
create or replace function public.guardar_costo_compra(p_producto uuid, p_variante uuid, p_costo numeric)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if private.current_user_role() is distinct from 'admin_primario' then
    raise exception 'Solo el administrador primario captura costos' using errcode = '42501';
  end if;
  if p_costo is null then
    delete from public.costos_compra where producto_id = p_producto and variante_id is not distinct from p_variante;
  elsif p_costo < 0 then
    raise exception 'El costo no puede ser negativo';
  else
    insert into public.costos_compra (producto_id, variante_id, costo, updated_by)
    values (p_producto, p_variante, round(p_costo, 2), private.mi_usuario_id())
    on conflict (producto_id, variante_id)
    do update set costo = excluded.costo, updated_at = now(), updated_by = excluded.updated_by;
  end if;
end;
$$;

-- Corrige el costo unitario de una partida; p_costo null vuelve a tomar el vigente.
create or replace function public.guardar_costo_partida(p_detalle uuid, p_costo numeric)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if private.current_user_role() is distinct from 'admin_primario' then
    raise exception 'Solo el administrador primario captura costos' using errcode = '42501';
  end if;
  if p_costo is null then
    delete from public.costos_partida where orden_detalle_id = p_detalle;
  elsif p_costo < 0 then
    raise exception 'El costo no puede ser negativo';
  else
    insert into public.costos_partida (orden_detalle_id, costo_unitario, origen, updated_by)
    values (p_detalle, round(p_costo, 2), 'manual', private.mi_usuario_id())
    on conflict (orden_detalle_id)
    do update set costo_unitario = excluded.costo_unitario, origen = 'manual', updated_at = now(),
                  updated_by = excluded.updated_by;
  end if;
end;
$$;

create or replace function public.guardar_parametros_produccion(
  p_factor_mano_obra numeric, p_indirectos_pct numeric, p_dias_colchon smallint)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if private.current_user_role() is distinct from 'admin_primario' then
    raise exception 'Solo el administrador primario cambia los parámetros' using errcode = '42501';
  end if;
  update public.parametros_produccion
     set factor_mano_obra = p_factor_mano_obra, indirectos_pct = p_indirectos_pct,
         dias_colchon_entrega = p_dias_colchon, updated_at = now(), updated_by = private.mi_usuario_id()
   where id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Mano de obra repartida por orden (renglones por persona y día).
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- 7. Costeo de órdenes en un rango de fechas (fecha de creación).
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- 8. Detalle del costeo de una orden.
-- ---------------------------------------------------------------------------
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

revoke execute on function public.registrar_consumo_material(uuid, uuid, numeric, text) from public, anon;
revoke execute on function public.devolver_consumo_material(uuid, numeric) from public, anon;
revoke execute on function public.guardar_costo_compra(uuid, uuid, numeric) from public, anon;
revoke execute on function public.guardar_costo_partida(uuid, numeric) from public, anon;
revoke execute on function public.guardar_parametros_produccion(numeric, numeric, smallint) from public, anon;
revoke execute on function public.costeo_ordenes(date, date) from public, anon;
revoke execute on function public.costeo_orden(uuid) from public, anon;
grant execute on function public.registrar_consumo_material(uuid, uuid, numeric, text) to authenticated;
grant execute on function public.devolver_consumo_material(uuid, numeric) to authenticated;
grant execute on function public.guardar_costo_compra(uuid, uuid, numeric) to authenticated;
grant execute on function public.guardar_costo_partida(uuid, numeric) to authenticated;
grant execute on function public.guardar_parametros_produccion(numeric, numeric, smallint) to authenticated;
grant execute on function public.costeo_ordenes(date, date) to authenticated;
grant execute on function public.costeo_orden(uuid) to authenticated;
