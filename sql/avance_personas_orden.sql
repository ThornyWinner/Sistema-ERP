-- avance_personas_orden.sql — Quién hizo cuántas piezas de cada producto de una orden.
--
-- Los reportes de la tableta (reportes_produccion / reporte_produccion_partidas) y el
-- catálogo de empleados sólo los leen los administradores. Esta función entrega, para UNA
-- orden que el usuario puede ver (private.puede_ver_orden: admins, su vendedor, el taller
-- que la trabaja…), las piezas por persona en cada taller. Sólo nombre y piezas; nada más
-- del empleado. La usa el detalle de la orden (components/FilaTalleres.tsx) para que el
-- vendedor vea el avance detallado de Sublimación, Corte, Costura y Bordado.
--
-- Idempotente: se puede ejecutar más de una vez.

create or replace function public.avance_personas_orden(p_orden uuid)
returns table (orden_detalle_id uuid, taller text, empleado text, piezas integer)
language sql
stable
security definer
set search_path to ''
as $function$
  select pt.orden_detalle_id, t.nombre, e.nombre, sum(rp.cantidad)::integer
    from public.reporte_produccion_partidas rp
    join public.reportes_produccion r on r.id = rp.reporte_id
    join public.empleados e on e.id = r.empleado_id
    join public.produccion_taller pt on pt.id = rp.produccion_taller_id
    join public.talleres t on t.id = pt.taller_id
    join public.orden_detalles od on od.id = pt.orden_detalle_id
   where od.orden_id = p_orden
     and rp.tipo = 'piezas'
     and private.puede_ver_orden(p_orden)
   group by pt.orden_detalle_id, t.nombre, e.nombre
  having sum(rp.cantidad) > 0
   order by pt.orden_detalle_id, t.nombre, sum(rp.cantidad) desc, e.nombre;
$function$;

revoke all on function public.avance_personas_orden(uuid) from public, anon;
grant execute on function public.avance_personas_orden(uuid) to authenticated;
