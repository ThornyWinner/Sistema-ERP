-- =====================================================================
-- probar_comprobantes_prospectos_catalogo.sql — Prueba de
-- sql/comprobantes_prospectos_catalogo.sql (NO deja datos)
-- =====================================================================
-- Ejecútalo en el SQL Editor DESPUÉS de aplicar el script (elige "Run without RLS": la
-- tabla `resultados` es temporal). Recorre:
--   · Comprobante: el cliente (sin sesión) ve la CLABE, sube el archivo (rutas inválidas
--     bloqueadas), lo registra; no puede pasarse del saldo ni repetir archivo; el vendedor
--     lo ve en Mis pendientes, otro vendedor no lo confirma, el dueño lo confirma (se
--     registra el abono) y rechaza otro con motivo, que el cliente ve en su enlace.
--   · Prospectos: alta, duplicado, nombre de cliente existente, perdido sin motivo,
--     cotizar lo liga (o crea uno), aceptada → negociación, ganar lo pasa a clientes,
--     una orden a su nombre lo gana, otro vendedor no lo ve.
--   · Catálogo: el vendedor crea uno, el visitante lo ve (cuenta la visita), pide
--     cotización (se crea su prospecto y el aviso), validaciones y catálogo pausado.
-- Termina SIEMPRE con el error "PRUEBA TERMINADA (no se guardó nada)", que deshace todo.
-- Ninguna línea debe decir "(mal)".
-- =====================================================================
begin;

create temp table resultados (n serial, prueba text, resultado text) on commit drop;
grant all on resultados to authenticated, anon;
grant usage on sequence resultados_n_seq to authenticated, anon;

-- Datos para transferir (temporales; desde sql/cuentas_deposito.sql son dos cuentas).
insert into public.cuentas_deposito (uso, banco, titular, clabe, activa)
values ('con_factura', 'BANCO PRUEBA', 'EMPRESA PRUEBA', '012180001234567897', true)
on conflict (uso) do update set clabe = excluded.clabe, activa = true;

-- Orden de un vendedor activo, no cancelada y con saldo.
select set_config('prueba.orden', o.id::text, true),
       set_config('prueba.token', o.token_seguimiento::text, true),
       set_config('prueba.folio', o.folio, true),
       set_config('prueba.saldo', (o.total - coalesce((select sum(p.monto) from public.pagos p where p.orden_id = o.id), 0))::text, true),
       set_config('prueba.vendedor_id', u.id::text, true),
       set_config('prueba.vendedor', json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text, true)
from public.ordenes o
join public.estados_orden eo on eo.id = o.estado_id
join public.usuarios u on u.id = o.vendedor_id
join public.roles r on r.id = u.rol_id
where r.nombre = 'vendedor' and u.estado = 'activo' and u.auth_user_id is not null
  and eo.nombre <> 'Cancelada' and o.token_seguimiento is not null
  and o.total - coalesce((select sum(p.monto) from public.pagos p where p.orden_id = o.id), 0) >= 10
order by o.created_at desc
limit 1;

select set_config('prueba.otro_id', u.id::text, true),
       set_config('prueba.otro', json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text, true)
from public.usuarios u join public.roles r on r.id = u.rol_id
where r.nombre = 'vendedor' and u.estado = 'activo' and u.auth_user_id is not null
  and u.id <> current_setting('prueba.vendedor_id')::uuid
order by u.nombre limit 1;

select set_config('prueba.cliente', c.razon_social, true)
from public.clientes c where btrim(coalesce(c.razon_social, '')) <> '' order by c.created_at limit 1;

select set_config('prueba.archivo1', current_setting('prueba.token') || '/' || gen_random_uuid() || '.jpg', true),
       set_config('prueba.archivo2', current_setting('prueba.token') || '/' || gen_random_uuid() || '.pdf', true);

-- ------------------------------------------------------------------ 1. el cliente, sin sesión
set local role anon;
select set_config('request.jwt.claims', '{"role": "anon"}', true);

do $t$
declare
  v_tok uuid := current_setting('prueba.token')::uuid;
  v_saldo numeric := current_setting('prueba.saldo')::numeric;
  v jsonb;
  cnt int;
begin
  v := public.seguimiento_orden(v_tok);
  insert into resultados (prueba, resultado) values ('01 el enlace muestra la CLABE',
    jsonb_array_length(coalesce(v -> 'pago' -> 'cuentas', '[]')) || ' cuenta(s) / acepta ' || coalesce(v -> 'pago' ->> 'acepta_comprobantes', 'null')
    || case when jsonb_array_length(coalesce(v -> 'pago' -> 'cuentas', '[]')) >= 1 and v -> 'pago' ->> 'acepta_comprobantes' = 'true' then ' (bien)' else ' (mal)' end);

  begin
    insert into storage.objects (bucket_id, name, metadata)
    values ('comprobantes', current_setting('prueba.archivo1'), '{"mimetype": "image/jpeg", "size": 1000}');
    insert into storage.objects (bucket_id, name, metadata)
    values ('comprobantes', current_setting('prueba.archivo2'), '{"mimetype": "application/pdf", "size": 1000}');
    insert into resultados (prueba, resultado) values ('02 subir comprobantes a su pedido', 'permitido (bien)');
  exception when others then
    insert into resultados (prueba, resultado) values ('02 subir comprobantes a su pedido', 'BLOQUEADO: ' || sqlerrm || ' (mal)');
  end;

  begin
    insert into storage.objects (bucket_id, name, metadata)
    values ('comprobantes', current_setting('prueba.token') || '/' || gen_random_uuid() || '.exe', '{}');
    insert into resultados (prueba, resultado) values ('03 archivo .exe', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('03 archivo .exe', 'bloqueado (bien)');
  end;

  begin
    insert into storage.objects (bucket_id, name, metadata)
    values ('comprobantes', gen_random_uuid() || '/' || gen_random_uuid() || '.jpg', '{}');
    insert into resultados (prueba, resultado) values ('04 subir a un pedido que no existe', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('04 subir a un pedido que no existe', 'bloqueado (bien)');
  end;

  begin
    perform public.enviar_comprobante_pago(v_tok, current_setting('prueba.archivo1'), v_saldo + 100, current_date, null, null, null);
    insert into resultados (prueba, resultado) values ('05 monto mayor que el saldo', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('05 monto mayor que el saldo', 'bloqueado (bien)');
  end;

  v := public.enviar_comprobante_pago(v_tok, current_setting('prueba.archivo1'), 5, current_date, 'RASTREO123', 'Cliente Prueba', null);
  insert into resultados (prueba, resultado) values ('06 el cliente registra su comprobante',
    coalesce(v ->> 'monto', 'null') || case when (v ->> 'monto')::numeric = 5 then ' (bien)' else ' (mal)' end);
  perform set_config('prueba.comprobante1', v ->> 'id', true);

  begin
    perform public.enviar_comprobante_pago(v_tok, current_setting('prueba.archivo1'), 5, current_date, null, null, null);
    insert into resultados (prueba, resultado) values ('07 el mismo archivo dos veces', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('07 el mismo archivo dos veces', 'bloqueado (bien)');
  end;

  v := public.enviar_comprobante_pago(v_tok, current_setting('prueba.archivo2'), 3, current_date, null, null, null);
  perform set_config('prueba.comprobante2', v ->> 'id', true);

  v := public.seguimiento_orden(v_tok);
  select count(*) into cnt from jsonb_array_elements(v -> 'comprobantes') x where x ->> 'estado' = 'pendiente';
  insert into resultados (prueba, resultado) values ('08 el enlace los muestra en revisión',
    cnt || ' en revisión' || case when cnt = 2 then ' (bien)' else ' (mal)' end);

  begin
    select count(*) into cnt from public.comprobantes_pago;
    insert into resultados (prueba, resultado) values ('09 sin sesión no lee la tabla', cnt || ' fila(s) visibles' || case when cnt = 0 then ' (bien)' else ' (mal)' end);
  exception when others then
    insert into resultados (prueba, resultado) values ('09 sin sesión no lee la tabla', 'sin permiso (bien)');
  end;
end
$t$;

-- ------------------------------------------------------------------ 2. el vendedor y otro vendedor
reset role;
set local role authenticated;

do $t$
declare
  v_ord uuid := current_setting('prueba.orden')::uuid;
  v_c1 uuid := current_setting('prueba.comprobante1')::uuid;
  v_c2 uuid := current_setting('prueba.comprobante2')::uuid;
  v_otro text := current_setting('prueba.otro', true);
  v_pago uuid;
  v jsonb;
  cnt int;
  st text;
  m numeric;
begin
  perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);

  select count(*) into cnt from public.comprobantes_pago where orden_id = v_ord and estado = 'pendiente';
  insert into resultados (prueba, resultado) values ('10 el vendedor ve los comprobantes', cnt || case when cnt = 2 then ' (bien)' else ' (mal)' end);

  select count(*) into cnt from jsonb_array_elements(public.mis_pendientes()) x where x ->> 'tipo' = 'comprobante_pago';
  insert into resultados (prueba, resultado) values ('11 salen en Mis pendientes', cnt || ' renglón(es)' || case when cnt >= 2 then ' (bien)' else ' (mal)' end);

  begin
    perform public.enviar_comprobante_pago(current_setting('prueba.token')::uuid, current_setting('prueba.archivo1'), 5, current_date, null, null, null);
    insert into resultados (prueba, resultado) values ('12 con sesión no se envía por el cliente', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('12 con sesión no se envía por el cliente', 'bloqueado (bien)');
  end;

  if coalesce(v_otro, '') <> '' then
    perform set_config('request.jwt.claims', v_otro, true);
    begin
      perform public.confirmar_comprobante_pago(v_c1, null, null, 'Transferencia');
      insert into resultados (prueba, resultado) values ('13 otro vendedor no confirma', 'NO BLOQUEÓ (mal)');
    exception when others then
      insert into resultados (prueba, resultado) values ('13 otro vendedor no confirma', 'bloqueado (bien)');
    end;
    perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
  else
    insert into resultados (prueba, resultado) values ('13 otro vendedor no confirma', 'no hay otro vendedor (omitida)');
  end if;

  v_pago := public.confirmar_comprobante_pago(v_c1, 4.5, current_date, 'Transferencia');
  select p.monto into m from public.pagos p where p.id = v_pago;
  select estado into st from public.comprobantes_pago where id = v_c1;
  insert into resultados (prueba, resultado) values ('14 confirmar registra el abono',
    coalesce(m::text, 'sin pago') || ' / ' || st || case when m = 4.5 and st = 'confirmado' then ' (bien)' else ' (mal)' end);

  begin
    perform public.confirmar_comprobante_pago(v_c1, null, null, 'Transferencia');
    insert into resultados (prueba, resultado) values ('15 confirmar dos veces', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('15 confirmar dos veces', 'bloqueado (bien)');
  end;

  begin
    perform public.rechazar_comprobante_pago(v_c2, '  ');
    insert into resultados (prueba, resultado) values ('16 rechazar sin motivo', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('16 rechazar sin motivo', 'bloqueado (bien)');
  end;
  perform public.rechazar_comprobante_pago(v_c2, 'No vemos el depósito en la cuenta');

  -- El enlace del cliente (como lo vería él).
  perform set_config('request.jwt.claims', '{"role": "anon"}', true);
  v := public.seguimiento_orden(current_setting('prueba.token')::uuid);
  select string_agg(x ->> 'estado' || coalesce(':' || (x ->> 'motivo'), ''), ', ') into st from jsonb_array_elements(v -> 'comprobantes') x;
  insert into resultados (prueba, resultado) values ('17 el cliente ve confirmado y rechazado con motivo',
    coalesce(st, 'nada') || case when st like '%confirmado%' and st like '%rechazado:No vemos%' then ' (bien)' else ' (mal)' end);
end
$t$;

-- ------------------------------------------------------------------ 3. prospectos
do $t$
declare
  v_otro text := current_setting('prueba.otro', true);
  v_id uuid;
  v_id2 uuid;
  v_cot jsonb;
  v_cli uuid;
  v_hoy date := (now() at time zone 'America/Monterrey')::date;
  st text;
  cnt int;
begin
  perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);

  insert into public.prospectos (nombre, contacto, telefono, origen, interes, proximo_contacto)
  values ('  Prueba   Prospecto SA ', 'Lic. Prueba', '8441234567', 'recomendacion', '50 camisas', v_hoy - 1)
  returning id into v_id;
  select nombre into st from public.prospectos where id = v_id;
  insert into resultados (prueba, resultado) values ('20 alta de prospecto (nombre limpio)',
    st || case when st = 'Prueba Prospecto SA' then ' (bien)' else ' (mal)' end);

  begin
    insert into public.prospectos (nombre) values ('prueba prospecto sa');
    insert into resultados (prueba, resultado) values ('21 duplicado abierto', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('21 duplicado abierto', 'bloqueado (bien)');
  end;

  begin
    insert into public.prospectos (nombre) values (current_setting('prueba.cliente'));
    insert into resultados (prueba, resultado) values ('22 alguien que ya es cliente', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('22 alguien que ya es cliente', 'bloqueado (bien)');
  end;

  begin
    update public.prospectos set etapa = 'perdido' where id = v_id;
    insert into resultados (prueba, resultado) values ('23 perdido sin motivo', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('23 perdido sin motivo', 'bloqueado (bien)');
  end;

  select count(*) into cnt from jsonb_array_elements(public.mis_pendientes()) x
  where x ->> 'tipo' = 'prospecto_seguimiento' and x ->> 'titulo' like '%Prueba Prospecto SA%';
  insert into resultados (prueba, resultado) values ('24 seguimiento atrasado en Mis pendientes', cnt || case when cnt = 1 then ' (bien)' else ' (mal)' end);

  v_cot := public.guardar_cotizacion(null,
    jsonb_build_object('cliente', 'PRUEBA PROSPECTO SA', 'telefono', '', 'email', '', 'vigencia', (v_hoy + 10)::text, 'descuento', 0, 'notas', ''),
    jsonb_build_array(jsonb_build_object('nombre', 'Camisa prueba', 'cantidad', 50, 'precio_unitario', 200)));
  select q.prospecto_id::text || ' / ' || p.etapa into st
  from public.cotizaciones q join public.prospectos p on p.id = q.prospecto_id where q.id = (v_cot ->> 'id')::uuid;
  insert into resultados (prueba, resultado) values ('25 cotizar lo liga y pasa a cotizado',
    coalesce(st, 'sin ligar') || case when st = v_id || ' / cotizado' then ' (bien)' else ' (mal)' end);

  perform public.cambiar_estado_cotizacion((v_cot ->> 'id')::uuid, 'aceptada', null, null);
  select etapa into st from public.prospectos where id = v_id;
  insert into resultados (prueba, resultado) values ('26 aceptada → negociación', st || case when st = 'negociacion' then ' (bien)' else ' (mal)' end);

  v_cot := public.guardar_cotizacion(null,
    jsonb_build_object('cliente', 'Otra Empresa Prueba Nueva', 'telefono', '8440000000', 'email', '', 'vigencia', (v_hoy + 10)::text, 'descuento', 0, 'notas', ''),
    jsonb_build_array(jsonb_build_object('nombre', 'Overol prueba', 'cantidad', 10, 'precio_unitario', 500)));
  select p.origen || ' / ' || p.etapa || ' / ' || coalesce(p.telefono, '') into st
  from public.cotizaciones q join public.prospectos p on p.id = q.prospecto_id where q.id = (v_cot ->> 'id')::uuid;
  insert into resultados (prueba, resultado) values ('27 cotizar a alguien nuevo crea su prospecto',
    coalesce(st, 'no se creó') || case when st = 'cotizacion / cotizado / 8440000000' then ' (bien)' else ' (mal)' end);

  v_cli := public.ganar_prospecto(v_id);
  select p.etapa || ' / ' || (p.cerrado_at is not null) || ' / ' || c.razon_social into st
  from public.prospectos p join public.clientes c on c.id = p.cliente_id where p.id = v_id;
  insert into resultados (prueba, resultado) values ('28 ganado lo pasa al catálogo de clientes',
    coalesce(st, 'sin cliente') || case when st = 'ganado / true / Prueba Prospecto SA' then ' (bien)' else ' (mal)' end);

  if coalesce(v_otro, '') <> '' then
    perform set_config('request.jwt.claims', v_otro, true);
    select count(*) into cnt from public.prospectos where id = v_id;
    insert into resultados (prueba, resultado) values ('29 otro vendedor no lo ve', cnt || case when cnt = 0 then ' (bien)' else ' (mal)' end);
    perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
  else
    insert into resultados (prueba, resultado) values ('29 otro vendedor no lo ve', 'no hay otro vendedor (omitida)');
  end if;

  -- Una orden a nombre de un prospecto lo gana (se inserta como el sistema).
  insert into public.prospectos (nombre, origen) values ('Prospecto Orden Prueba', 'llamada') returning id into v_id2;
  perform set_config('prueba.prospecto_orden', v_id2::text, true);
end
$t$;

reset role;
do $t$
declare
  v_cli uuid;
  v_id uuid := current_setting('prueba.prospecto_orden')::uuid;
  st text;
begin
  insert into public.clientes (razon_social) values ('PROSPECTO ORDEN PRUEBA') returning id into v_cli;
  begin
    insert into public.ordenes (cliente_id, vendedor_id, fecha_entrega, subtotal, total, estado_id)
    values (v_cli, current_setting('prueba.vendedor_id')::uuid, current_date + 10, 0, 0,
            (select id from public.estados_orden where nombre = 'Pendiente'));
    select etapa || ' / ' || (cliente_id = v_cli) into st from public.prospectos where id = v_id;
    insert into resultados (prueba, resultado) values ('30 una orden a su nombre lo gana',
      coalesce(st, 'null') || case when st = 'ganado / true' then ' (bien)' else ' (mal)' end);
  exception when others then
    insert into resultados (prueba, resultado) values ('30 una orden a su nombre lo gana', 'no se pudo crear la orden de prueba: ' || sqlerrm || ' (omitida)');
  end;
end
$t$;

-- ------------------------------------------------------------------ 4. catálogo compartido
set local role authenticated;
do $t$
declare
  v_otro text := current_setting('prueba.otro', true);
  v_id uuid;
  v_token uuid;
  cnt int;
begin
  perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
  insert into public.catalogos_compartidos (titulo, mensaje) values ('Catálogo de prueba', 'Hola') returning id, token into v_id, v_token;
  perform set_config('prueba.catalogo', v_id::text, true);
  perform set_config('prueba.catalogo_token', v_token::text, true);
  select count(*) into cnt from public.catalogos_compartidos where id = v_id and vendedor_id = current_setting('prueba.vendedor_id')::uuid;
  insert into resultados (prueba, resultado) values ('40 el vendedor crea su catálogo', cnt || case when cnt = 1 then ' (bien)' else ' (mal)' end);

  if coalesce(v_otro, '') <> '' then
    perform set_config('request.jwt.claims', v_otro, true);
    select count(*) into cnt from public.catalogos_compartidos where id = v_id;
    insert into resultados (prueba, resultado) values ('41 otro vendedor no lo ve', cnt || case when cnt = 0 then ' (bien)' else ' (mal)' end);
  else
    insert into resultados (prueba, resultado) values ('41 otro vendedor no lo ve', 'no hay otro vendedor (omitida)');
  end if;
end
$t$;

reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role": "anon"}', true);

do $t$
declare
  v_tok uuid := current_setting('prueba.catalogo_token')::uuid;
  v jsonb;
  v_prod text;
  cnt int;
begin
  v := public.catalogo_publico(v_tok);
  cnt := jsonb_array_length(coalesce(v -> 'productos', '[]'::jsonb));
  insert into resultados (prueba, resultado) values ('42 el visitante ve el catálogo',
    coalesce(v ->> 'disponible', 'null') || ' / ' || cnt || ' producto(s)' || case when v ->> 'disponible' = 'true' and cnt > 0 then ' (bien)' else ' (mal)' end);
  v_prod := v -> 'productos' -> 0 ->> 'id';

  begin
    perform public.solicitar_desde_catalogo(v_tok, 'Visitante', null, null, null, null,
      jsonb_build_array(jsonb_build_object('producto_id', v_prod, 'cantidad', 10)));
    insert into resultados (prueba, resultado) values ('43 pedir sin teléfono ni correo', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('43 pedir sin teléfono ni correo', 'bloqueado (bien)');
  end;

  begin
    perform public.solicitar_desde_catalogo(v_tok, 'Visitante', null, '8449998877', null, null,
      jsonb_build_array(jsonb_build_object('producto_id', gen_random_uuid(), 'cantidad', 10)));
    insert into resultados (prueba, resultado) values ('44 producto que no está en el catálogo', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('44 producto que no está en el catálogo', 'bloqueado (bien)');
  end;

  v := public.solicitar_desde_catalogo(v_tok, 'Juan Visitante', 'Empresa Visitante Prueba', '8449998877', null, 'Con logo bordado',
    jsonb_build_array(jsonb_build_object('producto_id', v_prod, 'cantidad', 25, 'talla', 'M')));
  insert into resultados (prueba, resultado) values ('45 pedir cotización',
    coalesce(v ->> 'piezas', 'null') || ' pza(s)' || case when (v ->> 'piezas')::int = 25 then ' (bien)' else ' (mal)' end);
end
$t$;

reset role;
do $t$
declare
  st text;
  cnt int;
begin
  select etapa || ' / ' || origen || ' / ' || coalesce(contacto, '') into st
  from public.prospectos where nombre = 'Empresa Visitante Prueba' and vendedor_id = current_setting('prueba.vendedor_id')::uuid;
  insert into resultados (prueba, resultado) values ('46 se creó su prospecto',
    coalesce(st, 'no') || case when st = 'nuevo / catalogo / Juan Visitante' then ' (bien)' else ' (mal)' end);

  select count(*) into cnt from public.notificaciones
  where destinatario_id = current_setting('prueba.vendedor_id')::uuid and titulo like 'Empresa Visitante Prueba pidió cotización%';
  insert into resultados (prueba, resultado) values ('47 aviso al vendedor', cnt || case when cnt = 1 then ' (bien)' else ' (mal)' end);

  select vistas into cnt from public.catalogos_compartidos where id = current_setting('prueba.catalogo')::uuid;
  insert into resultados (prueba, resultado) values ('48 cuenta la visita', cnt || case when cnt = 1 then ' (bien)' else ' (mal)' end);

  select count(*) into cnt from public.notificaciones
  where enlace = '/ordenes/' || current_setting('prueba.orden') and titulo like 'Comprobante de pago%';
  insert into resultados (prueba, resultado) values ('49 avisos del comprobante (vendedor y primario)', cnt || case when cnt >= 2 then ' (bien)' else ' (mal)' end);
end
$t$;

set local role authenticated;
do $t$
declare
  cnt int;
begin
  perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
  select count(*) into cnt from jsonb_array_elements(public.mis_pendientes()) x where x ->> 'tipo' = 'catalogo_solicitud';
  insert into resultados (prueba, resultado) values ('50 la solicitud sale en Mis pendientes', cnt || case when cnt >= 1 then ' (bien)' else ' (mal)' end);
  select count(*) into cnt from jsonb_array_elements(public.mis_pendientes()) x
  where x ->> 'tipo' = 'prospecto_nuevo' and x ->> 'titulo' like '%Empresa Visitante Prueba%';
  insert into resultados (prueba, resultado) values ('51 sin duplicar como prospecto nuevo', cnt || case when cnt = 0 then ' (bien)' else ' (mal)' end);

  update public.catalogos_compartidos set activo = false where id = current_setting('prueba.catalogo')::uuid;
end
$t$;

reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role": "anon"}', true);
do $t$
declare
  v jsonb;
begin
  v := public.catalogo_publico(current_setting('prueba.catalogo_token')::uuid);
  insert into resultados (prueba, resultado) values ('52 catálogo pausado',
    coalesce(v ->> 'disponible', 'null') || case when v ->> 'disponible' = 'false' and v -> 'productos' is null then ' (bien)' else ' (mal)' end);
end
$t$;

-- ------------------------------------------------------------------ cierre
reset role;
do $t$
begin
  raise exception E'PRUEBA TERMINADA (no se guardó nada). Orden usada: %. Resultados:\n%',
    current_setting('prueba.folio', true),
    (select string_agg(prueba || ' → ' || resultado, E'\n' order by n) from resultados);
end
$t$;
