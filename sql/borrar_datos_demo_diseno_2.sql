-- =====================================================================
-- borrar_datos_demo_diseno_2.sql — Quita lo que cargó sql/datos_demo_diseno_2.sql
-- =====================================================================
-- Regresa los logos (colores, hilos, puntadas y estimado) y el giro y permiso de los
-- clientes a como estaban, según private.demo_diseno2_respaldo, y borra los mensajes, los
-- avisos y el registro de «usado como base» de la demostración. Los mensajes que se hayan
-- escrito desde el navegador en esas conversaciones se quedan.
-- =====================================================================
begin;

do $borrar$
begin
  if to_regclass('private.demo_diseno2_respaldo') is null then
    raise exception 'No hay datos de demostración (segunda parte) de Diseño cargados';
  end if;

  update public.logos_cliente l
  set colores = x.colores,
      hilos = x.hilos,
      puntadas = x.puntadas,
      cobertura = x.cobertura,
      puntadas_estimadas = x.puntadas_estimadas,
      estimado_base = x.estimado_base,
      estimado_at = x.estimado_at
  from private.demo_diseno2_respaldo b
  cross join lateral jsonb_populate_record(null::public.logos_cliente, b.datos) x
  where b.tabla = 'logos_cliente' and l.id = b.id;

  update public.clientes c
  set giro = b.datos ->> 'giro',
      permiso_galeria = b.datos ->> 'permiso_galeria'
  from private.demo_diseno2_respaldo b
  where b.tabla = 'clientes' and c.id = b.id;

  delete from public.notificaciones
  where id in (select id from private.demo_diseno2_respaldo where tabla = 'notificaciones');
  delete from public.disenos_base
  where id in (select id from private.demo_diseno2_respaldo where tabla = 'disenos_base');

  -- Mensajes y, donde ya no quede ninguno, las marcas de «leído hasta aquí».
  create temp table demo_partidas on commit drop as
  select distinct m.orden_detalle_id from public.mensajes_partida m
  where m.id in (select id from private.demo_diseno2_respaldo where tabla = 'mensajes_partida');
  delete from public.mensajes_partida
  where id in (select id from private.demo_diseno2_respaldo where tabla = 'mensajes_partida');
  delete from public.mensajes_partida_lecturas l
  where l.orden_detalle_id in (select orden_detalle_id from demo_partidas)
    and not exists (select 1 from public.mensajes_partida m where m.orden_detalle_id = l.orden_detalle_id);
end;
$borrar$;

drop table private.demo_diseno2_respaldo;

commit;
