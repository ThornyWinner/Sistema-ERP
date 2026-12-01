-- =====================================================================
-- facturas_xml_orden.sql — Facturas timbradas en CONTPAQi, guardadas en su orden
-- =====================================================================
-- Decisión: el timbrado se sigue haciendo en CONTPAQi. El ERP no timbra; guarda el
-- XML timbrado y su PDF en la orden para que el vendedor los descargue y se los mande
-- al cliente cuando los pida.
--
-- Flujo:
--   1. El vendedor pide la factura desde la orden (sql/solicitudes_factura.sql).
--   2. El admin primario la timbra en CONTPAQi con esos datos.
--   3. Sube el XML (y el PDF) a la orden: el navegador lee el XML y llama a
--      public.registrar_cfdi_xml, que crea o actualiza el CFDI (por su folio fiscal)
--      con sus conceptos y lo liga a la orden. El trigger de solicitudes la marca como
--      "Facturada" y avisa al vendedor.
--   Los complementos de pago (REP) y notas de crédito se suben igual; un REP sin orden
--   toma la de la factura que paga y actualiza el saldo de esa factura.
--
-- Archivos: bucket privado `facturas`, ruta <uuid>/<uuid>.xml|pdf (máximo 5 MB).
--   Suben y borran: admin primario. Descargan: los admins, y quien puede editar la
--   orden (el vendedor de la orden) solo los de sus órdenes.
--
-- Requiere: sql/facturacion.sql, sql/solicitudes_factura.sql y
-- private.puede_editar_orden (sql/permisos_edicion_ordenes.sql).
-- Se puede volver a ejecutar.
-- =====================================================================

-- ------------------------------------------------------------------ 1. columnas
alter table public.cfdis
  add column if not exists xml_path text,
  add column if not exists pdf_path text,
  add column if not exists emisor_rfc text,
  add column if not exists subido_por uuid references public.usuarios(id) on delete set null,
  add column if not exists subido_at timestamptz;
comment on column public.cfdis.xml_path is 'XML timbrado en el bucket facturas (subido desde CONTPAQi).';
comment on column public.cfdis.pdf_path is 'PDF (representación impresa) en el bucket facturas.';
create index if not exists cfdis_subido_por on public.cfdis (subido_por);

-- El XML trae hasta 6 decimales en cantidad y valor unitario.
alter table public.cfdi_conceptos alter column cantidad type numeric(18,6);
alter table public.cfdi_conceptos alter column valor_unitario type numeric(18,6);

-- ------------------------------------------------------------------ 2. bucket
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('facturas', 'facturas', false, 5242880, array['application/xml', 'text/xml', 'application/pdf'])
on conflict (id) do nothing;

-- ¿Puede el usuario descargar este archivo? Admins: todos. Vendedor: los de sus órdenes
-- (también el REP que paga una factura de su orden).
create or replace function private.puede_ver_archivo_factura(p_nombre text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.current_user_role() in ('admin_primario', 'admin_secundario')
      or exists (
        select 1 from public.cfdis c
        where (c.xml_path = p_nombre or c.pdf_path = p_nombre)
          and (
            (c.orden_id is not null and private.puede_editar_orden(c.orden_id))
            or exists (
              select 1 from public.cfdi_pago_documentos d
              join public.cfdis f on f.id = d.factura_id
              where d.cfdi_id = c.id and f.orden_id is not null and private.puede_editar_orden(f.orden_id))
          ))
$$;
revoke execute on function private.puede_ver_archivo_factura(text) from public, anon;
grant execute on function private.puede_ver_archivo_factura(text) to authenticated;

drop policy if exists facturas_lectura on storage.objects;
create policy facturas_lectura on storage.objects for select to authenticated
  using (bucket_id = 'facturas' and private.puede_ver_archivo_factura(name));
drop policy if exists facturas_alta on storage.objects;
create policy facturas_alta on storage.objects for insert to authenticated
  with check (bucket_id = 'facturas' and (select private.current_user_role()) = 'admin_primario');
drop policy if exists facturas_edicion on storage.objects;
create policy facturas_edicion on storage.objects for update to authenticated
  using (bucket_id = 'facturas' and (select private.current_user_role()) = 'admin_primario')
  with check (bucket_id = 'facturas' and (select private.current_user_role()) = 'admin_primario');
drop policy if exists facturas_baja on storage.objects;
create policy facturas_baja on storage.objects for delete to authenticated
  using (bucket_id = 'facturas' and (select private.current_user_role()) = 'admin_primario');

-- ------------------------------------------------------------------ 3. saldo de facturas PPD
-- Saldo = total − lo pagado en complementos vigentes (si la factura ya tiene alguno).
create or replace function private.recalcular_saldo_factura(p_factura uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.cfdis f
     set saldo = greatest(f.total - p.pagado, 0), updated_at = now()
    from (select sum(d.importe_pagado) as pagado
            from public.cfdi_pago_documentos d
            join public.cfdis c on c.id = d.cfdi_id and c.estado = 'vigente'
           where d.factura_id = p_factura) p
   where f.id = p_factura and p.pagado is not null and f.estado <> 'cancelado'
$$;
revoke execute on function private.recalcular_saldo_factura(uuid) from public, anon, authenticated;

-- ------------------------------------------------------------------ 4. registrar el XML
-- p_orden: orden a la que se liga (null = sin orden; un REP toma la de la factura que paga).
-- p_datos (lo lee el navegador del XML; ver src/app/lib/cfdiXml.ts):
--   tipo, serie, folio, fecha, fecha_timbrado, uuid, emisor_rfc, regimen_emisor,
--   lugar_expedicion, receptor_rfc, receptor_nombre, receptor_regimen, receptor_cp,
--   uso_cfdi, metodo_pago, forma_pago, moneda, tipo_cambio, condiciones_pago, exportacion,
--   es_global, global_periodicidad, global_meses, global_anio, subtotal, descuento, iva,
--   total, fecha_pago, xml_path, pdf_path,
--   conceptos[]  {sku, descripcion, clave_prod_serv, clave_unidad, unidad, cantidad,
--                 valor_unitario, descuento, importe, objeto_imp, tasa_iva, iva}
--   relacionados[] {tipo_relacion, uuid}
--   documentos[] (REP) {factura_uuid, parcialidad, saldo_anterior, importe_pagado, saldo_insoluto}
-- Devuelve { id, nuevo, orden_id, orden_anterior }.
create or replace function public.registrar_cfdi_xml(p_orden uuid, p_datos jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uuid_txt text := lower(btrim(coalesce(p_datos->>'uuid', '')));
  v_uuid uuid;
  v_tipo text := upper(btrim(coalesce(p_datos->>'tipo', '')));
  v_emisor text;
  v_emisor_xml text := upper(btrim(coalesce(p_datos->>'emisor_rfc', '')));
  v_prev public.cfdis%rowtype;
  v_id uuid;
  v_orden uuid := p_orden;
  v_cliente uuid;
  v_metodo text := nullif(upper(btrim(p_datos->>'metodo_pago')), '');
  v_total numeric := coalesce(nullif(p_datos->>'total', '')::numeric, 0);
  v_factura uuid;
  c jsonb;
  d jsonb;
  n integer := 0;
begin
  if (select private.current_user_role()) is distinct from 'admin_primario' then
    raise exception 'Solo el administrador principal sube facturas' using errcode = '42501';
  end if;
  if v_uuid_txt !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'El XML no tiene un folio fiscal (UUID) válido: ¿está timbrado?';
  end if;
  v_uuid := v_uuid_txt::uuid;
  if v_tipo not in ('I', 'E', 'T', 'P') then
    raise exception 'Tipo de comprobante no admitido: %', v_tipo;
  end if;
  if v_metodo is not null and v_metodo not in ('PUE', 'PPD') then
    raise exception 'Método de pago no válido: %', v_metodo;
  end if;

  select rfc into v_emisor from public.empresa_fiscal limit 1;
  if v_emisor is not null and v_emisor_xml <> v_emisor then
    raise exception 'El XML lo emitió el RFC %, no la empresa (%)', v_emisor_xml, v_emisor;
  end if;

  if p_orden is not null and not exists (select 1 from public.ordenes where id = p_orden) then
    raise exception 'La orden no existe';
  end if;

  -- Folios fiscales de las facturas que paga un REP.
  if jsonb_typeof(p_datos->'documentos') = 'array' then
    for d in select * from jsonb_array_elements(p_datos->'documentos') loop
      if lower(coalesce(d->>'factura_uuid', '')) !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        raise exception 'Documento relacionado sin folio fiscal válido: %', d->>'factura_uuid';
      end if;
    end loop;
  end if;

  select * into v_prev from public.cfdis where uuid = v_uuid for update;
  if found and v_prev.origen = 'erp' then
    raise exception 'Ese folio fiscal ya pertenece a una factura hecha en el ERP';
  end if;

  -- Un REP sin orden toma la de la (primera) factura que paga.
  if v_tipo = 'P' and v_orden is null then
    select f.orden_id into v_orden
      from jsonb_array_elements(coalesce(p_datos->'documentos', '[]'::jsonb)) x
      join public.cfdis f on f.uuid = (x->>'factura_uuid')::uuid
     where f.orden_id is not null
     limit 1;
  end if;
  v_orden := coalesce(v_orden, v_prev.orden_id);

  select o.cliente_id into v_cliente from public.ordenes o where o.id = v_orden;
  v_cliente := coalesce(v_cliente, v_prev.cliente_id,
    (select id from public.clientes where rfc = upper(btrim(p_datos->>'receptor_rfc')) limit 1));

  if v_prev.id is null then
    insert into public.cfdis (tipo_comprobante, uuid, estado, estado_detalle, origen, created_by)
    values (v_tipo, v_uuid, 'vigente', 'Vigente', 'contpaqi', private.mi_usuario_id())
    returning id into v_id;
  else
    v_id := v_prev.id;
  end if;

  update public.cfdis set
    tipo_comprobante = v_tipo,
    serie = nullif(btrim(p_datos->>'serie'), ''),
    folio = case when btrim(coalesce(p_datos->>'folio', '')) ~ '^[0-9]{1,9}$' then btrim(p_datos->>'folio')::integer end,
    fecha = coalesce(nullif(p_datos->>'fecha', '')::timestamptz, fecha),
    fecha_timbrado = nullif(p_datos->>'fecha_timbrado', '')::timestamptz,
    -- Un CFDI que CONTPAQi ya reportó cancelado no vuelve a vigente por subir su XML.
    estado = case when estado in ('cancelado', 'en_proceso') then estado else 'vigente' end,
    cliente_id = v_cliente,
    emisor_rfc = v_emisor_xml,
    regimen_emisor = coalesce(nullif(p_datos->>'regimen_emisor', ''), regimen_emisor),
    lugar_expedicion = nullif(p_datos->>'lugar_expedicion', ''),
    receptor_rfc = upper(nullif(btrim(p_datos->>'receptor_rfc'), '')),
    receptor_nombre = nullif(btrim(p_datos->>'receptor_nombre'), ''),
    receptor_regimen = nullif(p_datos->>'receptor_regimen', ''),
    receptor_cp = nullif(p_datos->>'receptor_cp', ''),
    uso_cfdi = nullif(p_datos->>'uso_cfdi', ''),
    metodo_pago = v_metodo,
    forma_pago = nullif(p_datos->>'forma_pago', ''),
    moneda = coalesce(nullif(p_datos->>'moneda', ''), 'MXN'),
    tipo_cambio = coalesce(nullif(p_datos->>'tipo_cambio', '')::numeric, 1),
    condiciones_pago = nullif(btrim(p_datos->>'condiciones_pago'), ''),
    exportacion = coalesce(nullif(p_datos->>'exportacion', ''), '01'),
    es_global = coalesce((p_datos->>'es_global')::boolean, false),
    global_periodicidad = nullif(p_datos->>'global_periodicidad', ''),
    global_meses = nullif(p_datos->>'global_meses', ''),
    global_anio = nullif(p_datos->>'global_anio', '')::integer,
    subtotal = coalesce(nullif(p_datos->>'subtotal', '')::numeric, 0),
    descuento = coalesce(nullif(p_datos->>'descuento', '')::numeric, 0),
    iva = coalesce(nullif(p_datos->>'iva', '')::numeric, 0),
    total = v_total,
    -- Saldo: el que reportó CONTPAQi (CSV) se respeta; uno nuevo PPD empieza en el total.
    saldo = case when v_tipo <> 'I' then 0
                 when v_prev.id is not null then saldo
                 when v_metodo = 'PPD' then v_total
                 else 0 end,
    fecha_pago = nullif(p_datos->>'fecha_pago', '')::timestamptz,
    orden_id = v_orden,
    xml_path = coalesce(nullif(p_datos->>'xml_path', ''), xml_path),
    pdf_path = coalesce(nullif(p_datos->>'pdf_path', ''), pdf_path),
    subido_por = private.mi_usuario_id(),
    subido_at = now(),
    updated_at = now()
  where id = v_id;

  -- Conceptos tal como vienen en el XML (los importes del XML mandan).
  if jsonb_typeof(p_datos->'conceptos') = 'array' then
    delete from public.cfdi_conceptos where cfdi_id = v_id;
    for c in select * from jsonb_array_elements(p_datos->'conceptos') loop
      n := n + 1;
      insert into public.cfdi_conceptos (
        cfdi_id, numero, sku, descripcion, clave_prod_serv, clave_unidad, unidad, cantidad,
        valor_unitario, descuento, importe, objeto_imp, tasa_iva, iva)
      values (
        v_id, n,
        nullif(btrim(c->>'sku'), ''),
        coalesce(nullif(btrim(c->>'descripcion'), ''), 'Sin descripción'),
        coalesce(nullif(c->>'clave_prod_serv', ''), '01010101'),
        coalesce(nullif(c->>'clave_unidad', ''), 'H87'),
        nullif(btrim(c->>'unidad'), ''),
        (c->>'cantidad')::numeric,
        coalesce(nullif(c->>'valor_unitario', '')::numeric, 0),
        coalesce(nullif(c->>'descuento', '')::numeric, 0),
        coalesce(nullif(c->>'importe', '')::numeric, 0),
        coalesce(nullif(c->>'objeto_imp', ''), '02'),
        coalesce(nullif(c->>'tasa_iva', '')::numeric, 0),
        coalesce(nullif(c->>'iva', '')::numeric, 0));
    end loop;
  end if;

  if jsonb_typeof(p_datos->'relacionados') = 'array' then
    delete from public.cfdi_relacionados where cfdi_id = v_id;
    for c in select * from jsonb_array_elements(p_datos->'relacionados') loop
      if lower(coalesce(c->>'uuid', '')) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        insert into public.cfdi_relacionados (cfdi_id, tipo_relacion, uuid_relacionado)
        values (v_id, coalesce(nullif(c->>'tipo_relacion', ''), '04'), lower(c->>'uuid')::uuid);
      end if;
    end loop;
  end if;

  -- Complemento de pago: facturas que liquida y su nuevo saldo.
  if v_tipo = 'P' and jsonb_typeof(p_datos->'documentos') = 'array' then
    delete from public.cfdi_pago_documentos where cfdi_id = v_id;
    for d in select * from jsonb_array_elements(p_datos->'documentos') loop
      if coalesce(nullif(d->>'importe_pagado', '')::numeric, 0) > 0 then
        select id into v_factura from public.cfdis
         where uuid = lower(d->>'factura_uuid')::uuid and tipo_comprobante = 'I';
        insert into public.cfdi_pago_documentos
          (cfdi_id, factura_id, factura_uuid, parcialidad, saldo_anterior, importe_pagado, saldo_insoluto)
        values (v_id, v_factura, lower(d->>'factura_uuid')::uuid,
                coalesce(nullif(d->>'parcialidad', '')::integer, 1),
                coalesce(nullif(d->>'saldo_anterior', '')::numeric, 0),
                (d->>'importe_pagado')::numeric,
                coalesce(nullif(d->>'saldo_insoluto', '')::numeric, 0));
        if v_factura is not null then
          perform private.recalcular_saldo_factura(v_factura);
        end if;
      end if;
    end loop;
  end if;

  -- Si es una factura PPD que ya tenía complementos subidos antes que ella.
  if v_tipo = 'I' then
    update public.cfdi_pago_documentos set factura_id = v_id
     where factura_uuid = v_uuid and factura_id is null;
    if v_metodo = 'PPD' then
      perform private.recalcular_saldo_factura(v_id);
    end if;
  end if;

  return jsonb_build_object(
    'id', v_id,
    'nuevo', v_prev.id is null,
    'orden_id', v_orden,
    'orden_anterior', case when v_prev.orden_id is distinct from v_orden then v_prev.orden_id end);
end;
$$;
revoke execute on function public.registrar_cfdi_xml(uuid, jsonb) from public, anon;
grant execute on function public.registrar_cfdi_xml(uuid, jsonb) to authenticated;

-- ------------------------------------------------------------------ 5. PDF y desvincular
create or replace function public.adjuntar_pdf_cfdi(p_id uuid, p_pdf_path text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select private.current_user_role()) is distinct from 'admin_primario' then
    raise exception 'Solo el administrador principal sube facturas' using errcode = '42501';
  end if;
  update public.cfdis set pdf_path = nullif(btrim(p_pdf_path), ''), updated_at = now()
   where id = p_id and origen = 'contpaqi';
  if not found then
    raise exception 'La factura no existe';
  end if;
end;
$$;
revoke execute on function public.adjuntar_pdf_cfdi(uuid, text) from public, anon;
grant execute on function public.adjuntar_pdf_cfdi(uuid, text) to authenticated;

-- Quita el CFDI de la orden (se subió a la equivocada); sigue en la lista de Facturación.
create or replace function public.quitar_cfdi_de_orden(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select private.current_user_role()) is distinct from 'admin_primario' then
    raise exception 'Solo el administrador principal modifica facturas' using errcode = '42501';
  end if;
  update public.cfdis set orden_id = null, updated_at = now() where id = p_id and origen = 'contpaqi';
  if not found then
    raise exception 'La factura no existe';
  end if;
end;
$$;
revoke execute on function public.quitar_cfdi_de_orden(uuid) from public, anon;
grant execute on function public.quitar_cfdi_de_orden(uuid) to authenticated;

-- ------------------------------------------------------------------ 6. facturas de una orden
-- Para la tarjeta de la orden: el vendedor no lee la tabla cfdis (solo los admins), pero
-- sí ve las facturas, notas de crédito y complementos de sus órdenes.
create or replace function public.facturas_de_orden(p_orden uuid)
returns table (
  id uuid, tipo_comprobante char(1), serie text, folio integer, fecha timestamptz, estado text,
  estado_detalle text, uuid uuid, receptor_rfc text, receptor_nombre text, metodo_pago text,
  forma_pago text, moneda text, total numeric, saldo numeric, fecha_pago timestamptz,
  xml_path text, pdf_path text, origen text, subido_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if private.current_user_role() not in ('admin_primario', 'admin_secundario')
     and not private.puede_editar_orden(p_orden) then
    raise exception 'Sin permiso para ver las facturas de esta orden' using errcode = '42501';
  end if;
  return query
    select c.id, c.tipo_comprobante, c.serie, c.folio, c.fecha, c.estado, c.estado_detalle, c.uuid,
           c.receptor_rfc, c.receptor_nombre, c.metodo_pago, c.forma_pago, c.moneda, c.total, c.saldo,
           c.fecha_pago, c.xml_path, c.pdf_path, c.origen, c.subido_at
      from public.cfdis c
     where c.estado <> 'borrador'
       and (c.orden_id = p_orden
            or c.id in (select d.cfdi_id from public.cfdi_pago_documentos d
                          join public.cfdis f on f.id = d.factura_id
                         where f.orden_id = p_orden))
     order by c.fecha, c.folio;
end;
$$;
revoke execute on function public.facturas_de_orden(uuid) from public, anon;
grant execute on function public.facturas_de_orden(uuid) to authenticated;

-- ------------------------------------------------------------------ 7. solicitudes
-- Igual que en sql/solicitudes_factura.sql, y además: si la factura se quita de la orden
-- o se cancela, la solicitud "Facturada" vuelve a pendiente (hay que volver a facturar).
create or replace function private.trg_cfdi_solicitud()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_folio_cfdi text;
begin
  if tg_op = 'DELETE' then
    update public.solicitudes_factura set estado = 'pendiente', cfdi_id = null
     where cfdi_id = old.id and estado = 'en_proceso';
    return old;
  end if;

  if new.tipo_comprobante <> 'I' then
    return new;
  end if;

  if tg_op = 'UPDATE' and (new.orden_id is distinct from old.orden_id
                           or (new.estado = 'cancelado' and old.estado <> 'cancelado')) then
    update public.solicitudes_factura s
       set estado = 'pendiente', cfdi_id = null, cfdi_folio = null, cfdi_uuid = null,
           atendida_por = null, atendida_at = null, respuesta = null
     where s.cfdi_id = new.id and s.estado in ('en_proceso', 'emitida')
       and not exists (select 1 from public.solicitudes_factura o
                        where o.orden_id = s.orden_id and o.id <> s.id
                          and o.estado in ('pendiente', 'en_proceso'));
  end if;

  if new.orden_id is null then
    return new;
  end if;

  v_folio_cfdi := nullif(coalesce(new.serie || '-', '') || coalesce(new.folio::text, ''), '');

  if new.estado = 'vigente' then
    for r in
      update public.solicitudes_factura s
         set estado = 'emitida', cfdi_id = new.id, cfdi_folio = v_folio_cfdi, cfdi_uuid = new.uuid,
             atendida_por = coalesce(private.mi_usuario_id(), new.created_by), atendida_at = now()
       where s.orden_id = new.orden_id and s.estado in ('pendiente', 'en_proceso')
      returning s.solicitada_por, s.orden_id
    loop
      perform private.avisar_factura(array[r.solicitada_por], '{}',
        format('Factura lista: %s', (select folio from public.ordenes where id = r.orden_id)),
        format('La factura %s de la orden %s ya está timbrada. Descarga el PDF y el XML desde la orden.',
               coalesce(v_folio_cfdi, ''), (select folio from public.ordenes where id = r.orden_id)),
        '/ordenes/' || r.orden_id);
    end loop;
  elsif new.estado = 'borrador' then
    update public.solicitudes_factura s
       set estado = 'en_proceso', cfdi_id = new.id
     where s.orden_id = new.orden_id and s.estado = 'pendiente';
  end if;
  return new;
end;
$$;
revoke execute on function private.trg_cfdi_solicitud() from public, anon, authenticated;
