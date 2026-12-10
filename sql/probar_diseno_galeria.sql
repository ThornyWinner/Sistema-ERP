-- =====================================================================
-- probar_diseno_galeria.sql — Prueba de sql/diseno_galeria.sql (NO deja datos)
-- =====================================================================
-- Ejecútalo en el SQL Editor DESPUÉS de aplicar diseno_galeria.sql (elige "Run without
-- RLS": la tabla `resultados` es temporal). Toma tres diseños aprobados de clientes
-- distintos y les pone, solo dentro de la prueba: A privado, B permitido, C sin preguntar.
--   1   otro vendedor ve B y C, pero no A;
--   2   el vendedor de A sí ve A;
--   3   el otro vendedor abre el archivo de B pero no el de A;
--   4   Diseño usa B como base de un producto de otro cliente;
--   5   Diseño no puede usar A (privado) ni C (sin preguntar) para otro cliente;
--   6   un vendedor no puede quitar trabajos de la galería; Diseño sí, y entonces ya no se ve;
--   7   Diseño no cambia el giro ni el permiso del cliente; el vendedor sí;
--   8   un taller y alguien sin sesión no ven la galería.
-- Termina SIEMPRE con el error "PRUEBA TERMINADA (no se guardó nada)", que deshace todo.
-- Ninguna línea debe decir "(mal)".
-- =====================================================================
begin;

create temp table resultados (n serial, prueba text, resultado text) on commit drop;
grant all on resultados to authenticated, anon;
grant usage on sequence resultados_n_seq to authenticated, anon;

-- Tres diseños aprobados (la última versión de su producto) de clientes distintos.
create temp table trabajos on commit drop as
select distinct on (o.cliente_id) p.id, p.archivo_path, o.cliente_id, o.vendedor_id, o.id as orden_id
from public.propuestas_diseno p
join public.ordenes o on o.id = p.orden_id
left join public.estados_orden eo on eo.id = o.estado_id
where p.estado = 'aprobada' and o.cliente_id is not null and coalesce(eo.nombre, '') <> 'Cancelada'
  and not exists (select 1 from public.propuestas_diseno p2
                  where p2.orden_detalle_id = p.orden_detalle_id and p2.estado = 'aprobada' and p2.version > p.version)
order by o.cliente_id, p.subida_at desc;
grant select on trabajos to authenticated, anon;

select set_config('prueba.a', (select id::text from trabajos order by cliente_id limit 1 offset 0), true),
       set_config('prueba.b', (select id::text from trabajos order by cliente_id limit 1 offset 1), true),
       set_config('prueba.c', (select id::text from trabajos order by cliente_id limit 1 offset 2), true);

do $p$
begin
  if coalesce(current_setting('prueba.c', true), '') = '' then
    raise exception 'Se necesitan diseños aprobados de al menos 3 clientes para probar';
  end if;
end;
$p$;

update public.clientes set permiso_galeria = 'privado', giro = 'Prueba A' where id = (select cliente_id from trabajos where id = current_setting('prueba.a')::uuid);
update public.clientes set permiso_galeria = 'permitido', giro = 'Prueba B' where id = (select cliente_id from trabajos where id = current_setting('prueba.b')::uuid);
update public.clientes set permiso_galeria = null where id = (select cliente_id from trabajos where id = current_setting('prueba.c')::uuid);

-- Vendedor de A y otro vendedor activo.
select set_config('prueba.vend_a', json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text, true)
from public.usuarios u where u.id = (select vendedor_id from trabajos where id = current_setting('prueba.a')::uuid)
  and u.estado = 'activo' and u.auth_user_id is not null;
select set_config('prueba.vend_otro', json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text, true),
       set_config('prueba.vend_otro_id', u.id::text, true)
from public.usuarios u join public.roles r on r.id = u.rol_id
where r.nombre = 'vendedor' and u.estado = 'activo' and u.auth_user_id is not null
  and u.id is distinct from (select vendedor_id from trabajos where id = current_setting('prueba.a')::uuid)
limit 1;
select set_config('prueba.disenador', json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text, true)
from public.usuarios u join public.roles r on r.id = u.rol_id
where r.nombre = 'disenador' and u.estado = 'activo' and u.auth_user_id is not null limit 1;
select set_config('prueba.taller', json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text, true)
from public.usuarios u join public.roles r on r.id = u.rol_id
where r.nombre in ('bordador', 'sublimador', 'costurera', 'cortador') and u.estado = 'activo' and u.auth_user_id is not null limit 1;

-- Producto en Diseño de un cliente que no es A, B ni C (destino de «Usar como base»).
select set_config('prueba.destino', d.id::text, true)
from public.orden_detalles d
join public.ordenes o on o.id = d.orden_id
join public.produccion_taller pt on pt.orden_detalle_id = d.id
join public.talleres t on t.id = pt.taller_id and t.nombre = 'diseno'
left join public.estados_orden eo on eo.id = o.estado_id
where coalesce(eo.nombre, '') not in ('Cancelada', 'Entregada')
  and o.cliente_id is not null and o.cliente_id not in (select cliente_id from trabajos where id in (
        current_setting('prueba.a')::uuid, current_setting('prueba.b')::uuid, current_setting('prueba.c')::uuid))
order by o.fecha_creacion desc
limit 1;

do $p$
begin
  if coalesce(current_setting('prueba.vend_otro', true), '') = '' or coalesce(current_setting('prueba.disenador', true), '') = '' then
    raise exception 'Se necesitan otro vendedor y un diseñador activos para probar';
  end if;
  if coalesce(current_setting('prueba.destino', true), '') = '' then
    raise exception 'No hay un producto en Diseño de otro cliente para probar «Usar como base»';
  end if;
end;
$p$;

set local role authenticated;
do $t$
declare
  v_a uuid := current_setting('prueba.a')::uuid;
  v_b uuid := current_setting('prueba.b')::uuid;
  v_c uuid := current_setting('prueba.c')::uuid;
  v_dest uuid := current_setting('prueba.destino')::uuid;
  v_cli_b uuid;
  n integer;
begin
  -- 1
  perform set_config('request.jwt.claims', current_setting('prueba.vend_otro'), true);
  insert into resultados (prueba, resultado)
  select '1 otro vendedor: ve B y C, no A',
         case when bool_or(g.propuesta_id = v_b) and bool_or(g.propuesta_id = v_c) and not coalesce(bool_or(g.propuesta_id = v_a), false)
              then 'ok (' || count(*) || ' trabajos)' else '(mal)' end
  from public.galeria_disenos() g;

  -- 3
  select count(*) into n from storage.objects s
  where s.bucket_id = 'disenos' and s.name = (select archivo_path from trabajos where id = v_b);
  insert into resultados (prueba, resultado) values ('3a otro vendedor abre el archivo de B', case when n = 1 then 'ok' else '(mal) ' || n end);
  select count(*) into n from storage.objects s
  where s.bucket_id = 'disenos' and s.name = (select archivo_path from trabajos where id = v_a);
  insert into resultados (prueba, resultado) values ('3b otro vendedor no abre el archivo de A', case when n = 0 then 'ok' else '(mal) ' || n end);

  -- 6a
  begin
    perform public.ocultar_en_galeria(v_b, true);
    insert into resultados (prueba, resultado) values ('6a vendedor quita un trabajo', '(mal) se permitió');
  exception when insufficient_privilege then
    insert into resultados (prueba, resultado) values ('6a vendedor quita un trabajo', 'ok (sin permiso)');
  end;

  -- 7b
  select cliente_id into v_cli_b from trabajos where id = v_b;
  perform public.guardar_galeria_cliente(v_cli_b, 'Construcción', 'permitido');
  insert into resultados (prueba, resultado)
  select '7b el vendedor guarda giro y permiso', case when g.giro = 'Construcción' and g.permiso_galeria = 'permitido' then 'ok' else '(mal)' end
  from public.galeria_disenos() g where g.propuesta_id = v_b;

  -- 2
  if coalesce(current_setting('prueba.vend_a', true), '') = '' then
    insert into resultados (prueba, resultado) values ('2 el vendedor de A ve A', 'ok (el vendedor de A no está activo; se omite)');
  else
    perform set_config('request.jwt.claims', current_setting('prueba.vend_a'), true);
    insert into resultados (prueba, resultado)
    select '2 el vendedor de A ve A', case when count(*) = 1 and bool_and(g.es_mi_orden) then 'ok' else '(mal) ' || count(*) end
    from public.galeria_disenos() g where g.propuesta_id = v_a;
  end if;

  -- 4 y 5
  perform set_config('request.jwt.claims', current_setting('prueba.disenador'), true);
  begin
    perform public.registrar_diseno_base(v_dest, v_b);
    insert into resultados (prueba, resultado) values ('4 Diseño usa B (permitido) como base', 'ok');
  exception when others then
    insert into resultados (prueba, resultado) values ('4 Diseño usa B (permitido) como base', '(mal) ' || sqlerrm);
  end;
  begin
    perform public.registrar_diseno_base(v_dest, v_a);
    insert into resultados (prueba, resultado) values ('5a usar A (privado) en otro cliente', '(mal) se permitió');
  exception when others then
    insert into resultados (prueba, resultado) values ('5a usar A (privado) en otro cliente', 'ok (' || sqlerrm || ')');
  end;
  begin
    perform public.registrar_diseno_base(v_dest, v_c);
    insert into resultados (prueba, resultado) values ('5b usar C (sin preguntar) en otro cliente', '(mal) se permitió');
  exception when others then
    insert into resultados (prueba, resultado) values ('5b usar C (sin preguntar) en otro cliente', 'ok (' || sqlerrm || ')');
  end;
  insert into resultados (prueba, resultado)
  select '4b la galería cuenta el uso de B', case when g.usos = 1 then 'ok' else '(mal) ' || g.usos end
  from public.galeria_disenos() g where g.propuesta_id = v_b;

  -- 7a
  begin
    perform public.guardar_galeria_cliente(v_cli_b, 'Otro', 'privado');
    insert into resultados (prueba, resultado) values ('7a Diseño cambia el permiso del cliente', '(mal) se permitió');
  exception when insufficient_privilege then
    insert into resultados (prueba, resultado) values ('7a Diseño cambia el permiso del cliente', 'ok (sin permiso)');
  end;

  -- 6b
  perform public.ocultar_en_galeria(v_b, true);
  perform set_config('request.jwt.claims', current_setting('prueba.vend_otro'), true);
  insert into resultados (prueba, resultado)
  select '6b Diseño quita B y el vendedor ya no lo ve', case when count(*) = 0 then 'ok' else '(mal)' end
  from public.galeria_disenos() g where g.propuesta_id = v_b;

  -- 8a
  if coalesce(current_setting('prueba.taller', true), '') <> '' then
    perform set_config('request.jwt.claims', current_setting('prueba.taller'), true);
    begin
      perform count(*) from public.galeria_disenos();
      insert into resultados (prueba, resultado) values ('8a un taller ve la galería', '(mal) se permitió');
    exception when insufficient_privilege then
      insert into resultados (prueba, resultado) values ('8a un taller ve la galería', 'ok (sin permiso)');
    end;
  end if;
end;
$t$;
reset role;

set local role anon;
do $t$
begin
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  begin
    perform count(*) from public.galeria_disenos();
    insert into resultados (prueba, resultado) values ('8b sin sesión', '(mal) se permitió');
  exception when insufficient_privilege then
    insert into resultados (prueba, resultado) values ('8b sin sesión', 'ok (sin permiso)');
  end;
end;
$t$;
reset role;

-- ===================================================================== resultado
do $t$
declare
  r record;
  txt text := '';
begin
  for r in select * from resultados order by n loop
    txt := txt || E'\n' || r.prueba || ': ' || r.resultado;
  end loop;
  raise exception E'PRUEBA TERMINADA (no se guardó nada)%', txt;
end;
$t$;
