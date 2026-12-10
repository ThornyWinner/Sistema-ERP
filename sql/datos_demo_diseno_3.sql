-- =====================================================================
-- datos_demo_diseno_3.sql — Datos de demostración de las mejoras de Diseño, tercera parte
-- (plan del 7 de diciembre de 2026: #9 calificación del diseño por el cliente)
-- =====================================================================
-- Antes de cambiar algo guarda cómo estaba en private.demo_diseno3_respaldo;
-- sql/borrar_datos_demo_diseno_3.sql lo regresa tal cual y quita lo que se creó aquí.
--
--  #9 Calificación: tres diseños aprobados quedan calificados por el cliente
--     ORD-2026-000061 v2  ★★★★★  «Excelente, justo como lo pedimos.»
--     ORD-2026-000069 v1  ★★★★☆  «Rápido y sin errores; el gris quedó un poco claro.»
--     ORD-2026-000067 v1  ★★☆☆☆  «Los números se veían pequeños en la vista previa…»
--     y ORD-2026-000001 v6 (aprobada desde el enlace) queda «sin calificar»: abre su
--     enlace de aprobación para ver la tarjeta de estrellas. Con sus avisos en la campana.
--
-- Requiere: diseno_calificacion_cliente.sql. Se ejecuta una sola vez (avisa si ya está cargado).
-- =====================================================================
begin;

do $pre$
begin
  if to_regclass('private.demo_diseno3_respaldo') is not null then
    raise exception 'Estos datos de demostración ya están cargados (borra primero con sql/borrar_datos_demo_diseno_3.sql)';
  end if;
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'propuestas_diseno' and column_name = 'calificacion') then
    raise exception 'Falta aplicar sql/diseno_calificacion_cliente.sql';
  end if;
end;
$pre$;

create table private.demo_diseno3_respaldo (
  tabla text not null,
  id uuid not null,
  datos jsonb,                       -- la fila como estaba (null = la creó la demostración)
  primary key (tabla, id)
);
revoke all on private.demo_diseno3_respaldo from public, anon, authenticated;

do $demo$
declare
  r record;
  v_id uuid;
begin
  ------------------------------------------------------------ #9 calificación
  for r in
    select p.id, p.version, p.orden_id, p.subida_por, o.folio, o.vendedor_id, v.estrellas, v.comentario,
           coalesce(p.respuesta_registrada_at, p.subida_at) + v.despues as cuando
    from (values ('ORD-2026-000061', 2, 5, 'Excelente, justo como lo pedimos.', interval '20 minutes'),
                 ('ORD-2026-000069', 1, 4, 'Rápido y sin errores; el gris quedó un poco claro.', interval '3 hours'),
                 ('ORD-2026-000067', 1, 2, 'Los números se veían pequeños en la vista previa y tuvimos que preguntar dos veces.', interval '1 day'))
         v(folio, version, estrellas, comentario, despues)
    join public.ordenes o on o.folio = v.folio
    join public.propuestas_diseno p on p.orden_id = o.id and p.version = v.version and p.estado = 'aprobada'
  loop
    insert into private.demo_diseno3_respaldo (tabla, id, datos)
    select 'propuestas_diseno', p.id,
           jsonb_build_object('calificacion', p.calificacion, 'calificacion_comentario', p.calificacion_comentario,
                              'calificacion_at', p.calificacion_at)
    from public.propuestas_diseno p where p.id = r.id;

    update public.propuestas_diseno
    set calificacion = r.estrellas, calificacion_comentario = r.comentario, calificacion_at = r.cuando
    where id = r.id;

    -- Aviso como el que manda calificar_diseno_publico.
    for v_id in
      insert into public.notificaciones (envio_id, destinatario_id, destinatario_nombre, remitente_id, remitente_nombre,
                                         titulo, mensaje, enlace, created_at)
      select e.envio, u.id, u.nombre, null, 'Aviso automático',
             format('El cliente calificó el diseño: %s (v%s) %s', r.folio, r.version,
                    repeat('★', r.estrellas) || repeat('☆', 5 - r.estrellas)),
             r.comentario, '/ordenes/' || r.orden_id, r.cuando
      from (select gen_random_uuid() as envio) e
      cross join public.usuarios u
      join public.roles ro on ro.id = u.rol_id
      where u.estado = 'activo'
        and (u.id in (r.vendedor_id, r.subida_por) or (r.estrellas <= 2 and ro.nombre = 'admin_primario'))
      returning id
    loop
      insert into private.demo_diseno3_respaldo values ('notificaciones', v_id, null);
    end loop;
  end loop;
end;
$demo$;

commit;
