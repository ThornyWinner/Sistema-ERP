-- =============================================================================
-- fila_talleres_orden.sql — Lugar de una orden en la fila de cada taller (FIFO) y
-- órdenes más nuevas que se le adelantaron.
-- =============================================================================
-- Los vendedores quieren comprobar que Corte, Costura y Bordado respetan el orden de
-- llegada (FIFO): que no se trabaje un pedido nuevo antes que uno que se creó primero.
--
-- public.fila_talleres_orden(p_orden) regresa una fila por cada producto de la orden y
-- cada taller por el que pasa:
--
--   · estado, fecha_inicio, fecha_fin   avance del producto en ese taller.
--   · disponible_desde   cuándo quedó listo para entrar a ese taller: al terminar los
--                        talleres anteriores del flujo (Diseño → Sublimación → Corte →
--                        Costura → Bordado) o, si es el primero, al crearse la orden.
--                        Null = aún no termina los anteriores.
--   · lugar / en_fila    lugar de la orden entre todas las que tienen trabajo pendiente
--                        en ese taller (la más antigua es la 1). Null si ya terminó ahí.
--   · adelantadas        órdenes creadas DESPUÉS que empezaron en ese taller cuando esta
--                        ya estaba lista para entrar y antes de que la empezaran
--                        ([{folio, creada, inicio}]). Vacío = se respetó el FIFO.
--
-- De las otras órdenes solo se regresa el folio y sus fechas (no cliente ni vendedor).
-- Solo responde a quien puede ver la orden (admins, su vendedor o el taller), con la
-- misma regla que public.turnos_ordenes. Las órdenes canceladas no cuentan.
--
-- Requiere sql/rls_por_rol.sql (private.taller_ve_orden). Correr en Supabase → SQL Editor.
-- =============================================================================

create or replace function public.fila_talleres_orden(p_orden uuid)
returns table (
  orden_detalle_id uuid,
  taller text,
  estado text,
  fecha_inicio timestamptz,
  fecha_fin timestamptz,
  disponible_desde timestamptz,
  lugar integer,
  en_fila integer,
  adelantadas jsonb
)
language sql
stable
security definer
set search_path = ''
as $$
  with pasos as (
    -- Cada producto en cada taller, de todas las órdenes que no están canceladas.
    select pt.orden_detalle_id, od.orden_id, t.nombre as taller,
           coalesce(pt.estado, 'pending') as estado, pt.fecha_inicio, pt.fecha_fin,
           o.created_at as orden_creada, o.folio, e.nombre as estado_orden,
           array_position(array['diseno', 'sublimacion', 'corte', 'costura', 'bordado'], t.nombre) as paso
      from public.produccion_taller pt
      join public.talleres t on t.id = pt.taller_id
      join public.orden_detalles od on od.id = pt.orden_detalle_id
      join public.ordenes o on o.id = od.orden_id
      join public.estados_orden e on e.id = o.estado_id
     where e.nombre <> 'Cancelada'
  ),
  mios as (
    -- Los pasos de esta orden, con el momento en que quedaron listos para su taller.
    select p.*,
           case
             when exists (select 1 from pasos a
                           where a.orden_detalle_id = p.orden_detalle_id and a.paso < p.paso
                             and a.estado <> 'completed') then null
             else coalesce((select max(a.fecha_fin) from pasos a
                             where a.orden_detalle_id = p.orden_detalle_id and a.paso < p.paso),
                           p.orden_creada)
           end as disponible
      from pasos p
     where p.orden_id = p_orden
  ),
  fila as (
    -- Órdenes con trabajo pendiente en cada taller, de la más antigua a la más nueva.
    select f.taller, f.orden_id,
           (row_number() over (partition by f.taller order by f.creada, f.folio))::int as lugar,
           (count(*) over (partition by f.taller))::int as en_fila
      from (select taller, orden_id, min(orden_creada) as creada, min(folio) as folio
              from pasos
             where estado <> 'completed' and estado_orden <> 'Entregada'
             group by taller, orden_id) f
  )
  select m.orden_detalle_id, m.taller, m.estado, m.fecha_inicio, m.fecha_fin, m.disponible,
         f.lugar, f.en_fila,
         coalesce((
           select jsonb_agg(jsonb_build_object('folio', x.folio, 'creada', x.creada, 'inicio', x.inicio)
                            order by x.inicio)
             from (select o2.folio, min(o2.orden_creada) as creada, min(o2.fecha_inicio) as inicio
                     from pasos o2
                    where o2.taller = m.taller
                      and o2.orden_id <> m.orden_id
                      and o2.orden_creada > m.orden_creada
                      and o2.fecha_inicio is not null
                      and m.disponible is not null
                      and o2.fecha_inicio > m.disponible
                      and (m.fecha_inicio is null or o2.fecha_inicio < m.fecha_inicio)
                    group by o2.folio) x
         ), '[]'::jsonb) as adelantadas
    from mios m
    left join fila f on f.taller = m.taller and f.orden_id = m.orden_id and m.estado <> 'completed'
   where (select private.current_user_role()) in ('admin_primario', 'admin_secundario')
      or exists (select 1 from public.ordenes o
                  where o.id = p_orden and o.vendedor_id = (select private.mi_usuario_id()))
      or private.taller_ve_orden(p_orden)
   order by m.paso, m.orden_detalle_id;
$$;

revoke all on function public.fila_talleres_orden(uuid) from public, anon;
grant execute on function public.fila_talleres_orden(uuid) to authenticated;
