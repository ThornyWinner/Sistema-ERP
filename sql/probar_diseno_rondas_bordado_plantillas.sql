-- =====================================================================
-- probar_diseno_rondas_bordado_plantillas.sql — Prueba de
-- sql/diseno_rondas_bordado_plantillas.sql (NO deja datos)
-- =====================================================================
-- Ejecútalo en el SQL Editor DESPUÉS de aplicar diseno_rondas_bordado_plantillas.sql
-- (elige "Run without RLS": la tabla `resultados` es temporal). Recorre:
--   A. parámetros de Diseño (quién los ve y quién los cambia);
--   B. rondas de cambios: aviso al vendedor, cargo de la ronda extra, bonificación y
--      el dato para el enlace público;
--   C. plantillas de prenda (quién sube, versiones y archivo inmutable).
-- Para B fija dentro de la transacción 2 rondas incluidas a $250 y crea 3 versiones
-- con cambios pedidos en un producto real; en C registra archivos de mentira en
-- storage.objects. Termina SIEMPRE con el error "PRUEBA TERMINADA (no se guardó
-- nada)", que deshace todo. Ninguna línea debe decir "(mal)".
-- =====================================================================
begin;

create temp table resultados (n serial, prueba text, resultado text) on commit drop;
grant all on resultados to authenticated, anon;
grant usage on sequence resultados_n_seq to authenticated, anon;

-- Producto en Diseño (sin terminar) de una orden abierta, sin facturar, de un vendedor activo.
select set_config('prueba.detalle', d.id::text, true),
       set_config('prueba.orden', o.id::text, true),
       set_config('prueba.vendedor_id', u.id::text, true),
       set_config('prueba.vendedor', json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text, true)
from public.produccion_taller pt
join public.talleres t on t.id = pt.taller_id and t.nombre = 'diseno'
join public.orden_detalles d on d.id = pt.orden_detalle_id
join public.ordenes o on o.id = d.orden_id
join public.usuarios u on u.id = o.vendedor_id and u.estado = 'activo' and u.auth_user_id is not null
join public.roles r on r.id = u.rol_id and r.nombre = 'vendedor'
left join public.estados_orden eo on eo.id = o.estado_id
where coalesce(pt.estado, 'pending') <> 'completed'
  and coalesce(eo.nombre, '') not in ('Cancelada', 'Entregada')
  and not exists (select 1 from public.cfdis c where c.orden_id = o.id and c.estado in ('vigente', 'en_proceso'))
order by o.folio limit 1;

-- Usuarios por rol ('' si no hay).
select set_config('prueba.' || x.clave, coalesce((
  select json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text
  from public.usuarios u join public.roles r on r.id = u.rol_id
  where r.nombre = x.rol and u.estado = 'activo' and u.auth_user_id is not null
    and u.id::text <> coalesce(current_setting('prueba.vendedor_id', true), '')
  order by u.nombre limit 1), ''), true)
from (values ('disenador', 'disenador'), ('admin_primario', 'admin_primario'), ('vendedor', 'otro_vendedor'), ('cortador', 'cortador')) x(rol, clave);

do $t$
begin
  if current_setting('prueba.detalle', true) is null or current_setting('prueba.disenador') = '' then
    raise exception 'PRUEBA NO EJECUTADA: se necesita un producto en Diseño (sin terminar) de una orden abierta y sin facturar de un vendedor activo, y un diseñador activo.';
  end if;
end;
$t$;

-- 2 rondas incluidas a $250 (solo dentro de la transacción).
update public.parametros_diseno set rondas_incluidas = 2, precio_ronda_extra = 250 where id;

-- ===================================================================== A. parámetros
set local role authenticated;
do $t$
declare
  p jsonb;
  cnt int;
begin
  perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
  p := public.parametros_diseno_actuales();
  insert into resultados (prueba, resultado) values ('1 vendedor consulta parámetros',
    case when p ? 'bordado_ppm' and p -> 'bordado_costo_minuto' = 'null'::jsonb then 've precios, no el costo (bien)' else 've el costo: ' || p::text || ' (mal)' end);

  begin
    perform public.guardar_parametros_diseno('{"rondas_incluidas": 5}'::jsonb);
    insert into resultados (prueba, resultado) values ('2 vendedor cambia parámetros', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('2 vendedor cambia parámetros', 'bloqueado (bien)');
  end;

  begin
    select count(*) into cnt from public.parametros_diseno;
    insert into resultados (prueba, resultado) values ('3 vendedor lee la tabla directo', 'la leyó (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('3 vendedor lee la tabla directo', 'bloqueado (bien)');
  end;

  if current_setting('prueba.admin_primario') = '' then
    insert into resultados (prueba, resultado) values ('4 admin guarda descuento inválido', 'no hay admin primario: no se probó');
  else
    perform set_config('request.jwt.claims', current_setting('prueba.admin_primario'), true);
    begin
      perform public.guardar_parametros_diseno('{"bordado_descuentos": [{"desde": 1, "pct": 95}]}'::jsonb);
      insert into resultados (prueba, resultado) values ('4 admin guarda descuento inválido', 'NO BLOQUEÓ (mal)');
    exception when others then
      insert into resultados (prueba, resultado) values ('4 admin guarda descuento inválido', 'bloqueado (bien)');
    end;
    p := public.guardar_parametros_diseno('{"bordado_descuentos": [{"desde": 100, "pct": 15}, {"desde": 12, "pct": 5}]}'::jsonb);
    insert into resultados (prueba, resultado) values ('5 admin guarda descuentos y ve el costo',
      case when (p -> 'bordado_descuentos' -> 0 ->> 'desde') = '12' and p -> 'bordado_costo_minuto' <> 'null'::jsonb
           then 'ordenados y con costo (bien)' else p::text || ' (mal)' end);
  end if;
end;
$t$;

-- ===================================================================== B. rondas de cambios
reset role;
-- Tres versiones con cambios pedidos (después de las que ya tenga el producto).
do $t$
declare
  v_det uuid := current_setting('prueba.detalle')::uuid;
  v_orden uuid := current_setting('prueba.orden')::uuid;
  v_max int;
  v_antes int;
  v_id uuid;
  i int;
begin
  select coalesce(max(version), 0) into v_max from public.propuestas_diseno where orden_detalle_id = v_det;
  select count(*) into v_antes from public.propuestas_diseno where orden_detalle_id = v_det and estado = 'rechazada';
  perform set_config('prueba.rechazos_antes', v_antes::text, true);
  select count(*) into i from public.notificaciones
  where destinatario_id = current_setting('prueba.vendedor_id')::uuid and titulo like 'Ronda extra de cambios%';
  perform set_config('prueba.avisos_antes', i::text, true);
  for i in 1..3 loop
    insert into public.propuestas_diseno (orden_id, orden_detalle_id, version, archivo_path, estado)
    values (v_orden, v_det, v_max + i, v_orden || '/' || v_det || '/prueba-rondas-v' || (v_max + i) || '.png', 'enviada')
    returning id into v_id;
    update public.propuestas_diseno set estado = 'rechazada', respuesta_comentarios = 'Cambio de prueba ' || i where id = v_id;
  end loop;
  -- Enlace de aprobación de la última, para la consulta pública.
  insert into public.enlaces_aprobacion (propuesta_id, orden_id, url_archivo, url_expira)
  values (v_id, v_orden, 'https://prueba.invalid/boceto.png', now() + interval '1 day')
  returning token::text into v_id;
  perform set_config('prueba.token_aprobacion', v_id::text, true);
end;
$t$;

insert into resultados (prueba, resultado)
select '6 rondas del producto',
       case when (r ->> 'cambios')::int = current_setting('prueba.rechazos_antes')::int + 3
             and (r ->> 'pendientes')::int = greatest((r ->> 'cambios')::int - 2, 0) - (r ->> 'cubiertas')::int
            then format('%s cambios, %s pendientes de cobro (bien)', r ->> 'cambios', r ->> 'pendientes')
            else r::text || ' (mal)' end
from (select private.rondas_diseno(current_setting('prueba.detalle')::uuid) as r) x;

insert into resultados (prueba, resultado)
select '7 aviso al vendedor por la ronda extra',
       case when count(*) > current_setting('prueba.avisos_antes')::int then count(*) - current_setting('prueba.avisos_antes')::int || ' aviso(s) (bien)'
            else 'sin aviso (mal)' end
from public.notificaciones
where destinatario_id = current_setting('prueba.vendedor_id')::uuid and titulo like 'Ronda extra de cambios%';

set local role authenticated;
do $t$
declare
  v_det uuid := current_setting('prueba.detalle')::uuid;
  v_partida uuid;
  d record;
begin
  perform set_config('request.jwt.claims', current_setting('prueba.disenador'), true);
  begin
    perform public.agregar_cargo_rondas(v_det);
    insert into resultados (prueba, resultado) values ('8 diseñador agrega el cargo', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('8 diseñador agrega el cargo', 'bloqueado (bien)');
  end;

  if current_setting('prueba.otro_vendedor') = '' then
    insert into resultados (prueba, resultado) values ('8b otro vendedor agrega el cargo', 'no hay otro vendedor: no se probó');
  else
    perform set_config('request.jwt.claims', current_setting('prueba.otro_vendedor'), true);
    begin
      perform public.agregar_cargo_rondas(v_det);
      insert into resultados (prueba, resultado) values ('8b otro vendedor agrega el cargo', 'NO BLOQUEÓ (mal)');
    exception when others then
      insert into resultados (prueba, resultado) values ('8b otro vendedor agrega el cargo', 'bloqueado (bien)');
    end;
  end if;

  -- El vendedor de la orden sí puede.
  perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
  v_partida := public.agregar_cargo_rondas(v_det);
  select cantidad, precio_unitario, descripcion into d from public.orden_detalles where id = v_partida;
  insert into resultados (prueba, resultado) values ('9 vendedor agrega el cargo',
    case when d.precio_unitario = 250 and d.descripcion like 'Ronda extra de cambios%'
         then format('%s ronda(s) × $250 (bien)', d.cantidad) else 'partida rara (mal)' end);
  perform set_config('prueba.partida', v_partida::text, true);

  begin
    perform public.agregar_cargo_rondas(v_det);
    insert into resultados (prueba, resultado) values ('10 cobrar otra vez', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('10 cobrar otra vez', 'bloqueado: ya no hay pendientes (bien)');
  end;

  begin
    perform public.bonificar_rondas(v_det, 'prueba');
    insert into resultados (prueba, resultado) values ('11 vendedor bonifica', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('11 vendedor bonifica', 'bloqueado (bien)');
  end;
end;
$t$;

-- Si se borra la partida, la ronda vuelve a quedar pendiente.
reset role;
delete from public.orden_detalles where id = current_setting('prueba.partida')::uuid;
insert into resultados (prueba, resultado)
select '12 se borra la partida del cargo',
       case when (private.rondas_diseno(current_setting('prueba.detalle')::uuid) ->> 'pendientes')::int > 0
            then 'la ronda vuelve a estar pendiente (bien)' else 'sigue cubierta (mal)' end;

set local role authenticated;
do $t$
declare
  v_det uuid := current_setting('prueba.detalle')::uuid;
begin
  if current_setting('prueba.admin_primario') = '' then
    insert into resultados (prueba, resultado) values ('13 admin bonifica', 'no hay admin primario: no se probó');
  else
    perform set_config('request.jwt.claims', current_setting('prueba.admin_primario'), true);
    begin
      perform public.bonificar_rondas(v_det, '   ');
      insert into resultados (prueba, resultado) values ('13 admin bonifica sin motivo', 'NO BLOQUEÓ (mal)');
    exception when others then
      insert into resultados (prueba, resultado) values ('13 admin bonifica sin motivo', 'bloqueado (bien)');
    end;
    perform public.bonificar_rondas(v_det, 'El error fue nuestro (prueba)');
    insert into resultados (prueba, resultado) values ('14 admin bonifica con motivo',
      case when exists (select 1 from public.cargos_rondas_diseno c where c.orden_detalle_id = v_det and c.estado = 'bonificado' and c.monto = 0)
           then 'queda bonificada sin cobro (bien)' else 'no se registró (mal)' end);
  end if;
end;
$t$;

set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
do $t$
declare
  r jsonb;
begin
  r := public.rondas_propuesta_publica(current_setting('prueba.token_aprobacion')::uuid);
  insert into resultados (prueba, resultado) values ('15 enlace público: rondas incluidas',
    case when (r ->> 'incluidas')::int = 2 and (r ->> 'siguiente_con_cargo')::boolean then 'incluye 2 y la siguiente se cobra (bien)' else coalesce(r::text, 'null') || ' (mal)' end);
  r := public.rondas_propuesta_publica(gen_random_uuid());
  insert into resultados (prueba, resultado) values ('16 enlace inventado', case when r is null then 'no existe (bien)' else 'respondió datos (mal)' end);
end;
$t$;

-- ===================================================================== C. plantillas
reset role;
do $t$
begin
  insert into storage.objects (bucket_id, name) values ('plantillas_prenda', 'plantillas/prueba-v1.cdr'), ('plantillas_prenda', 'plantillas/prueba-v2.cdr');
  perform set_config('prueba.hay_objeto', 'si', true);
exception when others then
  perform set_config('prueba.hay_objeto', 'no', true);
end;
$t$;

set local role authenticated;
do $t$
declare
  v_id uuid;
  v_nueva uuid;
  cnt int;
begin
  perform set_config('request.jwt.claims', current_setting('prueba.disenador'), true);
  insert into public.plantillas_prenda (nombre, tipo_prenda, tallas, formato, archivo_path, nombre_archivo, tamano)
  values ('Polo prueba', 'playera', 'CH a XG', 'cdr', 'plantillas/prueba-v1.cdr', 'polo.cdr', 1000)
  returning id into v_id;
  insert into resultados (prueba, resultado) values ('17 diseñador sube una plantilla', 'registrada (bien)');

  begin
    update public.plantillas_prenda set archivo_path = 'plantillas/otra.cdr' where id = v_id;
    insert into resultados (prueba, resultado) values ('18 cambiar el archivo directo', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('18 cambiar el archivo directo', 'bloqueado: se sube versión nueva (bien)');
  end;

  begin
    perform public.reemplazar_plantilla(v_id, 'plantillas/no-existe.cdr', 'x.cdr', 1, null);
    insert into resultados (prueba, resultado) values ('19 versión con archivo no subido', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('19 versión con archivo no subido', 'bloqueado (bien)');
  end;

  if current_setting('prueba.hay_objeto') = 'si' then
    v_nueva := public.reemplazar_plantilla(v_id, 'plantillas/prueba-v2.cdr', 'polo v2.cdr', 1200, 'Manga corregida');
    select count(*) into cnt from public.plantillas_prenda
    where (id = v_nueva and version = 2 and activa and anterior_id = v_id) or (id = v_id and not activa);
    insert into resultados (prueba, resultado) values ('20 nueva versión', case when cnt = 2 then 'v2 vigente y v1 archivada (bien)' else 'no quedó bien (mal)' end);
    begin
      perform public.reemplazar_plantilla(v_id, 'plantillas/prueba-v2.cdr', 'x.cdr', 1, null);
      insert into resultados (prueba, resultado) values ('21 reemplazar una versión vieja', 'NO BLOQUEÓ (mal)');
    exception when others then
      insert into resultados (prueba, resultado) values ('21 reemplazar una versión vieja', 'bloqueado (bien)');
    end;
  else
    insert into resultados (prueba, resultado) values ('20 nueva versión', 'no se pudo simular el archivo en storage: no se probó');
  end if;

  perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
  select count(*) into cnt from public.plantillas_prenda where nombre = 'Polo prueba';
  insert into resultados (prueba, resultado) values ('22 vendedor consulta plantillas', case when cnt = 0 then 'no las ve (bien)' else 'las ve (mal)' end);
  begin
    insert into public.plantillas_prenda (nombre, tipo_prenda, formato, archivo_path, nombre_archivo)
    values ('X', 'playera', 'cdr', 'plantillas/x.cdr', 'x.cdr');
    insert into resultados (prueba, resultado) values ('23 vendedor sube plantilla', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('23 vendedor sube plantilla', 'bloqueado (bien)');
  end;

  if current_setting('prueba.cortador') = '' then
    insert into resultados (prueba, resultado) values ('24 Corte consulta plantillas', 'no hay cortador: no se probó');
  else
    perform set_config('request.jwt.claims', current_setting('prueba.cortador'), true);
    select count(*) into cnt from public.plantillas_prenda where nombre = 'Polo prueba';
    insert into resultados (prueba, resultado) values ('24 Corte consulta plantillas', case when cnt > 0 then 'las ve (bien)' else 'no las ve (mal)' end);
    begin
      update public.plantillas_prenda set activa = false where nombre = 'Polo prueba';
      get diagnostics cnt = row_count;
      insert into resultados (prueba, resultado) values ('25 Corte archiva una plantilla', case when cnt = 0 then 'no cambió nada (bien)' else 'la archivó (mal)' end);
    exception when others then
      insert into resultados (prueba, resultado) values ('25 Corte archiva una plantilla', 'bloqueado (bien)');
    end;
  end if;

  raise exception E'PRUEBA TERMINADA (no se guardó nada). Resultados:\n%',
    (select string_agg(prueba || ' → ' || resultado, E'\n' order by n) from resultados);
end;
$t$;
