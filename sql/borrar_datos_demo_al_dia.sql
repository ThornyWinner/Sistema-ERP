-- =============================================================================
-- borrar_datos_demo_al_dia.sql — Quita lo que agregó la PARTE B de
-- sql/datos_demo_al_dia.sql (las fechas que movió la parte A se quedan como están).
--
--   · Karla: el cambio de talla en ORD-2026-000012 (regresa la camisa M a la orden y
--     quita la L) y el abono "SPEI 482193" de ORD-2026-000003.
--   · Fernanda: el catálogo "Uniformes de invierno 2027" y sus solicitudes.
--
-- Correr en Supabase → SQL Editor ("Run without RLS").
-- =============================================================================
begin;

do $borrar$
declare
  v_orden uuid;
  v_dev public.devoluciones%rowtype;
  v_anticipo numeric;
  r record;
begin
  -- Cambio de talla de Karla.
  select id into v_orden from public.ordenes where folio = 'ORD-2026-000012';
  select * into v_dev from public.devoluciones
   where orden_id = v_orden and descripcion = 'Le quedó justa de hombros; se cambia una camisa M por talla L';
  if v_dev.id is not null then
    select coalesce(anticipo, 0) into v_anticipo from public.ordenes where id = v_orden;
    if v_anticipo > 0 then
      update public.ordenes set anticipo = 0 where id = v_orden;
    end if;

    for r in select * from public.devolucion_partidas where devolucion_id = v_dev.id loop
      delete from public.devolucion_partidas where id = r.id;
      if r.sentido = 'devuelve' then
        update public.orden_detalles set cantidad_devuelta = greatest(cantidad_devuelta - r.cantidad, 0)
         where id = r.orden_detalle_id;
      else
        delete from public.orden_detalles where id = r.orden_detalle_id and notas = 'Cambio ' || v_dev.folio;
      end if;
    end loop;

    if v_anticipo > 0 then
      update public.ordenes set anticipo = least(v_anticipo, total) where id = v_orden;
    end if;
    delete from public.historial_ordenes where orden_id = v_orden and comentario like 'Cambio ' || v_dev.folio || '.%';
    delete from public.devoluciones where id = v_dev.id;
    raise notice 'Se quitó el cambio %', v_dev.folio;
  end if;

  -- Abono de Karla.
  delete from public.pagos p using public.ordenes o
   where o.id = p.orden_id and o.folio = 'ORD-2026-000003' and p.referencia = 'SPEI 482193';
  -- El estado de pago se recalcula con lo que quede pagado.
  perform private.recalcular_totales_orden(id) from public.ordenes where folio = 'ORD-2026-000003';

  -- Catálogo y solicitud de Fernanda.
  delete from public.solicitudes_catalogo s using public.catalogos_compartidos c
   where c.id = s.catalogo_id and c.titulo = 'Uniformes de invierno 2027';
  delete from public.catalogos_compartidos where titulo = 'Uniformes de invierno 2027';
end
$borrar$;

commit;
