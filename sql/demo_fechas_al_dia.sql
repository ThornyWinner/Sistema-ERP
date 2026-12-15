-- =============================================================================
-- demo_fechas_al_dia.sql — Recorre TODAS las fechas de los datos de prueba para que
-- queden al día respecto a HOY (órdenes, pagos, cotizaciones, devoluciones, diseño,
-- producción, asistencia, nómina, notificaciones, etc.).
--
-- Cómo funciona:
--   · Guarda en private.demo_fechas el día al que corresponden los datos (la
--     "referencia"). Al correrlo calcula cuántos días pasaron desde entonces y suma
--     esos días a cada columna de fecha de cada tabla de public. Así todo conserva la
--     misma distancia respecto a hoy: lo que vencía "en 3 días" sigue venciendo en 3
--     días, la orden "de hace una semana" sigue siendo de hace una semana, etc.
--   · Asistencia (checadas, incidencias, prenóminas) se mueve por SEMANAS completas
--     para respetar el día de la semana (horarios, descansos, prenómina lunes–domingo);
--     los días que faltan hasta hoy se llenan copiando las checadas de la semana
--     anterior.
--   · Metas de vendedor (periodo = primer día del mes) se mueven por MESES.
--   · No toca lo que se capturó después de la última referencia (created_at
--     posterior): eso ya tiene fechas reales.
--   · No toca: días inhábiles, usuarios (último acceso real), PIN de empleados,
--     catálogos fijos ni la fecha de ingreso de los empleados.
--   · Quita las faltas automáticas del checador en días que ya tienen entrada.
--   · Los triggers de las tablas se apagan solo mientras se mueven sus fechas (para
--     que no se disparen validaciones ni avisos) y se vuelven a encender. Todo corre
--     en una sola transacción: si algo falla, no cambia nada.
--
-- Uso: Supabase → SQL Editor → pegar y correr TODO el archivo. Se puede correr las
-- veces que se quiera; si ya está al día no hace nada.
--
-- IMPORTANTE: córrelo ANTES de los scripts de datos (scripts/*.mjs). Esos scripts
-- generan sus datos con la fecha real de hoy; si corres uno en un día posterior a la
-- referencia sin antes correr éste, sus registros con fecha de alta explícita se
-- moverían de más la siguiente vez.
--
-- Los folios conservan su año (ORD-2026-…) aunque las fechas pasen a 2027.
-- =============================================================================

create table if not exists private.demo_fechas (
  id boolean primary key default true check (id),
  fecha date not null,          -- día al que corresponden los datos de prueba
  momento timestamptz not null  -- cuándo se pusieron al día por última vez
);
comment on table private.demo_fechas is
  'Referencia de sql/demo_fechas_al_dia.sql: día al que corresponden los datos de prueba.';

-- Primera vez: los datos de prueba quedaron al día el 15/12/2026.
insert into private.demo_fechas (id, fecha, momento)
values (true, date '2026-12-15', timestamptz '2026-12-15 23:59:59-06')
on conflict (id) do nothing;

create or replace function private.demo_poner_fechas_al_dia()
returns text
language plpgsql
set search_path = ''
as $f$
declare
  -- Tablas que no se mueven (catálogos, configuración y datos reales).
  c_excluir_tablas constant text[] := array[
    'dias_inhabiles', 'usuarios', 'empleado_pin',
    'productos', 'variantes_producto', 'roles', 'sedes', 'series_folios', 'consecutivos_documentos',
    'estados_orden', 'estados_pago', 'estados_produccion', 'tipos_venta', 'metodos_pago',
    'parametros_diseno', 'parametros_produccion', 'empresa_fiscal'
  ];
  -- Columnas que no se mueven (tabla.columna).
  c_excluir_cols constant text[] := array['empleados.fecha_ingreso', 'empleados.asistencia_desde'];
  -- Tablas que se mueven por semanas completas.
  c_semanales constant text[] := array['checadas', 'incidencias', 'prenominas'];
  -- Desplazamiento temporal "lejos" para evitar choques con índices únicos y de
  -- exclusión mientras se mueven las filas (paso 1: +K, paso 2: −K).
  c_k constant integer := 200000;   -- días (~550 años)
  c_km constant integer := 6000;    -- meses (500 años)
  c_lejos constant text := '2400-01-01';

  v_ref private.demo_fechas%rowtype;
  v_hoy date := private.hoy_local();
  v_delta integer;
  v_sem integer;
  v_meses integer;
  v_d integer;
  r record;
  i integer;
  v_col text;
  v_tipo text;
  v_set1 text[];
  v_set2 text[];
  v_lejos text[];
  v_proxy text;
  v_filtro text;
  v_triggers boolean;
  n bigint;
  v_tablas integer := 0;
  v_filas bigint := 0;
  v_copiadas bigint := 0;
  v_faltas bigint := 0;
begin
  -- Seguro: es para la base de pruebas, no para una con operación real.
  if (select count(*) from public.ordenes) > 300 then
    raise exception 'Hay demasiadas órdenes para ser la base de pruebas; no se cambió nada.';
  end if;

  select * into v_ref from private.demo_fechas for update;
  if not found then
    raise exception 'Falta la referencia en private.demo_fechas (corre el archivo completo).';
  end if;

  v_delta := v_hoy - v_ref.fecha;
  if v_delta <= 0 then
    return format('Los datos ya están al día (referencia %s).', to_char(v_ref.fecha, 'DD/MM/YYYY'));
  end if;
  v_sem := (v_delta / 7) * 7;
  v_meses := (extract(year from v_hoy)::int * 12 + extract(month from v_hoy)::int)
           - (extract(year from v_ref.fecha)::int * 12 + extract(month from v_ref.fecha)::int);

  for r in
    select c.relname::text as tabla,
           array_agg(a.attname::text order by a.attnum) as cols,
           array_agg(format_type(a.atttypid, a.atttypmod) order by a.attnum) as tipos,
           exists (select 1 from pg_attribute x
                    where x.attrelid = c.oid and x.attname = 'created_at' and not x.attisdropped) as tiene_created,
           (select x.attname::text from pg_attribute x
             where x.attrelid = c.oid and x.attnum > 0 and not x.attisdropped
               and format_type(x.atttypid, x.atttypmod) = 'timestamp with time zone'
             order by x.attnum limit 1) as primera_tz,
           exists (select 1 from pg_trigger t where t.tgrelid = c.oid and not t.tgisinternal) as con_triggers
      from pg_class c
      join pg_namespace ns on ns.oid = c.relnamespace
      join pg_attribute a on a.attrelid = c.oid
     where ns.nspname = 'public' and c.relkind = 'r'
       and a.attnum > 0 and not a.attisdropped and a.attgenerated = ''
       and format_type(a.atttypid, a.atttypmod) in ('date', 'timestamp with time zone', 'timestamp without time zone')
       and c.relname <> all (c_excluir_tablas)
       and (c.relname || '.' || a.attname) <> all (c_excluir_cols)
     group by c.oid, c.relname
     order by c.relname
  loop
    v_d := case when r.tabla = any (c_semanales) then v_sem else v_delta end;
    if v_d = 0 and not (r.tabla = 'metas_vendedor' and v_meses <> 0) then
      continue;
    end if;

    v_set1 := '{}'; v_set2 := '{}'; v_lejos := '{}';
    for i in 1 .. array_length(r.cols, 1) loop
      v_col := r.cols[i];
      v_tipo := r.tipos[i];
      if r.tabla = 'metas_vendedor' and v_col = 'periodo' then
        v_set1 := v_set1 || format('%1$I = (%1$I + make_interval(months => %2$s))::date', v_col, v_meses + c_km);
        v_set2 := v_set2 || format('%1$I = (%1$I - make_interval(months => %2$s))::date', v_col, c_km);
      elsif v_tipo = 'date' then
        v_set1 := v_set1 || format('%1$I = %1$I + %2$s', v_col, v_d + c_k);
        v_set2 := v_set2 || format('%1$I = %1$I - %2$s', v_col, c_k);
      elsif v_col = 'created_at' then
        -- La fecha de alta nunca queda en el futuro.
        v_set1 := v_set1 || format('%1$I = %1$I + make_interval(days => %2$s)', v_col, v_d + c_k);
        v_set2 := v_set2 || format('%1$I = least(%1$I - make_interval(days => %2$s), now())', v_col, c_k);
      else
        v_set1 := v_set1 || format('%1$I = %1$I + make_interval(days => %2$s)', v_col, v_d + c_k);
        v_set2 := v_set2 || format('%1$I = %1$I - make_interval(days => %2$s)', v_col, c_k);
      end if;
      v_lejos := v_lejos || format('%I > %L', v_col, c_lejos);
    end loop;

    -- Solo lo que ya existía en la referencia anterior (lo nuevo tiene fechas reales).
    v_proxy := case when r.tiene_created then 'created_at' else r.primera_tz end;
    v_filtro := case when v_proxy is null then 'true'
                     else format('(%1$I is null or %1$I <= %2$L::timestamptz)', v_proxy, v_ref.momento) end;

    v_triggers := r.con_triggers;
    if v_triggers then
      execute format('alter table public.%I disable trigger user', r.tabla);
    end if;

    execute format('update public.%I set %s where %s', r.tabla, array_to_string(v_set1, ', '), v_filtro);
    get diagnostics n = row_count;
    if n > 0 then
      execute format('update public.%I set %s where %s', r.tabla, array_to_string(v_set2, ', '),
                     array_to_string(v_lejos, ' or '));
      v_tablas := v_tablas + 1;
      v_filas := v_filas + n;
      raise notice '%: % fila(s) movida(s) % día(s)', r.tabla, n,
        case when r.tabla = 'metas_vendedor' then v_meses || ' mes(es) /' || v_d else v_d::text end;
    end if;

    if v_triggers then
      execute format('alter table public.%I enable trigger user', r.tabla);
    end if;
  end loop;

  -- Asistencia: llena los días entre la última semana movida y hoy copiando las
  -- checadas del mismo día de la semana anterior (sin duplicar, y sin checadas futuras).
  if v_delta > v_sem or v_sem > 0 then
    alter table public.checadas disable trigger user;
    for i in 0 .. (v_hoy - (v_ref.fecha + v_sem)) loop
      insert into public.checadas (empleado_id, sede_id, tipo, fecha, fecha_hora, latitud, longitud,
                                   precision_m, distancia_m, foto_path, origen, registrado_por, notas, created_at)
      select c.empleado_id, c.sede_id, c.tipo, c.fecha + 7, c.fecha_hora + interval '7 days', c.latitud, c.longitud,
             c.precision_m, c.distancia_m, c.foto_path, c.origen, c.registrado_por, c.notas,
             least(c.created_at + interval '7 days', now())
        from public.checadas c
        join public.empleados e on e.id = c.empleado_id
       where c.fecha = v_ref.fecha + v_sem + i - 7
         and c.fecha_hora + interval '7 days' <= now()
         and (e.fecha_baja is null or e.fecha_baja >= c.fecha + 7)
         and not exists (select 1 from public.checadas x
                          where x.empleado_id = c.empleado_id and x.fecha = c.fecha + 7 and x.tipo = c.tipo);
      get diagnostics n = row_count;
      v_copiadas := v_copiadas + n;
    end loop;
    alter table public.checadas enable trigger user;
  end if;

  -- Faltas automáticas del checador en días que sí tienen entrada.
  delete from public.incidencias i
   where i.origen = 'checador' and i.tipo = 'falta_injustificada'
     and exists (select 1 from public.checadas c
                  where c.empleado_id = i.empleado_id and c.fecha = i.fecha_inicio and c.tipo = 'entrada');
  get diagnostics v_faltas = row_count;

  update private.demo_fechas set fecha = v_hoy, momento = now();

  return format('Datos movidos del %s al %s (%s día(s); asistencia %s; metas %s mes(es)): %s fila(s) en %s tabla(s), '
                '%s checada(s) copiada(s) para llenar la semana, %s falta(s) automática(s) quitada(s).',
                to_char(v_ref.fecha, 'DD/MM/YYYY'), to_char(v_hoy, 'DD/MM/YYYY'), v_delta, v_sem, v_meses,
                v_filas, v_tablas, v_copiadas, v_faltas);
end
$f$;

comment on function private.demo_poner_fechas_al_dia() is
  'Mueve las fechas de los datos de prueba para que queden al día. Ver sql/demo_fechas_al_dia.sql.';
revoke all on function private.demo_poner_fechas_al_dia() from public, anon, authenticated;

-- Poner al día:
select private.demo_poner_fechas_al_dia() as resultado;

-- Si generaste datos nuevos con los scripts y solo quieres marcar "hoy" como la
-- referencia (sin mover nada), corre en su lugar:
--   update private.demo_fechas set fecha = private.hoy_local(), momento = now();
