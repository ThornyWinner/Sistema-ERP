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
--   · Cargas posteriores: los scripts de datos (p. ej. scripts/datos_prueba_disenos_reales.mjs)
--     crean órdenes con fechas "hacia atrás" respecto al día en que se corren. El script
--     las reconoce (su registro de creación en el historial es posterior a la referencia
--     y la orden dice haberse creado antes) y las mueve, con todo lo ligado a ellas
--     (partidas, talleres, diseño, mensajes, listas de tallas…) y lo creado durante esa
--     carga (clientes, logos, plantillas, recursos), solo los días que pasaron desde
--     ESE día.
--   · No toca lo que se capturó a mano después de la referencia o de la carga (pagos,
--     devoluciones, reportes, cambios de estado…): eso ya tiene fechas reales.
--   · Asistencia: checadas, incidencias y prenóminas se mueven por SEMANAS completas
--     para respetar el día de la semana. Las checadas de prueba de la semana abierta
--     (después de la última prenómina) se vuelven a generar con el horario
--     VIGENTE de cada persona (sede y horas de cada día), sin días inhábiles,
--     vacaciones ni incidencias, y los retardos los evalúa el sistema
--     (private.evaluar_entrada). Las checadas capturadas de verdad no se tocan.
--   · Metas de vendedor (periodo = primer día del mes) se mueven por MESES.
--   · No toca: días inhábiles, usuarios (último acceso real), PIN de empleados,
--     catálogos fijos ni la fecha de ingreso de los empleados.
--   · Los triggers de las tablas se apagan solo mientras se mueven sus fechas (para
--     que no se disparen validaciones ni avisos) y se vuelven a encender. Todo corre
--     en una sola transacción: si algo falla, no cambia nada.
--
-- Uso: Supabase → SQL Editor → pegar y correr TODO el archivo. Se puede correr las
-- veces que se quiera; si ya está al día no hace nada.
--
-- El avance de producción se recorre igual que lo demás (no se vuelve a simular): así
-- se conservan los reportes capturados a mano. Para repartirlo de nuevo por turno
-- FIFO está sql/demo_turnos_fifo.sql (ojo: rehace los reportes de las órdenes que toca).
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

-- Primera vez: los datos de prueba quedaron al día el 16/12/2026.
insert into private.demo_fechas (id, fecha, momento)
values (true, date '2026-12-16', timestamptz '2026-12-16 23:59:59-06')
on conflict (id) do nothing;

-- Corrección única: el 16/12 se reprogramó la producción por FIFO y se agregaron
-- mayoreo, autorizaciones y checadas de ventas con fechas de ese día, pero la
-- referencia se quedó en el 15/12.
update private.demo_fechas
   set fecha = date '2026-12-16', momento = timestamptz '2026-12-16 23:59:59-06'
 where fecha = date '2026-12-15';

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
  v_ahora time := (now() at time zone 'America/Monterrey')::time;
  v_delta integer;
  v_sem integer;
  v_meses integer;
  v_d integer;
  r record;
  l record;
  i integer;
  v_col text;
  v_tipo text;
  v_set1 text[];
  v_set2 text[];
  v_lejos text[];
  v_proxy text;
  v_liga text;
  v_cond text;
  v_caso text;
  v_filtro text;
  v_dexpr text;
  v_triggers boolean;
  v_desde date;
  n bigint;
  v_tablas integer := 0;
  v_filas bigint := 0;
  v_cargas text := '';
  v_generadas bigint := 0;
  v_retardos bigint := 0;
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

  -- Checadas capturadas de verdad (después de la referencia): no se regeneran.
  create temp table demo_checadas_reales on commit drop as
  select c.empleado_id, c.fecha from public.checadas c where c.created_at > v_ref.momento;

  -- Cargas posteriores a la referencia: órdenes cuyo registro de creación en el
  -- historial es posterior a la referencia y que dicen haberse creado (al menos una
  -- hora) antes. Una carga por día; ventana = lo que se creó durante esa carga.
  create temp table demo_cargas on commit drop as
  select row_number() over (order by x.dia)::int as n, x.dia, v_hoy - x.dia as delta,
         min(x.h_at) - interval '15 minutes' as desde, max(x.h_at) + interval '20 minutes' as hasta,
         array_agg(x.id) as ordenes
    from (select o.id, h.created_at as h_at, (h.created_at at time zone 'America/Monterrey')::date as dia
            from public.ordenes o
            join public.historial_ordenes h on h.orden_id = o.id and h.estado_anterior_id is null
           where h.created_at > v_ref.momento and o.created_at < h.created_at - interval '1 hour') x
   group by x.dia;
  for l in select * from demo_cargas order by n loop
    v_cargas := v_cargas || format(' carga del %s: %s orden(es), %s día(s);', to_char(l.dia, 'DD/MM'),
                                   cardinality(l.ordenes), l.delta);
  end loop;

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
           (select array_agg(x.attname::text) from pg_attribute x
             where x.attrelid = c.oid and x.attnum > 0 and not x.attisdropped
               and x.attname in ('orden_id', 'orden_detalle_id', 'propuesta_id', 'lista_id')) as ligas,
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
    v_proxy := case when r.tiene_created then 'created_at' else r.primera_tz end;

    -- Días a mover de cada fila: los de su carga si pertenece a una; si no, los de la
    -- referencia. Las tablas semanales y las metas no tienen cargas.
    v_caso := '';
    v_filtro := case when v_proxy is null then 'true'
                     else format('(%1$I is null or %1$I <= %2$L::timestamptz)', v_proxy, v_ref.momento) end;
    if r.tabla <> all (c_semanales) and r.tabla <> 'metas_vendedor' then
      for l in select * from demo_cargas order by n loop
        v_liga := case
          when r.tabla = 'ordenes' then format('id = any (%L::uuid[])', l.ordenes)
          when 'orden_id' = any (coalesce(r.ligas, '{}')) then format('orden_id = any (%L::uuid[])', l.ordenes)
          when 'orden_detalle_id' = any (coalesce(r.ligas, '{}')) then
            format('orden_detalle_id in (select d.id from public.orden_detalles d where d.orden_id = any (%L::uuid[]))', l.ordenes)
          when 'propuesta_id' = any (coalesce(r.ligas, '{}')) then
            format('propuesta_id in (select p.id from public.propuestas_diseno p where p.orden_id = any (%L::uuid[]))', l.ordenes)
          when 'lista_id' = any (coalesce(r.ligas, '{}')) then
            format('lista_id in (select t.id from public.listas_tallas t where t.orden_id = any (%L::uuid[]))', l.ordenes)
        end;
        v_cond := concat_ws(' or ',
          case when v_liga is not null then
            format('((%s) and %s)', v_liga,
                   case when v_proxy is null then 'true' else format('(%1$I is null or %1$I <= %2$L::timestamptz)', v_proxy, l.hasta) end) end,
          case when v_proxy is not null then format('(%1$I between %2$L::timestamptz and %3$L::timestamptz)', v_proxy, l.desde, l.hasta) end);
        if v_cond <> '' then
          v_caso := v_caso || format(' when %s then %s', v_cond, l.delta);
          v_filtro := v_filtro || ' or ' || v_cond;
        end if;
      end loop;
    end if;
    v_dexpr := case when v_caso = '' then v_d::text else format('(case%s else %s end)', v_caso, v_d) end;

    if v_caso = '' and v_d = 0 and not (r.tabla = 'metas_vendedor' and v_meses <> 0) then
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
        v_set1 := v_set1 || format('%1$I = %1$I + (%2$s + %3$s)', v_col, v_dexpr, c_k);
        v_set2 := v_set2 || format('%1$I = %1$I - %2$s', v_col, c_k);
      elsif v_col = 'created_at' then
        -- La fecha de alta nunca queda en el futuro.
        v_set1 := v_set1 || format('%1$I = %1$I + make_interval(days => %2$s + %3$s)', v_col, v_dexpr, c_k);
        v_set2 := v_set2 || format('%1$I = least(%1$I - make_interval(days => %2$s), now())', v_col, c_k);
      else
        v_set1 := v_set1 || format('%1$I = %1$I + make_interval(days => %2$s + %3$s)', v_col, v_dexpr, c_k);
        v_set2 := v_set2 || format('%1$I = %1$I - make_interval(days => %2$s)', v_col, c_k);
      end if;
      v_lejos := v_lejos || format('%I > %L', v_col, c_lejos);
    end loop;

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
      raise notice '%: % fila(s) movida(s)', r.tabla, n;
    end if;

    if v_triggers then
      execute format('alter table public.%I enable trigger user', r.tabla);
    end if;
  end loop;

  -- El registro "orden creada" de las cargas queda en la fecha de creación de la orden.
  alter table public.historial_ordenes disable trigger user;
  update public.historial_ordenes h set created_at = o.created_at
    from public.ordenes o, demo_cargas cg
   where o.id = any (cg.ordenes) and h.orden_id = o.id and h.estado_anterior_id is null;
  alter table public.historial_ordenes enable trigger user;

  -- Asistencia del periodo abierto (después de la última prenómina): las
  -- checadas de prueba se generan con el horario vigente de cada quien.
  v_desde := coalesce((select max(p.fin) from public.prenominas p) + 1, v_ref.fecha + v_sem);
  alter table public.checadas disable trigger user;
  delete from public.incidencias i
   where i.origen = 'checador' and i.tipo = 'retardo' and i.fecha_inicio >= v_desde
     and not exists (select 1 from demo_checadas_reales x where x.empleado_id = i.empleado_id and x.fecha = i.fecha_inicio);
  delete from public.checadas c
   where c.fecha >= v_desde
     and not exists (select 1 from demo_checadas_reales x where x.empleado_id = c.empleado_id and x.fecha = c.fecha);

  create temp table demo_dias on commit drop as
  select e.id as empleado_id, f::date as fecha, hd.hora_entrada, hd.hora_salida,
         coalesce(hd.sede_id, h.sede_id) as sede_id, h.sede_id as sede_horario,
         abs(hashtext(e.id::text || f::date::text)) as h
    from public.empleados e
    join public.horarios h on h.id = e.horario_id
    cross join generate_series(greatest(v_desde, e.asistencia_desde), v_hoy, interval '1 day') f
    join public.horario_dias hd on hd.horario_id = e.horario_id and hd.dia_semana = extract(isodow from f)
   where e.activo and e.fecha_baja is null and e.asistencia_desde is not null and e.salario_diario > 0
     and not exists (select 1 from public.dias_inhabiles di where di.fecha = f::date)
     and not exists (select 1 from public.vacaciones v where v.empleado_id = e.id and f::date between v.fecha_inicio and v.fecha_fin)
     -- Días con incidencia (permiso, incapacidad, falta de prueba…) se quedan sin checar;
     -- las faltas automáticas que puso el checador después de la referencia no cuentan.
     and not exists (select 1 from public.incidencias i where i.empleado_id = e.id and i.tipo <> 'retardo'
                       and f::date between i.fecha_inicio and i.fecha_fin
                       and not (i.origen = 'checador' and i.created_at > v_ref.momento))
     and not exists (select 1 from demo_checadas_reales x where x.empleado_id = e.id and x.fecha = f::date);

  -- Entrada: unos minutos antes; de vez en cuando tarde (10 a 30 min) u olvidada
  -- (la registra la administración). Salida: unos minutos después; a veces no checa.
  insert into public.checadas (empleado_id, sede_id, tipo, fecha, fecha_hora, latitud, longitud, precision_m, distancia_m,
                               origen, registrado_por, notas, created_at)
  select d.empleado_id, d.sede_id, 'entrada', d.fecha,
         ((d.fecha + d.hora_entrada) at time zone 'America/Monterrey')
           + make_interval(mins => case when d.h % 11 = 0 then 10 + d.h % 21 else -(d.h % 12) end),
         case when d.h % 19 = 0 then null else 25.4232 end, case when d.h % 19 = 0 then null else -101.0053 end,
         case when d.h % 19 = 0 then null else 8 + d.h % 7 end, case when d.h % 19 = 0 then null else 4 + d.h % 25 end,
         case when d.h % 19 = 0 then 'manual' else 'qr' end,
         case when d.h % 19 = 0 then (select u.id from public.usuarios u join public.roles ro on ro.id = u.rol_id
                                       where ro.nombre = 'admin_primario' order by u.created_at limit 1) end,
         case when d.h % 19 = 0 then 'Se le olvidó checar; lo registró la administración.' end,
         ((d.fecha + d.hora_entrada) at time zone 'America/Monterrey')
    from demo_dias d
   where d.fecha < v_hoy or v_ahora >= d.hora_entrada;
  get diagnostics n = row_count;
  v_generadas := n;
  insert into public.checadas (empleado_id, sede_id, tipo, fecha, fecha_hora, latitud, longitud, precision_m, distancia_m,
                               origen, created_at)
  select d.empleado_id, d.sede_id, 'salida', d.fecha,
         ((d.fecha + d.hora_salida) at time zone 'America/Monterrey') + make_interval(mins => (d.h / 7) % 12),
         25.4232, -101.0053, 10, 9, 'qr', ((d.fecha + d.hora_salida) at time zone 'America/Monterrey')
    from demo_dias d
   where (d.fecha < v_hoy or v_ahora >= d.hora_salida) and d.h % 37 <> 0;
  get diagnostics n = row_count;
  v_generadas := v_generadas + n;

  -- Horario mixto: la última vez que alguien escaneó el QR de su sede de siempre en un
  -- día que le tocaba otra (para ver el aviso de sede distinta en Asistencia).
  update public.checadas c set sede_id = d.sede_horario, distancia_m = 6
    from demo_dias d
   where c.empleado_id = d.empleado_id and c.fecha = d.fecha and c.tipo = 'entrada' and c.origen = 'qr'
     and (d.empleado_id, d.fecha) = (select d2.empleado_id, d2.fecha from demo_dias d2
                                      where d2.sede_id <> d2.sede_horario and d2.fecha < v_hoy
                                      order by d2.fecha desc, d2.empleado_id limit 1);
  alter table public.checadas enable trigger user;

  -- Retardos: los evalúa el sistema igual que al checar (horario del día y tolerancia).
  for r in select c.id from public.checadas c join demo_dias d on d.empleado_id = c.empleado_id and d.fecha = c.fecha
            where c.tipo = 'entrada' order by c.fecha_hora loop
    if private.evaluar_entrada(r.id) > 0 then
      v_retardos := v_retardos + 1;
    end if;
  end loop;
  update public.incidencias i set created_at = c.fecha_hora
    from public.checadas c
   where c.id = i.checada_id and i.tipo = 'retardo' and i.origen = 'checador' and i.fecha_inicio >= v_desde;

  -- Prenóminas en borrador: retardos al día con las checadas.
  update public.prenominas p set filas = (
    select jsonb_agg(f || jsonb_build_object(
             'retardos', (select count(*) from public.incidencias i where i.empleado_id = (f->>'empleado_id')::uuid
                            and i.tipo = 'retardo' and i.fecha_inicio between p.inicio and p.fin),
             'minutos_retardo', (select coalesce(sum(i.minutos_retardo), 0) from public.incidencias i
                                  where i.empleado_id = (f->>'empleado_id')::uuid
                                    and i.tipo = 'retardo' and i.fecha_inicio between p.inicio and p.fin))
           order by f->>'nombre')
    from jsonb_array_elements(p.filas) f)
   where p.estado = 'borrador' and jsonb_typeof(p.filas) = 'array';

  -- Faltas automáticas del checador en días que sí tienen entrada.
  delete from public.incidencias i
   where i.origen = 'checador' and i.tipo = 'falta_injustificada'
     and exists (select 1 from public.checadas c
                  where c.empleado_id = i.empleado_id and c.fecha = i.fecha_inicio and c.tipo = 'entrada');
  get diagnostics v_faltas = row_count;

  update private.demo_fechas set fecha = v_hoy, momento = now();

  return format('Datos movidos del %s al %s (%s día(s); asistencia %s; metas %s mes(es)):%s %s fila(s) en %s tabla(s). '
                'Asistencia desde el %s con el horario vigente: %s checada(s), %s retardo(s); %s falta(s) automática(s) quitada(s).',
                to_char(v_ref.fecha, 'DD/MM/YYYY'), to_char(v_hoy, 'DD/MM/YYYY'), v_delta, v_sem, v_meses,
                v_cargas, v_filas, v_tablas, to_char(v_desde, 'DD/MM/YYYY'), v_generadas, v_retardos, v_faltas);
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
