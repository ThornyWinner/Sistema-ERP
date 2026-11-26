-- limpiar_asignacion_diseno.sql
--
-- El seed (sql/seed_datos_prueba.sql) llenaba produccion_taller.usuario_id del taller
-- de Diseño con el primer diseñador por nombre, así que todas las órdenes salían
-- "asignadas" a la misma persona. Este script deja SIN ASIGNAR el Diseño de las órdenes
-- que aún no terminan ese taller, para que el admin/vendedor elija al diseñador desde
-- el tablero de Diseño. Las ya completadas conservan quién las diseñó (estadísticas).
--
-- Ejecutar una sola vez en el SQL Editor de Supabase.

begin;

-- Vista previa: cuántas filas se van a limpiar, por diseñador.
select u.nombre, count(*) as filas
from public.produccion_taller pt
join public.talleres t on t.id = pt.taller_id and t.nombre = 'diseno'
left join public.usuarios u on u.id = pt.usuario_id
where pt.usuario_id is not null and pt.estado <> 'completed'
group by u.nombre;

update public.produccion_taller pt
set usuario_id = null
from public.talleres t
where t.id = pt.taller_id
  and t.nombre = 'diseno'
  and pt.usuario_id is not null
  and pt.estado <> 'completed';

commit;
