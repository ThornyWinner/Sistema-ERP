-- =====================================================================
-- probar_diseno_agrupar_tallas.sql — Prueba de sql/diseno_agrupar_tallas.sql
-- (NO deja datos)
-- =====================================================================
-- Ejecútalo en el SQL Editor DESPUÉS de aplicar diseno_agrupar_tallas.sql (elige
-- "Run without RLS": la tabla `resultados` es temporal). Toma una partida en Diseño sin
-- boceto aprobado (A), le agrega una talla hermana (B, misma prenda y color) y una prenda
-- de otro color (C), y recorre:
--   1-3  quién forma el grupo;
--   4-5  B no se completa sin boceto aprobado / con error abierto en otra talla;
--   6-8  con boceto, revisión y archivo final guardados SOLO en A, B sí se completa;
--   9    un error reportado en A regresa a Diseño también a B;
--   10   el archivo final de A cuenta para B.
-- Termina SIEMPRE con el error "PRUEBA TERMINADA (no se guardó nada)", que deshace todo.
-- Ninguna línea debe decir "(mal)".
-- =====================================================================
begin;

create temp table resultados (n serial, prueba text, resultado text) on commit drop;
grant all on resultados to authenticated, anon;
grant usage on sequence resultados_n_seq to authenticated, anon;

-- A: partida en Diseño sin terminar y sin boceto aprobado, de una orden abierta, que
-- además pasa por Sublimación, Corte o Bordado.
select set_config('prueba.a', d.id::text, true),
       set_config('prueba.orden', o.id::text, true)
from public.produccion_taller pt
join public.talleres t on t.id = pt.taller_id and t.nombre = 'diseno'
join public.orden_detalles d on d.id = pt.orden_detalle_id
join public.ordenes o on o.id = d.orden_id
left join public.estados_orden eo on eo.id = o.estado_id
where coalesce(pt.estado, 'pending') <> 'completed'
  and coalesce(eo.nombre, '') not in ('Cancelada', 'Entregada')
  and not exists (select 1 from public.propuestas_diseno p where p.orden_detalle_id = d.id and p.estado = 'aprobada')
  and not exists (select 1 from public.errores_diseno e where e.orden_detalle_id = d.id and e.estado = 'abierto')
  and exists (select 1 from public.produccion_taller p2 join public.talleres t2 on t2.id = p2.taller_id
              where p2.orden_detalle_id = d.id and t2.nombre in ('sublimacion', 'corte', 'bordado'))
order by o.folio limit 1;

select set_config('prueba.disenador', json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text, true)
from public.usuarios u join public.roles r on r.id = u.rol_id
where r.nombre = 'disenador' and u.estado = 'activo' and u.auth_user_id is not null
order by u.nombre limit 1;

do $t$
begin
  if current_setting('prueba.a', true) is null or current_setting('prueba.disenador', true) is null then
    raise exception 'PRUEBA NO EJECUTADA: se necesita una partida en Diseño (sin terminar, sin boceto aprobado) que pase por Sublimación, Corte o Bordado, de una orden abierta, y un diseñador activo.';
  end if;
end;
$t$;

-- B (misma prenda y color, otra talla) y C (otro color), con los mismos talleres que A.
select set_config('request.jwt.claims', '{}', true);
with a as (
  select d.*, coalesce(nullif(d.descripcion, ''), p.nombre, 'Producto') as nombre,
         coalesce(nullif(v.color, ''), d.color) as color_real
  from public.orden_detalles d
  left join public.productos p on p.id = d.producto_id
  left join public.variantes_producto v on v.id = d.variante_id
  where d.id = current_setting('prueba.a')::uuid
), nuevas as (
  insert into public.orden_detalles (orden_id, producto_id, cantidad, precio_unitario, tipo_produccion, descripcion, tipo_prenda, talla, color)
  select a.orden_id, a.producto_id, 3, a.precio_unitario, 'fabricacion', '  ' || upper(a.nombre) || ' ', a.tipo_prenda, x.talla, c.color
  from a
  cross join (values ('XL-prueba', null::text), ('M-prueba', 'Color de prueba distinto')) x(talla, color)
  cross join lateral (select coalesce(x.color, a.color_real) as color) c
  returning id, talla
)
select set_config(case when talla = 'XL-prueba' then 'prueba.b' else 'prueba.c' end, id::text, true) from nuevas;

insert into public.produccion_taller (orden_detalle_id, taller_id, estado)
select n.id, pt.taller_id, 'pending'
from public.produccion_taller pt
cross join (values (current_setting('prueba.b')::uuid), (current_setting('prueba.c')::uuid)) n(id)
where pt.orden_detalle_id = current_setting('prueba.a')::uuid;

-- ===================================================================== 1-3 grupo
do $t$
declare
  a uuid := current_setting('prueba.a')::uuid;
  b uuid := current_setting('prueba.b')::uuid;
  c uuid := current_setting('prueba.c')::uuid;
  g uuid[] := private.grupo_diseno(b);
begin
  insert into resultados (prueba, resultado) values ('1 B queda en el grupo de A (mayúsculas y espacios no cuentan)',
    case when g[1] = b and a = any(g) then 'sí (bien)' else format('NO (mal): %s', g) end);
  insert into resultados (prueba, resultado) values ('2 C (otro color) no entra al grupo de A',
    case when not (c = any(private.grupo_diseno(a))) and private.grupo_diseno(c) = array[c] then 'fuera (bien)' else 'ADENTRO (mal)' end);
  insert into resultados (prueba, resultado) values ('3 partida inexistente',
    case when private.grupo_diseno(gen_random_uuid()) is null then 'null (bien)' else 'devolvió algo (mal)' end);
end;
$t$;

-- ===================================================================== 4 sin boceto aprobado
set local role authenticated;
do $t$
declare
  b uuid := current_setting('prueba.b')::uuid;
  cnt int;
begin
  perform set_config('request.jwt.claims', current_setting('prueba.disenador'), true);
  begin
    update public.produccion_taller pt set estado = 'completed'
    from public.talleres t where t.id = pt.taller_id and t.nombre = 'diseno' and pt.orden_detalle_id = b;
    get diagnostics cnt = row_count;
    insert into resultados (prueba, resultado) values ('4 completar B sin boceto aprobado en el grupo',
      case when cnt = 0 then 'el diseñador no puede editar esa fila (revisar datos)' else 'NO BLOQUEÓ (mal)' end);
  exception when others then
    insert into resultados (prueba, resultado) values ('4 completar B sin boceto aprobado en el grupo',
      case when sqlerrm ilike '%aprueba%' then 'bloqueado (bien)' else 'bloqueado por otra regla: ' || sqlerrm end);
  end;
end;
$t$;

-- Boceto aprobado, revisión técnica completa y archivos finales SOLO en A.
reset role;
select set_config('request.jwt.claims', '{}', true);
insert into public.propuestas_diseno (orden_id, orden_detalle_id, version, archivo_path, estado)
values (current_setting('prueba.orden')::uuid, current_setting('prueba.a')::uuid, 999,
        current_setting('prueba.orden') || '/' || current_setting('prueba.a') || '/prueba-grupo.png', 'aprobada')
returning set_config('prueba.propuesta', id::text, true);

insert into public.revisiones_diseno (orden_detalle_id, orden_id, propuesta_id, marcados, completa)
values (current_setting('prueba.a')::uuid, current_setting('prueba.orden')::uuid, current_setting('prueba.propuesta')::uuid,
        coalesce((select array_agg(i.clave) from private.items_revision(current_setting('prueba.a')::uuid) i), '{}'), true)
on conflict (orden_detalle_id) do update
  set propuesta_id = excluded.propuesta_id, marcados = excluded.marcados, completa = true;

insert into public.archivos_produccion (orden_detalle_id, orden_id, archivo_path, nombre, talleres)
values (current_setting('prueba.a')::uuid, current_setting('prueba.orden')::uuid,
        current_setting('prueba.orden') || '/' || current_setting('prueba.a') || '/final-grupo.pdf', 'final.pdf',
        array['sublimacion', 'corte', 'bordado']);

-- Error abierto reportado en A.
insert into public.errores_diseno (orden_detalle_id, orden_id, taller, tipo, descripcion)
values (current_setting('prueba.a')::uuid, current_setting('prueba.orden')::uuid, 'corte', 'medidas', 'Prueba de grupo')
returning set_config('prueba.error', id::text, true);

-- ===================================================================== 5-8 completar
set local role authenticated;
do $t$
declare
  a uuid := current_setting('prueba.a')::uuid;
  b uuid := current_setting('prueba.b')::uuid;
  cnt int;
begin
  insert into resultados (prueba, resultado) values ('5 archivo final de A cuenta para B',
    case when cardinality(private.talleres_sin_archivo_final(b)) = 0 then 'no falta ninguno (bien)'
         else format('faltan %s (mal)', private.talleres_sin_archivo_final(b)) end);

  perform set_config('request.jwt.claims', current_setting('prueba.disenador'), true);
  begin
    update public.produccion_taller pt set estado = 'completed'
    from public.talleres t where t.id = pt.taller_id and t.nombre = 'diseno' and pt.orden_detalle_id = b;
    insert into resultados (prueba, resultado) values ('6 completar B con error abierto en A', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('6 completar B con error abierto en A',
      case when sqlerrm ilike '%error%' then 'bloqueado (bien)' else 'bloqueado por otra regla: ' || sqlerrm end);
  end;
end;
$t$;

reset role;
select set_config('request.jwt.claims', '{}', true);
update public.errores_diseno set estado = 'resuelto', solucion = 'Prueba', resuelto_at = now()
 where id = current_setting('prueba.error')::uuid;

set local role authenticated;
do $t$
declare
  a uuid := current_setting('prueba.a')::uuid;
  b uuid := current_setting('prueba.b')::uuid;
  cnt int;
begin
  perform set_config('request.jwt.claims', current_setting('prueba.disenador'), true);
  begin
    update public.produccion_taller pt set estado = 'completed'
    from public.talleres t where t.id = pt.taller_id and t.nombre = 'diseno' and pt.orden_detalle_id = b;
    get diagnostics cnt = row_count;
    insert into resultados (prueba, resultado) values ('7 completar B con el trabajo guardado en A',
      case when cnt = 1 then 'completado (bien)' else 'no se actualizó la fila (revisar)' end);
  exception when others then
    insert into resultados (prueba, resultado) values ('7 completar B con el trabajo guardado en A', 'BLOQUEADO (mal): ' || sqlerrm);
  end;
  begin
    update public.produccion_taller pt set estado = 'completed'
    from public.talleres t where t.id = pt.taller_id and t.nombre = 'diseno' and pt.orden_detalle_id = a;
    get diagnostics cnt = row_count;
    insert into resultados (prueba, resultado) values ('8 completar A',
      case when cnt = 1 then 'completado (bien)' else 'no se actualizó la fila (revisar)' end);
  exception when others then
    insert into resultados (prueba, resultado) values ('8 completar A', 'BLOQUEADO (mal): ' || sqlerrm);
  end;
end;
$t$;

-- ===================================================================== 9 error reabre el grupo
reset role;
select set_config('request.jwt.claims', '{}', true);
insert into public.errores_diseno (orden_detalle_id, orden_id, taller, tipo, descripcion)
values (current_setting('prueba.a')::uuid, current_setting('prueba.orden')::uuid, 'corte', 'ortografia', 'Prueba de grupo 2');

insert into resultados (prueba, resultado)
select '9 error en A regresa a Diseño la talla B',
       case when pt.estado = 'in-progress' then 'B regresó a «en proceso» (bien)' else format('B quedó en %s (mal)', pt.estado) end
from public.produccion_taller pt join public.talleres t on t.id = pt.taller_id and t.nombre = 'diseno'
where pt.orden_detalle_id = current_setting('prueba.b')::uuid;

insert into resultados (prueba, resultado)
select '10 C (otro color) no se toca',
       case when coalesce(pt.estado, 'pending') = 'pending' then 'sigue pendiente (bien)' else format('cambió a %s (mal)', pt.estado) end
from public.produccion_taller pt join public.talleres t on t.id = pt.taller_id and t.nombre = 'diseno'
where pt.orden_detalle_id = current_setting('prueba.c')::uuid;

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
