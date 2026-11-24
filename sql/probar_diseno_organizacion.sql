-- =====================================================================
-- probar_diseno_organizacion.sql — Prueba de sql/diseno_organizacion.sql (NO deja datos)
-- =====================================================================
-- Ejecútalo en el SQL Editor DESPUÉS de aplicar diseno_organizacion.sql (elige
-- "Run without RLS": la tabla `resultados` es temporal). Recorre: catálogo de hilos,
-- solicitud de diseño con faltantes, asignación de diseñador, cargo único de
-- desarrollo, kit de marca y muestra física de bordado. Termina SIEMPRE con el error
-- "PRUEBA TERMINADA (no se guardó nada)", que deshace todo. No sube archivos.
-- Ninguna línea debe decir "(mal)".
-- =====================================================================
begin;

create temp table resultados (n serial, prueba text, resultado text) on commit drop;
grant all on resultados to authenticated;
grant usage on sequence resultados_n_seq to authenticated;

-- Producto que pasa por Diseño (sin terminar), con cliente, de un vendedor activo, sin factura.
select set_config('prueba.detalle', d.id::text, true),
       set_config('prueba.orden', o.id::text, true),
       set_config('prueba.cliente', o.cliente_id::text, true),
       set_config('prueba.vendedor', json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text, true)
from public.produccion_taller pt
join public.talleres t on t.id = pt.taller_id and t.nombre = 'diseno'
join public.orden_detalles d on d.id = pt.orden_detalle_id
join public.ordenes o on o.id = d.orden_id and o.cliente_id is not null
join public.usuarios u on u.id = o.vendedor_id and u.estado = 'activo' and u.auth_user_id is not null
join public.roles r on r.id = u.rol_id and r.nombre = 'vendedor'
left join public.estados_orden eo on eo.id = o.estado_id
where pt.estado <> 'completed' and coalesce(eo.nombre, '') not in ('Cancelada', 'Entregada')
  and not exists (select 1 from public.cfdis c where c.orden_id = o.id and c.estado in ('vigente', 'en_proceso'))
order by o.folio limit 1;

select set_config('prueba.disenador', json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text, true),
       set_config('prueba.disenador_id', u.id::text, true)
from public.usuarios u join public.roles r on r.id = u.rol_id
where r.nombre = 'disenador' and u.estado = 'activo' and u.auth_user_id is not null
order by u.nombre limit 1;

-- Un vendedor (para probar que no se le puede asignar un diseño): los diseñadores no leen `usuarios`.
select set_config('prueba.otro_vendedor', (select u.id::text from public.usuarios u join public.roles r on r.id = u.rol_id
                                           where r.nombre = 'vendedor' order by u.nombre limit 1), true);

-- Un material tipo hilo (si hay) para ligarlo al catálogo.
select set_config('prueba.material', coalesce((select id::text from public.materiales where tipo = 'hilo' order by nombre limit 1), ''), true);

set local role authenticated;

do $t$
declare
  v_det uuid := current_setting('prueba.detalle')::uuid;
  v_orden uuid := current_setting('prueba.orden')::uuid;
  v_cliente uuid := current_setting('prueba.cliente')::uuid;
  v_mat text := current_setting('prueba.material');
  v_hilo uuid;
  v_logo uuid := gen_random_uuid();
  v_partida uuid;
  s public.solicitudes_diseno%rowtype;
  h record;
  cnt int;
begin
  ------------------------------------------------------------ A. catálogo de hilos
  perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
  begin
    insert into public.hilos_catalogo (marca, codigo, nombre) values ('Prueba', 'X1', 'Rojo');
    insert into resultados (prueba, resultado) values ('1 vendedor da de alta un hilo', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('1 vendedor da de alta un hilo', 'bloqueado (bien)');
  end;

  perform set_config('request.jwt.claims', current_setting('prueba.disenador'), true);
  insert into public.hilos_catalogo (marca, codigo, nombre, hex, material_id)
  values ('Prueba', 'X1', 'Rojo', '#cc0000', nullif(v_mat, '')::uuid) returning id into v_hilo;
  select * into h from public.catalogo_hilos() c where c.id = v_hilo;
  insert into resultados (prueba, resultado) values ('2 diseñador da de alta un hilo',
    case when h.id is not null and (v_mat = '' and h.estado = 'sin_inventario' or v_mat <> '' and h.estado in ('ok', 'bajo', 'agotado'))
         then format('existencia: %s (bien)', h.estado) else 'no aparece (mal)' end);
  begin
    insert into public.hilos_catalogo (marca, codigo, nombre) values ('prueba ', 'x1', 'Otro');
    insert into resultados (prueba, resultado) values ('3 hilo duplicado', 'NO BLOQUEÓ (mal)');
  exception when unique_violation then
    insert into resultados (prueba, resultado) values ('3 hilo duplicado', 'bloqueado (bien)');
  end;

  ------------------------------------------------------------ B. solicitud de diseño
  perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
  perform public.guardar_solicitud_diseno(v_det, 'Logo al frente', 'baja', 'Azul marino', array['logo', 'colores']);
  select * into s from public.solicitudes_diseno where orden_detalle_id = v_det;
  insert into resultados (prueba, resultado) values ('4 vendedor deja faltantes',
    case when cardinality(s.faltantes) = 2 and s.esperando_desde is not null then 'esperando archivos (bien)' else 'no quedó en espera (mal)' end);
  begin
    perform public.guardar_solicitud_diseno(v_det, null, null, null, array['inventado']);
    insert into resultados (prueba, resultado) values ('5 faltante inventado', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('5 faltante inventado', 'bloqueado (bien)');
  end;
  begin
    perform public.registrar_referencia_diseno(v_det, 'otra/ruta/ref-x.png', 'x.png', 10);
    insert into resultados (prueba, resultado) values ('6 referencia con ruta ajena', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('6 referencia con ruta ajena', 'bloqueado (bien)');
  end;
  perform public.registrar_referencia_diseno(v_det, v_orden || '/' || v_det || '/ref-prueba.png', 'logo cliente.png', 1234);
  perform public.guardar_solicitud_diseno(v_det, 'Logo al frente', 'vector', 'Azul marino', '{}');
  select * into s from public.solicitudes_diseno where orden_detalle_id = v_det;
  -- El aviso a Diseño se cuenta más abajo sin RLS (el vendedor solo lee sus propias notificaciones).
  insert into resultados (prueba, resultado) values ('7 ya no falta nada',
    case when s.esperando_desde is null and cardinality(s.faltantes) = 0 then 'sale de la espera (bien)' else 'sigue esperando (mal)' end);

  ------------------------------------------------------------ D. diseñador asignado
  begin
    perform public.asignar_disenador(v_det, current_setting('prueba.disenador_id')::uuid);
    insert into resultados (prueba, resultado) values ('8 vendedor asigna diseñador', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('8 vendedor asigna diseñador', 'bloqueado (bien)');
  end;
  perform set_config('request.jwt.claims', current_setting('prueba.disenador'), true);
  begin
    perform public.asignar_disenador(v_det, current_setting('prueba.otro_vendedor')::uuid);
    insert into resultados (prueba, resultado) values ('9 asignar a un no diseñador', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('9 asignar a un no diseñador', 'bloqueado (bien)');
  end;
  perform public.asignar_disenador(v_det, current_setting('prueba.disenador_id')::uuid);
  select count(*) into cnt from public.produccion_taller pt join public.talleres t on t.id = pt.taller_id and t.nombre = 'diseno'
  where pt.orden_detalle_id = v_det and pt.usuario_id = current_setting('prueba.disenador_id')::uuid;
  insert into resultados (prueba, resultado) values ('10 diseñador se asigna', case when cnt = 1 then 'asignado (bien)' else 'no quedó (mal)' end);

  ------------------------------------------------------------ C. cargo único de desarrollo
  insert into public.logos_cliente (id, cliente_id, nombre, tecnica, cargo_desarrollo, concepto_desarrollo)
  values (v_logo, v_cliente, 'Logo de prueba', 'bordado', 350, 'vectorizado');
  perform public.vincular_logo(v_det, v_logo);
  begin
    update public.logos_cliente set cargo_orden_id = v_orden where id = v_logo;
    insert into resultados (prueba, resultado) values ('11 marcar cobrado a mano', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('11 marcar cobrado a mano', 'bloqueado (bien)');
  end;

  perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
  v_partida := public.agregar_cargo_desarrollo(v_logo, v_orden);
  select count(*) into cnt from public.orden_detalles d join public.logos_cliente l on l.cargo_detalle_id = d.id
  where d.id = v_partida and d.precio_unitario = 350 and d.tipo_prenda = 'servicio_diseno' and l.cargo_orden_id = v_orden;
  insert into resultados (prueba, resultado) values ('12 vendedor cobra el cargo', case when cnt = 1 then 'partida de $350 agregada (bien)' else 'no se agregó (mal)' end);
  begin
    perform public.agregar_cargo_desarrollo(v_logo, v_orden);
    insert into resultados (prueba, resultado) values ('13 cobrarlo dos veces', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('13 cobrarlo dos veces', 'bloqueado (bien)');
  end;
  perform set_config('prueba.logo', v_logo::text, true);
  perform set_config('prueba.partida', v_partida::text, true);

  ------------------------------------------------------------ E. kit de marca
  begin
    insert into public.kits_marca (cliente_id, tipografias) values (v_cliente, array['Arial']);
    insert into resultados (prueba, resultado) values ('14 vendedor edita el kit', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('14 vendedor edita el kit', 'bloqueado (bien)');
  end;
  perform set_config('request.jwt.claims', current_setting('prueba.disenador'), true);
  insert into public.kits_marca (cliente_id, colores, tipografias)
  values (v_cliente, '[{"nombre":"Azul","pantone":"286 C","hex":"#0033a0"}]', array['Montserrat'])
  on conflict (cliente_id) do update set colores = excluded.colores, tipografias = excluded.tipografias;
  perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
  select count(*) into cnt from public.kits_marca where cliente_id = v_cliente and tipografias @> array['Montserrat'];
  insert into resultados (prueba, resultado) values ('15 diseñador guarda kit, vendedor lo ve', case when cnt = 1 then 'sí (bien)' else 'no (mal)' end);
end;
$t$;

-- Se borra la partida del cargo (p. ej. al editar la orden): vuelve a quedar pendiente.
reset role;
insert into resultados (prueba, resultado)
select '7b aviso a Diseño de que ya están los archivos',
       format('%s aviso(s) %s', count(*), case when count(*) >= 1 then '(bien)' else '(mal)' end)
from public.notificaciones n
join public.usuarios u on u.id = n.destinatario_id
join public.roles r on r.id = u.rol_id and r.nombre = 'disenador'
where n.titulo like 'Ya están los archivos del cliente:%' and n.created_at >= now() - interval '1 minute';

delete from public.orden_detalles where id = current_setting('prueba.partida')::uuid;
insert into resultados (prueba, resultado)
select '16 se borra la partida del cargo',
       case when cargo_detalle_id is null and cargo_orden_id is null then 'cargo pendiente otra vez (bien)' else 'sigue cobrado (mal)' end
from public.logos_cliente where id = current_setting('prueba.logo')::uuid;

-- ------------------------------------------------------------ F. muestra física de bordado
-- Producto con Bordado sin terminar de una orden de un vendedor activo; se sube a 60 piezas.
select set_config('prueba.det_b', coalesce(min(d.id::text), ''), true),
       set_config('prueba.ord_b', coalesce(min(o.id::text), ''), true),
       set_config('prueba.vend_b', coalesce(min(json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text), ''), true)
from (
  select d.id, d.orden_id from public.produccion_taller pt
  join public.talleres t on t.id = pt.taller_id and t.nombre = 'bordado'
  join public.orden_detalles d on d.id = pt.orden_detalle_id
  where pt.estado <> 'completed' order by d.id limit 1
) d
join public.ordenes o on o.id = d.orden_id
join public.usuarios u on u.id = o.vendedor_id and u.auth_user_id is not null;

select set_config('prueba.bordador', coalesce((
  select json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text
  from public.usuarios u join public.roles r on r.id = u.rol_id
  where r.nombre = 'bordador' and u.estado = 'activo' and u.auth_user_id is not null order by u.nombre limit 1), ''), true);

update public.orden_detalles set cantidad = greatest(cantidad, 60), cantidad_devuelta = 0
where current_setting('prueba.det_b') <> '' and id = current_setting('prueba.det_b')::uuid;
-- La muestra la exige el trigger solo si no la sube el admin primario; se prueba con el bordador.
set local role authenticated;

do $t$
declare
  v_det uuid := nullif(current_setting('prueba.det_b'), '')::uuid;
  v_orden uuid := nullif(current_setting('prueba.ord_b'), '')::uuid;
  cnt int;
begin
  if v_det is null or current_setting('prueba.bordador') = '' then
    insert into resultados (prueba, resultado) values ('17-20 muestra de bordado', 'sin producto con Bordado o sin bordador activo: no se probó');
  else
    insert into resultados (prueba, resultado) values ('17 pedido de 60 piezas requiere muestra',
      case when private.requiere_muestra(v_det) then 'sí (bien)' else 'no (mal)' end);

    perform set_config('request.jwt.claims', current_setting('prueba.bordador'), true);
    begin
      update public.produccion_taller pt set estado = 'completed'
      from public.talleres t where t.id = pt.taller_id and t.nombre = 'bordado' and pt.orden_detalle_id = v_det;
      get diagnostics cnt = row_count;
      insert into resultados (prueba, resultado) values ('18 completar Bordado sin muestra',
        case when cnt = 0 then 'el bordador no puede editar esa fila (revisar datos de prueba)' else 'NO BLOQUEÓ (mal)' end);
    exception when others then
      insert into resultados (prueba, resultado) values ('18 completar Bordado sin muestra',
        case when sqlerrm ilike '%muestra%' then 'bloqueado (bien)' else 'bloqueado por otra regla: ' || sqlerrm end);
    end;

    perform public.subir_muestra_bordado(v_det, v_orden || '/' || v_det || '/muestra-prueba.jpg', 'Muestra en retazo');
    perform set_config('request.jwt.claims', current_setting('prueba.vend_b'), true);
    begin
      perform public.responder_muestra_bordado(v_det, true, '  ', 'whatsapp', null);
      insert into resultados (prueba, resultado) values ('19 aprobar sin quién', 'NO BLOQUEÓ (mal)');
    exception when others then
      insert into resultados (prueba, resultado) values ('19 aprobar sin quién', 'bloqueado (bien)');
    end;
    perform public.responder_muestra_bordado(v_det, true, 'Ana López', 'whatsapp', 'Perfecto');

    perform set_config('request.jwt.claims', current_setting('prueba.bordador'), true);
    begin
      update public.produccion_taller pt set estado = 'completed'
      from public.talleres t where t.id = pt.taller_id and t.nombre = 'bordado' and pt.orden_detalle_id = v_det;
      get diagnostics cnt = row_count;
      insert into resultados (prueba, resultado) values ('20 completar con muestra aprobada',
        case when cnt = 1 then 'la muestra ya no frena (bien)' else 'no se actualizó la fila (revisar)' end);
    exception when others then
      insert into resultados (prueba, resultado) values ('20 completar con muestra aprobada',
        case when sqlerrm ilike '%muestra%' then 'SIGUE BLOQUEADO (mal)' else 'la muestra ya no frena; otra regla: ' || sqlerrm || ' (bien)' end);
    end;
  end if;

  raise exception E'PRUEBA TERMINADA (no se guardó nada). Resultados:\n%',
    (select string_agg(prueba || ' → ' || resultado, E'\n' order by n) from resultados);
end;
$t$;
