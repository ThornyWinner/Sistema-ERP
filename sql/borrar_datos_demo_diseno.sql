-- =====================================================================
-- borrar_datos_demo_diseno.sql — Quita lo que cargó sql/datos_demo_diseno.sql
-- =====================================================================
-- Regresa las versiones de boceto (motivos y checklist) y las asignaciones de Diseño a como
-- estaban, según private.demo_diseno_respaldo, y borra las listas de nombres y números de
-- la demostración (con sus personas y datos de estampado). Si desde el navegador se
-- respondió o se envió alguna de esas versiones, solo se regresan los campos de motivos y
-- checklist; el estado no se toca.
-- =====================================================================
begin;

do $borrar$
begin
  if to_regclass('private.demo_diseno_respaldo') is null then
    raise exception 'No hay datos de demostración de Diseño cargados';
  end if;

  update public.propuestas_diseno p
  set respuesta_motivos = x.respuesta_motivos,
      checklist = x.checklist,
      checklist_por = x.checklist_por,
      checklist_at = x.checklist_at,
      requiere_checklist = x.requiere_checklist
  from private.demo_diseno_respaldo b
  cross join lateral jsonb_populate_record(null::public.propuestas_diseno, b.datos) x
  where b.tabla = 'propuestas_diseno' and p.id = b.id;

  update public.produccion_taller pt
  set usuario_id = (b.datos ->> 'usuario_id')::uuid
  from private.demo_diseno_respaldo b
  where b.tabla = 'produccion_taller' and pt.id = b.id and pt.usuario_id is null;

  -- Si alguien editó esas listas desde el navegador, sus personas pudieron entrar al
  -- padrón de tallas del cliente.
  delete from public.padron_tallas
  where lista_id in (select id from private.demo_diseno_respaldo where tabla = 'listas_tallas');
  delete from public.listas_tallas          -- personas y estampado en cascada
  where id in (select id from private.demo_diseno_respaldo where tabla = 'listas_tallas');
end;
$borrar$;

drop table private.demo_diseno_respaldo;

commit;
