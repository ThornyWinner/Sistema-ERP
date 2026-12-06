-- avisar_archivo_final_pendiente.sql — Aviso único a Diseño por la regla nueva del archivo final
-- (sql/diseno_archivos_estampado.sql: Diseño no se completa sin el archivo final de
-- Sublimación, Corte y Bordado).
--
-- Busca los productos con Diseño sin terminar, boceto ya aprobado por el cliente y algún
-- archivo final pendiente, y manda UNA notificación a cada diseñador con sus folios:
--   - si el producto tiene diseñador asignado, le llega a esa persona;
--   - si no tiene, les llega a todos los diseñadores activos.
-- Excluye las órdenes de prueba ([PRUEBA DISEÑO]), canceladas y entregadas.
--
-- Uso: ejecútalo una sola vez en el SQL Editor (si lo vuelves a correr, el aviso se repite).
-- El primer SELECT solo muestra a quién le llegaría; el INSERT de abajo es el que avisa.

-- 1) Vista previa (no cambia nada)
with pendientes as (
  select o.folio::text as folio, d.id as detalle, pt.usuario_id,
         private.talleres_sin_archivo_final(d.id) as faltan
  from public.produccion_taller pt
  join public.talleres t on t.id = pt.taller_id and t.nombre = 'diseno'
  join public.orden_detalles d on d.id = pt.orden_detalle_id
  join public.ordenes o on o.id = d.orden_id
  left join public.estados_orden eo on eo.id = o.estado_id
  where coalesce(pt.estado, 'pending') <> 'completed'
    and coalesce(eo.nombre, '') not in ('Cancelada', 'Entregada')
    and coalesce(o.notas, '') not like '[PRUEBA DISEÑO]%'
    and exists (select 1 from public.propuestas_diseno p where p.orden_detalle_id = d.id and p.estado = 'aprobada')
)
select folio, coalesce(u.nombre, '(sin asignar: a todos los diseñadores)') as disenador,
       array_to_string(faltan, ', ') as falta_archivo_para
from pendientes p
left join public.usuarios u on u.id = p.usuario_id
where cardinality(faltan) > 0
order by folio;

-- 2) Aviso
with pendientes as (
  select o.folio::text as folio, pt.usuario_id,
         private.talleres_sin_archivo_final(d.id) as faltan
  from public.produccion_taller pt
  join public.talleres t on t.id = pt.taller_id and t.nombre = 'diseno'
  join public.orden_detalles d on d.id = pt.orden_detalle_id
  join public.ordenes o on o.id = d.orden_id
  left join public.estados_orden eo on eo.id = o.estado_id
  where coalesce(pt.estado, 'pending') <> 'completed'
    and coalesce(eo.nombre, '') not in ('Cancelada', 'Entregada')
    and coalesce(o.notas, '') not like '[PRUEBA DISEÑO]%'
    and exists (select 1 from public.propuestas_diseno p where p.orden_detalle_id = d.id and p.estado = 'aprobada')
),
con_falta as (
  select * from pendientes where cardinality(faltan) > 0
),
-- Asignados → esa persona; sin asignar → todos los diseñadores activos.
destinos as (
  select u.id, u.nombre, c.folio
  from con_falta c
  join public.usuarios u on u.id = c.usuario_id and u.estado = 'activo'
  union
  select u.id, u.nombre, c.folio
  from con_falta c
  cross join public.usuarios u
  join public.roles r on r.id = u.rol_id and r.nombre = 'disenador'
  where c.usuario_id is null and u.estado = 'activo'
),
por_persona as (
  select id, nombre, string_agg(distinct folio, ', ' order by folio) as folios, count(distinct folio) as n
  from destinos
  group by id, nombre
)
insert into public.notificaciones
  (envio_id, destinatario_id, destinatario_nombre, remitente_id, remitente_nombre, titulo, mensaje, enlace)
select gen_random_uuid(), id, nombre, null, 'Aviso automático',
       'Nuevo: sube el archivo final antes de completar Diseño',
       left(format(
         'Desde hoy Diseño no se puede completar sin el archivo final de Sublimación, Corte y Bordado '
         '(en Bordado también cuenta el logo de la biblioteca con su ponchado). '
         'Súbelo desde «Archivos finales» en la tarjeta de Diseño y marca a qué taller va. '
         'Ya aprobados y sin archivo final (%s): %s.', n, folios), 2000),
       '/talleres/diseno'
from por_persona
returning destinatario_nombre, mensaje;
