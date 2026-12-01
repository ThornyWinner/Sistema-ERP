-- =====================================================================
-- probar_cuentas_deposito.sql — Prueba de sql/cuentas_deposito.sql (NO deja datos)
-- =====================================================================
-- Ejecútalo en el SQL Editor DESPUÉS de aplicar el script (elige "Run without RLS").
-- Recorre: las dos cuentas cargadas; la orden sin definir muestra las dos con el correo
-- del vendedor y la copia; "con factura" muestra solo esa cuenta y el comprobante queda
-- en ella; "sin factura" solo la otra; pedir factura la marca sola; otro vendedor
-- no la cambia; el vendedor no edita las cuentas; sin sesión no se leen.
-- Termina SIEMPRE con el error "PRUEBA TERMINADA (no se guardó nada)".
-- Ninguna línea debe decir "(mal)".
-- =====================================================================
begin;

create temp table resultados (n serial, prueba text, resultado text) on commit drop;
grant all on resultados to authenticated, anon;
grant usage on sequence resultados_n_seq to authenticated, anon;

-- Orden de un vendedor activo, no cancelada y con saldo.
select set_config('prueba.orden', o.id::text, true),
       set_config('prueba.token', o.token_seguimiento::text, true),
       set_config('prueba.folio', o.folio, true),
       set_config('prueba.vendedor_id', u.id::text, true),
       set_config('prueba.vendedor_correo', coalesce(u.email, ''), true),
       set_config('prueba.vendedor', json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text, true)
from public.ordenes o
join public.estados_orden eo on eo.id = o.estado_id
join public.usuarios u on u.id = o.vendedor_id
join public.roles r on r.id = u.rol_id
where r.nombre = 'vendedor' and u.estado = 'activo' and u.auth_user_id is not null
  and eo.nombre <> 'Cancelada'
  and o.total - coalesce((select sum(p.monto) from public.pagos p where p.orden_id = o.id), 0) >= 10
  and not exists (select 1 from public.comprobantes_pago cp where cp.orden_id = o.id and cp.estado = 'pendiente')
order by o.created_at desc
limit 1;

select set_config('prueba.otro', json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text, true)
from public.usuarios u join public.roles r on r.id = u.rol_id
where r.nombre = 'vendedor' and u.estado = 'activo' and u.auth_user_id is not null
  and u.id <> current_setting('prueba.vendedor_id')::uuid
order by u.nombre limit 1;

-- La orden arranca sin definir.
update public.ordenes set con_factura = null where id = current_setting('prueba.orden')::uuid;

do $t$
declare
  st text;
begin
  -- Para la prueba, las dos activas (los datos reales no se tocan: todo se deshace al final).
  update public.cuentas_deposito set activa = true;
  update public.empresa_fiscal set correo_copia_depositos = coalesce(correo_copia_depositos, 'copia@ejemplo.com');
  perform set_config('prueba.copia', (select correo_copia_depositos from public.empresa_fiscal limit 1), true);
  select string_agg(uso || ':' || concepto, ', ' order by uso) into st from public.cuentas_deposito where activa;
  insert into resultados (prueba, resultado) values ('01 las dos cuentas cargadas',
    coalesce(st, 'ninguna') || case when st like 'con_factura:%, sin_factura:%' then ' (bien)' else ' (mal)' end);
  insert into resultados (prueba, resultado) values ('02 correo de copia', current_setting('prueba.copia') || ' (bien)');
end
$t$;

-- ------------------------------------------------------------------ el cliente, sin sesión
set local role anon;
select set_config('request.jwt.claims', '{"role": "anon"}', true);

do $t$
declare
  v jsonb;
  st text;
  cnt int;
begin
  v := public.seguimiento_orden(current_setting('prueba.token')::uuid) -> 'pago';
  select string_agg(x ->> 'uso', ', ' order by x ->> 'uso') into st from jsonb_array_elements(v -> 'cuentas') x;
  insert into resultados (prueba, resultado) values ('03 sin definir: ve las dos cuentas',
    coalesce(st, 'ninguna') || case when st = 'con_factura, sin_factura' then ' (bien)' else ' (mal)' end);
  insert into resultados (prueba, resultado) values ('04 correo del vendedor y copia',
    coalesce(v ->> 'correo', 'null') || ' / ' || coalesce(v ->> 'correo_copia', 'null')
    || case when v ->> 'correo' = nullif(current_setting('prueba.vendedor_correo'), '') and v ->> 'correo_copia' = current_setting('prueba.copia')
            then ' (bien)' else ' (mal)' end);
  select x ->> 'concepto' into st from jsonb_array_elements(v -> 'cuentas') x where x ->> 'uso' = 'sin_factura';
  insert into resultados (prueba, resultado) values ('05 la cuenta sin factura trae su indicación del concepto',
    coalesce(st, 'null') || case when st is not null then ' (bien)' else ' (mal)' end);

  begin
    select count(*) into cnt from public.cuentas_deposito;
    insert into resultados (prueba, resultado) values ('06 sin sesión no lee la tabla', cnt || ' fila(s) (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('06 sin sesión no lee la tabla', 'sin permiso (bien)');
  end;

  -- Con las dos cuentas, el cliente dice a cuál depositó.
  -- Sin "returning": el cliente sin sesión puede subir, pero no leer lo que subió.
  st := current_setting('prueba.token') || '/' || gen_random_uuid() || '.jpg';
  insert into storage.objects (bucket_id, name, metadata) values ('comprobantes', st, '{"mimetype": "image/jpeg"}');
  v := public.enviar_comprobante_pago(current_setting('prueba.token')::uuid, st, 1, current_date, null, null, null, 'sin_factura');
  insert into resultados (prueba, resultado) values ('07 comprobante a la cuenta que eligió',
    coalesce(v ->> 'cuenta', 'null') || case when v ->> 'cuenta' = 'sin_factura' then ' (bien)' else ' (mal)' end);

  begin
    -- Sin "returning": el cliente sin sesión puede subir, pero no leer lo que subió.
    st := current_setting('prueba.token') || '/' || gen_random_uuid() || '.jpg';
    insert into storage.objects (bucket_id, name, metadata) values ('comprobantes', st, '{"mimetype": "image/jpeg"}');
    perform public.enviar_comprobante_pago(current_setting('prueba.token')::uuid, st, 1, current_date, null, null, null, 'otra');
    insert into resultados (prueba, resultado) values ('08 cuenta inventada', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('08 cuenta inventada', 'bloqueado (bien)');
  end;
end
$t$;

-- ------------------------------------------------------------------ vendedores
reset role;
set local role authenticated;

do $t$
declare
  v_ord uuid := current_setting('prueba.orden')::uuid;
  v_otro text := current_setting('prueba.otro', true);
  cnt int;
begin
  perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);

  begin
    update public.cuentas_deposito set clabe = '012180001234567897' where uso = 'con_factura';
    get diagnostics cnt = row_count;
    insert into resultados (prueba, resultado) values ('09 el vendedor no edita las cuentas',
      cnt || ' fila(s) cambiadas' || case when cnt = 0 then ' (bien)' else ' (mal)' end);
  exception when others then
    insert into resultados (prueba, resultado) values ('09 el vendedor no edita las cuentas', 'bloqueado (bien)');
  end;

  select count(*) into cnt from public.cuentas_deposito;
  insert into resultados (prueba, resultado) values ('10 el vendedor sí las ve', cnt || case when cnt = 2 then ' (bien)' else ' (mal)' end);

  if coalesce(v_otro, '') <> '' then
    perform set_config('request.jwt.claims', v_otro, true);
    begin
      perform public.definir_factura_orden(v_ord, true);
      insert into resultados (prueba, resultado) values ('11 otro vendedor no la cambia', 'NO BLOQUEÓ (mal)');
    exception when others then
      insert into resultados (prueba, resultado) values ('11 otro vendedor no la cambia', 'bloqueado (bien)');
    end;
    perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
  else
    insert into resultados (prueba, resultado) values ('11 otro vendedor no la cambia', 'no hay otro vendedor (omitida)');
  end if;

  perform public.definir_factura_orden(v_ord, true);
end
$t$;

reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role": "anon"}', true);

do $t$
declare
  v jsonb;
  st text;
begin
  v := public.seguimiento_orden(current_setting('prueba.token')::uuid) -> 'pago';
  select string_agg(x ->> 'uso', ', ') into st from jsonb_array_elements(v -> 'cuentas') x;
  insert into resultados (prueba, resultado) values ('12 con factura: solo esa cuenta',
    coalesce(st, 'ninguna') || case when st = 'con_factura' then ' (bien)' else ' (mal)' end);

  -- Aunque el cliente diga otra, queda en la cuenta de la orden.
  -- Sin "returning": el cliente sin sesión puede subir, pero no leer lo que subió.
  st := current_setting('prueba.token') || '/' || gen_random_uuid() || '.pdf';
  insert into storage.objects (bucket_id, name, metadata) values ('comprobantes', st, '{"mimetype": "application/pdf"}');
  v := public.enviar_comprobante_pago(current_setting('prueba.token')::uuid, st, 1, current_date, null, null, null, 'sin_factura');
  insert into resultados (prueba, resultado) values ('13 el comprobante queda en la cuenta de la orden',
    coalesce(v ->> 'cuenta', 'null') || case when v ->> 'cuenta' = 'con_factura' then ' (bien)' else ' (mal)' end);
end
$t$;

reset role;
set local role authenticated;
do $t$
begin
  perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
  perform public.definir_factura_orden(current_setting('prueba.orden')::uuid, false);
end
$t$;

reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role": "anon"}', true);
do $t$
declare
  st text;
begin
  select string_agg(x ->> 'uso', ', ') into st
  from jsonb_array_elements(public.seguimiento_orden(current_setting('prueba.token')::uuid) -> 'pago' -> 'cuentas') x;
  insert into resultados (prueba, resultado) values ('14 sin factura: solo esa cuenta',
    coalesce(st, 'ninguna') || case when st = 'sin_factura' then ' (bien)' else ' (mal)' end);
end
$t$;

-- ------------------------------------------------------------------ pedir factura la marca sola
reset role;
do $t$
declare
  v boolean;
  v_cols text[];
begin
  update public.ordenes set con_factura = null where id = current_setting('prueba.orden')::uuid;
  -- Inserción mínima: solo si la tabla acepta una solicitud con estos datos (si no, se omite).
  begin
    insert into public.solicitudes_factura
      (orden_id, receptor_rfc, receptor_nombre, receptor_regimen, receptor_cp, uso_cfdi, metodo_pago, forma_pago, solicitada_por)
    values (current_setting('prueba.orden')::uuid, 'XAXX010101000', 'PRUEBA', '616', '25000', 'S01', 'PUE', '03',
            current_setting('prueba.vendedor_id')::uuid);
    select con_factura into v from public.ordenes where id = current_setting('prueba.orden')::uuid;
    insert into resultados (prueba, resultado) values ('15 pedir factura la marca con factura',
      coalesce(v::text, 'null') || case when v then ' (bien)' else ' (mal)' end);
  exception when others then
    select array_agg(column_name::text) into v_cols from information_schema.columns
    where table_schema = 'public' and table_name = 'solicitudes_factura' and is_nullable = 'NO' and column_default is null;
    insert into resultados (prueba, resultado) values ('15 pedir factura la marca con factura',
      'no se pudo crear la solicitud de prueba (' || sqlerrm || '; obligatorias: ' || coalesce(array_to_string(v_cols, ', '), '') || ') (omitida)');
  end;
end
$t$;

do $t$
begin
  raise exception E'PRUEBA TERMINADA (no se guardó nada). Orden usada: %. Resultados:\n%',
    current_setting('prueba.folio', true),
    (select string_agg(prueba || ' → ' || resultado, E'\n' order by n) from resultados);
end
$t$;
