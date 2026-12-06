-- =====================================================================
-- probar_bordado_mejoras.sql — Prueba de sql/bordado_mejoras.sql (NO deja datos)
-- =====================================================================
-- Ejecútalo en el SQL Editor DESPUÉS de aplicar bordado_mejoras.sql
-- (elige "Run without RLS": la tabla `resultados` es temporal). Recorre:
--   A. parámetros de Bordado (jornada, eficiencia, consumo) y quién los cambia;
--   B. máquinas: velocidad, estado para mantenimiento y capacidad en horas de máquina;
--   C. prendas del cliente: quién registra, folio inmutable y quién borra;
--   D. piezas dañadas: validaciones, marca de prenda del cliente y quién las ve;
--   E. bono por millar de puntadas: tarifa y consulta solo del admin primario.
-- Usa un producto real en Bordado (sin terminar) de una orden abierta y una persona
-- activa del taller de Bordado. Termina SIEMPRE con el error "PRUEBA TERMINADA (no se
-- guardó nada)", que deshace todo. Ninguna línea debe decir "(mal)".
-- =====================================================================
begin;

create temp table resultados (n serial, prueba text, resultado text) on commit drop;
grant all on resultados to authenticated, anon;
grant usage on sequence resultados_n_seq to authenticated, anon;

-- Trabajo de Bordado sin terminar de una orden abierta de un vendedor activo.
select set_config('prueba.trabajo', pt.id::text, true),
       set_config('prueba.detalle', d.id::text, true),
       set_config('prueba.orden', o.id::text, true),
       set_config('prueba.vendedor_id', u.id::text, true),
       set_config('prueba.vendedor', json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text, true)
from public.produccion_taller pt
join public.talleres t on t.id = pt.taller_id and t.nombre = 'bordado'
join public.orden_detalles d on d.id = pt.orden_detalle_id
join public.ordenes o on o.id = d.orden_id
join public.usuarios u on u.id = o.vendedor_id and u.estado = 'activo' and u.auth_user_id is not null
join public.roles r on r.id = u.rol_id and r.nombre = 'vendedor'
left join public.estados_orden eo on eo.id = o.estado_id
where coalesce(pt.estado, 'pending') <> 'completed'
  and coalesce(eo.nombre, '') not in ('Cancelada', 'Entregada')
order by o.folio limit 1;

-- Persona activa de Bordado.
select set_config('prueba.empleado', coalesce((
  select e.id::text from public.empleados e join public.talleres t on t.id = e.taller_id and t.nombre = 'bordado'
  where e.activo and e.fecha_baja is null order by e.nombre limit 1), ''), true);

-- Usuarios por rol ('' si no hay).
select set_config('prueba.' || x.clave, coalesce((
  select json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text
  from public.usuarios u join public.roles r on r.id = u.rol_id
  where r.nombre = x.rol and u.estado = 'activo' and u.auth_user_id is not null
    and u.id::text <> coalesce(current_setting('prueba.vendedor_id', true), '')
  order by u.nombre limit 1), ''), true)
from (values ('admin_primario', 'admin_primario'), ('vendedor', 'otro_vendedor'), ('bordador', 'bordador')) x(rol, clave);

do $t$
begin
  if current_setting('prueba.trabajo', true) is null or current_setting('prueba.admin_primario') = ''
     or current_setting('prueba.empleado') = '' then
    raise exception 'PRUEBA NO EJECUTADA: se necesita un producto en Bordado (sin terminar) de una orden abierta de un vendedor activo, un admin primario y una persona activa del taller de Bordado.';
  end if;
end;
$t$;

-- ===================================================================== A. parámetros
set local role authenticated;
do $t$
declare
  p jsonb;
begin
  perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
  p := public.parametros_diseno_actuales();
  insert into resultados (prueba, resultado) values ('1 parámetros incluyen jornada y consumo',
    case when p ? 'bordado_horas_jornada' and p ? 'bordado_metros_millar' then 'sí (bien)' else p::text || ' (mal)' end);
  begin
    perform public.guardar_parametros_diseno('{"bordado_horas_jornada": 10}'::jsonb);
    insert into resultados (prueba, resultado) values ('2 vendedor cambia la jornada', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('2 vendedor cambia la jornada', 'bloqueado (bien)');
  end;

  perform set_config('request.jwt.claims', current_setting('prueba.admin_primario'), true);
  begin
    perform public.guardar_parametros_diseno('{"bordado_eficiencia_pct": 150}'::jsonb);
    insert into resultados (prueba, resultado) values ('3 admin guarda eficiencia de 150 %', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('3 admin guarda eficiencia de 150 %', 'bloqueado (bien)');
  end;
  p := public.guardar_parametros_diseno('{"bordado_horas_jornada": 9, "bordado_eficiencia_pct": 80}'::jsonb);
  insert into resultados (prueba, resultado) values ('4 admin guarda jornada 9 h y 80 %',
    case when (p ->> 'bordado_horas_jornada')::numeric = 9 and (p ->> 'bordado_eficiencia_pct')::numeric = 80
         then 'guardado (bien)' else p::text || ' (mal)' end);
end;
$t$;

-- ===================================================================== B. máquinas
reset role;
-- Dos máquinas de prueba en Bordado: 4 cabezas a 800 ppm y 1 cabeza inactiva.
insert into public.maquinas (taller_id, nombre, cabezas, activo, ppm, servicio_cada_millones)
select t.id, x.nombre, x.cabezas, x.activo, 800, 50
from public.talleres t, (values ('Prueba 4 cabezas', 4::smallint, true), ('Prueba apagada', 1::smallint, false)) x(nombre, cabezas, activo)
where t.nombre = 'bordado';

set local role authenticated;
do $t$
declare
  cnt int;
  v_cap numeric;
  v_unidad text;
  v_fuente text;
begin
  perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
  begin
    select count(*) into cnt from public.estado_maquinas_bordado();
    insert into resultados (prueba, resultado) values ('5 vendedor consulta el estado de máquinas', 'lo vio (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('5 vendedor consulta el estado de máquinas', 'bloqueado (bien)');
  end;

  perform set_config('request.jwt.claims', current_setting('prueba.admin_primario'), true);
  select count(*) into cnt from public.estado_maquinas_bordado() where nombre like 'Prueba %';
  insert into resultados (prueba, resultado) values ('6 admin consulta el estado de máquinas',
    case when cnt = 2 then 've las 2 de prueba (bien)' else cnt || ' de prueba (mal)' end);

  begin
    update public.maquinas set ppm = 5000 where nombre = 'Prueba 4 cabezas';
    insert into resultados (prueba, resultado) values ('7 velocidad de 5,000 ppm', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('7 velocidad de 5,000 ppm', 'bloqueado (bien)');
  end;

  -- Capacidad: incluye las 4 cabezas activas × 9 h × 80 % = 28.8 h (más las máquinas reales).
  select c.capacidad, c.unidad, c.fuente into v_cap, v_unidad, v_fuente
  from public.carga_talleres() c where c.taller = 'bordado';
  insert into resultados (prueba, resultado) values ('8 capacidad de Bordado en horas de máquina',
    case when v_unidad = 'horas' and v_fuente = 'maquinas' and v_cap >= 28.8 then v_cap || ' h (bien)' else coalesce(v_unidad, 'null') || ' ' || coalesce(v_cap::text, 'null') || ' (mal)' end);
end;
$t$;

-- ===================================================================== C. prendas del cliente
do $t$
declare
  v_orden uuid := current_setting('prueba.orden')::uuid;
  v_id uuid;
  v_folio text;
  cnt int;
begin
  perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
  insert into public.recepciones_prendas (orden_id, descripcion, cantidad, entrego)
  values (v_orden, 'Playeras polo de prueba', 50, 'Cliente de prueba')
  returning id, folio into v_id, v_folio;
  perform set_config('prueba.recepcion', v_id::text, true);
  insert into resultados (prueba, resultado) values ('9 vendedor de la orden registra prendas',
    case when v_folio like 'RP-%' then v_folio || ' (bien)' else coalesce(v_folio, 'sin folio') || ' (mal)' end);

  update public.recepciones_prendas set folio = 'RP-99999' where id = v_id;
  select folio into v_folio from public.recepciones_prendas where id = v_id;
  insert into resultados (prueba, resultado) values ('10 cambiar el folio',
    case when v_folio <> 'RP-99999' then 'se conservó (bien)' else 'cambió (mal)' end);

  begin
    update public.recepciones_prendas set entregadas = 48, sobrantes = 0, danadas = 2 where id = v_id;
    insert into resultados (prueba, resultado) values ('11 cerrar sin fecha de cierre', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('11 cerrar sin fecha de cierre', 'bloqueado (bien)');
  end;

  delete from public.recepciones_prendas where id = v_id;
  get diagnostics cnt = row_count;
  insert into resultados (prueba, resultado) values ('12 vendedor borra la recepción',
    case when cnt = 0 then 'no borró (bien)' else 'la borró (mal)' end);

  if current_setting('prueba.otro_vendedor') = '' then
    insert into resultados (prueba, resultado) values ('13 otro vendedor registra prendas', 'no hay otro vendedor: no se probó');
  else
    perform set_config('request.jwt.claims', current_setting('prueba.otro_vendedor'), true);
    begin
      insert into public.recepciones_prendas (orden_id, descripcion, cantidad) values (v_orden, 'X', 1);
      insert into resultados (prueba, resultado) values ('13 otro vendedor registra prendas', 'NO BLOQUEÓ (mal)');
    exception when others then
      insert into resultados (prueba, resultado) values ('13 otro vendedor registra prendas', 'bloqueado (bien)');
    end;
  end if;
end;
$t$;

-- ===================================================================== D. piezas dañadas
do $t$
declare
  v_trabajo uuid := current_setting('prueba.trabajo')::uuid;
  v_emp uuid := current_setting('prueba.empleado')::uuid;
  r jsonb;
  cnt int;
begin
  perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
  begin
    perform public.reportar_merma('bordado', v_emp, null, v_trabajo, 1, 'hilo', null, null);
    insert into resultados (prueba, resultado) values ('14 vendedor reporta pieza dañada', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('14 vendedor reporta pieza dañada', 'bloqueado (bien)');
  end;

  perform set_config('request.jwt.claims', current_setting('prueba.admin_primario'), true);
  begin
    perform public.reportar_merma('bordado', v_emp, null, v_trabajo, 1, 'otro', null, '   ');
    insert into resultados (prueba, resultado) values ('15 causa «otro» sin nota', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('15 causa «otro» sin nota', 'bloqueado (bien)');
  end;
  begin
    perform public.reportar_merma('bordado', v_emp, null, v_trabajo, 0, 'hilo', null, null);
    insert into resultados (prueba, resultado) values ('16 cero piezas', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('16 cero piezas', 'bloqueado (bien)');
  end;

  r := public.reportar_merma('bordado', v_emp, null, v_trabajo, 2, 'perforada', null, 'Prueba');
  insert into resultados (prueba, resultado) values ('17 admin captura 2 perforadas',
    case when (r ->> 'ok')::boolean and (r ->> 'prenda_cliente')::boolean then 'registradas como prenda del cliente (bien)'
         else r::text || ' (mal)' end);

  perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
  select count(*) into cnt from public.mermas_produccion where id = (r ->> 'id')::uuid;
  insert into resultados (prueba, resultado) values ('18 vendedor de la orden ve la merma',
    case when cnt = 1 then 'la ve (bien)' else 'no la ve (mal)' end);
  select count(*) into cnt from public.notificaciones
  where destinatario_id = current_setting('prueba.vendedor_id')::uuid and titulo like '2 piezas dañadas%';
  insert into resultados (prueba, resultado) values ('19 aviso al vendedor (prenda del cliente)',
    case when cnt >= 1 then 'avisado (bien)' else 'sin aviso (mal)' end);

  if current_setting('prueba.otro_vendedor') <> '' then
    perform set_config('request.jwt.claims', current_setting('prueba.otro_vendedor'), true);
    select count(*) into cnt from public.mermas_produccion where id = (r ->> 'id')::uuid;
    insert into resultados (prueba, resultado) values ('20 otro vendedor ve la merma',
      case when cnt = 0 then 'no la ve (bien)' else 'la ve (mal)' end);
  end if;

  if current_setting('prueba.bordador') <> '' then
    perform set_config('request.jwt.claims', current_setting('prueba.bordador'), true);
    r := public.reportar_merma('bordado', v_emp, '0000000000', v_trabajo, 1, 'hilo', null, null);
    insert into resultados (prueba, resultado) values ('21 tableta con PIN equivocado',
      case when not (r ->> 'ok')::boolean then 'rechazado (bien)' else 'lo aceptó (mal)' end);
  end if;
end;
$t$;

-- ===================================================================== E. bono por puntadas
do $t$
declare
  cnt int;
begin
  perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
  begin
    select count(*) into cnt from public.produccion_puntadas_empleados(current_date - 7, current_date);
    insert into resultados (prueba, resultado) values ('22 vendedor consulta bonos', 'los vio (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('22 vendedor consulta bonos', 'bloqueado (bien)');
  end;
  begin
    perform public.guardar_bono_bordado(1);
    insert into resultados (prueba, resultado) values ('23 vendedor cambia la tarifa', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('23 vendedor cambia la tarifa', 'bloqueado (bien)');
  end;

  perform set_config('request.jwt.claims', current_setting('prueba.admin_primario'), true);
  begin
    perform public.guardar_bono_bordado(500);
    insert into resultados (prueba, resultado) values ('24 tarifa de $500 por millar', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('24 tarifa de $500 por millar', 'bloqueado (bien)');
  end;
  perform public.guardar_bono_bordado(0.5);
  select count(*) into cnt from public.produccion_puntadas_empleados(current_date - 30, current_date)
  where tarifa_millar = 0.5 and bono = round(puntadas / 1000.0 * 0.5, 2);
  insert into resultados (prueba, resultado) values ('25 admin consulta bonos (30 días)',
    cnt || ' persona(s) con el bono bien calculado (bien)');

  raise exception E'PRUEBA TERMINADA (no se guardó nada). Resultados:\n%',
    (select string_agg(prueba || ' → ' || resultado, E'\n' order by n) from resultados);
end;
$t$;
