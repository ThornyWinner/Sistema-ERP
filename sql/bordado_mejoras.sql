-- =============================================================================
-- bordado_mejoras.sql — Plan de mejoras del área de Bordado (diciembre de 2026).
--
--  1. Ponchado leído (ponchados_logo). Al subir un .dst/.pes/.exp/.jef el navegador lee
--     puntadas, colores, puntadas por color y medidas (src/app/lib/lectorPonchado.ts) y
--     las guarda aquí, una fila por logo. Si se cambia o se quita el archivo de ponchado
--     del logo, la lectura anterior se borra sola (ya no corresponde).
--  2. Máquinas: velocidad (puntadas por minuto), activo fijo ligado y cada cuántos
--     millones de puntadas toca servicio. Bitácora servicios_maquina (servicio, cambio de
--     agujas, reparación…) y estado_maquinas_bordado() con el contador de puntadas.
--  3. Parámetros de Bordado nuevos en parametros_diseno: jornada, eficiencia, puntadas
--     supuestas cuando el logo no las tiene, metros de hilo por millar, metros por cono y
--     entretela (material, margen y ancho del rollo).
--  4. Carga de Bordado en horas de cabeza: lo pendiente se mide en (puntadas ÷ ppm +
--     manejo) × piezas y la capacidad es cabezas activas × jornada × eficiencia. Sin
--     máquinas con cabezas, se sigue midiendo en piezas como antes. La fecha de entrega
--     sugerida acepta las puntadas de cada partida (si no vienen, usa las supuestas).
--  5. Consumo de hilo y entretela (consumos_bordado): el admin primario confirma lo que
--     calcula la pantalla y se registran las salidas en el kárdex ligadas a la orden (el
--     costeo las toma solo). Una vez por producto; se puede anular (regresa al almacén).
--  6. Piezas dañadas (mermas_produccion): se reportan en la tableta con el PIN, con causa,
--     máquina y cantidad. Si la orden tiene prendas recibidas del cliente se marca como
--     prenda del cliente y se avisa al vendedor además del admin primario.
--  7. Recepción de prendas del cliente (recepciones_prendas): conteo al entrar (folio RP)
--     y, al entregar, cuántas salen bordadas, sobrantes y dañadas.
--  8. Bono de productividad por millar de puntadas: tarifa en parametros_produccion y
--     produccion_puntadas_empleados() para la prenómina (se suma al ajuste a mano);
--     la tarifa se guarda con guardar_bono_bordado().
--  9. Costeo: en Bordado la mano de obra del día se reparte por tiempo de máquina
--     (puntadas) y no por pieza.
--
-- Requiere: diseno_biblioteca_fichas.sql, diseno_organizacion.sql, reporte_produccion.sql,
-- diseno_rondas_bordado_plantillas.sql, costeo_ordenes.sql, costeo_ajustes.sql,
-- carga_talleres.sql, entradas_material_prenomina.sql y aprobacion_disenos.sql.
-- activo_fijo.sql es opcional (sin él la máquina no se liga a un activo).
-- Se puede ejecutar más de una vez.
-- =============================================================================

-- =================================================================== 1. ponchado leído
create table if not exists public.ponchados_logo (
  logo_id uuid primary key references public.logos_cliente(id) on delete cascade,
  -- Ruta del archivo que se leyó (debe ser el ponchado actual del logo).
  archivo text not null,
  formato text not null check (formato in ('dst', 'pes', 'exp', 'jef')),
  puntadas integer not null check (puntadas between 1 and 2000000),
  colores smallint not null check (colores between 1 and 99),
  puntadas_por_color integer[] not null
    check (cardinality(puntadas_por_color) = colores and 0 < all (puntadas_por_color)),
  ancho_mm numeric(7, 1) not null check (ancho_mm between 0 and 2000),
  alto_mm numeric(7, 1) not null check (alto_mm between 0 and 2000),
  saltos integer not null default 0 check (saltos >= 0),
  recortes integer not null default 0 check (recortes >= 0),
  leido_por uuid references public.usuarios(id) on delete set null,
  updated_at timestamptz not null default now()
);
comment on table public.ponchados_logo is
  'Datos leídos del archivo de ponchado de cada logo: puntadas, colores, puntadas por color (orden de bordado), medidas en mm, saltos y recortes.';
create index if not exists ponchados_logo_leido_por_idx on public.ponchados_logo (leido_por);

-- Solo se guarda la lectura del ponchado vigente del logo; quién y cuándo los pone la BD.
create or replace function private.validar_ponchado_logo()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.logos_cliente l
                 where l.id = new.logo_id and l.archivo_ponchado = new.archivo) then
    raise exception 'La lectura no corresponde al archivo de ponchado actual del logo';
  end if;
  new.leido_por := private.mi_usuario_id();
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists trg_ponchados_logo_validar on public.ponchados_logo;
create trigger trg_ponchados_logo_validar before insert or update on public.ponchados_logo
  for each row execute function private.validar_ponchado_logo();

-- Si cambia o se quita el ponchado del logo, la lectura anterior ya no sirve.
create or replace function private.limpiar_ponchado_logo()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.ponchados_logo p
   where p.logo_id = new.id and p.archivo is distinct from new.archivo_ponchado;
  return null;
end;
$$;
drop trigger if exists trg_logos_cliente_ponchado on public.logos_cliente;
create trigger trg_logos_cliente_ponchado after update of archivo_ponchado on public.logos_cliente
  for each row when (old.archivo_ponchado is distinct from new.archivo_ponchado)
  execute function private.limpiar_ponchado_logo();

alter table public.ponchados_logo enable row level security;
drop policy if exists lectura on public.ponchados_logo;
create policy lectura on public.ponchados_logo for select to authenticated
  using ((select private.puede_ver_logo(logo_id)));
drop policy if exists alta on public.ponchados_logo;
create policy alta on public.ponchados_logo for insert to authenticated
  with check ((select private.edita_logos()));
drop policy if exists edicion on public.ponchados_logo;
create policy edicion on public.ponchados_logo for update to authenticated
  using ((select private.edita_logos())) with check ((select private.edita_logos()));
drop policy if exists baja on public.ponchados_logo;
create policy baja on public.ponchados_logo for delete to authenticated
  using ((select private.edita_logos()));
revoke all on public.ponchados_logo from anon, authenticated;
grant select, insert, update, delete on public.ponchados_logo to authenticated;

-- Puntadas de bordado de un producto de la orden: suma de sus logos de bordado.
create or replace function private.puntadas_detalle(p_detalle uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select nullif(sum(l.puntadas), 0)::integer
  from public.orden_detalle_logos x
  join public.logos_cliente l on l.id = x.logo_id
  where x.orden_detalle_id = p_detalle and l.tecnica = 'bordado' and l.puntadas > 0
$$;
revoke execute on function private.puntadas_detalle(uuid) from public, anon, authenticated;

-- =================================================================== 2. máquinas
alter table public.maquinas
  add column if not exists ppm integer check (ppm is null or ppm between 100 and 2000),
  add column if not exists servicio_cada_millones numeric(6, 1)
    check (servicio_cada_millones is null or servicio_cada_millones > 0);
comment on column public.maquinas.ppm is
  'Puntadas por minuto a las que trabaja la bordadora (vacío = la de Ajustes de Diseño).';
comment on column public.maquinas.servicio_cada_millones is
  'Cada cuántos millones de puntadas toca servicio (vacío = sin aviso).';

-- Activo fijo ligado (solo si existe el módulo de activo fijo).
do $$
begin
  if to_regclass('public.activos') is not null then
    alter table public.maquinas add column if not exists activo_id uuid references public.activos(id) on delete set null;
    create index if not exists maquinas_activo_idx on public.maquinas (activo_id);
    comment on column public.maquinas.activo_id is 'Activo fijo de la máquina (costo, depreciación, número de serie).';
  end if;
end;
$$;

create table if not exists public.servicios_maquina (
  id uuid primary key default gen_random_uuid(),
  maquina_id uuid not null references public.maquinas(id) on delete cascade,
  fecha date not null default private.hoy_local(),
  tipo text not null check (tipo in ('servicio', 'agujas', 'reparacion', 'limpieza', 'otro')),
  descripcion text check (descripcion is null or char_length(descripcion) <= 500),
  costo numeric(12, 2) check (costo is null or costo >= 0),
  horas_paro numeric(6, 1) check (horas_paro is null or horas_paro between 0 and 2000),
  -- El servicio completo reinicia el contador de puntadas para el siguiente aviso.
  reinicia_contador boolean not null default false,
  registrado_por uuid references public.usuarios(id) on delete set null default private.mi_usuario_id(),
  created_at timestamptz not null default now(),
  check (tipo <> 'otro' or descripcion is not null)
);
comment on table public.servicios_maquina is
  'Bitácora de mantenimiento de las máquinas: servicio, cambio de agujas, reparación (costo y horas paradas).';
create index if not exists servicios_maquina_maquina_idx on public.servicios_maquina (maquina_id, fecha desc);
create index if not exists servicios_maquina_registrado_idx on public.servicios_maquina (registrado_por);

alter table public.servicios_maquina enable row level security;
drop policy if exists lectura on public.servicios_maquina;
create policy lectura on public.servicios_maquina for select to authenticated
  using ((select private.current_user_role()) in ('admin_primario', 'admin_secundario'));
drop policy if exists admin_todo on public.servicios_maquina;
create policy admin_todo on public.servicios_maquina for all to authenticated
  using ((select private.current_user_role()) = 'admin_primario')
  with check ((select private.current_user_role()) = 'admin_primario');
revoke all on public.servicios_maquina from anon, authenticated;
grant select, insert, update, delete on public.servicios_maquina to authenticated;

-- Contador de cada bordadora: puntadas de la máquina (piezas × puntadas ÷ cabezas, como
-- su contador) en total y desde el último servicio que reinicia el contador.
create or replace function public.estado_maquinas_bordado()
returns table (
  maquina_id uuid, nombre text, cabezas smallint, ppm integer, activo boolean,
  servicio_cada_millones numeric, ultimo_servicio date, puntadas_total bigint,
  puntadas_desde_servicio bigint, piezas_sin_puntadas bigint, horas_paro_30d numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if private.current_user_role() not in ('admin_primario', 'admin_secundario') then
    raise exception 'Solo los administradores consultan el estado de las máquinas' using errcode = '42501';
  end if;
  return query
  with ult as (
    select s.maquina_id, max(s.fecha) as fecha
    from public.servicios_maquina s where s.reinicia_contador group by s.maquina_id
  ),
  trabajo as (
    select p.maquina_id, r.fecha, p.cantidad, private.puntadas_detalle(pt.orden_detalle_id) as pts
    from public.reporte_produccion_partidas p
    join public.reportes_produccion r on r.id = p.reporte_id
    left join public.produccion_taller pt on pt.id = p.produccion_taller_id
    where p.tipo = 'piezas' and p.maquina_id is not null
  )
  select m.id, m.nombre, m.cabezas, m.ppm, m.activo, m.servicio_cada_millones, u.fecha,
         coalesce(sum(w.cantidad::bigint * w.pts / greatest(coalesce(m.cabezas, 1), 1)), 0)::bigint,
         coalesce(sum(w.cantidad::bigint * w.pts / greatest(coalesce(m.cabezas, 1), 1))
                  filter (where u.fecha is null or w.fecha > u.fecha), 0)::bigint,
         coalesce(sum(w.cantidad) filter (where w.pts is null), 0)::bigint,
         coalesce((select sum(s.horas_paro) from public.servicios_maquina s
                   where s.maquina_id = m.id and s.fecha >= private.hoy_local() - 30), 0)
  from public.maquinas m
  join public.talleres t on t.id = m.taller_id and t.nombre = 'bordado'
  left join ult u on u.maquina_id = m.id
  left join trabajo w on w.maquina_id = m.id
  group by m.id, m.nombre, m.cabezas, m.ppm, m.activo, m.servicio_cada_millones, u.fecha, m.orden
  order by m.orden, m.nombre;
end;
$$;
revoke execute on function public.estado_maquinas_bordado() from public, anon;
grant execute on function public.estado_maquinas_bordado() to authenticated;

-- =================================================================== 3. parámetros
alter table public.parametros_diseno
  add column if not exists bordado_horas_jornada numeric(4, 1) not null default 8
    check (bordado_horas_jornada between 1 and 24),
  add column if not exists bordado_eficiencia_pct smallint not null default 70
    check (bordado_eficiencia_pct between 10 and 100),
  add column if not exists bordado_puntadas_omision integer not null default 8000
    check (bordado_puntadas_omision between 0 and 200000),
  add column if not exists bordado_metros_millar numeric(5, 2) not null default 5
    check (bordado_metros_millar between 0.5 and 50),
  add column if not exists bordado_metros_cono integer not null default 5000
    check (bordado_metros_cono between 100 and 100000),
  add column if not exists bordado_entretela_material uuid references public.materiales(id) on delete set null,
  add column if not exists bordado_entretela_margen_cm numeric(4, 1) not null default 2
    check (bordado_entretela_margen_cm between 0 and 20),
  add column if not exists bordado_entretela_ancho_cm numeric(6, 1) not null default 100
    check (bordado_entretela_ancho_cm between 10 and 500);
create index if not exists parametros_diseno_entretela_idx on public.parametros_diseno (bordado_entretela_material);
comment on column public.parametros_diseno.bordado_eficiencia_pct is
  'Parte de la jornada en que las bordadoras realmente bordan (cambios de aro, de hilo, recortes…).';
comment on column public.parametros_diseno.bordado_puntadas_omision is
  'Puntadas que se suponen por pieza cuando el producto no tiene logos de bordado con puntadas.';

create or replace function public.parametros_diseno_actuales()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_rol text := private.current_user_role();
  p public.parametros_diseno%rowtype;
begin
  if v_rol is null then
    raise exception 'Sin sesión' using errcode = '42501';
  end if;
  select * into p from public.parametros_diseno where id;
  return jsonb_build_object(
    'rondas_incluidas', p.rondas_incluidas,
    'precio_ronda_extra', p.precio_ronda_extra,
    'bordado_ppm', p.bordado_ppm,
    'bordado_minutos_manejo', p.bordado_minutos_manejo,
    'bordado_cabezas', p.bordado_cabezas,
    'bordado_precio_millar', p.bordado_precio_millar,
    'bordado_precio_minimo', p.bordado_precio_minimo,
    'bordado_descuentos', p.bordado_descuentos,
    'bordado_costo_minuto', case when v_rol in ('admin_primario', 'admin_secundario') then p.bordado_costo_minuto end,
    'bordado_horas_jornada', p.bordado_horas_jornada,
    'bordado_eficiencia_pct', p.bordado_eficiencia_pct,
    'bordado_puntadas_omision', p.bordado_puntadas_omision,
    'bordado_metros_millar', p.bordado_metros_millar,
    'bordado_metros_cono', p.bordado_metros_cono,
    'bordado_entretela_material', p.bordado_entretela_material,
    'bordado_entretela_margen_cm', p.bordado_entretela_margen_cm,
    'bordado_entretela_ancho_cm', p.bordado_entretela_ancho_cm,
    'updated_at', p.updated_at);
end;
$$;
revoke execute on function public.parametros_diseno_actuales() from public, anon;
grant execute on function public.parametros_diseno_actuales() to authenticated;

create or replace function public.guardar_parametros_diseno(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_desc jsonb;
  v_entretela uuid;
begin
  if private.current_user_role() is distinct from 'admin_primario' then
    raise exception 'Solo el administrador primario cambia los parámetros de Diseño' using errcode = '42501';
  end if;
  -- Descuentos: [{desde ≥ 2, pct 0–90}], sin repetir «desde», ordenados.
  if p ? 'bordado_descuentos' then
    if jsonb_typeof(p -> 'bordado_descuentos') <> 'array' then
      raise exception 'Los descuentos deben ser una lista';
    end if;
    if exists (select 1 from jsonb_array_elements(p -> 'bordado_descuentos') x
               where jsonb_typeof(x) <> 'object'
                  or (x ->> 'desde') !~ '^[0-9]{1,6}$' or (x ->> 'desde')::int < 2
                  or (x ->> 'pct') !~ '^[0-9]{1,2}(\.[0-9]{1,2})?$' or (x ->> 'pct')::numeric > 90) then
      raise exception 'Cada descuento necesita «desde» (2 piezas o más) y un porcentaje de 0 a 90';
    end if;
    select coalesce(jsonb_agg(jsonb_build_object('desde', (x ->> 'desde')::int, 'pct', (x ->> 'pct')::numeric)
                              order by (x ->> 'desde')::int), '[]'::jsonb)
      into v_desc
    from jsonb_array_elements(p -> 'bordado_descuentos') x;
    if (select count(distinct d ->> 'desde') from jsonb_array_elements(v_desc) d) <> jsonb_array_length(v_desc) then
      raise exception 'Hay dos descuentos con la misma cantidad mínima';
    end if;
  end if;
  if p ? 'bordado_entretela_material' then
    v_entretela := nullif(p ->> 'bordado_entretela_material', '')::uuid;
    if v_entretela is not null and not exists (select 1 from public.materiales where id = v_entretela) then
      raise exception 'El material de entretela no existe';
    end if;
  end if;

  update public.parametros_diseno set
    rondas_incluidas = coalesce((p ->> 'rondas_incluidas')::smallint, rondas_incluidas),
    precio_ronda_extra = coalesce((p ->> 'precio_ronda_extra')::numeric, precio_ronda_extra),
    bordado_ppm = coalesce((p ->> 'bordado_ppm')::integer, bordado_ppm),
    bordado_minutos_manejo = coalesce((p ->> 'bordado_minutos_manejo')::numeric, bordado_minutos_manejo),
    bordado_cabezas = coalesce((p ->> 'bordado_cabezas')::smallint, bordado_cabezas),
    bordado_precio_millar = coalesce((p ->> 'bordado_precio_millar')::numeric, bordado_precio_millar),
    bordado_precio_minimo = coalesce((p ->> 'bordado_precio_minimo')::numeric, bordado_precio_minimo),
    bordado_descuentos = coalesce(v_desc, bordado_descuentos),
    bordado_costo_minuto = coalesce((p ->> 'bordado_costo_minuto')::numeric, bordado_costo_minuto),
    bordado_horas_jornada = coalesce((p ->> 'bordado_horas_jornada')::numeric, bordado_horas_jornada),
    bordado_eficiencia_pct = coalesce((p ->> 'bordado_eficiencia_pct')::smallint, bordado_eficiencia_pct),
    bordado_puntadas_omision = coalesce((p ->> 'bordado_puntadas_omision')::integer, bordado_puntadas_omision),
    bordado_metros_millar = coalesce((p ->> 'bordado_metros_millar')::numeric, bordado_metros_millar),
    bordado_metros_cono = coalesce((p ->> 'bordado_metros_cono')::integer, bordado_metros_cono),
    bordado_entretela_material = case when p ? 'bordado_entretela_material' then v_entretela else bordado_entretela_material end,
    bordado_entretela_margen_cm = coalesce((p ->> 'bordado_entretela_margen_cm')::numeric, bordado_entretela_margen_cm),
    bordado_entretela_ancho_cm = coalesce((p ->> 'bordado_entretela_ancho_cm')::numeric, bordado_entretela_ancho_cm),
    updated_at = now(),
    updated_by = private.mi_usuario_id()
  where id;
  return public.parametros_diseno_actuales();
end;
$$;
revoke execute on function public.guardar_parametros_diseno(jsonb) from public, anon;
grant execute on function public.guardar_parametros_diseno(jsonb) to authenticated;

-- Minutos de una pieza en una cabeza (puntadas ÷ ppm + manejo). Sin puntadas: las supuestas.
create or replace function private.minutos_bordado(p_puntadas integer)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(p_puntadas, p.bordado_puntadas_omision)::numeric / greatest(p.bordado_ppm, 1) + p.bordado_minutos_manejo
  from public.parametros_diseno p where p.id
$$;
revoke execute on function private.minutos_bordado(integer) from public, anon, authenticated;

-- =================================================================== 4. carga de talleres
create or replace function private.carga_talleres()
returns table (
  taller_id uuid, taller text, unidad text, partidas_pendientes integer, pendiente numeric,
  capacidad_reportada numeric, dias_reportados integer, capacidad_terminadas numeric, dias_terminadas integer,
  capacidad_manual numeric, capacidad numeric, fuente text, dias_cola numeric)
language sql stable security definer set search_path = ''
as $$
  with hoy as (select private.hoy_local() as d),
  vivas as (
    select pt.taller_id, tl.nombre as taller, d.id as detalle,
           greatest(d.cantidad - d.cantidad_devuelta - coalesce(pt.piezas_hechas, 0), 0)::numeric as faltan
    from public.produccion_taller pt
    join public.talleres tl on tl.id = pt.taller_id
    join public.orden_detalles d on d.id = pt.orden_detalle_id
    join public.ordenes o on o.id = d.orden_id
    left join public.estados_orden eo on eo.id = o.estado_id
    where coalesce(pt.estado, 'pending') <> 'completed'
      and coalesce(eo.nombre, '') not in ('Cancelada', 'Entregada')
  ),
  cola as (
    select taller_id, count(*)::integer as partidas, sum(faltan) as piezas,
           -- Horas de cabeza (solo en Bordado): piezas × minutos de cada una.
           sum(case when taller = 'bordado'
                    then faltan * private.minutos_bordado(private.puntadas_detalle(detalle)) end) / 60 as horas
    from vivas group by taller_id
  ),
  -- Capacidad de Bordado por máquinas: cabezas activas × jornada × eficiencia.
  maquinas as (
    select m.taller_id,
           sum(m.cabezas)::numeric * max(p.bordado_horas_jornada) * max(p.bordado_eficiencia_pct) / 100 as horas_dia
    from public.maquinas m
    cross join public.parametros_diseno p
    where m.activo and m.cabezas > 0 and p.id
    group by m.taller_id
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
           (t.nombre = 'bordado' and mq.horas_dia > 0) as por_horas,
           mq.horas_dia,
           coalesce(c.partidas, 0) as partidas,
           c.horas,
           case when t.nombre = 'diseno' then coalesce(c.partidas, 0)::numeric else coalesce(c.piezas, 0) end as piezas_pend,
           case when t.nombre <> 'diseno' and r.dias >= 3 then round(r.piezas / r.dias, 1) end as cap_rep,
           coalesce(r.dias, 0) as dias_rep,
           case when tm.dias > 0 then round((case when t.nombre = 'diseno' then tm.partidas else tm.piezas end) / tm.dias, 1) end as cap_term,
           coalesce(tm.dias, 0) as dias_term
    from public.talleres t
    left join cola c on c.taller_id = t.id
    left join maquinas mq on mq.taller_id = t.id
    left join reportado r on r.taller_id = t.id
    left join terminadas tm on tm.taller_id = t.id
  ),
  elegida as (
    select calc.*,
           case when por_horas then 'horas' when nombre = 'diseno' then 'diseños' else 'piezas' end as unidad,
           case when por_horas then round(coalesce(horas, 0), 1) else piezas_pend end as pendiente,
           -- Bordado con máquinas: capacidad por máquinas. Los demás: la fija o la mayor medida.
           case when por_horas then round(horas_dia, 1)
                else coalesce(capacidad_diaria, greatest(cap_rep, cap_term)) end as cap
    from calc
  )
  select id, nombre, unidad, partidas, pendiente, cap_rep, dias_rep, cap_term, dias_term, capacidad_diaria,
         cap,
         case when por_horas then 'maquinas'
              when capacidad_diaria is not null then 'manual'
              when cap_rep is not null and cap_rep >= coalesce(cap_term, 0) then 'tableta'
              when cap_term is not null then 'terminadas' end,
         case when cap > 0 then round(pendiente / cap, 1) end
  from elegida
  order by array_position(array['diseno','sublimacion','corte','costura','bordado'], nombre)
$$;
revoke execute on function private.carga_talleres() from public, anon, authenticated;

-- Fecha de entrega sugerida. p_partidas: [{ "talleres": [...], "cantidad": 20, "puntadas": 8500 }, …]
-- ("puntadas" es opcional: sin ella, Bordado usa las puntadas supuestas).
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
    if v_carga -> v_taller ->> 'unidad' = 'horas' then
      -- Bordado por máquinas: horas de cabeza de las partidas nuevas.
      select coalesce(sum(greatest((x ->> 'cantidad')::numeric, 0)
                          * private.minutos_bordado(nullif(x ->> 'puntadas', '')::numeric::integer)) / 60, 0)
        into v_nuevas
      from jsonb_array_elements(coalesce(p_partidas, '[]'::jsonb)) x
      where x -> 'talleres' ? v_taller;
    else
      select case when v_taller = 'diseno' then count(*)::numeric
                  else coalesce(sum(greatest((x ->> 'cantidad')::numeric, 0)), 0) end
        into v_nuevas
      from jsonb_array_elements(coalesce(p_partidas, '[]'::jsonb)) x
      where x -> 'talleres' ? v_taller;
    end if;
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
      'taller', v_taller, 'unidad', v_c.unidad, 'nuevas', round(v_nuevas, 1),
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
revoke execute on function public.sugerir_fecha_entrega(jsonb) from public, anon;
grant execute on function public.sugerir_fecha_entrega(jsonb) to authenticated;

-- =================================================================== 5. consumo de hilo
create table if not exists public.consumos_bordado (
  orden_detalle_id uuid primary key references public.orden_detalles(id) on delete cascade,
  orden_id uuid not null references public.ordenes(id) on delete cascade,
  -- Salidas del kárdex que se generaron (para anularlas).
  movimientos uuid[] not null default '{}',
  -- Lo que se registró: [{material_id, material, cantidad, unidad, nota}].
  detalle jsonb not null default '[]'::jsonb check (jsonb_typeof(detalle) = 'array'),
  registrado_por uuid references public.usuarios(id) on delete set null,
  created_at timestamptz not null default now()
);
comment on table public.consumos_bordado is
  'Consumo de hilo y entretela registrado por producto bordado (una vez por producto; sus salidas están en movimientos_material).';
create index if not exists consumos_bordado_orden_idx on public.consumos_bordado (orden_id);
create index if not exists consumos_bordado_registrado_idx on public.consumos_bordado (registrado_por);

alter table public.consumos_bordado enable row level security;
drop policy if exists lectura on public.consumos_bordado;
create policy lectura on public.consumos_bordado for select to authenticated
  using ((select private.puede_ver_orden(orden_id)));
revoke all on public.consumos_bordado from anon, authenticated;
grant select on public.consumos_bordado to authenticated;

-- p_lineas: [{ "material_id": uuid, "cantidad": 0.35, "nota": "Madeira 1147 rojo · 1,750 m" }, …]
create or replace function public.registrar_consumo_bordado(p_detalle uuid, p_lineas jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_orden uuid;
  v_l jsonb;
  v_cant numeric;
  v_mat record;
  v_ids uuid[] := '{}';
  v_det jsonb := '[]'::jsonb;
begin
  if private.current_user_role() is distinct from 'admin_primario' then
    raise exception 'Solo el administrador primario registra consumos de material' using errcode = '42501';
  end if;
  select d.orden_id into v_orden
  from public.orden_detalles d
  join public.produccion_taller pt on pt.orden_detalle_id = d.id
  join public.talleres t on t.id = pt.taller_id and t.nombre = 'bordado'
  where d.id = p_detalle;
  if v_orden is null then
    raise exception 'Este producto no pasa por Bordado';
  end if;
  if exists (select 1 from public.consumos_bordado where orden_detalle_id = p_detalle) then
    raise exception 'El consumo de este producto ya se registró (anúlalo primero si hay que corregirlo)';
  end if;
  if p_lineas is null or jsonb_typeof(p_lineas) <> 'array' or jsonb_array_length(p_lineas) = 0 then
    raise exception 'No hay materiales que registrar';
  end if;
  if jsonb_array_length(p_lineas) > 40 then
    raise exception 'Demasiados renglones (máximo 40)';
  end if;

  for v_l in select * from jsonb_array_elements(p_lineas) loop
    v_cant := round((v_l ->> 'cantidad')::numeric, 2);
    if v_cant is null or v_cant <= 0 then
      continue;  -- renglón en cero: no se registra
    end if;
    select id, nombre, unidad into v_mat from public.materiales where id = (v_l ->> 'material_id')::uuid;
    if not found then
      raise exception 'Uno de los materiales ya no existe';
    end if;
    v_ids := v_ids || public.registrar_consumo_material(
      v_orden, v_mat.id, v_cant,
      left(concat_ws(' · ', 'Bordado', nullif(btrim(coalesce(v_l ->> 'nota', '')), '')), 300));
    v_det := v_det || jsonb_build_object('material_id', v_mat.id, 'material', v_mat.nombre, 'cantidad', v_cant,
                                         'unidad', v_mat.unidad, 'nota', left(v_l ->> 'nota', 200));
  end loop;
  if cardinality(v_ids) = 0 then
    raise exception 'Todas las cantidades están en cero';
  end if;

  insert into public.consumos_bordado (orden_detalle_id, orden_id, movimientos, detalle, registrado_por)
  values (p_detalle, v_orden, v_ids, v_det, private.mi_usuario_id());
  return jsonb_build_object('movimientos', cardinality(v_ids), 'detalle', v_det);
end;
$$;
revoke execute on function public.registrar_consumo_bordado(uuid, jsonb) from public, anon;
grant execute on function public.registrar_consumo_bordado(uuid, jsonb) to authenticated;

-- Anula el consumo: regresa al almacén lo que quede de cada salida y borra el registro.
create or replace function public.anular_consumo_bordado(p_detalle uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.consumos_bordado%rowtype;
  v_mov uuid;
  v_resta numeric;
begin
  if private.current_user_role() is distinct from 'admin_primario' then
    raise exception 'Solo el administrador primario anula consumos de material' using errcode = '42501';
  end if;
  select * into v_c from public.consumos_bordado where orden_detalle_id = p_detalle for update;
  if not found then
    raise exception 'Este producto no tiene consumo registrado';
  end if;
  foreach v_mov in array v_c.movimientos loop
    select m.cantidad - coalesce((select sum(e.cantidad) from public.movimientos_material e where e.salida_id = m.id), 0)
      into v_resta
    from public.movimientos_material m where m.id = v_mov;
    if v_resta > 0 then
      perform public.devolver_consumo_material(v_mov, v_resta);
    end if;
  end loop;
  delete from public.consumos_bordado where orden_detalle_id = p_detalle;
end;
$$;
revoke execute on function public.anular_consumo_bordado(uuid) from public, anon;
grant execute on function public.anular_consumo_bordado(uuid) to authenticated;

-- =================================================================== 7. prendas del cliente
-- (va antes de las mermas: la merma se marca como prenda del cliente si la orden tiene recepción)
create sequence if not exists public.recepciones_prendas_folio_seq;

create table if not exists public.recepciones_prendas (
  id uuid primary key default gen_random_uuid(),
  folio text not null unique default ('RP-' || lpad(nextval('public.recepciones_prendas_folio_seq')::text, 5, '0')),
  orden_id uuid not null references public.ordenes(id) on delete cascade,
  fecha date not null default private.hoy_local(),
  descripcion text not null check (char_length(btrim(descripcion)) between 1 and 300),
  cantidad integer not null check (cantidad between 1 and 100000),
  entrego text check (entrego is null or char_length(entrego) <= 120),
  notas text check (notas is null or char_length(notas) <= 500),
  -- Cierre al entregar el pedido: cuántas salen bordadas, sobrantes sin bordar y dañadas.
  entregadas integer check (entregadas is null or entregadas >= 0),
  sobrantes integer check (sobrantes is null or sobrantes >= 0),
  danadas integer check (danadas is null or danadas >= 0),
  fecha_cierre date,
  recibio_cierre text check (recibio_cierre is null or char_length(recibio_cierre) <= 120),
  recibido_por uuid references public.usuarios(id) on delete set null default private.mi_usuario_id(),
  created_at timestamptz not null default now(),
  check ((fecha_cierre is null) = (entregadas is null))
);
comment on table public.recepciones_prendas is
  'Prendas que trae el cliente para bordar: conteo al recibirlas (folio RP) y al entregarlas (bordadas, sobrantes, dañadas).';
create index if not exists recepciones_prendas_orden_idx on public.recepciones_prendas (orden_id);
create index if not exists recepciones_prendas_recibido_idx on public.recepciones_prendas (recibido_por);

-- Quién captura recepciones: admins y el vendedor de la orden.
create or replace function private.edita_recepcion(p_orden uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when private.current_user_role() in ('admin_primario', 'admin_secundario') then true
    when private.current_user_role() = 'vendedor' then private.puede_ver_orden(p_orden)
    else false end
$$;
revoke execute on function private.edita_recepcion(uuid) from public, anon;
grant execute on function private.edita_recepcion(uuid) to authenticated;

alter table public.recepciones_prendas enable row level security;
drop policy if exists lectura on public.recepciones_prendas;
create policy lectura on public.recepciones_prendas for select to authenticated
  using ((select private.puede_ver_orden(orden_id)));
drop policy if exists alta on public.recepciones_prendas;
create policy alta on public.recepciones_prendas for insert to authenticated
  with check ((select private.edita_recepcion(orden_id)));
drop policy if exists edicion on public.recepciones_prendas;
create policy edicion on public.recepciones_prendas for update to authenticated
  using ((select private.edita_recepcion(orden_id))) with check ((select private.edita_recepcion(orden_id)));
drop policy if exists baja on public.recepciones_prendas;
create policy baja on public.recepciones_prendas for delete to authenticated
  using ((select private.current_user_role()) = 'admin_primario');
revoke all on public.recepciones_prendas from anon, authenticated;
grant select, insert, update, delete on public.recepciones_prendas to authenticated;
grant usage on sequence public.recepciones_prendas_folio_seq to authenticated;

-- El folio, quién recibió y la orden no se cambian después.
create or replace function private.proteger_recepcion()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    new.folio := old.folio;
    new.orden_id := old.orden_id;
    new.recibido_por := old.recibido_por;
    new.created_at := old.created_at;
  else
    new.recibido_por := private.mi_usuario_id();
  end if;
  return new;
end;
$$;
drop trigger if exists trg_recepciones_prendas_proteger on public.recepciones_prendas;
create trigger trg_recepciones_prendas_proteger before insert or update on public.recepciones_prendas
  for each row execute function private.proteger_recepcion();

-- =================================================================== 6. piezas dañadas
create table if not exists public.mermas_produccion (
  id uuid primary key default gen_random_uuid(),
  taller text not null check (taller in ('sublimacion', 'corte', 'costura', 'bordado')),
  orden_detalle_id uuid references public.orden_detalles(id) on delete set null,
  orden_id uuid references public.ordenes(id) on delete set null,
  produccion_taller_id uuid references public.produccion_taller(id) on delete set null,
  empleado_id uuid references public.empleados(id) on delete set null,
  maquina_id uuid references public.maquinas(id) on delete set null,
  cantidad integer not null check (cantidad between 1 and 1000),
  causa text not null check (causa in ('perforada', 'registro', 'hilo', 'posicion', 'mancha', 'maquina', 'otro')),
  prenda_cliente boolean not null default false,
  descripcion text check (descripcion is null or char_length(descripcion) <= 500),
  fecha date not null default private.hoy_local(),
  origen text not null default 'tableta' check (origen in ('tableta', 'captura')),
  reportado_por uuid references public.usuarios(id) on delete set null,
  created_at timestamptz not null default now(),
  check (causa <> 'otro' or descripcion is not null)
);
comment on table public.mermas_produccion is
  'Piezas dañadas en producción (se reportan en la tableta): causa, máquina, persona y si la prenda era del cliente.';
create index if not exists mermas_produccion_detalle_idx on public.mermas_produccion (orden_detalle_id);
create index if not exists mermas_produccion_orden_idx on public.mermas_produccion (orden_id);
create index if not exists mermas_produccion_pt_idx on public.mermas_produccion (produccion_taller_id);
create index if not exists mermas_produccion_empleado_idx on public.mermas_produccion (empleado_id, fecha);
create index if not exists mermas_produccion_maquina_idx on public.mermas_produccion (maquina_id);
create index if not exists mermas_produccion_reportado_idx on public.mermas_produccion (reportado_por);
create index if not exists mermas_produccion_fecha_idx on public.mermas_produccion (fecha desc);

alter table public.mermas_produccion enable row level security;
drop policy if exists lectura on public.mermas_produccion;
create policy lectura on public.mermas_produccion for select to authenticated
  using ((select private.current_user_role()) in ('admin_primario', 'admin_secundario')
         or (orden_id is not null and (select private.puede_ver_orden(orden_id))));
drop policy if exists baja on public.mermas_produccion;
create policy baja on public.mermas_produccion for delete to authenticated
  using ((select private.current_user_role()) = 'admin_primario');
revoke all on public.mermas_produccion from anon, authenticated;
grant select, delete on public.mermas_produccion to authenticated;

create or replace function private.texto_causa_merma(p_causa text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_causa
    when 'perforada' then 'Prenda perforada o rota'
    when 'registro' then 'Bordado movido (fuera de registro)'
    when 'hilo' then 'Hilo roto o puntadas sueltas'
    when 'posicion' then 'Logo chueco o en otro lugar'
    when 'mancha' then 'Mancha o quemada'
    when 'maquina' then 'Falla de la máquina'
    else 'Otro' end
$$;

-- Desde la tableta (con PIN) o captura del admin primario (p_pin null).
create or replace function public.reportar_merma(
  p_taller text,
  p_empleado uuid,
  p_pin text,
  p_trabajo uuid,
  p_cantidad integer,
  p_causa text,
  p_maquina uuid default null,
  p_descripcion text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_t public.talleres%rowtype := private.taller_tableta(p_taller);
  v_e public.empleados%rowtype;
  v_pt public.produccion_taller%rowtype;
  v_error text;
  v_desc text := nullif(regexp_replace(btrim(coalesce(p_descripcion, '')), '\s+', ' ', 'g'), '');
  v_orden record;
  v_cliente boolean;
  v_id uuid;
  v_captura boolean := p_pin is null and private.current_user_role() = 'admin_primario';
begin
  select * into v_e from public.empleados
   where id = p_empleado and taller_id = v_t.id and activo and fecha_baja is null;
  if v_e.id is null then
    raise exception 'Esta persona no está dada de alta en este taller.';
  end if;
  if not v_captura then
    v_error := private.revisar_pin(v_e.id, p_pin);
    if v_error is not null then
      return jsonb_build_object('ok', false, 'error', v_error);
    end if;
  end if;

  if p_cantidad is null or p_cantidad < 1 or p_cantidad > 1000 then
    raise exception 'Pon cuántas piezas se dañaron (de 1 a 1,000).';
  end if;
  if p_causa is null or p_causa not in ('perforada', 'registro', 'hilo', 'posicion', 'mancha', 'maquina', 'otro') then
    raise exception 'Elige qué le pasó a la pieza.';
  end if;
  if p_causa = 'otro' and v_desc is null then
    raise exception 'Escribe qué le pasó a la pieza.';
  end if;
  if char_length(coalesce(v_desc, '')) > 500 then
    raise exception 'La nota es muy larga (máximo 500 letras).';
  end if;
  if p_maquina is not null and not exists (select 1 from public.maquinas where id = p_maquina and taller_id = v_t.id) then
    raise exception 'La máquina no es de este taller.';
  end if;

  select * into v_pt from public.produccion_taller where id = p_trabajo and taller_id = v_t.id;
  if v_pt.id is null then
    raise exception 'Este trabajo no es de este taller.';
  end if;
  select o.id, o.folio, o.vendedor_id, eo.nombre as estado, coalesce(d.descripcion, pr.nombre, 'Producto') as producto
    into v_orden
  from public.orden_detalles d
  join public.ordenes o on o.id = d.orden_id
  left join public.estados_orden eo on eo.id = o.estado_id
  left join public.productos pr on pr.id = d.producto_id
  where d.id = v_pt.orden_detalle_id;
  if coalesce(v_orden.estado, '') in ('Cancelada', 'Entregada') then
    raise exception 'El pedido ya está %.', lower(v_orden.estado);
  end if;
  v_cliente := exists (select 1 from public.recepciones_prendas r where r.orden_id = v_orden.id);

  insert into public.mermas_produccion
    (taller, orden_detalle_id, orden_id, produccion_taller_id, empleado_id, maquina_id, cantidad, causa,
     prenda_cliente, descripcion, origen, reportado_por)
  values (v_t.nombre, v_pt.orden_detalle_id, v_orden.id, v_pt.id, v_e.id, p_maquina, p_cantidad, p_causa,
          v_cliente, v_desc, case when v_captura then 'captura' else 'tableta' end, private.mi_usuario_id())
  returning id into v_id;

  -- Aviso al admin primario (y al vendedor si la prenda era del cliente: hay que reponerla).
  perform private.avisar_diseno(
    case when v_cliente then array[v_orden.vendedor_id] else '{}'::uuid[] end,
    array['admin_primario'],
    format('%s pieza%s dañada%s: %s', p_cantidad, case when p_cantidad = 1 then '' else 's' end,
           case when p_cantidad = 1 then '' else 's' end, v_orden.folio),
    format('%s reporta en "%s": %s%s.%s', v_e.nombre, v_orden.producto, private.texto_causa_merma(p_causa),
           case when v_desc is not null then ' — ' || v_desc else '' end,
           case when v_cliente then ' La prenda es del cliente: hay que reponerla o avisarle.' else '' end),
    '/talleres/' || v_t.nombre);

  return jsonb_build_object('ok', true, 'id', v_id, 'prenda_cliente', v_cliente);
end;
$$;
revoke execute on function public.reportar_merma(text, uuid, text, uuid, integer, text, uuid, text) from public, anon;
grant execute on function public.reportar_merma(text, uuid, text, uuid, integer, text, uuid, text) to authenticated;

-- =================================================================== 8. bono por puntadas
alter table public.parametros_produccion
  add column if not exists bono_bordado_millar numeric(8, 4) not null default 0
    check (bono_bordado_millar between 0 and 100);
comment on column public.parametros_produccion.bono_bordado_millar is
  'Bono de productividad de Bordado: pesos por cada 1,000 puntadas (piezas × puntadas del logo). Se paga además del salario.';

-- Puntadas bordadas por persona en un periodo (reportes de la tableta) y su bono.
create or replace function public.produccion_puntadas_empleados(p_desde date, p_hasta date)
returns table (empleado_id uuid, empleado text, piezas bigint, puntadas bigint, piezas_sin_puntadas bigint,
               tarifa_millar numeric, bono numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if private.current_user_role() is distinct from 'admin_primario' then
    raise exception 'Solo el administrador primario consulta los bonos de productividad' using errcode = '42501';
  end if;
  return query
  with partidas as (
    select r.empleado_id, p.cantidad::bigint as cantidad, private.puntadas_detalle(pt.orden_detalle_id) as pts
    from public.reportes_produccion r
    join public.talleres t on t.id = r.taller_id and t.nombre = 'bordado'
    join public.reporte_produccion_partidas p on p.reporte_id = r.id and p.tipo = 'piezas'
    left join public.produccion_taller pt on pt.id = p.produccion_taller_id
    where r.fecha between p_desde and p_hasta
  ),
  tarifa as (select coalesce(bono_bordado_millar, 0) as t from public.parametros_produccion where id)
  select e.id, e.nombre, sum(x.cantidad)::bigint,
         coalesce(sum(x.cantidad * x.pts), 0)::bigint,
         coalesce(sum(x.cantidad) filter (where x.pts is null), 0)::bigint,
         max(tr.t),
         round(coalesce(sum(x.cantidad * x.pts), 0) / 1000.0 * max(tr.t), 2)
  from partidas x
  join public.empleados e on e.id = x.empleado_id
  cross join tarifa tr
  group by e.id, e.nombre
  order by e.nombre;
end;
$$;
revoke execute on function public.produccion_puntadas_empleados(date, date) from public, anon;
grant execute on function public.produccion_puntadas_empleados(date, date) to authenticated;

-- Tarifa del bono (guardar_parametros_produccion no la toca, para no romper a quien ya lo llama).
create or replace function public.guardar_bono_bordado(p_tarifa numeric)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if private.current_user_role() is distinct from 'admin_primario' then
    raise exception 'Solo el administrador primario cambia el bono' using errcode = '42501';
  end if;
  if p_tarifa is null or p_tarifa < 0 or p_tarifa > 100 then
    raise exception 'La tarifa debe estar entre 0 y 100 pesos por millar' using errcode = '22023';
  end if;
  update public.parametros_produccion
     set bono_bordado_millar = p_tarifa, updated_at = now(), updated_by = private.mi_usuario_id()
   where id;
end;
$$;
revoke execute on function public.guardar_bono_bordado(numeric) from public, anon;
grant execute on function public.guardar_bono_bordado(numeric) to authenticated;

-- =================================================================== 9. costeo por puntadas
-- Igual que en costeo_ajustes.sql, pero el salario del día se reparte por «peso»: en
-- Bordado, piezas × minutos de máquina de cada pieza; en los demás talleres, piezas.
create or replace function private.mano_obra_partidas(p_ordenes uuid[] default null)
returns table (orden_id uuid, empleado_id uuid, empleado text, taller text, fecha date,
               piezas numeric, piezas_dia numeric, costo_dia numeric, importe numeric)
language sql stable security definer set search_path = ''
as $$
  with dias_objetivo as (
    select distinct r.empleado_id, r.fecha
    from public.reportes_produccion r
    join public.reporte_produccion_partidas p on p.reporte_id = r.id
    where p_ordenes is null or p.orden_id = any (p_ordenes)
  ),
  renglones as (
    select r.empleado_id, r.fecha, r.taller_id, p.orden_id, p.cantidad::numeric as cantidad,
           p.cantidad::numeric * case
             when t.nombre = 'bordado' and p.tipo = 'piezas'
               then coalesce(private.minutos_bordado(private.puntadas_detalle(pt.orden_detalle_id)), 1)
             else 1 end as peso
    from public.reportes_produccion r
    join dias_objetivo o on o.empleado_id = r.empleado_id and o.fecha = r.fecha
    join public.reporte_produccion_partidas p on p.reporte_id = r.id
    join public.talleres t on t.id = r.taller_id
    left join public.produccion_taller pt on pt.id = p.produccion_taller_id
    where p.cantidad > 0
  ),
  dia as (
    select empleado_id, fecha, sum(cantidad) as piezas_dia, sum(peso) as peso_dia from renglones group by 1, 2
  ),
  factor as (select factor_mano_obra from public.parametros_produccion where id)
  select r.orden_id, r.empleado_id, e.nombre, t.nombre, r.fecha,
         sum(r.cantidad), d.piezas_dia,
         round(e.salario_diario * f.factor_mano_obra, 2),
         round(e.salario_diario * f.factor_mano_obra * sum(r.peso) / nullif(d.peso_dia, 0), 2)
  from renglones r
  join dia d on d.empleado_id = r.empleado_id and d.fecha = r.fecha
  join public.empleados e on e.id = r.empleado_id
  join public.talleres t on t.id = r.taller_id
  cross join factor f
  where r.orden_id is not null and (p_ordenes is null or r.orden_id = any (p_ordenes))
  group by r.orden_id, r.empleado_id, e.nombre, t.nombre, r.fecha, d.piezas_dia, d.peso_dia, e.salario_diario, f.factor_mano_obra
$$;
revoke execute on function private.mano_obra_partidas(uuid[]) from public, anon, authenticated;

-- =================================================================== tiempo real
do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'mermas_produccion') then
    alter publication supabase_realtime add table public.mermas_produccion;
  end if;
end;
$$;
