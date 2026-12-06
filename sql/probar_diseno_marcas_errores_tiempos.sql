-- =====================================================================
-- probar_diseno_marcas_errores_tiempos.sql — Prueba de
-- sql/diseno_marcas_errores_tiempos.sql (NO deja datos)
-- =====================================================================
-- Ejecútalo en el SQL Editor DESPUÉS de aplicar diseno_marcas_errores_tiempos.sql
-- (elige "Run without RLS": la tabla `resultados` es temporal). Recorre:
--   A. marcas del cliente sobre el boceto (enlace público);
--   B. error de diseño reportado desde la tableta (PIN, regreso a Diseño, avisos,
--      bloqueo al completar, resolver y permisos);
--   C. cronómetro por diseño (iniciar, pausar, tramo olvidado, cierre al completar);
--   D. estadísticas de retrabajo y tiempo.
-- Usa un producto real que pase por Diseño y por Sublimación, Corte o Bordado (con la
-- cuenta de ese taller activa); da de alta una persona de prueba en ese taller con PIN
-- 4321 y crea dos versiones de boceto. Termina SIEMPRE con el error "PRUEBA TERMINADA
-- (no se guardó nada)", que deshace todo. Ninguna línea debe decir "(mal)".
-- =====================================================================
begin;

create temp table resultados (n serial, prueba text, resultado text) on commit drop;
grant all on resultados to authenticated, anon;
grant usage on sequence resultados_n_seq to authenticated, anon;

-- Producto de una orden abierta que pasa por Diseño y por un taller con archivo
-- (Sublimación, Corte o Bordado) cuya cuenta de taller está activa.
select set_config('prueba.detalle', d.id::text, true),
       set_config('prueba.orden', o.id::text, true),
       set_config('prueba.pt', pt.id::text, true),
       set_config('prueba.pt_diseno', ptd.id::text, true),
       set_config('prueba.taller', t.nombre, true),
       set_config('prueba.taller_id', t.id::text, true),
       set_config('prueba.vendedor_id', coalesce(o.vendedor_id::text, ''), true),
       set_config('prueba.vendedor', coalesce((select json_build_object('sub', v.auth_user_id, 'role', 'authenticated')::text
                                               from public.usuarios v where v.id = o.vendedor_id and v.auth_user_id is not null), ''), true),
       set_config('prueba.cuenta_taller_id', ut.id::text, true),
       set_config('prueba.cuenta_taller', json_build_object('sub', ut.auth_user_id, 'role', 'authenticated')::text, true)
from public.produccion_taller pt
join public.talleres t on t.id = pt.taller_id and t.nombre in ('sublimacion', 'corte', 'bordado')
join public.produccion_taller ptd on ptd.orden_detalle_id = pt.orden_detalle_id
join public.talleres td on td.id = ptd.taller_id and td.nombre = 'diseno'
join public.orden_detalles d on d.id = pt.orden_detalle_id
join public.ordenes o on o.id = d.orden_id
left join public.estados_orden eo on eo.id = o.estado_id
join lateral (
  select u.id, u.auth_user_id from public.usuarios u join public.roles r on r.id = u.rol_id
  where u.estado = 'activo' and u.auth_user_id is not null
    and r.nombre = case t.nombre when 'sublimacion' then 'sublimador' when 'corte' then 'cortador' else 'bordador' end
  order by u.nombre limit 1) ut on true
where coalesce(eo.nombre, '') not in ('Cancelada', 'Entregada')
order by o.folio desc limit 1;

-- Usuarios por rol ('' si no hay).
select set_config('prueba.' || x.clave, coalesce((
  select json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text
  from public.usuarios u join public.roles r on r.id = u.rol_id
  where r.nombre = x.rol and u.estado = 'activo' and u.auth_user_id is not null
    and u.id::text <> coalesce(current_setting('prueba.vendedor_id', true), '')
  order by u.nombre limit 1), ''), true),
       set_config('prueba.' || x.clave || '_id', coalesce((
  select u.id::text
  from public.usuarios u join public.roles r on r.id = u.rol_id
  where r.nombre = x.rol and u.estado = 'activo' and u.auth_user_id is not null
    and u.id::text <> coalesce(current_setting('prueba.vendedor_id', true), '')
  order by u.nombre limit 1), ''), true)
from (values ('disenador', 'disenador'), ('admin_primario', 'admin_primario'), ('vendedor', 'otro_vendedor')) x(rol, clave);

do $t$
begin
  if current_setting('prueba.detalle', true) is null or current_setting('prueba.disenador') = '' then
    raise exception 'PRUEBA NO EJECUTADA: se necesita un producto de una orden abierta que pase por Diseño y por Sublimación, Corte o Bordado (con la cuenta de ese taller activa), y un diseñador activo.';
  end if;
end;
$t$;

-- Persona de prueba en el taller con PIN 4321; Diseño del producto terminado y dos
-- versiones del boceto enviadas al cliente con su enlace.
do $t$
declare
  v_det uuid := current_setting('prueba.detalle')::uuid;
  v_orden uuid := current_setting('prueba.orden')::uuid;
  v_emp uuid;
  v_max int;
  v_a uuid;
  v_b uuid;
  v_tok text;
begin
  insert into public.empleados (nombre, fecha_ingreso, taller_id)
  values ('Persona de prueba tableta', current_date, current_setting('prueba.taller_id')::uuid)
  returning id into v_emp;
  insert into public.empleado_pin (empleado_id, pin_hash) values (v_emp, extensions.crypt('4321', extensions.gen_salt('bf')));
  perform set_config('prueba.empleado', v_emp::text, true);

  update public.produccion_taller set estado = 'completed' where id = current_setting('prueba.pt_diseno')::uuid;

  select coalesce(max(version), 0) into v_max from public.propuestas_diseno where orden_detalle_id = v_det;
  insert into public.propuestas_diseno (orden_id, orden_detalle_id, version, archivo_path, estado)
  values (v_orden, v_det, v_max + 1, v_orden || '/' || v_det || '/prueba-marcas-a.png', 'enviada') returning id into v_a;
  insert into public.propuestas_diseno (orden_id, orden_detalle_id, version, archivo_path, estado)
  values (v_orden, v_det, v_max + 2, v_orden || '/' || v_det || '/prueba-marcas-b.png', 'enviada') returning id into v_b;
  insert into public.enlaces_aprobacion (propuesta_id, orden_id, url_archivo, url_expira)
  values (v_a, v_orden, 'https://prueba.invalid/a.png', now() + interval '1 day') returning token::text into v_tok;
  perform set_config('prueba.token_a', v_tok, true);
  perform set_config('prueba.propuesta_a', v_a::text, true);
  insert into public.enlaces_aprobacion (propuesta_id, orden_id, url_archivo, url_expira)
  values (v_b, v_orden, 'https://prueba.invalid/b.png', now() + interval '1 day') returning token::text into v_tok;
  perform set_config('prueba.token_b', v_tok, true);
  perform set_config('prueba.propuesta_b', v_b::text, true);
end;
$t$;

-- ===================================================================== A. marcas del cliente
set local role anon;
do $t$
declare
  v_tok uuid := current_setting('prueba.token_a')::uuid;
  v_muchas jsonb;
begin
  select jsonb_agg(jsonb_build_object('x', 0.5, 'y', 0.5, 'texto', 'Cambio ' || i)) into v_muchas from generate_series(1, 16) i;
  begin
    perform public.responder_propuesta_publica(v_tok, false, 'Ana Prueba', 'Varios cambios', v_muchas);
    insert into resultados (prueba, resultado) values ('1 cliente manda 16 marcas', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('1 cliente manda 16 marcas', 'bloqueado: ' || sqlerrm || ' (bien)');
  end;

  begin
    perform public.responder_propuesta_publica(v_tok, false, 'Ana Prueba', 'Cambio', '[{"x": 1.5, "y": 0.2, "texto": "Fuera"}]'::jsonb);
    insert into resultados (prueba, resultado) values ('2 marca fuera de la imagen', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('2 marca fuera de la imagen', 'bloqueado (bien)');
  end;

  begin
    perform public.responder_propuesta_publica(v_tok, false, 'Ana Prueba', 'Cambio', '[{"x": 0.2, "y": 0.2, "texto": "   "}]'::jsonb);
    insert into resultados (prueba, resultado) values ('3 marca sin texto', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('3 marca sin texto', 'bloqueado (bien)');
  end;

  perform public.responder_propuesta_publica(v_tok, false, 'Ana Prueba', 'Marcas en el diseño:' || chr(10) || '1. Logo más grande' || chr(10) || '2. Azul más oscuro',
    '[{"x": 0.123456, "y": 0.3, "texto": "  Logo   más grande "}, {"x": 0.7, "y": 0.81, "texto": "Azul más oscuro"}]'::jsonb);

  -- Aprobar con marcas: las marcas no se guardan.
  perform public.responder_propuesta_publica(current_setting('prueba.token_b')::uuid, true, 'Ana Prueba', null,
    '[{"x": 0.5, "y": 0.5, "texto": "No debe guardarse"}]'::jsonb);
end;
$t$;
reset role;

insert into resultados (prueba, resultado)
select '4 cambios con 2 marcas',
       case when p.estado = 'rechazada' and jsonb_array_length(p.respuesta_marcas) = 2
             and p.respuesta_marcas -> 0 ->> 'texto' = 'Logo más grande' and (p.respuesta_marcas -> 0 ->> 'x')::numeric = 0.1235
            then 'guardadas, limpias y redondeadas (bien)' else coalesce(p.respuesta_marcas::text, 'sin marcas') || ' (mal)' end
from public.propuestas_diseno p where p.id = current_setting('prueba.propuesta_a')::uuid;

insert into resultados (prueba, resultado)
select '5 aprobar con marcas',
       case when p.estado = 'aprobada' and p.respuesta_marcas is null then 'aprobada sin marcas (bien)' else p.estado || ' ' || coalesce(p.respuesta_marcas::text, '') || ' (mal)' end
from public.propuestas_diseno p where p.id = current_setting('prueba.propuesta_b')::uuid;

-- ===================================================================== B. error desde la tableta
set local role authenticated;
do $t$
declare
  r jsonb;
  v_emp uuid := current_setting('prueba.empleado')::uuid;
  v_pt uuid := current_setting('prueba.pt')::uuid;
  v_taller text := current_setting('prueba.taller');
  v_estado text;
  cnt int;
begin
  perform set_config('request.jwt.claims', current_setting('prueba.cuenta_taller'), true);
  r := public.reportar_error_diseno(v_taller, v_emp, '0000', v_pt, 'medidas', null);
  insert into resultados (prueba, resultado) values ('6 PIN equivocado',
    case when (r ->> 'ok')::boolean is false then 'rechazado: ' || (r ->> 'error') || ' (bien)' else r::text || ' (mal)' end);

  begin
    perform public.reportar_error_diseno(v_taller, v_emp, '4321', v_pt, 'otro', '   ');
    insert into resultados (prueba, resultado) values ('7 tipo «otro» sin nota', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('7 tipo «otro» sin nota', 'bloqueado (bien)');
  end;

  begin
    perform public.reportar_error_diseno(v_taller, v_emp, '4321', current_setting('prueba.pt_diseno')::uuid, 'medidas', null);
    insert into resultados (prueba, resultado) values ('8 trabajo de otro taller', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('8 trabajo de otro taller', 'bloqueado (bien)');
  end;

  r := public.reportar_error_diseno(v_taller, v_emp, '4321', v_pt, 'medidas', 'El logo mide 8 cm y el molde pide 10');
  select estado into v_estado from public.produccion_taller where id = current_setting('prueba.pt_diseno')::uuid;
  insert into resultados (prueba, resultado) values ('9 taller reporta error de medidas',
    case when (r ->> 'ok')::boolean and not (r ->> 'repetido')::boolean and v_estado = 'in-progress'
         then 'registrado y Diseño regresó a «en proceso» (bien)' else r::text || ' Diseño=' || coalesce(v_estado, '?') || ' (mal)' end);
  perform set_config('prueba.error_id', r ->> 'id', true);

  r := public.reportar_error_diseno(v_taller, v_emp, '4321', v_pt, 'medidas', null);
  select count(*) into cnt from public.errores_diseno where orden_detalle_id = current_setting('prueba.detalle')::uuid and estado = 'abierto';
  insert into resultados (prueba, resultado) values ('10 mismo error otra vez',
    case when (r ->> 'repetido')::boolean and cnt = 1 then 'no se duplicó (bien)' else r::text || ' abiertos=' || cnt || ' (mal)' end);

  select count(*) into cnt from public.errores_diseno where id = current_setting('prueba.error_id')::uuid;
  insert into resultados (prueba, resultado) values ('11 la cuenta del taller ve su reporte',
    case when cnt = 1 then 'lo ve (bien)' else 'no lo ve (mal)' end);

  begin
    insert into public.errores_diseno (orden_detalle_id, orden_id, taller, tipo)
    values (current_setting('prueba.detalle')::uuid, current_setting('prueba.orden')::uuid, v_taller, 'colores');
    insert into resultados (prueba, resultado) values ('12 alta directa en la tabla', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('12 alta directa en la tabla', 'bloqueado (bien)');
  end;

  -- El diseñador no usa la tableta.
  perform set_config('request.jwt.claims', current_setting('prueba.disenador'), true);
  begin
    perform public.reportar_error_diseno(v_taller, v_emp, '4321', v_pt, 'colores', null);
    insert into resultados (prueba, resultado) values ('13 diseñador reporta desde la tableta', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('13 diseñador reporta desde la tableta', 'bloqueado (bien)');
  end;
end;
$t$;
reset role;

insert into resultados (prueba, resultado)
select '14 avisos del error',
       case when (current_setting('prueba.vendedor_id') = '' or bool_or(n.destinatario_id::text = current_setting('prueba.vendedor_id')))
             and bool_or(r.nombre = 'disenador')
            then format('%s aviso(s): vendedor y Diseño (bien)', count(*)) else format('%s aviso(s) (mal)', count(*)) end
from public.notificaciones n
join public.usuarios u on u.id = n.destinatario_id
join public.roles r on r.id = u.rol_id
where n.titulo = 'Error en el diseño: ' || (select folio from public.ordenes where id = current_setting('prueba.orden')::uuid);

set local role authenticated;
do $t$
declare
  v_id uuid := current_setting('prueba.error_id')::uuid;
  cnt int;
begin
  perform set_config('request.jwt.claims', current_setting('prueba.disenador'), true);
  begin
    update public.produccion_taller set estado = 'completed' where id = current_setting('prueba.pt_diseno')::uuid;
    get diagnostics cnt = row_count;
    insert into resultados (prueba, resultado) values ('15 completar Diseño con error abierto',
      case when cnt = 0 then 'el diseñador no puede editar esa fila (revisar datos de prueba)' else 'NO BLOQUEÓ (mal)' end);
  exception when others then
    insert into resultados (prueba, resultado) values ('15 completar Diseño con error abierto',
      case when sqlerrm like '%reportado%' then 'bloqueado por el error (bien)' else 'bloqueado por otra causa: ' || sqlerrm || ' (mal)' end);
  end;

  begin
    perform public.resolver_error_diseno(v_id, 'ok');
    insert into resultados (prueba, resultado) values ('16 resolver sin explicar', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('16 resolver sin explicar', 'bloqueado (bien)');
  end;

  begin
    perform public.resolver_error_diseno(v_id, 'No era del diseño', true);
    insert into resultados (prueba, resultado) values ('17 diseñador descarta el reporte', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('17 diseñador descarta el reporte', 'solo el admin primario (bien)');
  end;

  perform public.resolver_error_diseno(v_id, 'Se ajustó el logo a 10 cm y se subió el archivo final');
  insert into resultados (prueba, resultado)
  select '18 diseñador lo marca corregido',
         case when e.estado = 'resuelto' and e.resuelto_at is not null then 'resuelto (bien)' else e.estado || ' (mal)' end
  from public.errores_diseno e where e.id = v_id;

  begin
    update public.produccion_taller set estado = 'completed' where id = current_setting('prueba.pt_diseno')::uuid;
    insert into resultados (prueba, resultado) values ('19 completar Diseño ya corregido', 'ya no lo frena el error (bien)');
  exception when others then
    insert into resultados (prueba, resultado) values ('19 completar Diseño ya corregido',
      case when sqlerrm like '%reportado%' then 'lo sigue frenando el error (mal)' else 'ya no lo frena el error; falta otro paso: ' || sqlerrm || ' (bien)' end);
  end;

  if current_setting('prueba.otro_vendedor') <> '' then
    perform set_config('request.jwt.claims', current_setting('prueba.otro_vendedor'), true);
    select count(*) into cnt from public.errores_diseno where id = v_id;
    insert into resultados (prueba, resultado) values ('20 otro vendedor ve el reporte',
      case when cnt = 0 then 'no lo ve (bien)' else 'lo ve (mal)' end);
  else
    insert into resultados (prueba, resultado) values ('20 otro vendedor ve el reporte', 'no hay otro vendedor: no se probó');
  end if;
end;
$t$;
reset role;

insert into resultados (prueba, resultado)
select '21 aviso de corregido al taller',
       case when count(*) > 0 then 'la cuenta del taller recibió el aviso (bien)' else 'sin aviso (mal)' end
from public.notificaciones n
where n.destinatario_id = current_setting('prueba.cuenta_taller_id')::uuid and n.titulo like 'Error de diseño corregido:%';

-- Diseño otra vez «en proceso» para el cronómetro (sin usuario: sin bloqueos).
select set_config('request.jwt.claims', '{}', true);
update public.produccion_taller set estado = 'in-progress' where id = current_setting('prueba.pt_diseno')::uuid;

-- ===================================================================== C. cronómetro
set local role authenticated;
do $t$
declare
  v_det uuid := current_setting('prueba.detalle')::uuid;
  v_yo uuid := current_setting('prueba.disenador_id')::uuid;
  abiertos int;
  total int;
  m int;
begin
  if current_setting('prueba.vendedor') <> '' then
    perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
    begin
      perform public.iniciar_tiempo_diseno(v_det);
      insert into resultados (prueba, resultado) values ('22 vendedor inicia el cronómetro', 'NO BLOQUEÓ (mal)');
    exception when others then
      insert into resultados (prueba, resultado) values ('22 vendedor inicia el cronómetro', 'bloqueado (bien)');
    end;
  end if;

  perform set_config('request.jwt.claims', current_setting('prueba.disenador'), true);
  perform public.iniciar_tiempo_diseno(v_det);
  perform public.iniciar_tiempo_diseno(v_det);
  select count(*) filter (where fin is null), count(*) into abiertos, total from public.tiempos_diseno where usuario_id = v_yo and orden_detalle_id = v_det;
  insert into resultados (prueba, resultado) values ('23 iniciar dos veces',
    case when abiertos = 1 and total = 2 then 'un solo cronómetro abierto (bien)' else format('abiertos=%s total=%s (mal)', abiertos, total) end);

  m := public.pausar_tiempo_diseno();
  select count(*) into abiertos from public.tiempos_diseno where usuario_id = v_yo and fin is null;
  insert into resultados (prueba, resultado) values ('24 pausar',
    case when abiertos = 0 and m >= 0 then 'pausado (bien)' else format('abiertos=%s (mal)', abiertos) end);

  begin
    insert into public.tiempos_diseno (orden_detalle_id, orden_id, usuario_id) values (v_det, current_setting('prueba.orden')::uuid, v_yo);
    insert into resultados (prueba, resultado) values ('25 alta directa de tiempo', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('25 alta directa de tiempo', 'bloqueado (bien)');
  end;
end;
$t$;
reset role;

-- Tramo olvidado de 12 h: al pausar se corta a 10 h.
insert into public.tiempos_diseno (orden_detalle_id, orden_id, usuario_id, inicio)
values (current_setting('prueba.detalle')::uuid, current_setting('prueba.orden')::uuid, current_setting('prueba.disenador_id')::uuid, now() - interval '12 hours');

set local role authenticated;
do $t$
declare
  m int;
  r record;
  cnt int;
begin
  perform set_config('request.jwt.claims', current_setting('prueba.disenador'), true);
  m := public.pausar_tiempo_diseno();
  insert into resultados (prueba, resultado) values ('26 tramo olvidado 12 h',
    case when m = 600 then 'se cortó a 10 h (bien)' else m || ' min (mal)' end);

  select * into r from public.resumen_tiempos_diseno(array[current_setting('prueba.detalle')::uuid]);
  insert into resultados (prueba, resultado) values ('27 resumen del diseñador',
    case when r.minutos >= 600 and r.abierto_usuario is null then r.minutos || ' min, nada corriendo (bien)' else coalesce(r::text, 'vacío') || ' (mal)' end);

  if current_setting('prueba.vendedor') <> '' then
    perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
    select count(*) into cnt from public.resumen_tiempos_diseno(array[current_setting('prueba.detalle')::uuid]);
    insert into resultados (prueba, resultado) values ('28 resumen del vendedor', case when cnt = 0 then 'no ve tiempos (bien)' else 've tiempos (mal)' end);
  end if;

  -- Un cronómetro corriendo se pausa solo al completar Diseño.
  perform set_config('request.jwt.claims', current_setting('prueba.disenador'), true);
  perform public.iniciar_tiempo_diseno(current_setting('prueba.detalle')::uuid);
end;
$t$;
reset role;

-- Se completa sin usuario (sin los bloqueos de aprobación y archivo final).
select set_config('request.jwt.claims', '{}', true);
update public.produccion_taller set estado = 'completed' where id = current_setting('prueba.pt_diseno')::uuid;

insert into resultados (prueba, resultado)
select '29 completar Diseño pausa el cronómetro',
       case when count(*) filter (where fin is null) = 0 and bool_or(cerrado_auto) then 'pausado solo (bien)' else 'sigue corriendo (mal)' end
from public.tiempos_diseno
where orden_detalle_id = current_setting('prueba.detalle')::uuid and usuario_id = current_setting('prueba.disenador_id')::uuid;

set local role authenticated;
do $t$
declare
  r jsonb;
begin
  perform set_config('request.jwt.claims', current_setting('prueba.disenador'), true);
  begin
    perform public.iniciar_tiempo_diseno(current_setting('prueba.detalle')::uuid);
    insert into resultados (prueba, resultado) values ('30 iniciar con Diseño terminado', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('30 iniciar con Diseño terminado', 'bloqueado (bien)');
  end;

  -- ===================================================================== D. estadísticas
  r := public.estadisticas_retrabajo_tiempo(current_date - 1, current_date + 1);
  insert into resultados (prueba, resultado) values ('31 estadísticas del diseñador',
    case when (r -> 'errores' ->> 'total')::int >= 1 and (r -> 'tiempo' ->> 'horas')::numeric >= 10
              and jsonb_array_length(r -> 'tiempo' -> 'por_diseno') >= 1
         then format('%s error(es), %s h (bien)', r -> 'errores' ->> 'total', r -> 'tiempo' ->> 'horas') else r::text || ' (mal)' end);

  if current_setting('prueba.vendedor') <> '' then
    perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
    r := public.estadisticas_retrabajo_tiempo(current_date - 1, current_date + 1);
    insert into resultados (prueba, resultado) values ('32 estadísticas del vendedor',
      case when r -> 'tiempo' = 'null'::jsonb and (r -> 'errores' ->> 'total')::int >= 1 then 've errores de su orden, no tiempos (bien)' else r::text || ' (mal)' end);
  end if;

  perform set_config('request.jwt.claims', current_setting('prueba.cuenta_taller'), true);
  begin
    perform public.estadisticas_retrabajo_tiempo(current_date - 1, current_date + 1);
    insert into resultados (prueba, resultado) values ('33 cuenta del taller ve estadísticas', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('33 cuenta del taller ve estadísticas', 'bloqueado (bien)');
  end;
end;
$t$;
reset role;

-- ===================================================================== resultado
do $t$
begin
  raise exception E'PRUEBA TERMINADA (no se guardó nada). Taller probado: %. Resultados:\n%',
    current_setting('prueba.taller'),
    (select string_agg(prueba || ' → ' || resultado, E'\n' order by n) from resultados);
end;
$t$;
