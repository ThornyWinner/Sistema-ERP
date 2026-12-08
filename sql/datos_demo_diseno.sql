-- =====================================================================
-- datos_demo_diseno.sql — Datos de demostración de las mejoras de Diseño
-- (plan del 7 de diciembre de 2026: #1 nombres y números, #2 checklist, #3 tablero por
-- diseñador y #7 motivos de rechazo)
-- =====================================================================
-- Trabaja sobre las órdenes que ya están en Diseño. Antes de cambiar algo guarda cómo
-- estaba en private.demo_diseno_respaldo; sql/borrar_datos_demo_diseno.sql lo regresa tal
-- cual y quita las listas que se crearon aquí.
--
--  #7 Motivos: a los cambios que ya pidieron los clientes se les pone su motivo según el
--     comentario (ORD-2026-000001 v2 se queda «sin motivo» a propósito).
--  #2 Checklist: ORD-2026-000066 v2 queda lista para enviar (checklist completo);
--     ORD-2026-000052 v4 queda bloqueada hasta que Diseño lo llene. Las versiones ya
--     enviadas o aprobadas más recientes quedan «con checklist» para comparar en Estadísticas.
--  #3 Por diseñador: ORD-2026-000010, 000023 y 000064 quedan sin asignar (junto con
--     000062, que ya lo estaba) para arrastrarlas a una columna.
--  #1 Nombres y números (listas cerradas ligadas a la orden):
--     ORD-2026-000069  sublimación, 12 personas, CONFIRMADA por el cliente
--     ORD-2026-000070  vinil, 8 personas, PENDIENTE de confirmar
--     ORD-2026-000068  DTF, 10 personas, confirmada y luego CAMBIÓ un número
--     (ORD-2026-000067 ya tiene la lista de prueba «observada»; no se toca).
--
-- Requiere: diseno_estampado_confirmacion.sql, diseno_checklist_boceto.sql y
-- diseno_motivos_rechazo.sql. Se ejecuta una sola vez (avisa si ya está cargado).
-- =====================================================================
begin;

do $pre$
begin
  if to_regclass('private.demo_diseno_respaldo') is not null then
    raise exception 'Los datos de demostración de Diseño ya están cargados (borra primero con sql/borrar_datos_demo_diseno.sql)';
  end if;
end;
$pre$;

create table private.demo_diseno_respaldo (
  tabla text not null,
  id uuid not null,
  datos jsonb,                       -- la fila como estaba (null = la creó la demostración)
  primary key (tabla, id)
);
revoke all on private.demo_diseno_respaldo from public, anon, authenticated;

-- Guarda la fila de una propuesta antes de tocarla (solo la primera vez).
create function pg_temp.respaldar_propuesta(p_folio text, p_version integer)
returns setof uuid language sql as $$
  insert into private.demo_diseno_respaldo (tabla, id, datos)
  select 'propuestas_diseno', p.id, to_jsonb(p)
  from public.propuestas_diseno p join public.ordenes o on o.id = p.orden_id
  where o.folio = p_folio and p.version = p_version
  on conflict do nothing;
  select p.id from public.propuestas_diseno p join public.ordenes o on o.id = p.orden_id
  where o.folio = p_folio and p.version = p_version;
$$;

-- Checklist como lo guarda guardar_checklist_propuesta (auto = lo marcó el sistema).
create function pg_temp.checklist(p_extra text[] default '{}')
returns jsonb language sql immutable as $$
  select '{"ortografia":{"ok":true,"auto":false},"colores":{"ok":true,"auto":true},
           "medida":{"ok":true,"auto":true},"posicion":{"ok":true,"auto":false},
           "prenda":{"ok":true,"auto":false},"archivo":{"ok":true,"auto":true}}'::jsonb
         || coalesce((select jsonb_object_agg(x, jsonb_build_object('ok', true, 'auto', false)) from unnest(p_extra) x), '{}'::jsonb)
$$;

do $demo$
declare
  v_rosa uuid;
  r record;
  v_id uuid;
  v_lista uuid;
  v_cliente uuid;
  v_n integer;
begin
  select u.id into v_rosa from public.usuarios u join public.roles ro on ro.id = u.rol_id
  where ro.nombre = 'disenador' and u.estado = 'activo' order by u.created_at limit 1;
  if v_rosa is null then
    raise exception 'No hay un diseñador activo';
  end if;

  ------------------------------------------------------------ #7 motivos de rechazo
  v_n := 0;
  for r in
    select * from (values
      ('ORD-2026-000001', 4, array['logo', 'no_es_lo_que_pidio']),
      ('ORD-2026-000050', 1, array['tamano']),
      ('ORD-2026-000050', 2, array['colores']),
      ('ORD-2026-000050', 3, array['posicion']),
      ('ORD-2026-000051', 1, array['tamano']),
      ('ORD-2026-000051', 2, array['colores']),
      ('ORD-2026-000051', 3, array['posicion']),
      ('ORD-2026-000052', 1, array['tamano', 'logo']),
      ('ORD-2026-000052', 2, array['colores']),
      ('ORD-2026-000052', 3, array['posicion', 'texto']),
      ('ORD-2026-000061', 1, array['colores', 'tamano']),
      ('ORD-2026-000066', 1, array['tamano', 'posicion', 'texto']),
      ('ORD-2026-000068', 1, array['tamano', 'logo', 'texto'])
    ) x(folio, version, motivos)
  loop
    for v_id in select pg_temp.respaldar_propuesta(r.folio, r.version) loop
      update public.propuestas_diseno set respuesta_motivos = r.motivos
      where id = v_id and estado = 'rechazada';
      v_n := v_n + 1;
    end loop;
  end loop;
  raise notice 'Motivos: % versiones', v_n;

  ------------------------------------------------------------ #2 checklist
  -- Ya enviadas o aprobadas: «con checklist», palomeado antes de mandarlas.
  for r in
    select * from (values
      ('ORD-2026-000001', 6, array[]::text[]),
      ('ORD-2026-000061', 2, array['letra_minima']),
      ('ORD-2026-000063', 1, array['letra_minima']),
      ('ORD-2026-000067', 1, array['espejo']),
      ('ORD-2026-000069', 1, array['espejo']),
      ('ORD-2026-000070', 1, array[]::text[])
    ) x(folio, version, extra)
  loop
    for v_id in select pg_temp.respaldar_propuesta(r.folio, r.version) loop
      update public.propuestas_diseno
      set checklist = pg_temp.checklist(r.extra), checklist_por = v_rosa,
          checklist_at = coalesce(primer_envio_at - interval '20 minutes', now())
      where id = v_id and estado in ('enviada', 'aprobada') and checklist is null;
    end loop;
  end loop;

  -- Por enviar: una lista para mandar y otra bloqueada.
  for v_id in select pg_temp.respaldar_propuesta('ORD-2026-000066', 2) loop
    update public.propuestas_diseno
    set requiere_checklist = true, checklist = pg_temp.checklist(), checklist_por = v_rosa, checklist_at = now() - interval '1 hour'
    where id = v_id and estado = 'por_enviar';
  end loop;
  for v_id in select pg_temp.respaldar_propuesta('ORD-2026-000052', 4) loop
    update public.propuestas_diseno
    set requiere_checklist = true, checklist = null, checklist_por = null, checklist_at = null
    where id = v_id and estado = 'por_enviar';
  end loop;

  ------------------------------------------------------------ #3 sin asignar
  insert into private.demo_diseno_respaldo (tabla, id, datos)
  select 'produccion_taller', pt.id, jsonb_build_object('usuario_id', pt.usuario_id)
  from public.produccion_taller pt
  join public.talleres t on t.id = pt.taller_id and t.nombre = 'diseno'
  join public.orden_detalles d on d.id = pt.orden_detalle_id
  join public.ordenes o on o.id = d.orden_id
  where o.folio in ('ORD-2026-000010', 'ORD-2026-000023', 'ORD-2026-000064')
    and coalesce(pt.estado, 'pending') <> 'completed' and pt.usuario_id is not null;
  update public.produccion_taller pt set usuario_id = null
  from private.demo_diseno_respaldo b where b.tabla = 'produccion_taller' and b.id = pt.id;

  ------------------------------------------------------------ #1 nombres y números
  -- Cada lista: se crea ligada a la orden, se le quita el cliente mientras se cargan las
  -- personas (así no entran al padrón de tallas del cliente) y luego se le regresa.
  for r in
    select * from (values
      ('ORD-2026-000069', 'Playeras sublimadas con nombre (demo)', 'Gris / naranja', true, true,
       'sublimacion', 'Varsity Block', 7.5, 'Espalda: nombre arriba, número centrado abajo', 'Blanco con contorno negro',
       'Nombre en mayúsculas, máximo 12 letras', 'confirmado', 'Cliente: Ing. Laura Medina'),
      ('ORD-2026-000070', 'Playeras cuello redondo con nombre (demo)', 'Negro', true, false,
       'vinil', 'Arial Black', 4.0, 'Pecho izquierdo, debajo del logo', 'Blanco',
       'Solo apodo o primer nombre', 'pendiente', null),
      ('ORD-2026-000068', 'Playeras dry-fit con número (demo)', 'Verde / blanco', true, true,
       'dtf', 'Bebas Neue', 20.0, 'Número al frente (10 cm) y espalda (20 cm); nombre arriba del número', 'Negro',
       'El 10 al frente va en negro, como pidió el cliente', 'cambio', 'Cliente: Lic. Ana Torres')
    ) x(folio, titulo, color, pide_nombre, pide_numero, tecnica, fuente, alto, posicion, color_est, notas, estado, confirmo)
  loop
    v_lista := null;
    insert into public.listas_tallas (vendedor_id, cliente_nombre, titulo, instrucciones, productos, cierra, estado, orden_id, created_at)
    select o.vendedor_id, coalesce(c.razon_social, c.nombre_comercial, 'Cliente'), r.titulo,
           'Escribe tu nombre y número tal como quieres que salgan en la playera.',
           jsonb_build_array(jsonb_build_object(
             'clave', 'playera', 'nombre', coalesce(pr.nombre, 'Playera'), 'color', r.color,
             'tallas', jsonb_build_array('CH', 'M', 'G', 'XG', '2XG'), 'tipoPrenda', 'playera',
             'productoId', d.producto_id, 'estampaNombre', r.pide_nombre, 'estampaNumero', r.pide_numero)),
           (private.ahora_local())::date - 3, 'cerrada', o.id, now() - interval '4 days'
    from public.ordenes o
    left join public.clientes c on c.id = o.cliente_id
    join lateral (select * from public.orden_detalles dd where dd.orden_id = o.id order by dd.id limit 1) d on true
    left join public.productos pr on pr.id = d.producto_id
    where o.folio = r.folio
    returning id, cliente_id into v_lista, v_cliente;
    if v_lista is null then
      raise exception 'No existe la orden %', r.folio;
    end if;
    insert into private.demo_diseno_respaldo (tabla, id, datos) values ('listas_tallas', v_lista, null);
    update public.listas_tallas set cliente_id = null where id = v_lista;

    insert into public.listas_tallas_respuestas (lista_id, nombre, area, tallas, estampado, created_at)
    select v_lista, p.nombre, p.area, jsonb_build_object('playera', p.talla),
           jsonb_build_object('playera', jsonb_strip_nulls(jsonb_build_object(
             'nombre', case when r.pide_nombre then p.estampa end,
             'numero', case when r.pide_numero then p.numero end))),
           now() - interval '4 days' + (p.n || ' hours')::interval
    from (values
      (1, 'Ricardo Ramos Garza', 'Obra', 'G', 'RAMOS', '1'),
      (2, 'Luis Fernando Castro', 'Obra', 'M', 'CASTRO', '8'),
      (3, 'Jesús Alberto Treviño', 'Obra', 'XG', 'TREVIÑO', '5'),
      (4, 'Martín Ibarra Solís', 'Almacén', 'G', 'IBARRA', '11'),
      (5, 'José Ángel Muñoz', 'Almacén', 'M', 'MUÑOZ', '7'),
      (6, 'Daniela Saucedo Ríos', 'Oficina', 'CH', 'SAUCEDO', '23'),
      (7, 'Óscar de la Peña', 'Obra', '2XG', 'DE LA PEÑA', '4'),
      (8, 'Brenda Aguirre López', 'Oficina', 'CH', 'AGUIRRE', '14'),
      (9, 'Gerardo Valdés Cantú', 'Obra', 'G', 'VALDÉS', '9'),
      (10, 'Karen Sofía Villarreal', 'Oficina', 'M', 'VILLARREAL', '21'),
      (11, 'Héctor Iván Rangel', 'Almacén', 'XG', 'RANGEL', '3'),
      (12, 'Pablo Esquivel Mata', 'Obra', 'G', 'ESQUIVEL', '17')
    ) p(n, nombre, area, talla, estampa, numero)
    where p.n <= case r.estado when 'confirmado' then 12 when 'pendiente' then 8 else 10 end;

    insert into public.estampado_prendas (lista_id, clave, tecnica, fuente, alto_cm, posicion, color, notas, actualizado_por,
                                          confirmado_huella, confirmado_at, confirmado_por)
    values (v_lista, 'playera', r.tecnica, r.fuente, r.alto, r.posicion, r.color_est, r.notas, v_rosa,
            case when r.confirmo is not null then private.huella_estampado(v_lista, 'playera') end,
            case when r.confirmo is not null then now() - interval '2 days' end,
            r.confirmo);

    -- Después de confirmar, el vendedor cambió un número: queda «cambió, falta confirmar».
    if r.estado = 'cambio' then
      update public.listas_tallas_respuestas
      set estampado = jsonb_set(estampado, '{playera,numero}', '"18"'), updated_at = now() - interval '1 day'
      where lista_id = v_lista and nombre = 'Luis Fernando Castro';
    end if;

    update public.listas_tallas set cliente_id = v_cliente where id = v_lista;
    raise notice '% → estado %', r.folio, private.estampado_prenda_json(v_lista, 'playera') ->> 'estado';
  end loop;
end;
$demo$;

commit;
