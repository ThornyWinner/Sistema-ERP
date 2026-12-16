-- =====================================================================
-- turnos_ordenes.sql — Turno FIFO global de cada orden en proceso
-- =====================================================================
-- El turno se calculaba en la pantalla de Órdenes con las órdenes que el usuario puede
-- leer. Un vendedor solo lee las suyas, así que cada vendedor veía su propia cola
-- (#1, #2, #3…) en vez del lugar real de la orden en el taller.
--
-- public.turnos_ordenes() numera TODAS las órdenes que siguen en proceso (ni
-- Entregadas ni Canceladas) por fecha de creación (la más antigua es el turno 1; con la
-- misma hora decide el folio) y regresa solo las filas de las órdenes que quien
-- consulta puede ver (misma regla que la política de lectura de ordenes). Así el
-- vendedor conoce el lugar de su orden sin ver las órdenes de otros.
-- =====================================================================

create or replace function public.turnos_ordenes()
returns table (orden_id uuid, turno integer)
language sql
stable
security definer
set search_path = public, private
as $$
  select x.id, x.turno
  from (
    select o.id, o.vendedor_id,
           (row_number() over (order by o.created_at, o.folio))::int as turno
    from public.ordenes o
    join public.estados_orden e on e.id = o.estado_id
    where e.nombre not in ('Entregada', 'Cancelada')
  ) x
  where (select private.current_user_role()) in ('admin_primario', 'admin_secundario')
     or x.vendedor_id = (select private.mi_usuario_id())
     or private.taller_ve_orden(x.id);
$$;

revoke all on function public.turnos_ordenes() from public, anon;
grant execute on function public.turnos_ordenes() to authenticated;
