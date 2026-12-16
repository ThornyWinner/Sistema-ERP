-- =============================================================================
-- datos_demo_al_dia.sql — Pone al día los datos de prueba respecto a HOY y completa
-- lo que le falta a cada vendedor, para que todas sus pantallas tengan contenido.
--
-- Se puede correr las veces que se quiera (cada vez recalcula las fechas contra el
-- día de hoy, y lo nuevo de la parte B solo se agrega si no existe).
-- No borra nada. Para quitar lo agregado en la parte B: sql/borrar_datos_demo_al_dia.sql
--
-- Correr en Supabase → SQL Editor ("Run without RLS").
--
-- PARTE A — poner al día (solo mueve fechas):
--   · Órdenes sin fecha de creación → la de su alta; ORD-2026-000002 tenía año 2025.
--   · Órdenes abiertas con entrega ya pasada → próximos días (se deja UNA vencida
--     por vendedor para que se vea la alerta).
--   · Pagos con fecha anterior a la orden → fecha de la orden.
--   · Cotizaciones abiertas vencidas → vigentes (una "por vencer" por vendedor; las de
--     hace más de 40 días quedan vencidas). Aceptadas → vigentes 5 días más.
--   · Prospectos abiertos → seguimiento hoy, uno atrasado y los demás en los próximos días.
--   · Seguimientos de clientes atrasados → hoy y próximos días.
--   · Muestras prestadas → una por regresar atrasada por vendedor; las demás próximas.
--   · Listas de tallas abiertas → cierran en los próximos días.
--   · Autorizaciones aprobadas sin usar → vencen en 5 días.
--   · Catálogos activos ya vencidos → 30 días más. Meta del mes para cada vendedor.
--
-- PARTE B — completar por vendedor:
--   · Karla: un cambio de talla (devolución) en ORD-2026-000012 y un abono este mes
--     a ORD-2026-000003.
--   · Fernanda: un catálogo compartido activo y una solicitud recibida por él.
-- =============================================================================
begin;

do $demo$
declare
  v_hoy date := (private.ahora_local())::date;
  v_karla uuid;
  v_fer uuid;
  v_miguel uuid;
  v_orden uuid;
  v_estado uuid;
  v_det public.orden_detalles%rowtype;
  v_nuevo_det uuid;
  v_dev uuid;
  v_folio text;
  v_num integer;
  v_anticipo numeric;
  v_cat uuid;
  v_prod1 uuid;
  v_prod2 uuid;
  n integer;
begin
  -- Seguro: este script es para la base de pruebas, no para una con operación real.
  if (select count(*) from public.ordenes) > 300 then
    raise exception 'Hay demasiadas órdenes para ser la base de pruebas; no se cambió nada.';
  end if;

  select id into v_karla from public.usuarios where nombre ilike 'Karla Guadalupe%' limit 1;
  select id into v_fer from public.usuarios where nombre ilike 'Fernanda Yosselin%' limit 1;
  select id into v_miguel from public.usuarios where nombre ilike 'Miguel Ángel Salas Torres%' limit 1;
  if v_karla is null or v_fer is null or v_miguel is null then
    raise exception 'No se encontraron los vendedores de prueba (Karla, Fernanda, Miguel Ángel).';
  end if;

  -- ===========================================================================
  -- PARTE A — poner al día
  -- ===========================================================================

  -- A1. Órdenes sin fecha de creación: la del día en que se dieron de alta.
  update public.ordenes
     set fecha_creacion = (created_at at time zone 'America/Monterrey')::date
   where fecha_creacion is null;

  -- ORD-2026-000002 quedó con fechas de 2025.
  update public.ordenes
     set fecha_creacion = (fecha_creacion + interval '1 year')::date,
         fecha_entrega = (fecha_entrega + interval '1 year')::date
   where folio = 'ORD-2026-000002' and fecha_creacion < date '2026-01-01';

  -- A2. Órdenes abiertas con la entrega ya pasada: la más antigua de cada vendedor se
  -- queda vencida por un día (para ver la alerta); las demás, en los próximos días.
  with x as (
    select o.id, o.fecha_creacion,
           (row_number() over (partition by o.vendedor_id order by o.fecha_creacion, o.folio))::int rn
      from public.ordenes o
      join public.estados_orden e on e.id = o.estado_id
     where e.nombre not in ('Entregada', 'Cancelada')
       and o.fecha_entrega < v_hoy
  )
  update public.ordenes o
     set fecha_entrega = greatest(case when x.rn = 1 then v_hoy - 1 else v_hoy + 1 + 2 * x.rn end,
                                  coalesce(x.fecha_creacion, v_hoy))
    from x
   where o.id = x.id;
  get diagnostics n = row_count;
  raise notice 'Órdenes con entrega reprogramada: %', n;

  -- A3. Pagos fechados antes de que existiera la orden, o en el futuro.
  update public.pagos p
     set fecha = o.fecha_creacion
    from public.ordenes o
   where o.id = p.orden_id and o.fecha_creacion is not null and p.fecha < o.fecha_creacion;
  update public.pagos set fecha = v_hoy where fecha > v_hoy;

  -- A4. Cotizaciones.
  -- Aceptadas (falta convertirlas en orden): vigentes unos días más.
  update public.cotizaciones
     set vigencia = greatest(vigencia, v_hoy + 5)
   where estado = 'aceptada';

  -- Abiertas que ya vencieron o vencen mañana: las de hace más de 40 días se quedan
  -- vencidas; de las demás, la primera de cada vendedor queda "por vencer" (2 días).
  with x as (
    select id, fecha,
           (row_number() over (partition by vendedor_id order by fecha, id))::int rn
      from public.cotizaciones
     where estado in ('borrador', 'enviada') and vigencia < v_hoy + 2
  )
  update public.cotizaciones c
     set vigencia = greatest(x.fecha,
                             case when x.fecha < v_hoy - 40 then v_hoy - 5
                                  when x.rn = 1 then v_hoy + 2
                                  else v_hoy + 4 + 3 * x.rn end)
    from x
   where c.id = x.id;
  get diagnostics n = row_count;
  raise notice 'Cotizaciones con vigencia ajustada: %', n;

  -- A5. Prospectos abiertos: uno para hoy, uno atrasado y los demás repartidos.
  with x as (
    select id,
           (row_number() over (partition by vendedor_id order by proximo_contacto nulls last, created_at))::int rn
      from public.prospectos
     where etapa in ('nuevo', 'contactado', 'cotizado', 'negociacion')
  )
  update public.prospectos p
     set proximo_contacto = case x.rn when 1 then v_hoy when 2 then v_hoy - 2 else v_hoy + 1 + 2 * x.rn end
    from x
   where p.id = x.id;

  -- A6. Seguimientos de clientes: el último contacto de cada cliente con próximo
  -- contacto ya pasado (y que no terminó en pedido ni en "no le interesa").
  with ult as (
    select distinct on (cliente_id) id, usuario_id, proximo_contacto, resultado
      from public.contactos_cliente
     order by cliente_id, fecha desc, created_at desc
  ),
  x as (
    select id, (row_number() over (partition by usuario_id order by proximo_contacto))::int rn
      from ult
     where proximo_contacto is not null and proximo_contacto < v_hoy
       and coalesce(resultado, '') not in ('pedido', 'no_interesado')
  )
  update public.contactos_cliente c
     set proximo_contacto = case x.rn when 1 then v_hoy when 2 then v_hoy + 4 else v_hoy + 4 + 3 * x.rn end
    from x
   where c.id = x.id;

  -- A7. Muestras que siguen fuera: una atrasada por vendedor, las demás próximas.
  with x as (
    select id, (row_number() over (partition by vendedor_id order by regresa_el, created_at))::int rn
      from public.muestras_prestadas
     where devuelta_el is null
  )
  update public.muestras_prestadas m
     set prestada_el = least(m.prestada_el, case when x.rn = 1 then v_hoy - 10 else v_hoy - 2 end),
         regresa_el = case when x.rn = 1 then v_hoy - 3 else v_hoy + 1 + 3 * x.rn end
    from x
   where m.id = x.id;

  -- A8. Listas de tallas abiertas: cierran en los próximos días.
  with x as (
    select id, (row_number() over (order by cierra nulls last, created_at))::int rn
      from public.listas_tallas
     where estado = 'abierta' and (cierra is null or cierra < v_hoy + 2)
  )
  update public.listas_tallas l
     set cierra = v_hoy + 3 + 4 * (x.rn - 1)
    from x
   where l.id = x.id;

  -- A9. Autorizaciones aprobadas que aún no se usan.
  update public.autorizaciones_venta
     set vence = v_hoy + 5
   where estado = 'aprobada' and usada_at is null and (vence is null or vence < v_hoy + 2);

  -- A10. Catálogos activos ya vencidos.
  update public.catalogos_compartidos
     set vence_el = v_hoy + 30
   where activo and vence_el is not null and vence_el < v_hoy;

  -- A11. Meta del mes: la misma del último mes que tenga cada vendedor.
  insert into public.metas_vendedor (vendedor_id, periodo, meta, comision_pct)
  select distinct on (m.vendedor_id) m.vendedor_id, date_trunc('month', v_hoy)::date, m.meta, m.comision_pct
    from public.metas_vendedor m
   where m.vendedor_id in (v_karla, v_fer, v_miguel)
   order by m.vendedor_id, m.periodo desc
  on conflict (vendedor_id, periodo) do nothing;

  -- ===========================================================================
  -- PARTE B — completar por vendedor
  -- ===========================================================================

  -- B1. Karla: cambio de talla en ORD-2026-000012 (una camisa M por una L, mismo precio).
  select o.id, o.estado_id into v_orden, v_estado from public.ordenes o where o.folio = 'ORD-2026-000012';
  if v_orden is not null and not exists (
       select 1 from public.devoluciones d
        where d.orden_id = v_orden and d.descripcion = 'Le quedó justa de hombros; se cambia una camisa M por talla L') then
    select * into v_det from public.orden_detalles
     where orden_id = v_orden and talla = 'M' and cantidad - cantidad_devuelta >= 1
     order by created_at limit 1;

    if v_det.id is not null then
      insert into public.consecutivos_documentos (tipo_documento, anio, ultimo_numero)
      values ('DEVOLUCION', extract(year from v_hoy)::integer, 0)
      on conflict (tipo_documento, anio) do nothing;
      update public.consecutivos_documentos set ultimo_numero = ultimo_numero + 1
       where tipo_documento = 'DEVOLUCION' and anio = extract(year from v_hoy)::integer
      returning ultimo_numero into v_num;
      v_folio := 'DEV-' || extract(year from v_hoy)::integer || '-' || lpad(v_num::text, 6, '0');

      insert into public.devoluciones (folio, orden_id, tipo, motivo, descripcion, fecha,
                                       total_anterior, total_nuevo, registrada_por, created_at)
      select v_folio, v_orden, 'cambio', 'talla', 'Le quedó justa de hombros; se cambia una camisa M por talla L',
             v_hoy - 4, o.total, o.total, v_karla, now() - interval '4 days'
        from public.ordenes o where o.id = v_orden
      returning id into v_dev;

      -- El anticipo no puede quedar arriba del total mientras se recalcula: se libera y al final se repone.
      select coalesce(anticipo, 0) into v_anticipo from public.ordenes where id = v_orden;
      if v_anticipo > 0 then
        update public.ordenes set anticipo = 0 where id = v_orden;
      end if;

      -- Regresa la M…
      update public.orden_detalles set cantidad_devuelta = cantidad_devuelta + 1 where id = v_det.id;
      insert into public.devolucion_partidas (devolucion_id, orden_detalle_id, sentido, cantidad, precio_unitario, descripcion)
      values (v_dev, v_det.id, 'devuelve', 1, v_det.precio_unitario,
              format('1 × %s (M%s)', v_det.descripcion, coalesce(' / ' || v_det.color, '')));

      -- …y se lleva una L (el total de la orden no cambia).
      insert into public.orden_detalles (orden_id, producto_id, descripcion, talla, color, cantidad,
                                         precio_unitario, tasa_iva, tipo_produccion, notas)
      values (v_orden, v_det.producto_id, v_det.descripcion, 'L', v_det.color, 1,
              v_det.precio_unitario, v_det.tasa_iva, 'directa', 'Cambio ' || v_folio)
      returning id into v_nuevo_det;
      insert into public.devolucion_partidas (devolucion_id, orden_detalle_id, sentido, cantidad, precio_unitario, descripcion)
      values (v_dev, v_nuevo_det, 'entrega', 1, v_det.precio_unitario,
              format('1 × %s (L%s)', v_det.descripcion, coalesce(' / ' || v_det.color, '')));

      if v_anticipo > 0 then
        update public.ordenes set anticipo = least(v_anticipo, total) where id = v_orden;
      end if;
      update public.devoluciones d set total_nuevo = o.total from public.ordenes o
       where d.id = v_dev and o.id = v_orden;

      insert into public.historial_ordenes (orden_id, usuario_id, estado_anterior_id, estado_nuevo_id, comentario)
      values (v_orden, v_karla, v_estado, v_estado,
              format(E'Cambio %s. Motivo: talla — Le quedó justa de hombros; se cambia una camisa M por talla L\n- Devuelve 1 × %s M\n- Se lleva a cambio 1 × %s L',
                     v_folio, v_det.descripcion, v_det.descripcion));
      raise notice 'Karla: cambio % registrado en ORD-2026-000012', v_folio;
    end if;
  end if;

  -- B2. Karla: abono de este mes a ORD-2026-000003 (para que su cobranza y comisión no estén en cero).
  select id into v_orden from public.ordenes where folio = 'ORD-2026-000003';
  if v_orden is not null and not exists (
       select 1 from public.pagos where orden_id = v_orden and referencia = 'SPEI 482193') then
    if (select o.total - coalesce((select sum(monto) from public.pagos where orden_id = o.id), 0)
          from public.ordenes o where o.id = v_orden) >= 5000 then
      insert into public.pagos (orden_id, fecha, monto, metodo_pago, metodo_pago_id, referencia)
      select v_orden, v_hoy - 2, 5000, 'Transferencia', mp.id, 'SPEI 482193'
        from public.metodos_pago mp where mp.nombre = 'Transferencia';
      raise notice 'Karla: abono de $5,000 a ORD-2026-000003';
    end if;
  end if;

  -- B3. Fernanda: catálogo compartido activo y una solicitud que llegó por él.
  select id into v_cat from public.catalogos_compartidos
   where vendedor_id = v_fer and titulo = 'Uniformes de invierno 2027';
  if v_cat is null then
    insert into public.catalogos_compartidos (titulo, mensaje, mostrar_precios, activo, vence_el, vendedor_id,
                                              vistas, ultima_vista_at, created_at)
    values ('Uniformes de invierno 2027',
            'Te comparto chamarras, sudaderas y pantalones para la temporada de frío. Marca lo que te interese y te preparo la cotización con tu logo.',
            true, true, v_hoy + 45, v_fer, 9, now() - interval '1 day', now() - interval '6 days')
    returning id into v_cat;

    select id into v_prod1 from public.productos where nombre = 'Camisa Industrial Manga Larga' limit 1;
    select id into v_prod2 from public.productos where nombre = 'Pantalón Cargo Reforzado' limit 1;

    insert into public.solicitudes_catalogo (catalogo_id, vendedor_id, nombre, empresa, telefono, mensaje, productos, piezas, created_at)
    values (v_cat, v_fer, 'Arq. Daniela Ríos', 'Constructora Sierra Madre', '844 555 0142',
            'Necesitamos uniformes para la cuadrilla nueva antes de vacaciones. ¿Pueden bordar el logo en la manga?',
            jsonb_build_array(
              jsonb_build_object('producto_id', v_prod1, 'nombre', 'Camisa Industrial Manga Larga', 'talla', 'L', 'color', 'Azul marino', 'cantidad', 30, 'precio', 520),
              jsonb_build_object('producto_id', v_prod2, 'nombre', 'Pantalón Cargo Reforzado', 'talla', '34', 'color', null, 'cantidad', 30, 'precio', 620)),
            60, now() - interval '1 day');
    raise notice 'Fernanda: catálogo "Uniformes de invierno 2027" y una solicitud';
  end if;
end
$demo$;

commit;
