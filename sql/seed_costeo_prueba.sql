-- =============================================================================
-- seed_costeo_prueba.sql — Datos de prueba para Costos y márgenes, Carga de talleres
-- y Prenómina (sql/costeo_ordenes.sql, sql/carga_talleres.sql, pages/Prenomina.tsx).
--
-- Todo lo que agrega lleva la marca "[prueba costeo]" (en motivo, notas o descripción)
-- para poder identificarlo; al final del archivo está cómo borrarlo. Es idempotente:
-- si ya existe algo con la marca, no vuelve a cargar. Busca por folio y nombre, no por UUID.
--
-- 1. Costo de compra de los productos que se revenden (y una variante más cara).
-- 2. Costo congelado en las partidas de reventa (menos ORD-2026-000024, que se deja
--    "estimado" para probar ese caso) y la prenda lisa de las polos bordadas (manual).
-- 3. Consumos de material cargados a órdenes de fabricación, con una devolución.
-- 4. Reportes de tableta (captura del admin) de pasos YA TERMINADOS: dan mano de obra a
--    órdenes entregadas y capacidad a Corte y Bordado, sin cambiar el avance de nadie.
-- 5. Capacidad fijada a mano en Sublimación (25 piezas/día) para probar esa fuente.
-- 6. Checadas de la semana del 23 al 27 de noviembre de 2026, con un retardo, horas
--    extra, una falta injustificada y un permiso sin goce (para la prenómina).
--
-- No llena empleados.asistencia_desde: con ese dato el cron nocturno empezaría a
-- registrar faltas reales a quien no cheque.
-- =============================================================================

begin;

do $seed$
declare
  v_admin uuid;
  v_ya boolean;
  r record;
  v_mat record;
  v_mov uuid;
  v_rep uuid;
  v_pt record;
  v_emp record;
  v_dia date;
  v_turno record;
  v_ent timestamptz;
  v_sal timestamptz;
  v_checada uuid;
begin
  select exists (select 1 from public.movimientos_material where motivo like '%[prueba costeo]%')
      or exists (select 1 from public.reportes_produccion where notas like '%[prueba costeo]%')
      or exists (select 1 from public.checadas where notas like '%[prueba costeo]%')
    into v_ya;
  if v_ya then
    raise notice 'Los datos de prueba de costeo ya estaban cargados; no se hizo nada.';
    return;
  end if;

  select u.id into v_admin
  from public.usuarios u join public.roles ro on ro.id = u.rol_id
  where ro.nombre = 'admin_primario' and u.estado = 'activo'
  order by u.created_at limit 1;

  -- -------------------------------------------------------------------------
  -- 1. Costos de compra (sin IVA)
  -- -------------------------------------------------------------------------
  insert into public.costos_compra (producto_id, variante_id, costo, updated_by)
  select p.id, null, v.costo, v_admin
  from (values
    ('Camisa Ejecutiva', 210),
    ('Chaleco Reflectivo', 140),
    ('Playera Tipo Polo · Gildan', 95),
    ('Camisa Industrial Manga Larga', 230),
    ('Pantalón Cargo Reforzado', 270)
  ) as v(nombre, costo)
  join public.productos p on p.nombre = v.nombre
  on conflict (producto_id, variante_id) do nothing;

  -- La variante de camisa industrial vendida en ORD-2026-000008 cuesta más (talla extra).
  insert into public.costos_compra (producto_id, variante_id, costo, updated_by)
  select d.producto_id, d.variante_id, 245, v_admin
  from public.orden_detalles d
  join public.ordenes o on o.id = d.orden_id
  join public.productos p on p.id = d.producto_id
  where o.folio = 'ORD-2026-000008' and p.nombre = 'Camisa Industrial Manga Larga' and d.variante_id is not null
  on conflict (producto_id, variante_id) do nothing;

  -- -------------------------------------------------------------------------
  -- 2. Costo congelado en las partidas de reventa
  -- -------------------------------------------------------------------------
  insert into public.costos_partida (orden_detalle_id, costo_unitario, origen)
  select d.id, private.costo_compra_vigente(d.producto_id, d.variante_id), 'automatico'
  from public.orden_detalles d
  join public.ordenes o on o.id = d.orden_id
  where d.tipo_produccion in ('comercializacion', 'directa')
    and o.folio <> 'ORD-2026-000024'
    and private.costo_compra_vigente(d.producto_id, d.variante_id) is not null
  on conflict (orden_detalle_id) do nothing;

  -- Polos bordadas (fabricación sobre prenda comprada): el costo de la prenda lisa a mano.
  insert into public.costos_partida (orden_detalle_id, costo_unitario, origen, updated_by)
  select d.id, 95, 'manual', v_admin
  from public.orden_detalles d join public.ordenes o on o.id = d.orden_id
  where o.folio = 'ORD-2026-000020'
  on conflict (orden_detalle_id) do nothing;

  -- -------------------------------------------------------------------------
  -- 3. Consumos de material (en orden cronológico para que el kárdex cuadre)
  -- -------------------------------------------------------------------------
  for r in
    select * from (values
      ('ORD-2026-000003', 'Tela Gabardina Azul Marino', 50::numeric, timestamptz '2026-09-24 09:30-06', 'Corte de 40 camisas'),
      -- Después del ajuste de inventario del 2 de octubre que ya estaba en el kárdex.
      ('ORD-2026-000003', 'Botones Metálicos Grande', 140, timestamptz '2026-10-05 10:00-06', 'Costura'),
      ('ORD-2026-000003', 'Hilo Poliéster Negro', 4, timestamptz '2026-09-28 10:05-06', 'Costura'),
      ('ORD-2026-000009', 'Tela Gabardina Azul Marino', 30, timestamptz '2026-10-12 09:15-06', 'Corte de 20 camisas'),
      ('ORD-2026-000009', 'Hilo Poliéster Negro', 2, timestamptz '2026-10-13 09:00-06', 'Costura'),
      ('ORD-2026-000020', 'Hilo Poliéster Blanco', 6, timestamptz '2026-10-27 08:40-06', 'Bordado de 45 polos'),
      ('ORD-2026-000007', 'Tela Gabardina Azul Marino', 65, timestamptz '2026-11-06 09:00-06', 'Corte de 50 pantalones'),
      ('ORD-2026-000007', 'Cierre Metálico 20cm', 50, timestamptz '2026-11-06 09:10-06', 'Bragueta'),
      ('ORD-2026-000021', 'Tela Oxford Verde', 38, timestamptz '2026-11-17 08:45-06', 'Corte de 25 camisas'),
      ('ORD-2026-000021', 'Hilo Poliéster Blanco', 3, timestamptz '2026-11-20 09:00-06', 'Costura'),
      ('ORD-2026-000004', 'Tela Drill Gris', 15, timestamptz '2026-11-24 09:30-06', 'Corte de overoles (primer lote)')
    ) as x(folio, material, cantidad, fecha, nota)
    order by fecha
  loop
    select m.id, coalesce(m.stock_actual, 0) as stock, coalesce(m.precio_unitario, 0) as precio
      into v_mat from public.materiales m where m.nombre = r.material for update;
    if not found then raise exception 'No existe el material %', r.material; end if;
    if v_mat.stock < r.cantidad then raise exception 'No alcanza % (hay %)', r.material, v_mat.stock; end if;
    update public.materiales set stock_actual = v_mat.stock - r.cantidad where id = v_mat.id;
    v_mov := null;
    insert into public.movimientos_material
      (material_id, usuario_id, tipo_movimiento, cantidad, stock_anterior, stock_nuevo, motivo, orden_id, costo_unitario, created_at)
    select v_mat.id, v_admin, 'salida', r.cantidad, v_mat.stock, v_mat.stock - r.cantidad,
           'Consumo ' || o.folio || ' · ' || r.nota || ' [prueba costeo]', o.id, v_mat.precio, r.fecha
    from public.ordenes o where o.folio = r.folio
    returning id into v_mov;
    if v_mov is null then raise exception 'No existe la orden %', r.folio; end if;
  end loop;

  -- Sobraron 3 m de Oxford del corte de ORD-2026-000021: regresan al almacén.
  select m.id as salida, m.material_id, m.orden_id, m.costo_unitario, coalesce(mt.stock_actual, 0) as stock
    into v_mat
  from public.movimientos_material m
  join public.materiales mt on mt.id = m.material_id
  join public.ordenes o on o.id = m.orden_id
  where o.folio = 'ORD-2026-000021' and mt.nombre = 'Tela Oxford Verde' and m.tipo_movimiento = 'salida';
  update public.materiales set stock_actual = v_mat.stock + 3 where id = v_mat.material_id;
  insert into public.movimientos_material
    (material_id, usuario_id, tipo_movimiento, cantidad, stock_anterior, stock_nuevo, motivo, orden_id, costo_unitario, salida_id, created_at)
  values (v_mat.material_id, v_admin, 'entrada', 3, v_mat.stock, v_mat.stock + 3,
          'Devolución de ORD-2026-000021 [prueba costeo]', v_mat.orden_id, v_mat.costo_unitario, v_mat.salida,
          timestamptz '2026-11-18 12:00-06');

  -- -------------------------------------------------------------------------
  -- 4. Reportes de producción de pasos ya terminados (cantidad null = toda la partida)
  -- -------------------------------------------------------------------------
  for r in
    select * from (values
      ('ORD-2026-000013', 'corte',   'Ramón Hernández García',               date '2026-03-05', null::integer),
      ('ORD-2026-000013', 'costura', 'María del Refugio Gutiérrez Martínez', date '2026-03-07', null),
      ('ORD-2026-000012', 'corte',   'Ramón Hernández García',               date '2026-04-27', null),
      ('ORD-2026-000012', 'costura', 'María Guadalupe Patlán Cazares',       date '2026-04-28', null),
      ('ORD-2026-000012', 'bordado', 'Jesús Pérez Pérez',                    date '2026-04-30', null),
      ('ORD-2026-000003', 'corte',   'Ramón Hernández García',               date '2026-09-24', 15),
      ('ORD-2026-000003', 'corte',   'Ramón Hernández García',               date '2026-09-25', 15),
      ('ORD-2026-000003', 'corte',   'Ramón Hernández García',               date '2026-09-26', 10),
      ('ORD-2026-000009', 'corte',   'Ramón Hernández García',               date '2026-10-12', 10),
      ('ORD-2026-000009', 'corte',   'Ramón Hernández García',               date '2026-10-13', 10),
      ('ORD-2026-000009', 'costura', 'María del Refugio Gutiérrez Martínez', date '2026-10-13', 7),
      ('ORD-2026-000009', 'costura', 'María del Refugio Gutiérrez Martínez', date '2026-10-14', 7),
      ('ORD-2026-000009', 'costura', 'María del Refugio Gutiérrez Martínez', date '2026-10-15', 6),
      ('ORD-2026-000020', 'bordado', 'Jesús Pérez Pérez',                    date '2026-10-27', 9),
      ('ORD-2026-000020', 'bordado', 'Jesús Pérez Pérez',                    date '2026-10-28', 9),
      ('ORD-2026-000020', 'bordado', 'Jesús Pérez Pérez',                    date '2026-10-29', 9),
      ('ORD-2026-000020', 'bordado', 'Liliana Lizeth Narro Moreno',          date '2026-10-30', 9),
      ('ORD-2026-000020', 'bordado', 'Liliana Lizeth Narro Moreno',          date '2026-10-31', 9),
      ('ORD-2026-000021', 'corte',   'Ramón Hernández García',               date '2026-11-17', 10),
      ('ORD-2026-000021', 'corte',   'Ramón Hernández García',               date '2026-11-18', 10),
      ('ORD-2026-000021', 'corte',   'Ramón Hernández García',               date '2026-11-19', 5)
    ) as x(folio, taller, empleado, fecha, cantidad)
  loop
    select e.id into v_emp from public.empleados e where e.nombre = r.empleado;
    -- Un reporte por persona, taller y día.
    select rp.id into v_rep from public.reportes_produccion rp
    join public.talleres t on t.id = rp.taller_id
    where rp.empleado_id = v_emp.id and t.nombre = r.taller and rp.fecha = r.fecha;
    if v_rep is null then
      insert into public.reportes_produccion (clave, empleado_id, taller_id, fecha, origen, registrado_por, notas)
      select gen_random_uuid(), v_emp.id, t.id, r.fecha, 'captura', v_admin, 'Captura histórica [prueba costeo]'
      from public.talleres t where t.nombre = r.taller
      returning id into v_rep;
    end if;

    for v_pt in
      select pt.id, pt.estado, d.cantidad - d.cantidad_devuelta as cantidad, o.id as orden_id,
             coalesce(c.razon_social, '') as cliente, coalesce(d.descripcion, p.nombre, 'Producto') as descripcion
      from public.produccion_taller pt
      join public.talleres t on t.id = pt.taller_id
      join public.orden_detalles d on d.id = pt.orden_detalle_id
      join public.ordenes o on o.id = d.orden_id
      left join public.clientes c on c.id = o.cliente_id
      left join public.productos p on p.id = d.producto_id
      where o.folio = r.folio and t.nombre = r.taller
    loop
      if v_pt.estado is distinct from 'completed' then
        raise exception 'El paso % de % no está terminado: el seed solo reporta pasos terminados', r.taller, r.folio;
      end if;
      insert into public.reporte_produccion_partidas
        (reporte_id, tipo, produccion_taller_id, orden_id, cantidad, cliente, descripcion)
      values (v_rep, 'piezas', v_pt.id, v_pt.orden_id, coalesce(r.cantidad, v_pt.cantidad), v_pt.cliente, v_pt.descripcion);
    end loop;
    v_rep := null;
  end loop;

  -- -------------------------------------------------------------------------
  -- 5. Capacidad fijada a mano en Sublimación
  -- -------------------------------------------------------------------------
  update public.talleres set capacidad_diaria = 25 where nombre = 'sublimacion' and capacidad_diaria is null;

  -- -------------------------------------------------------------------------
  -- 6. Checadas de la semana del 23 al 27 de noviembre (lunes a viernes)
  -- -------------------------------------------------------------------------
  for v_emp in
    select e.id, e.nombre, e.horario_id, h.sede_id
    from public.empleados e join public.horarios h on h.id = e.horario_id
    where e.activo and e.fecha_baja is null
  loop
    for v_dia in select generate_series(date '2026-11-23', date '2026-11-27', interval '1 day')::date loop
      -- Falta injustificada y permiso sin goce: ese día no checan.
      continue when v_emp.nombre = 'Juana María Segovia Cerecero' and v_dia = date '2026-11-27';
      continue when v_emp.nombre = 'Rosa María Segovia Cerecero' and v_dia in (date '2026-11-26', date '2026-11-27');

      select hd.hora_entrada, hd.hora_salida into v_turno
      from public.horario_dias hd
      where hd.horario_id = v_emp.horario_id and hd.dia_semana = extract(isodow from v_dia);
      continue when not found;

      -- Llegan entre 2 y 9 minutos antes y salen entre 1 y 8 minutos después (variación fija por persona y día).
      v_ent := (v_dia + v_turno.hora_entrada) at time zone 'America/Monterrey'
               - make_interval(mins => 2 + (abs(hashtext(v_emp.nombre || v_dia)) % 8));
      v_sal := (v_dia + v_turno.hora_salida) at time zone 'America/Monterrey'
               + make_interval(mins => 1 + (abs(hashtext(v_dia || v_emp.nombre)) % 8));

      -- Retardo de 22 min de María del Refugio el lunes.
      if v_emp.nombre = 'María del Refugio Gutiérrez Martínez' and v_dia = date '2026-11-23' then
        v_ent := (v_dia + v_turno.hora_entrada) at time zone 'America/Monterrey' + interval '22 minutes';
      end if;
      -- Ramón se queda a terminar cortes el martes y el miércoles (2 h 30 min extra).
      if v_emp.nombre = 'Ramón Hernández García' and v_dia in (date '2026-11-24', date '2026-11-25') then
        v_sal := (v_dia + v_turno.hora_salida) at time zone 'America/Monterrey' + interval '2 hours 30 minutes';
      end if;

      insert into public.checadas (empleado_id, sede_id, tipo, fecha, fecha_hora, origen, notas)
      values (v_emp.id, v_emp.sede_id, 'entrada', v_dia, v_ent, 'qr', '[prueba costeo]')
      returning id into v_checada;
      insert into public.checadas (empleado_id, sede_id, tipo, fecha, fecha_hora, origen, notas)
      values (v_emp.id, v_emp.sede_id, 'salida', v_dia, v_sal, 'qr', '[prueba costeo]');

      if v_emp.nombre = 'María del Refugio Gutiérrez Martínez' and v_dia = date '2026-11-23' then
        insert into public.incidencias (empleado_id, tipo, fecha_inicio, fecha_fin, minutos_retardo, motivo, origen, checada_id)
        values (v_emp.id, 'retardo', v_dia, v_dia, 22, 'Entrada 08:22 [prueba costeo]', 'checador', v_checada);
      end if;
    end loop;
  end loop;

  insert into public.incidencias (empleado_id, tipo, fecha_inicio, fecha_fin, motivo, registrado_por, origen)
  select e.id, 'falta_injustificada', date '2026-11-27', date '2026-11-27', 'No se presentó ni avisó [prueba costeo]', v_admin, 'manual'
  from public.empleados e where e.nombre = 'Juana María Segovia Cerecero';
  insert into public.incidencias (empleado_id, tipo, fecha_inicio, fecha_fin, motivo, registrado_por, origen)
  select e.id, 'permiso_sin_goce', date '2026-11-26', date '2026-11-27', 'Trámite familiar fuera de la ciudad [prueba costeo]', v_admin, 'manual'
  from public.empleados e where e.nombre = 'Rosa María Segovia Cerecero';

  raise notice 'Datos de prueba de costeo cargados.';
end;
$seed$;

commit;

-- -----------------------------------------------------------------------------
-- Para quitarlos (en este orden):
--   delete from public.incidencias where motivo like '%[prueba costeo]%';
--   delete from public.checadas where notas like '[prueba costeo]%';  -- incluye el relleno del 20 y 21 de noviembre
--   delete from public.reporte_produccion_partidas where reporte_id in
--     (select id from public.reportes_produccion where notas like '%[prueba costeo]%');
--   delete from public.reportes_produccion where notas like '%[prueba costeo]%';
--   -- Devolver el material al inventario y borrar los movimientos:
--   update public.materiales m set stock_actual = m.stock_actual + x.neto
--     from (select material_id, sum(case tipo_movimiento when 'salida' then cantidad else -cantidad end) as neto
--           from public.movimientos_material where motivo like '%[prueba costeo]%' group by 1) x
--    where m.id = x.material_id;
--   delete from public.movimientos_material where motivo like '%[prueba costeo]%' and salida_id is not null;
--   delete from public.movimientos_material where motivo like '%[prueba costeo]%';
--   -- Si no se capturaron otros costos a mano:
--   delete from public.costos_partida;  delete from public.costos_compra;
--   update public.talleres set capacidad_diaria = null where nombre = 'sublimacion';
-- (Los pasos de taller conservan piezas_hechas; siguen terminados.)
-- -----------------------------------------------------------------------------
