-- =====================================================================
-- probar_reporte_partidas_conservar.sql — Prueba de sql/reporte_partidas_conservar_al_borrar.sql
-- (NO deja datos)
-- =====================================================================
-- Ejecútalo en el SQL Editor DESPUÉS de aplicar reporte_partidas_conservar_al_borrar.sql
-- (elige "Run without RLS"). Toma una orden con piezas reportadas en la tableta (de
-- preferencia de datos de prueba) y revisa:
--   1  ya no existe la regla anterior;
--   2  capturar piezas sin orden ni partida sigue marcando error;
--   3  la orden se puede borrar;
--   4  sus renglones de piezas se conservan, sin orden ni partida;
--   5  conservan cliente, descripción y cantidad.
-- Termina SIEMPRE con el error "PRUEBA TERMINADA (no se guardó nada)", que deshace todo,
-- incluida la orden borrada. Ninguna línea debe decir "(mal)".
-- =====================================================================
begin;

create temp table resultados (n serial, prueba text, resultado text) on commit drop;

do $prueba$
declare
  v_orden uuid;
  v_folio text;
  v_ids uuid[];
  v_total int;
  v_antes text;
  v_despues text;
  v_reporte uuid;
  v_quedan int;
  v_sin_ref int;
begin
  -- 1. La regla anterior ya no está.
  insert into resultados (prueba, resultado)
  select '1 regla anterior quitada',
         case when exists (select 1 from pg_constraint
                           where conname = 'reporte_produccion_partidas_check')
              then '(mal) sigue la regla reporte_produccion_partidas_check' else 'ok' end;

  -- Orden con piezas reportadas; primero las de datos de prueba.
  select o.id, o.folio into v_orden, v_folio
  from public.ordenes o
  where exists (
    select 1 from public.reporte_produccion_partidas p
    where p.tipo = 'piezas'
      and (p.orden_id = o.id
           or p.produccion_taller_id in (select pt.id from public.produccion_taller pt
                                         join public.orden_detalles d on d.id = pt.orden_detalle_id
                                         where d.orden_id = o.id)))
  order by (o.notas ilike '%PRUEBA%') desc nulls last, o.fecha_creacion desc
  limit 1;

  if v_orden is null then
    insert into resultados (prueba, resultado)
    values ('orden con piezas', '(mal) no hay ninguna orden con piezas reportadas para probar');
    return;
  end if;

  select array_agg(p.id), sum(p.cantidad),
         string_agg(coalesce(p.cliente, '') || '|' || p.descripcion || '|' || p.cantidad, ';' order by p.id)
    into v_ids, v_total, v_antes
  from public.reporte_produccion_partidas p
  where p.tipo = 'piezas'
    and (p.orden_id = v_orden
         or p.produccion_taller_id in (select pt.id from public.produccion_taller pt
                                       join public.orden_detalles d on d.id = pt.orden_detalle_id
                                       where d.orden_id = v_orden));
  select p.reporte_id into v_reporte from public.reporte_produccion_partidas p where p.id = v_ids[1];

  insert into resultados (prueba, resultado)
  values ('orden usada', v_folio || ' · ' || array_length(v_ids, 1) || ' renglones, ' || v_total || ' piezas');

  -- 2. Capturar piezas sin orden ni partida sigue sin permitirse.
  begin
    insert into public.reporte_produccion_partidas (reporte_id, tipo, cantidad, descripcion)
    values (v_reporte, 'piezas', 1, 'prueba sin referencia');
    insert into resultados (prueba, resultado) values ('2 alta sin orden ni partida', '(mal) se permitió');
  exception when check_violation then
    insert into resultados (prueba, resultado) values ('2 alta sin orden ni partida', 'ok (rechazada)');
  end;

  -- 3. Borrar la orden.
  begin
    delete from public.ordenes where id = v_orden;
    insert into resultados (prueba, resultado) values ('3 borrar la orden', 'ok');
  exception when others then
    insert into resultados (prueba, resultado) values ('3 borrar la orden', '(mal) ' || sqlerrm);
    return;
  end;

  -- 4. Los renglones siguen ahí, sin orden ni partida.
  select count(*), count(*) filter (where p.orden_id is null and p.produccion_taller_id is null)
    into v_quedan, v_sin_ref
  from public.reporte_produccion_partidas p where p.id = any (v_ids);
  insert into resultados (prueba, resultado)
  values ('4 renglones conservados',
          case when v_quedan = array_length(v_ids, 1) and v_sin_ref = v_quedan
               then 'ok (' || v_quedan || ')'
               else '(mal) quedan ' || v_quedan || ' de ' || array_length(v_ids, 1) || ', sin referencia ' || v_sin_ref end);

  -- 5. Con los mismos datos.
  select string_agg(coalesce(p.cliente, '') || '|' || p.descripcion || '|' || p.cantidad, ';' order by p.id)
    into v_despues
  from public.reporte_produccion_partidas p where p.id = any (v_ids);
  insert into resultados (prueba, resultado)
  values ('5 cliente, descripción y cantidad', case when v_despues = v_antes then 'ok' else '(mal) cambiaron' end);
end;
$prueba$;

do $fin$
declare
  r record;
  v_texto text := '';
begin
  for r in select * from resultados order by n loop
    v_texto := v_texto || E'\n' || r.prueba || ': ' || r.resultado;
  end loop;
  raise exception 'PRUEBA TERMINADA (no se guardó nada)%', v_texto;
end;
$fin$;
