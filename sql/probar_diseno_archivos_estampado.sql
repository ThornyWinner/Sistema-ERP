-- =====================================================================
-- probar_diseno_archivos_estampado.sql — Prueba de sql/diseno_archivos_estampado.sql
-- (NO deja datos)
-- =====================================================================
-- Ejecútalo en el SQL Editor DESPUÉS de aplicar diseno_archivos_estampado.sql (elige
-- "Run without RLS": la tabla `resultados` es temporal). Recorre:
--   A. archivos finales de producción (quién los sube, rutas y talleres válidos);
--   B. enlace del cliente para mandar archivos (sin sesión);
--   C. nombre y número a estampar en la lista de tallas;
--   D. Diseño no se completa sin el archivo final (y sí con él).
-- Para aislar la regla nueva, en D se apaga dentro de la transacción el trigger de
-- aprobación/revisión técnica (se restaura solo al deshacer). Termina SIEMPRE con el
-- error "PRUEBA TERMINADA (no se guardó nada)", que deshace todo. No sube archivos al
-- bucket (registra uno de mentira en storage.objects solo dentro de la transacción).
-- Ninguna línea debe decir "(mal)".
-- =====================================================================
begin;

create temp table resultados (n serial, prueba text, resultado text) on commit drop;
grant all on resultados to authenticated, anon;
grant usage on sequence resultados_n_seq to authenticated, anon;

-- Producto en Diseño (sin terminar) que además pasa por Sublimación, Corte o Bordado, sin
-- logos con ponchado, de una orden abierta de un vendedor activo.
select set_config('prueba.detalle', d.id::text, true),
       set_config('prueba.orden', o.id::text, true),
       set_config('prueba.folio', o.folio, true),
       set_config('prueba.token', o.token_seguimiento::text, true),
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
  and exists (select 1 from public.produccion_taller p2 join public.talleres t2 on t2.id = p2.taller_id
              where p2.orden_detalle_id = d.id and t2.nombre in ('sublimacion', 'corte', 'bordado'))
  and not exists (select 1 from public.orden_detalle_logos ol join public.logos_cliente l on l.id = ol.logo_id
                  where ol.orden_detalle_id = d.id and l.archivo_ponchado is not null)
order by o.folio limit 1;

select set_config('prueba.disenador', json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text, true)
from public.usuarios u join public.roles r on r.id = u.rol_id
where r.nombre = 'disenador' and u.estado = 'activo' and u.auth_user_id is not null
order by u.nombre limit 1;

-- Otro vendedor (no ve la orden de prueba) y un admin primario (puede saltar la regla).
select set_config('prueba.otro_vendedor', coalesce((
  select json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text
  from public.usuarios u join public.roles r on r.id = u.rol_id
  where r.nombre = 'vendedor' and u.estado = 'activo' and u.auth_user_id is not null
    and u.id::text <> current_setting('prueba.vendedor_id') order by u.nombre limit 1), ''), true);
select set_config('prueba.admin', coalesce((
  select json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text
  from public.usuarios u join public.roles r on r.id = u.rol_id
  where r.nombre = 'admin_primario' and u.estado = 'activo' and u.auth_user_id is not null order by u.nombre limit 1), ''), true);

-- Si no hay datos suficientes, se avisa y se termina.
do $t$
begin
  if current_setting('prueba.detalle', true) is null or current_setting('prueba.disenador', true) is null then
    raise exception 'PRUEBA NO EJECUTADA: se necesita un producto en Diseño (sin terminar) que pase por Sublimación, Corte o Bordado, de una orden abierta de un vendedor activo, y un diseñador activo.';
  end if;
end;
$t$;

-- Lista de tallas ligada a la orden: playera con nombre y número, gorra sin estampado.
insert into public.listas_tallas (vendedor_id, cliente_nombre, titulo, productos, orden_id)
values (current_setting('prueba.vendedor_id')::uuid, 'Cliente de prueba', 'Uniformes de prueba',
        '[{"clave":"a","nombre":"Playera","color":"Azul","tallas":["M","G"],"estampaNombre":true,"estampaNumero":true,"precioUnitario":150},
          {"clave":"b","nombre":"Gorra","color":"","tallas":["U"]}]'::jsonb,
        current_setting('prueba.orden')::uuid)
returning set_config('prueba.lista_token', token::text, true);

-- ===================================================================== A. archivos finales
set local role authenticated;
do $t$
declare
  v_det uuid := current_setting('prueba.detalle')::uuid;
  v_orden uuid := current_setting('prueba.orden')::uuid;
  v_ruta text := current_setting('prueba.orden') || '/' || current_setting('prueba.detalle') || '/final-prueba.pdf';
begin
  perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
  begin
    perform public.registrar_archivo_produccion(v_det, v_ruta, 'impresion.pdf', 100, array['sublimacion', 'corte', 'bordado'], null);
    insert into resultados (prueba, resultado) values ('1 vendedor sube archivo final', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('1 vendedor sube archivo final', 'bloqueado (bien)');
  end;

  perform set_config('request.jwt.claims', current_setting('prueba.disenador'), true);
  begin
    perform public.registrar_archivo_produccion(v_det, v_orden || '/' || gen_random_uuid() || '/final-x.pdf', 'x.pdf', 1, array['corte'], null);
    insert into resultados (prueba, resultado) values ('2 archivo final con ruta de otro producto', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('2 archivo final con ruta de otro producto', 'bloqueado (bien)');
  end;
  begin
    perform public.registrar_archivo_produccion(v_det, v_ruta, 'x.pdf', 1, array['diseno'], null);
    insert into resultados (prueba, resultado) values ('3 archivo final sin taller válido', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('3 archivo final sin taller válido', 'bloqueado (bien)');
  end;
end;
$t$;

-- ===================================================================== B. enlace del cliente
-- El vendedor deja dos faltantes en la solicitud.
do $t$
begin
  perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
  perform public.guardar_solicitud_diseno(current_setting('prueba.detalle')::uuid, 'Logo al frente', 'baja', null, array['logo', 'textos']);
end;
$t$;

reset role;
-- Un archivo "ya subido" por el cliente (solo la fila en storage.objects, se deshace al final).
do $t$
begin
  insert into storage.objects (bucket_id, name)
  values ('disenos', current_setting('prueba.orden') || '/' || current_setting('prueba.detalle') || '/cli-' ||
                     current_setting('prueba.token') || '-prueba01.png');
  perform set_config('prueba.hay_objeto', 'si', true);
exception when others then
  perform set_config('prueba.hay_objeto', 'no', true);
end;
$t$;

set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
do $t$
declare
  v_token uuid := current_setting('prueba.token')::uuid;
  v_det uuid := current_setting('prueba.detalle')::uuid;
  v_base text := current_setting('prueba.orden') || '/' || current_setting('prueba.detalle') || '/cli-' || current_setting('prueba.token');
  d jsonb;
  r jsonb;
begin
  d := public.archivos_cliente_publico(v_token);
  insert into resultados (prueba, resultado) values ('4 cliente abre su enlace',
    case when exists (select 1 from jsonb_array_elements(d -> 'productos') p
                      where (p ->> 'detalle_id')::uuid = v_det and jsonb_array_length(p -> 'faltantes') = 2)
         then 've su producto y lo que falta (bien)' else 'no lo ve (mal)' end);
  insert into resultados (prueba, resultado) values ('5 enlace inventado',
    case when public.archivos_cliente_publico(gen_random_uuid()) is null then 'no existe (bien)' else 'DEVOLVIÓ DATOS (mal)' end);

  insert into resultados (prueba, resultado) values ('6 subida con su token y formato válido',
    case when public.ruta_archivo_cliente_valida(v_base || '-abcd1234.pdf') then 'permitida (bien)' else 'rechazada (mal)' end);
  insert into resultados (prueba, resultado) values ('7 subida con otro token',
    case when public.ruta_archivo_cliente_valida(current_setting('prueba.orden') || '/' || v_det || '/cli-' || gen_random_uuid() || '-abcd1234.pdf')
         then 'PERMITIDA (mal)' else 'rechazada (bien)' end);
  insert into resultados (prueba, resultado) values ('8 subida de un .exe',
    case when public.ruta_archivo_cliente_valida(v_base || '-abcd1234.exe') then 'PERMITIDA (mal)' else 'rechazada (bien)' end);

  begin
    perform public.entregar_archivos_cliente(v_token, v_det, array['logo'], '  ', '[]'::jsonb);
    insert into resultados (prueba, resultado) values ('9 envío vacío', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('9 envío vacío', 'bloqueado (bien)');
  end;
  begin
    perform public.entregar_archivos_cliente(v_token, v_det, array['logo'], null,
      jsonb_build_array(jsonb_build_object('ruta', v_base || '-noexiste.png', 'nombre', 'logo.png', 'tamano', 10)));
    insert into resultados (prueba, resultado) values ('10 archivo que no se subió', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('10 archivo que no se subió', 'bloqueado (bien)');
  end;

  r := public.entregar_archivos_cliente(v_token, v_det, array['textos', 'inventado'], 'Frente: ACME S.A.', null);
  insert into resultados (prueba, resultado) values ('11 cliente manda los textos',
    case when r -> 'faltantes' = '["logo"]'::jsonb then 'solo falta el logo (bien)' else 'faltantes: ' || (r -> 'faltantes')::text || ' (mal)' end);

  if current_setting('prueba.hay_objeto') = 'si' then
    r := public.entregar_archivos_cliente(v_token, v_det, array['logo'], null,
      jsonb_build_array(jsonb_build_object('ruta', v_base || '-prueba01.png', 'nombre', 'mi logo.png', 'tamano', 2048)));
    insert into resultados (prueba, resultado) values ('12 cliente manda el logo',
      case when jsonb_array_length(r -> 'faltantes') = 0 then 'ya no falta nada (bien)' else 'sigue faltando (mal)' end);
  else
    insert into resultados (prueba, resultado) values ('12 cliente manda el logo', 'no se pudo simular el archivo en storage: no se probó');
  end if;
end;
$t$;

reset role;
-- Revisión sin RLS: solicitud, referencia y avisos.
insert into resultados (prueba, resultado)
select '13 queda en la solicitud',
       case when s.descripcion like '%Del cliente%ACME%'
             and (current_setting('prueba.hay_objeto') = 'no' or (cardinality(s.faltantes) = 0 and s.esperando_desde is null))
            then 'texto agregado y faltantes al día (bien)' else 'no quedó bien (mal)' end
from public.solicitudes_diseno s where s.orden_detalle_id = current_setting('prueba.detalle')::uuid;
insert into resultados (prueba, resultado)
select '14 archivo como referencia del producto',
       case when current_setting('prueba.hay_objeto') = 'no' then 'no se probó'
            when count(*) = 1 then 'registrado (bien)' else 'no está (mal)' end
from public.referencias_diseno
where orden_detalle_id = current_setting('prueba.detalle')::uuid and archivo_path like '%/cli-%';
insert into resultados (prueba, resultado)
select '15 aviso al vendedor', case when count(*) >= 1 then format('%s aviso(s) (bien)', count(*)) else 'sin aviso (mal)' end
from public.notificaciones n
where n.destinatario_id = current_setting('prueba.vendedor_id')::uuid
  and n.titulo like '%' || current_setting('prueba.folio') and n.titulo ~ '^(El cliente mandó|Ya están los archivos)';

-- Orden cerrada: el enlace de una orden entregada o cancelada ya no recibe nada.
select set_config('prueba.token_cerrada', coalesce(min(o.token_seguimiento::text), ''), true),
       set_config('prueba.ruta_cerrada', coalesce(min(o.id || '/' || d.id || '/cli-' || o.token_seguimiento || '-abcd1234.pdf'), ''), true),
       set_config('prueba.det_cerrada', coalesce(min(d.id::text), ''), true)
from public.ordenes o
join public.estados_orden eo on eo.id = o.estado_id and eo.nombre in ('Entregada', 'Cancelada')
join public.orden_detalles d on d.orden_id = o.id;
set local role anon;
do $t$
begin
  if current_setting('prueba.token_cerrada') = '' then
    insert into resultados (prueba, resultado) values ('16-17 orden cerrada', 'no hay órdenes entregadas o canceladas: no se probó');
  else
    begin
      perform public.entregar_archivos_cliente(current_setting('prueba.token_cerrada')::uuid,
                                               current_setting('prueba.det_cerrada')::uuid, null, 'Otra cosa', null);
      insert into resultados (prueba, resultado) values ('16 enviar con la orden cerrada', 'NO BLOQUEÓ (mal)');
    exception when others then
      insert into resultados (prueba, resultado) values ('16 enviar con la orden cerrada', 'bloqueado (bien)');
    end;
    insert into resultados (prueba, resultado) values ('17 subir con la orden cerrada',
      case when public.ruta_archivo_cliente_valida(current_setting('prueba.ruta_cerrada')) then 'PERMITIDA (mal)' else 'rechazada (bien)' end);
  end if;
end;
$t$;
reset role;

-- ===================================================================== C. nombre y número
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
do $t$
declare
  v_token uuid := current_setting('prueba.lista_token')::uuid;
  d jsonb;
begin
  d := public.lista_tallas_publica(v_token);
  insert into resultados (prueba, resultado) values ('18 el enlace dice qué prenda lleva nombre y número',
    case when (d -> 'productos' -> 0 ->> 'estampaNombre')::boolean and (d -> 'productos' -> 0 ->> 'estampaNumero')::boolean
              and not (d -> 'productos' -> 1 ->> 'estampaNombre')::boolean
         then 'sí (bien)' else 'no (mal)' end);
  begin
    perform public.registrar_tallas_publica(p_token => v_token, p_nombre => 'Ana Prueba', p_area => null,
      p_tallas => '{"a":"M"}'::jsonb, p_notas => null, p_estampado => '{"a":{"nombre":"ANA","numero":"A1"}}'::jsonb);
    insert into resultados (prueba, resultado) values ('19 número con letras', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('19 número con letras', 'bloqueado (bien)');
  end;
  begin
    perform public.registrar_tallas_publica(p_token => v_token, p_nombre => 'Ana Prueba', p_area => null,
      p_tallas => '{"a":"M"}'::jsonb, p_notas => null, p_estampado => '{"a":{"nombre":"NOMBRE DEMASIADO LARGO PARA LA PLAYERA"}}'::jsonb);
    insert into resultados (prueba, resultado) values ('20 nombre de más de 20 letras', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('20 nombre de más de 20 letras', 'bloqueado (bien)');
  end;
  perform public.registrar_tallas_publica(p_token => v_token, p_nombre => 'Juan Prueba', p_area => 'Ventas',
    p_tallas => '{"a":"M","b":"U"}'::jsonb, p_notas => null,
    p_estampado => '{"a":{"nombre":"  JUAN   P. ","numero":"10"},"b":{"nombre":"NO VA"}}'::jsonb);
  -- La app anterior llama sin p_estampado: debe seguir funcionando.
  perform public.registrar_tallas_publica(p_token => v_token, p_nombre => 'Luis Prueba', p_area => null,
    p_tallas => '{"a":"G"}'::jsonb, p_notas => null);
  insert into resultados (prueba, resultado) values ('21 llamada sin estampado (versión anterior)', 'aceptada (bien)');
end;
$t$;

reset role;
insert into resultados (prueba, resultado)
select '22 se guarda limpio y solo en la prenda que lo pide',
       case when r.estampado = '{"a":{"nombre":"JUAN P.","numero":"10"}}'::jsonb then 'bien'
            else 'quedó: ' || r.estampado::text || ' (mal)' end
from public.listas_tallas_respuestas r join public.listas_tallas l on l.id = r.lista_id
where l.token = current_setting('prueba.lista_token')::uuid and r.nombre = 'Juan Prueba';

set local role authenticated;
do $t$
declare
  v_orden uuid := current_setting('prueba.orden')::uuid;
  d jsonb;
begin
  perform set_config('request.jwt.claims', current_setting('prueba.disenador'), true);
  d := public.estampado_orden(v_orden);
  insert into resultados (prueba, resultado) values ('23 Diseño consulta nombres y números',
    case when jsonb_array_length(d) = 1 and jsonb_array_length(d -> 0 -> 'personas') = 2
              and not (d -> 0 -> 'productos' -> 0 ? 'precioUnitario')
         then '2 personas, sin precios (bien)' else 'no cuadra: ' || left(d::text, 200) || ' (mal)' end);
  insert into resultados (prueba, resultado) values ('24 la orden aparece con estampado',
    case when v_orden in (select public.ordenes_con_estampado()) then 'sí (bien)' else 'no (mal)' end);

  if current_setting('prueba.otro_vendedor') <> '' then
    perform set_config('request.jwt.claims', current_setting('prueba.otro_vendedor'), true);
    begin
      perform public.estampado_orden(v_orden);
      insert into resultados (prueba, resultado) values ('25 otro vendedor consulta la orden', 'NO BLOQUEÓ (mal)');
    exception when others then
      insert into resultados (prueba, resultado) values ('25 otro vendedor consulta la orden', 'bloqueado (bien)');
    end;
  else
    insert into resultados (prueba, resultado) values ('25 otro vendedor consulta la orden', 'no hay otro vendedor activo: no se probó');
  end if;
end;
$t$;

-- ===================================================================== D. completar Diseño
reset role;
-- Solo para aislar la regla nueva (aprobación y revisión técnica se probaron en su script).
alter table public.produccion_taller disable trigger trg_produccion_exigir_diseno_aprobado;
set local role authenticated;
do $t$
declare
  v_det uuid := current_setting('prueba.detalle')::uuid;
  v_orden uuid := current_setting('prueba.orden')::uuid;
  v_faltan text[] := private.talleres_sin_archivo_final(current_setting('prueba.detalle')::uuid);
  cnt int;
begin
  perform set_config('request.jwt.claims', current_setting('prueba.disenador'), true);
  begin
    update public.produccion_taller pt set estado = 'completed'
    from public.talleres t where t.id = pt.taller_id and t.nombre = 'diseno' and pt.orden_detalle_id = v_det;
    get diagnostics cnt = row_count;
    insert into resultados (prueba, resultado) values ('26 completar Diseño sin archivo final',
      case when cnt = 0 then 'el diseñador no puede editar esa fila (revisar datos de prueba)' else 'NO BLOQUEÓ (mal)' end);
  exception when others then
    insert into resultados (prueba, resultado) values ('26 completar Diseño sin archivo final',
      case when sqlerrm ilike '%archivo final%' then format('bloqueado: falta %s (bien)', array_to_string(v_faltan, ', '))
           else 'bloqueado por otra regla: ' || sqlerrm end);
  end;

  -- Sube un archivo para cada taller que lo pide y vuelve a intentar.
  perform public.registrar_archivo_produccion(v_det, v_orden || '/' || v_det || '/final-prueba.pdf', 'final.pdf', 1000, v_faltan, 'Imprimir en espejo');
  insert into resultados (prueba, resultado) values ('27 diseñador sube el archivo final',
    case when cardinality(private.talleres_sin_archivo_final(v_det)) = 0 then 'ya no falta ninguno (bien)' else 'siguen faltando (mal)' end);

  perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
  begin
    perform public.borrar_archivo_produccion((select id from public.archivos_produccion where orden_detalle_id = v_det limit 1));
    insert into resultados (prueba, resultado) values ('28 vendedor borra el archivo final', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('28 vendedor borra el archivo final', 'bloqueado (bien)');
  end;

  perform set_config('request.jwt.claims', current_setting('prueba.disenador'), true);
  begin
    update public.produccion_taller pt set estado = 'completed'
    from public.talleres t where t.id = pt.taller_id and t.nombre = 'diseno' and pt.orden_detalle_id = v_det;
    get diagnostics cnt = row_count;
    insert into resultados (prueba, resultado) values ('29 completar Diseño con archivo final',
      case when cnt = 1 then 'completado (bien)' else 'no se actualizó la fila (revisar)' end);
  exception when others then
    insert into resultados (prueba, resultado) values ('29 completar Diseño con archivo final',
      case when sqlerrm ilike '%archivo final%' then 'SIGUE BLOQUEADO (mal)' else 'otra regla: ' || sqlerrm end);
  end;
end;
$t$;

-- El admin primario puede saltar la regla: se regresa a "en proceso" y se quitan los archivos.
reset role;
update public.produccion_taller pt set estado = 'in-progress'
from public.talleres t where t.id = pt.taller_id and t.nombre = 'diseno' and pt.orden_detalle_id = current_setting('prueba.detalle')::uuid;
delete from public.archivos_produccion where orden_detalle_id = current_setting('prueba.detalle')::uuid;
set local role authenticated;
do $t$
declare
  v_det uuid := current_setting('prueba.detalle')::uuid;
  cnt int;
begin
  if current_setting('prueba.admin') = '' then
    insert into resultados (prueba, resultado) values ('30 admin primario completa sin archivo', 'no hay admin primario activo: no se probó');
  else
    perform set_config('request.jwt.claims', current_setting('prueba.admin'), true);
    begin
      update public.produccion_taller pt set estado = 'completed'
      from public.talleres t where t.id = pt.taller_id and t.nombre = 'diseno' and pt.orden_detalle_id = v_det;
      get diagnostics cnt = row_count;
      insert into resultados (prueba, resultado) values ('30 admin primario completa sin archivo',
        case when cnt = 1 then 'permitido (bien)' else 'no se actualizó la fila (revisar)' end);
    exception when others then
      insert into resultados (prueba, resultado) values ('30 admin primario completa sin archivo', 'BLOQUEADO: ' || sqlerrm || ' (mal)');
    end;
  end if;

  raise exception E'PRUEBA TERMINADA (no se guardó nada). Resultados:\n%',
    (select string_agg(prueba || ' → ' || resultado, E'\n' order by n) from resultados);
end;
$t$;
