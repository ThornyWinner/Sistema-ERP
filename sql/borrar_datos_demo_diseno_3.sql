-- =====================================================================
-- borrar_datos_demo_diseno_3.sql — Quita lo que cargó sql/datos_demo_diseno_3.sql
-- =====================================================================
-- Regresa la calificación de los diseños a como estaba, según
-- private.demo_diseno3_respaldo, y borra los avisos de la demostración.
-- =====================================================================
begin;

do $borrar$
begin
  if to_regclass('private.demo_diseno3_respaldo') is null then
    raise exception 'No hay datos de demostración (tercera parte) de Diseño cargados';
  end if;

  update public.propuestas_diseno p
  set calificacion = (b.datos ->> 'calificacion')::smallint,
      calificacion_comentario = b.datos ->> 'calificacion_comentario',
      calificacion_at = (b.datos ->> 'calificacion_at')::timestamptz
  from private.demo_diseno3_respaldo b
  where b.tabla = 'propuestas_diseno' and p.id = b.id;

  delete from public.notificaciones
  where id in (select id from private.demo_diseno3_respaldo where tabla = 'notificaciones');
end;
$borrar$;

drop table private.demo_diseno3_respaldo;

commit;
