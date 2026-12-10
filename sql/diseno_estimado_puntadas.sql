-- =====================================================================
-- diseno_estimado_puntadas.sql — Estimado de puntadas antes del ponchado
-- (plan de Diseño del 7 de diciembre de 2026, mejora #5).
-- =====================================================================
-- Sin esperar el ponchado, las puntadas de un logo de bordado se estiman con su tamaño
-- en cm y qué tanto del rectángulo cubre el diseño (medido en la vista previa):
--     puntadas ≈ ancho × alto × cobertura × base (puntadas por cm² cubierto)
-- La base empieza en 310 (≈ 2,000 por pulgada²) y se ajusta sola con los logos que ya
-- tienen puntadas reales: es la mediana de puntadas reales ÷ (ancho × alto × cobertura).
--
--   1. logos_cliente: cobertura (0–1), puntadas_estimadas, base usada y cuándo.
--   2. private.puntadas_planeacion(): las puntadas reales del producto o, si aún no hay
--      ponchado, las estimadas. La usan la carga de talleres y la mano de obra estimada.
--      El contador de las máquinas y el bono de Bordado siguen usando solo las reales.
--   3. calibracion_puntadas(): la base ajustada (para cotizar y estimar) y, para Diseño
--      y administración, la comparación estimado vs. real.
--
-- Requiere: bordado_mejoras.sql y diseno_agrupar_tallas.sql. Se puede ejecutar más de una vez.
-- Prueba: sql/probar_diseno_estimado_puntadas.sql
-- =====================================================================
begin;

-- =================================================================== 1. columnas
alter table public.logos_cliente
  add column if not exists cobertura numeric(4,3),
  add column if not exists puntadas_estimadas integer,
  add column if not exists estimado_base numeric(6,1),
  add column if not exists estimado_at timestamptz;

alter table public.logos_cliente drop constraint if exists logos_cliente_cobertura_check;
alter table public.logos_cliente
  add constraint logos_cliente_cobertura_check check (cobertura is null or cobertura between 0.01 and 1);
alter table public.logos_cliente drop constraint if exists logos_cliente_puntadas_estimadas_check;
alter table public.logos_cliente
  add constraint logos_cliente_puntadas_estimadas_check check (puntadas_estimadas is null or puntadas_estimadas between 1 and 2000000);
alter table public.logos_cliente drop constraint if exists logos_cliente_estimado_base_check;
alter table public.logos_cliente
  add constraint logos_cliente_estimado_base_check check (estimado_base is null or estimado_base between 20 and 3000);

comment on column public.logos_cliente.cobertura is
  'Parte del rectángulo del logo que ocupa el diseño (0–1), medida en la vista previa (sql/diseno_estimado_puntadas.sql).';
comment on column public.logos_cliente.puntadas_estimadas is
  'Puntadas estimadas por tamaño y cobertura antes del ponchado; se comparan con las reales.';

-- La biblioteca devuelve también el estimado (igual que en diseno_organizacion.sql, más
-- las cuatro columnas al final).
drop function if exists public.biblioteca_logos(uuid);
create function public.biblioteca_logos(p_cliente uuid default null)
returns table (id uuid, cliente_id uuid, cliente text, nombre text, tecnica text, ubicacion text, ancho_cm numeric,
               alto_cm numeric, posicion text, colores text[], hilos text[], puntadas integer, programa text, notas text,
               archivo_vista text, archivo_fuente text, archivo_fuente_nombre text, archivo_ponchado text,
               archivo_ponchado_nombre text, activo boolean, updated_at timestamptz, veces_usado bigint,
               ultima_orden text, ultima_fecha date, cargo_desarrollo numeric, concepto_desarrollo text,
               cargo_orden_id uuid, cargo_orden text, cargo_at timestamptz, cargo_exento boolean, cargo_nota text,
               cobertura numeric, puntadas_estimadas integer, estimado_base numeric, estimado_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select l.id, l.cliente_id, coalesce(c.nombre_comercial, c.razon_social), l.nombre, l.tecnica, l.ubicacion,
         l.ancho_cm, l.alto_cm, l.posicion, l.colores, l.hilos, l.puntadas, l.programa, l.notas,
         l.archivo_vista, l.archivo_fuente, l.archivo_fuente_nombre, l.archivo_ponchado, l.archivo_ponchado_nombre,
         l.activo, l.updated_at, u.veces, u.folio, u.fecha,
         l.cargo_desarrollo, l.concepto_desarrollo, l.cargo_orden_id, oc.folio, l.cargo_at, l.cargo_exento, l.cargo_nota,
         l.cobertura, l.puntadas_estimadas, l.estimado_base, l.estimado_at
  from public.logos_cliente l
  join public.clientes c on c.id = l.cliente_id
  left join public.ordenes oc on oc.id = l.cargo_orden_id
  left join lateral (
    select count(distinct x.orden_id) as veces,
           (array_agg(o.folio order by o.fecha_creacion desc, o.created_at desc))[1] as folio,
           max(o.fecha_creacion) as fecha
    from public.orden_detalle_logos x join public.ordenes o on o.id = x.orden_id
    where x.logo_id = l.id
  ) u on true
  where (p_cliente is null or l.cliente_id = p_cliente)
    and private.puede_ver_logo(l.id)
  order by coalesce(c.nombre_comercial, c.razon_social), l.activo desc, l.nombre
$$;
revoke execute on function public.biblioteca_logos(uuid) from public, anon;
grant execute on function public.biblioteca_logos(uuid) to authenticated;

-- =================================================================== 2. planeación
create or replace function private.puntadas_planeacion(p_detalle uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  -- Igual que private.puntadas_detalle, pero sin ponchado usa las estimadas.
  select (select nullif(sum(coalesce(nullif(l.puntadas, 0), l.puntadas_estimadas)), 0)::integer
          from public.orden_detalle_logos x
          join public.logos_cliente l on l.id = x.logo_id
          where x.orden_detalle_id = g.id and l.tecnica = 'bordado'
            and coalesce(nullif(l.puntadas, 0), l.puntadas_estimadas) > 0)
  from unnest(coalesce(private.grupo_diseno(p_detalle), array[p_detalle])) with ordinality g(id, n)
  where exists (select 1 from public.orden_detalle_logos x
                join public.logos_cliente l on l.id = x.logo_id
                where x.orden_detalle_id = g.id and l.tecnica = 'bordado'
                  and coalesce(nullif(l.puntadas, 0), l.puntadas_estimadas) > 0)
  order by g.n
  limit 1
$$;
revoke execute on function private.puntadas_planeacion(uuid) from public, anon, authenticated;

-- La carga de talleres y la mano de obra estimada pasan a usarla. Se toma la definición
-- vigente de cada función y solo se cambia esa llamada.
do $$
declare
  f text;
  d text;
begin
  foreach f in array array['private.carga_talleres()', 'private.mano_obra_partidas(uuid[])'] loop
    d := pg_get_functiondef(f::regprocedure);
    if position('private.puntadas_planeacion(' in d) > 0 then
      continue;
    end if;
    if position('private.puntadas_detalle(' in d) = 0 then
      raise exception 'No se encontró private.puntadas_detalle en %', f;
    end if;
    execute replace(d, 'private.puntadas_detalle(', 'private.puntadas_planeacion(');
  end loop;
end;
$$;

-- =================================================================== 3. calibración
create or replace function public.calibracion_puntadas()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_rol text := private.current_user_role();
  v_inicial constant numeric := 310;
  v_n integer;
  v_mediana numeric;
  v_error numeric;
  v_comparaciones jsonb := '[]'::jsonb;
begin
  if v_rol is null then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;

  -- Muestras: los 40 logos de bordado más recientes con puntadas reales, medidas y cobertura.
  select count(*), percentile_cont(0.5) within group (order by m.dens)
    into v_n, v_mediana
  from (
    select l.puntadas::numeric / (l.ancho_cm * l.alto_cm * l.cobertura) as dens
    from public.logos_cliente l
    where l.tecnica = 'bordado' and l.puntadas >= 500 and l.cobertura is not null
      and l.ancho_cm > 0 and l.alto_cm > 0
    order by l.updated_at desc
    limit 40
  ) m
  where m.dens between 50 and 2000;            -- descarta capturas absurdas

  if v_rol in ('admin_primario', 'admin_secundario', 'disenador') then
    select coalesce(jsonb_agg(jsonb_build_object(
             'nombre', c.nombre, 'cliente', c.cliente, 'estimado', c.estimado, 'real', c.real,
             'diferencia_pct', c.dif) order by c.updated_at desc), '[]'::jsonb),
           percentile_cont(0.5) within group (order by abs(c.dif))
      into v_comparaciones, v_error
    from (
      select l.nombre, coalesce(cl.nombre_comercial, cl.razon_social) as cliente,
             l.puntadas_estimadas as estimado, l.puntadas as real, l.updated_at,
             round((l.puntadas_estimadas - l.puntadas) * 100.0 / l.puntadas) as dif
      from public.logos_cliente l
      join public.clientes cl on cl.id = l.cliente_id
      where l.tecnica = 'bordado' and l.puntadas >= 500 and l.puntadas_estimadas is not null
      order by l.updated_at desc
      limit 15
    ) c;
  end if;

  return jsonb_build_object(
    'base', case when v_n >= 3 then round(v_mediana::numeric, 1) else v_inicial end,
    'base_inicial', v_inicial,
    'muestras', v_n,
    'error_mediano_pct', v_error,
    'comparaciones', v_comparaciones);
end;
$$;
revoke execute on function public.calibracion_puntadas() from public, anon;
grant execute on function public.calibracion_puntadas() to authenticated;

commit;
