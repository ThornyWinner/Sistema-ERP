-- =====================================================================
-- probar_herramientas_vendedor.sql — Prueba de sql/herramientas_vendedor.sql (NO deja datos)
-- =====================================================================
-- Ejecútalo en el SQL Editor DESPUÉS de aplicar herramientas_vendedor.sql (elige "Run
-- without RLS": la tabla `resultados` es temporal). Recorre:
--   · Cotización en línea: el vendedor la crea, el cliente (sin sesión) la abre, pide
--     cambios, la acepta y ya no puede responder otra vez; avisos y vistas.
--   · Mis pendientes: aparecen la cotización con cambios y la aceptada; un rol de taller
--     no ve nada.
--   · Padrón de tallas: dos personas capturan en una lista del cliente, se precarga otra
--     lista con sus tallas, una confirma desde el enlace y el padrón se actualiza.
-- Termina SIEMPRE con el error "PRUEBA TERMINADA (no se guardó nada)", que deshace todo
-- (cotización, listas, padrón y notificaciones). Ninguna línea debe decir "(mal)".
-- =====================================================================
begin;

create temp table resultados (n serial, prueba text, resultado text) on commit drop;
grant all on resultados to authenticated, anon;
grant usage on sequence resultados_n_seq to authenticated, anon;

-- Vendedor activo con acceso, un cliente del catálogo y alguien de taller.
select set_config('prueba.vendedor_id', u.id::text, true),
       set_config('prueba.vendedor', json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text, true)
from public.usuarios u join public.roles r on r.id = u.rol_id
where r.nombre = 'vendedor' and u.estado = 'activo' and u.auth_user_id is not null
order by u.nombre limit 1;

select set_config('prueba.cliente', c.razon_social, true)
from public.clientes c
where btrim(coalesce(c.razon_social, '')) <> ''
order by c.created_at limit 1;

select set_config('prueba.taller', json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text, true)
from public.usuarios u join public.roles r on r.id = u.rol_id
where r.nombre not in ('admin_primario', 'admin_secundario', 'vendedor') and u.estado = 'activo' and u.auth_user_id is not null
order by u.nombre limit 1;

set local role authenticated;

-- ------------------------------------------------------------------ 1. el vendedor prepara
do $t$
declare
  v jsonb;
  v_cot uuid;
  v_l1 uuid;
  v_l2 uuid;
  cnt int;
  st text;
begin
  perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);

  v := public.guardar_cotizacion(null,
         jsonb_build_object('cliente', current_setting('prueba.cliente'), 'vigencia', (current_date + 10)::text),
         '[{"nombre": "Camisa prueba enlace", "cantidad": 10, "precio_unitario": 250}]'::jsonb);
  v_cot := (v ->> 'id')::uuid;
  perform set_config('prueba.cot', v_cot::text, true);
  perform set_config('prueba.folio', v ->> 'folio', true);
  select token_publico::text into st from public.cotizaciones where id = v_cot;
  perform set_config('prueba.cot_token', st, true);
  insert into resultados (prueba, resultado) values ('01 cotización con enlace',
    case when st is not null then 'token creado (bien)' else 'sin token (mal)' end);

  -- El vendedor abre su propio enlace: no cuenta como vista ni la marca enviada.
  perform public.cotizacion_publica(st::uuid);
  select veces_vista || '/' || estado into st from public.cotizaciones where id = v_cot;
  insert into resultados (prueba, resultado) values ('02 vista del vendedor no cuenta',
    st || case when st = '0/borrador' then ' (bien)' else ' (mal)' end);

  -- Lista 1 del cliente: dos personas capturan → entran al padrón.
  insert into public.listas_tallas (cliente_nombre, titulo, productos)
  values (current_setting('prueba.cliente'), 'Prueba padrón 1',
          '[{"clave": "a", "nombre": "Camisa Prueba Padrón", "color": "Azul", "tallas": ["S", "M", "L"]}]'::jsonb)
  returning id into v_l1;
  select count(*) into cnt from public.listas_tallas where id = v_l1 and cliente_id is not null;
  insert into resultados (prueba, resultado) values ('03 lista ligada al cliente',
    case when cnt = 1 then 'sí (bien)' else 'sin cliente_id (mal: revisa la razón social)' end);

  insert into public.listas_tallas_respuestas (lista_id, nombre, tallas)
  values (v_l1, 'Persona Prueba Uno', '{"a": "M"}'), (v_l1, 'Persona Prueba Dos', '{"a": "L"}');
  select count(*) into cnt from public.padron_tallas
  where nombre in ('Persona Prueba Uno', 'Persona Prueba Dos') and tallas ->> 'n:camisa prueba padrón' is not null;
  insert into resultados (prueba, resultado) values ('04 padrón se llena solo',
    cnt || ' personas' || case when cnt = 2 then ' (bien)' else ' (mal)' end);

  -- Lista 2: misma prenda escrita distinto; la talla L ya no existe.
  insert into public.listas_tallas (cliente_nombre, titulo, productos)
  values (current_setting('prueba.cliente'), 'Prueba padrón 2',
          '[{"clave": "z", "nombre": "camisa  prueba padrón", "color": "Gris", "tallas": ["M", "XL"]}]'::jsonb)
  returning id into v_l2;
  select token::text into st from public.listas_tallas where id = v_l2;
  perform set_config('prueba.lista2_token', st, true);

  v := public.precargar_lista_desde_padron(v_l2);
  select count(*) into cnt from public.listas_tallas_respuestas
  where lista_id = v_l2 and nombre = 'Persona Prueba Uno' and precargada and tallas ->> 'z' = 'M';
  insert into resultados (prueba, resultado) values ('05 precarga con la talla anterior',
    'Uno ' || case when cnt = 1 then 'precargado con M' else 'NO precargado' end
    || '; Dos ' || case when exists (select 1 from public.listas_tallas_respuestas where lista_id = v_l2 and nombre = 'Persona Prueba Dos')
                        then 'agregado (mal: su talla L no existe)' else 'omitido' end
    || ' · ' || v::text || case when cnt = 1 and (v ->> 'sin_coincidencia')::int >= 1 then ' (bien)' else ' (mal)' end);

  -- Precargar otra vez no duplica.
  v := public.precargar_lista_desde_padron(v_l2);
  select count(*) into cnt from public.listas_tallas_respuestas where lista_id = v_l2 and nombre = 'Persona Prueba Uno';
  insert into resultados (prueba, resultado) values ('06 precargar dos veces',
    cnt || ' renglón' || case when cnt = 1 then ' (bien)' else ' (mal)' end);
end
$t$;

-- ------------------------------------------------------------------ 2. el cliente, sin sesión
reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role": "anon"}', true);

do $t$
declare
  v_tok uuid := current_setting('prueba.cot_token')::uuid;
  v_lt uuid := current_setting('prueba.lista2_token')::uuid;
  v jsonb;
begin
  v := public.cotizacion_publica(v_tok);
  insert into resultados (prueba, resultado) values ('07 cliente abre la cotización',
    coalesce(v ->> 'estado', 'null') || ', ' || jsonb_array_length(coalesce(v -> 'partidas', '[]')) || ' partida(s)'
    || case when v ->> 'estado' = 'enviada' and (v ->> 'abierta')::boolean then ' (bien: pasó a enviada)' else ' (mal)' end);

  begin
    perform public.responder_cotizacion_publica(v_tok, 'cambios', 'Lic. Prueba', '   ');
    insert into resultados (prueba, resultado) values ('08 cambios sin comentario', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('08 cambios sin comentario', 'bloqueado (bien)');
  end;

  v := public.responder_cotizacion_publica(v_tok, 'cambios', 'Lic. Prueba', 'Agregar 5 piezas talla XL');
  insert into resultados (prueba, resultado) values ('09 cliente pide cambios',
    v::text || case when v ->> 'tipo' = 'cambios' then ' (bien)' else ' (mal)' end);

  v := public.cotizacion_publica(v_tok);
  insert into resultados (prueba, resultado) values ('10 enlace muestra los cambios pendientes',
    coalesce(v -> 'respuesta' ->> 'tipo', 'null') || ', atendida=' || coalesce(v -> 'respuesta' ->> 'atendida', 'null')
    || case when v -> 'respuesta' ->> 'tipo' = 'cambios' and not (v -> 'respuesta' ->> 'atendida')::boolean then ' (bien)' else ' (mal)' end);

  -- Tallas: Uno aparece por confirmar, no como capturado.
  v := public.lista_tallas_publica(v_lt);
  insert into resultados (prueba, resultado) values ('11 enlace de tallas: por confirmar',
    case when v -> 'por_confirmar' @> '[{"nombre": "Persona Prueba Uno"}]'
          and not (v -> 'capturados' ? 'Persona Prueba Uno') then 'Uno por confirmar (bien)' else v::text || ' (mal)' end);

  v := public.registrar_tallas_publica(v_lt, 'persona prueba  uno', null, '{"z": "XL"}');
  insert into resultados (prueba, resultado) values ('12 confirma cambiando su talla',
    v::text || case when not (v ->> 'actualizado')::boolean then ' (bien: cuenta como captura nueva)' else ' (mal)' end);

  v := public.lista_tallas_publica(v_lt);
  insert into resultados (prueba, resultado) values ('13 ya no está por confirmar',
    case when jsonb_array_length(v -> 'por_confirmar') = 0 and jsonb_array_length(v -> 'capturados') = 1
         then 'bien' else v::text || ' (mal)' end);
end
$t$;

-- ------------------------------------------------------------------ 3. el vendedor revisa
reset role;
set local role authenticated;

do $t$
declare
  v_cot uuid := current_setting('prueba.cot')::uuid;
  v_folio text := current_setting('prueba.folio');
  v jsonb;
  cnt int;
  st text;
begin
  perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);

  select veces_vista || '/' || estado || '/' || coalesce(respuesta_tipo, '-') into st from public.cotizaciones where id = v_cot;
  insert into resultados (prueba, resultado) values ('14 vistas y respuesta guardadas',
    st || case when st = '2/enviada/cambios' then ' (bien)' else ' (mal: se esperaba 2/enviada/cambios)' end);

  select count(*) into cnt from public.notificaciones
  where destinatario_id = current_setting('prueba.vendedor_id')::uuid and enlace = '/cotizaciones?q=' || v_folio;
  insert into resultados (prueba, resultado) values ('15 aviso al vendedor',
    cnt || ' aviso(s)' || case when cnt = 1 then ' (bien)' else ' (mal)' end);

  v := public.mis_pendientes();
  insert into resultados (prueba, resultado) values ('16 pendientes: cotización con cambios',
    case when v @> jsonb_build_array(jsonb_build_object('tipo', 'cot_cambios', 'enlace', '/cotizaciones?q=' || v_folio))
         then 'aparece (bien)' else 'no aparece (mal)' end);

  select tallas ->> 'n:camisa prueba padrón' into st from public.padron_tallas where nombre ilike 'persona prueba uno';
  insert into resultados (prueba, resultado) values ('17 padrón toma la talla confirmada',
    coalesce(st, 'null') || case when st = 'XL' then ' (bien)' else ' (mal)' end);
end
$t$;

-- ------------------------------------------------------------------ 4. el cliente acepta
reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role": "anon"}', true);

do $t$
declare
  v_tok uuid := current_setting('prueba.cot_token')::uuid;
  v jsonb;
begin
  v := public.responder_cotizacion_publica(v_tok, 'aceptada', 'Lic. Prueba', null);
  insert into resultados (prueba, resultado) values ('18 cliente acepta',
    v::text || case when v ->> 'tipo' = 'aceptada' then ' (bien)' else ' (mal)' end);

  begin
    perform public.responder_cotizacion_publica(v_tok, 'rechazada', 'Lic. Prueba', 'Me arrepentí');
    insert into resultados (prueba, resultado) values ('19 responder otra vez', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('19 responder otra vez', 'bloqueado (bien)');
  end;

  begin
    perform public.responder_cotizacion_publica('00000000-0000-0000-0000-000000000000', 'aceptada', 'Lic. Prueba', null);
    insert into resultados (prueba, resultado) values ('20 token inventado', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('20 token inventado', 'bloqueado (bien)');
  end;
end
$t$;

-- ------------------------------------------------------------------ 5. pendientes y cierre
reset role;
set local role authenticated;

do $t$
declare
  v_folio text := current_setting('prueba.folio');
  v jsonb;
  st text;
begin
  perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
  v := public.mis_pendientes();
  insert into resultados (prueba, resultado) values ('21 pendientes: cotización aceptada',
    case when v @> jsonb_build_array(jsonb_build_object('tipo', 'cot_aceptada', 'prioridad', 1, 'enlace', '/cotizaciones?q=' || v_folio))
         then 'aparece como urgente (bien)' else 'no aparece (mal)' end);
  insert into resultados (prueba, resultado) values ('22 pendientes del vendedor',
    jsonb_array_length(v) || ' en total (informativo)');

  if current_setting('prueba.taller', true) is not null and current_setting('prueba.taller', true) <> '' then
    perform set_config('request.jwt.claims', current_setting('prueba.taller'), true);
    v := public.mis_pendientes();
    insert into resultados (prueba, resultado) values ('23 rol de taller no ve pendientes',
      jsonb_array_length(v) || case when jsonb_array_length(v) = 0 then ' (bien)' else ' (mal)' end);
  else
    insert into resultados (prueba, resultado) values ('23 rol de taller no ve pendientes', 'sin usuario de taller (omitida)');
  end if;

  raise exception E'PRUEBA TERMINADA (no se guardó nada). Resultados:\n%',
    (select string_agg(prueba || ' → ' || resultado, E'\n' order by n) from resultados);
end
$t$;
