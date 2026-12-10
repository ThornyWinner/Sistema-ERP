-- =====================================================================
-- datos_demo_diseno_2.sql — Datos de demostración de las mejoras de Diseño, segunda parte
-- (plan del 7 de diciembre de 2026: #4 colores del logo, #5 estimado de puntadas,
-- #6 conversación por producto y #8 galería de trabajos aprobados)
-- =====================================================================
-- Antes de cambiar algo guarda cómo estaba en private.demo_diseno2_respaldo;
-- sql/borrar_datos_demo_diseno_2.sql lo regresa tal cual y quita lo que se creó aquí.
--
--  #4 Colores automáticos: «Logo Agro Laguna» y «Corona Hotel Real» quedan SIN colores ni
--     hilos. Ábrelos en Biblioteca de logos → «Sacar colores de la vista previa» → Aplicar:
--     se llenan con el hilo más cercano del catálogo y el Pantone aproximado.
--  #5 Estimado de puntadas: 7 logos de bordado con puntadas reales reciben su cobertura y
--     el estimado que se hizo antes del ponchado (base inicial 310). La base ajustada sale
--     ≈ 319 y Estadísticas de Diseño muestra la comparación estimado vs. real (entre −11 % y
--     +6 %). «[Prueba] Logo gorra frente» (ORD-2026-000063) queda SIN ponchado: Bordado
--     planea su carga con ≈ 6,380 puntadas estimadas.
--  #6 Conversación por producto:
--     ORD-2026-000061 Playera polo piqué  vendedora, diseñadora y bordador (5 mensajes);
--                                          Karla tiene 2 sin leer y Rosa Linda 1
--     ORD-2026-000063 Gorra de gabardina   Karla menciona a Rosa Linda: «@ 2 sin leer»
--     ORD-2026-000067 Uniforme de futbol   Sublimación y Diseño (historial ya leído)
--     Con sus avisos en la campana para los mensajes sin leer.
--  #8 Galería: giro y permiso de los clientes (Cervecería del Desierto y Hospital San José
--     privados; Minera y El Fogón sin preguntar; los demás permitidos) y el diseño aprobado
--     de ORD-2026-000061 registrado como base de ORD-2026-000068 (mismo cliente).
--
-- Requiere: diseno_estimado_puntadas.sql, diseno_conversacion_partida.sql y
-- diseno_galeria.sql. Se ejecuta una sola vez (avisa si ya está cargado).
-- =====================================================================
begin;

do $pre$
begin
  if to_regclass('private.demo_diseno2_respaldo') is not null then
    raise exception 'Estos datos de demostración ya están cargados (borra primero con sql/borrar_datos_demo_diseno_2.sql)';
  end if;
  if to_regclass('public.mensajes_partida') is null then
    raise exception 'Falta aplicar sql/diseno_conversacion_partida.sql';
  end if;
  if to_regclass('public.disenos_base') is null then
    raise exception 'Falta aplicar sql/diseno_galeria.sql';
  end if;
end;
$pre$;

create table private.demo_diseno2_respaldo (
  tabla text not null,
  id uuid not null,
  datos jsonb,                       -- la fila como estaba (null = la creó la demostración)
  primary key (tabla, id)
);
revoke all on private.demo_diseno2_respaldo from public, anon, authenticated;

create function pg_temp.usuario(p_nombre text)
returns uuid language plpgsql as $$
declare v uuid;
begin
  select u.id into v from public.usuarios u where u.nombre = p_nombre and u.estado = 'activo';
  if v is null then
    raise exception 'No se encontró al usuario activo «%»', p_nombre;
  end if;
  return v;
end;
$$;

create function pg_temp.detalle(p_folio text, p_producto text)
returns uuid language plpgsql as $$
declare v uuid;
begin
  select d.id into v from public.orden_detalles d join public.ordenes o on o.id = d.orden_id
  where o.folio = p_folio and d.descripcion ilike p_producto || '%'
  order by d.created_at limit 1;
  if v is null then
    raise exception 'No se encontró «%» en %', p_producto, p_folio;
  end if;
  return v;
end;
$$;

-- Mensaje con fecha en el pasado.
create function pg_temp.msg(p_detalle uuid, p_autor uuid, p_texto text, p_menciones uuid[], p_hace interval)
returns timestamptz language plpgsql as $$
declare
  v_id uuid;
  v_at timestamptz := now() - p_hace;
begin
  insert into public.mensajes_partida (orden_id, orden_detalle_id, autor_id, autor_nombre, autor_rol, texto, menciones, created_at)
  select d.orden_id, p_detalle, u.id, u.nombre, r.nombre, p_texto, p_menciones, v_at
  from public.orden_detalles d, public.usuarios u join public.roles r on r.id = u.rol_id
  where d.id = p_detalle and u.id = p_autor
  returning id into v_id;
  insert into private.demo_diseno2_respaldo values ('mensajes_partida', v_id, null);
  return v_at;
end;
$$;

create function pg_temp.leido(p_usuario uuid, p_detalle uuid, p_at timestamptz)
returns void language sql as $$
  insert into public.mensajes_partida_lecturas (usuario_id, orden_detalle_id, leido_at)
  values (p_usuario, p_detalle, p_at)
  on conflict (usuario_id, orden_detalle_id) do update set leido_at = excluded.leido_at;
$$;

-- Aviso en la campana (como lo deja enviar_mensaje_partida), sin leer.
create function pg_temp.aviso(p_dest uuid, p_rem uuid, p_titulo text, p_mensaje text, p_detalle uuid, p_hace interval)
returns void language plpgsql as $$
declare v_id uuid;
begin
  insert into public.notificaciones (envio_id, destinatario_id, destinatario_nombre, remitente_id, remitente_nombre,
                                     titulo, mensaje, enlace, created_at)
  select gen_random_uuid(), du.id, du.nombre, ru.id, ru.nombre, p_titulo, p_mensaje,
         case when dr.nombre = 'disenador' then '/talleres/diseno/orden/' || d.orden_id || '?conversacion=' || d.id
              else '/ordenes/' || d.orden_id || '?conversacion=' || d.id end,
         now() - p_hace
  from public.usuarios du join public.roles dr on dr.id = du.rol_id, public.usuarios ru, public.orden_detalles d
  where du.id = p_dest and ru.id = p_rem and d.id = p_detalle
  returning id into v_id;
  insert into private.demo_diseno2_respaldo values ('notificaciones', v_id, null);
end;
$$;

do $demo$
declare
  v_karla uuid := pg_temp.usuario('Karla Guadalupe Flores Silva');
  v_rosa uuid := pg_temp.usuario('Rosa Linda González Reyna');
  v_jesus uuid := pg_temp.usuario('Jesús Pérez Pérez');
  v_felipe uuid := pg_temp.usuario('Felipe Abraham Briones Marino');
  v_d61 uuid := pg_temp.detalle('ORD-2026-000061', 'Playera polo');
  v_d63 uuid := pg_temp.detalle('ORD-2026-000063', 'Gorra');
  v_d67 uuid := pg_temp.detalle('ORD-2026-000067', 'Uniforme de futbol');
  v_d68 uuid := pg_temp.detalle('ORD-2026-000068', 'Playera deportiva');
  v_t timestamptz;
  v_base uuid;
  v_id uuid;
  v_densidad numeric;
begin
  ------------------------------------------------------------ respaldo de los logos
  insert into private.demo_diseno2_respaldo (tabla, id, datos)
  select 'logos_cliente', l.id, to_jsonb(l) from public.logos_cliente l
  where l.nombre in ('Logo Agro Laguna', 'Corona Hotel Real', 'Logo Magna Texto', 'Logo El Fogón', 'Logo Hospital San José',
                     'Escudo Peñoles', 'Logo Constructora del Norte', '[Prueba] Logo gorra frente');

  ------------------------------------------------------------ #4 colores automáticos
  update public.logos_cliente set colores = '{}', hilos = '{}'
  where nombre in ('Logo Agro Laguna', 'Corona Hotel Real') and archivo_vista is not null;

  ------------------------------------------------------------ #5 estimado de puntadas
  -- El estimado que se hizo antes de ponchar (base inicial 310) y la cobertura medida.
  update public.logos_cliente l
  set cobertura = v.cob,
      puntadas_estimadas = round(l.ancho_cm * l.alto_cm * v.cob * 310),
      estimado_base = 310,
      estimado_at = now() - v.hace
  from (values ('Logo Magna Texto', 0.55, interval '60 days'),
               ('Logo El Fogón', 0.48, interval '55 days'),
               ('Logo Hospital San José', 0.62, interval '50 days'),
               ('Escudo Peñoles', 0.42, interval '45 days'),
               ('Logo Agro Laguna', 0.60, interval '40 days'),
               ('Logo Constructora del Norte', 0.55, interval '35 days'),
               ('Corona Hotel Real', 0.66, interval '30 days')) v(nombre, cob, hace)
  where l.nombre = v.nombre and l.tecnica = 'bordado' and l.puntadas > 0;

  -- La gorra aún no tiene ponchado: solo el estimado con la base ajustada (la misma
  -- mediana que calcula calibracion_puntadas, sin contar la gorra).
  select round(percentile_cont(0.5) within group (order by m.dens)::numeric, 1) into v_densidad
  from (select l.puntadas::numeric / (l.ancho_cm * l.alto_cm * l.cobertura) as dens
        from public.logos_cliente l
        where l.tecnica = 'bordado' and l.puntadas >= 500 and l.cobertura is not null
          and l.ancho_cm > 0 and l.alto_cm > 0 and l.nombre <> '[Prueba] Logo gorra frente'
        order by l.updated_at desc limit 40) m
  where m.dens between 50 and 2000;
  update public.logos_cliente l
  set puntadas = null,
      cobertura = 0.40,
      estimado_base = coalesce(v_densidad, 310),
      puntadas_estimadas = round(l.ancho_cm * l.alto_cm * 0.40 * coalesce(v_densidad, 310)),
      estimado_at = now() - interval '2 hours'
  where l.nombre = '[Prueba] Logo gorra frente';

  ------------------------------------------------------------ #6 conversación
  -- ORD-2026-000061 · Playera polo piqué (Agroindustrias La Laguna)
  perform pg_temp.msg(v_d61, v_karla,
    '@Rosa Linda González Reyna el cliente pide el logo del pecho 1 cm más arriba que en el pedido pasado; dice que con el piqué se veía muy abajo.',
    array[v_rosa], interval '2 days 3 hours');
  v_t := pg_temp.msg(v_d61, v_rosa, '¿Mantengo los hilos Madeira 1800 y 1147, o cambiaron el rojo?', '{}', interval '2 days 2 hours');
  v_t := pg_temp.msg(v_d61, v_karla, 'Los mismos. Y que «Agroindustrias» quede en una sola línea.', '{}', interval '2 days 1 hour');
  perform pg_temp.leido(v_karla, v_d61, v_t);
  v_t := pg_temp.msg(v_d61, v_rosa,
    'Listo, subo la versión 3 en la tarde. @Jesús Pérez Pérez ¿el bastidor de 12 cm alcanza para 9.5 cm de ancho en polo piqué?',
    array[v_jesus], interval '1 day 20 hours');
  perform pg_temp.leido(v_rosa, v_d61, v_t);
  v_t := pg_temp.msg(v_d61, v_jesus,
    'Sí alcanza. En piqué conviene subir un poco la densidad del relleno para que no se hunda; lo ajusto al ponchar.',
    '{}', interval '1 day 18 hours');
  perform pg_temp.leido(v_jesus, v_d61, v_t);
  perform pg_temp.aviso(v_karla, v_jesus, 'Mensaje nuevo · ORD-2026-000061 · Playera polo piqué',
    'Sí alcanza. En piqué conviene subir un poco la densidad del relleno para que no se hunda; lo ajusto al ponchar.', v_d61, interval '1 day 18 hours');
  perform pg_temp.aviso(v_rosa, v_jesus, 'Mensaje nuevo · ORD-2026-000061 · Playera polo piqué',
    'Sí alcanza. En piqué conviene subir un poco la densidad del relleno para que no se hunda; lo ajusto al ponchar.', v_d61, interval '1 day 18 hours');

  -- ORD-2026-000063 · Gorra de gabardina (Constructora del Norte): Rosa aún no lo lee.
  perform pg_temp.msg(v_d63, v_karla,
    '@Rosa Linda González Reyna el cliente quiere saber si el logo del frente puede ir en 3D (con relieve).',
    array[v_rosa], interval '5 hours');
  v_t := pg_temp.msg(v_d63, v_karla,
    'También pregunta cuánto subiría el precio. Con el estimado de puntadas le di un aproximado, pero confírmame cuando tengas el ponchado.',
    '{}', interval '4 hours 30 minutes');
  perform pg_temp.leido(v_karla, v_d63, v_t);
  perform pg_temp.aviso(v_rosa, v_karla, 'Karla Guadalupe Flores Silva te mencionó · ORD-2026-000063 · Gorra de gabardina',
    '@Rosa Linda González Reyna el cliente quiere saber si el logo del frente puede ir en 3D (con relieve).', v_d63, interval '5 hours');

  -- ORD-2026-000067 · Uniforme de futbol sublimado: historial ya leído.
  perform pg_temp.msg(v_d67, v_felipe,
    '@Rosa Linda González Reyna el archivo de los números viene en RGB; para el papel de sublimación lo necesito en CMYK.',
    array[v_rosa], interval '3 days 6 hours');
  v_t := pg_temp.msg(v_d67, v_rosa, 'Corregido. Ya está en Archivos finales como versión CMYK.', '{}', interval '3 days 4 hours');
  perform pg_temp.leido(v_rosa, v_d67, v_t);
  perform pg_temp.leido(v_felipe, v_d67, v_t);
  perform pg_temp.leido(v_karla, v_d67, v_t);

  ------------------------------------------------------------ #8 galería
  insert into private.demo_diseno2_respaldo (tabla, id, datos)
  select 'clientes', c.id, jsonb_build_object('giro', c.giro, 'permiso_galeria', c.permiso_galeria)
  from public.clientes c;

  update public.clientes c set giro = v.giro, permiso_galeria = v.permiso
  from (values ('Agroindustrias La Laguna', 'Agroindustria', 'permitido'),
               ('Cervecería del Desierto', 'Alimentos y bebidas', 'privado'),
               ('Constructora del Norte S.A. de C.V.', 'Construcción', 'permitido'),
               ('Escuela Técnica Industrial No. 12', 'Educación', 'permitido'),
               ('Hospital San José de Coahuila', 'Salud', 'privado'),
               ('Hotel Real de Saltillo', 'Hotelería', 'permitido'),
               ('Magna International', 'Automotriz', 'permitido'),
               ('Minera Peñoles Unidad Saltillo', 'Minería', null),
               ('Restaurante El Fogón Norteño', 'Restaurantes', null),
               ('Taller Mecánico Hernández', 'Talleres automotrices', 'permitido'),
               ('Transportes Rápidos del Bajío', 'Transporte', 'permitido')) v(razon, giro, permiso)
  where c.razon_social = v.razon;

  -- El diseño aprobado de ORD-2026-000061 sirvió de base para ORD-2026-000068 (mismo cliente).
  select p.id into v_base from public.propuestas_diseno p
  where p.orden_detalle_id = v_d61 and p.estado = 'aprobada' order by p.version desc limit 1;
  if v_base is not null then
    insert into public.disenos_base (orden_detalle_id, propuesta_base_id, usado_por, usado_at)
    values (v_d68, v_base, v_rosa, now() - interval '1 day')
    on conflict (orden_detalle_id, propuesta_base_id) do nothing
    returning id into v_id;
    if v_id is not null then
      insert into private.demo_diseno2_respaldo values ('disenos_base', v_id, null);
    end if;
  end if;
end;
$demo$;

commit;
