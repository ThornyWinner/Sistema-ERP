-- =====================================================================
-- cuentas_deposito.sql — Dos cuentas para depósito (con factura / sin factura) y
-- correo de aviso por vendedor. Aplicar DESPUÉS de comprobantes_prospectos_catalogo.sql.
-- =====================================================================
--   1. cuentas_deposito: una cuenta por uso ('con_factura' y 'sin_factura'), con banco, titular, RFC, cuenta, CLABE, tarjeta y cómo llenar el
--      concepto (el folio del pedido o solo el nombre del cliente). Solo el administrador
--      primario la edita (Configuración fiscal). Reemplaza banco/clabe/titular_cuenta de
--      empresa_fiscal (estaban vacíos).
--   2. empresa_fiscal.correo_copia_depositos: la copia de los avisos de depósito.
--      El correo principal es el del vendedor de la orden (usuarios.email).
--   3. ordenes.con_factura: true / false / null (sin definir → el cliente ve las dos
--      cuentas). Lo cambia quien puede editar la orden (definir_factura_orden) y se
--      marca solo en true al pedir factura de la orden.
--   4. comprobantes_pago.cuenta_uso: a qué cuenta depositó el cliente.
--   5. enviar_comprobante_pago (con p_cuenta) y seguimiento_orden (pago.cuentas,
--      pago.correo, pago.correo_copia).
-- Prueba: sql/probar_cuentas_deposito.sql
-- =====================================================================

-- ================================================================== 1. CUENTAS
create table if not exists public.cuentas_deposito (
  uso text primary key check (uso in ('con_factura', 'sin_factura')),
  banco text not null check (char_length(btrim(banco)) between 1 and 60),
  titular text not null check (char_length(btrim(titular)) between 1 and 150),
  rfc text check (rfc is null or rfc ~ '^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$'),
  numero_cuenta text check (numero_cuenta is null or numero_cuenta ~ '^[0-9]{6,20}$'),
  clabe text check (clabe is null or clabe ~ '^[0-9]{18}$'),
  tarjeta text check (tarjeta is null or tarjeta ~ '^[0-9]{16}$'),
  concepto text not null default 'folio' check (concepto in ('folio', 'nombre')),
  nota text check (nota is null or char_length(nota) <= 300),
  activa boolean not null default true,
  updated_at timestamptz not null default now(),
  check (clabe is not null or numero_cuenta is not null or tarjeta is not null)
);
comment on table public.cuentas_deposito is
  'Cuentas que ve el cliente en su enlace para pagar: con_factura / sin_factura (sql/cuentas_deposito.sql).';

alter table public.cuentas_deposito enable row level security;
drop policy if exists cuentas_deposito_select on public.cuentas_deposito;
create policy cuentas_deposito_select on public.cuentas_deposito for select to authenticated using (true);
drop policy if exists cuentas_deposito_insert on public.cuentas_deposito;
create policy cuentas_deposito_insert on public.cuentas_deposito for insert to authenticated
  with check ((select private.current_user_role()) = 'admin_primario');
drop policy if exists cuentas_deposito_update on public.cuentas_deposito;
create policy cuentas_deposito_update on public.cuentas_deposito for update to authenticated
  using ((select private.current_user_role()) = 'admin_primario')
  with check ((select private.current_user_role()) = 'admin_primario');
drop policy if exists cuentas_deposito_delete on public.cuentas_deposito;
create policy cuentas_deposito_delete on public.cuentas_deposito for delete to authenticated
  using ((select private.current_user_role()) = 'admin_primario');
revoke all on public.cuentas_deposito from anon;
grant select, insert, update, delete on public.cuentas_deposito to authenticated;

-- Cuentas de EJEMPLO (ficticias) para que el enlace funcione en una base nueva; si ya
-- existen, no se tocan. Los datos reales NO van en este archivo (el repositorio es
-- público): se capturan en Configuración fiscal → Cuentas para depósito.
insert into public.cuentas_deposito (uso, banco, titular, numero_cuenta, clabe, concepto, nota)
values
  ('con_factura', 'BANCO EJEMPLO', 'TITULAR DE EJEMPLO', '1234567890',
   '012180001234567897', 'folio', null),
  ('sin_factura', 'BANCO EJEMPLO', 'TITULAR DE EJEMPLO', '9876543210',
   '012180001234567897', 'nombre',
   'En el concepto pon solamente tu nombre para identificar el depósito (no debe traer información de mercancía).')
on conflict (uso) do nothing;

-- Las columnas de una sola cuenta (comprobantes_prospectos_catalogo.sql) ya no se usan.
alter table public.empresa_fiscal drop constraint if exists empresa_fiscal_clabe_chk;
alter table public.empresa_fiscal drop constraint if exists empresa_fiscal_banco_chk;
alter table public.empresa_fiscal
  drop column if exists banco,
  drop column if exists clabe,
  drop column if exists titular_cuenta;

-- ================================================================== 2. CORREO DE COPIA
alter table public.empresa_fiscal add column if not exists correo_copia_depositos text;
alter table public.empresa_fiscal drop constraint if exists empresa_fiscal_correo_copia_chk;
alter table public.empresa_fiscal add constraint empresa_fiscal_correo_copia_chk
  check (correo_copia_depositos is null or correo_copia_depositos ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$');
-- El correo real se captura en Configuración fiscal (no va en el repositorio).

-- ================================================================== 3. ORDEN CON / SIN FACTURA
alter table public.ordenes add column if not exists con_factura boolean;
comment on column public.ordenes.con_factura is
  'true = con factura (cuenta con_factura), false = sin factura, null = sin definir (el cliente ve las dos).';

-- Las órdenes que ya pidieron factura.
update public.ordenes o set con_factura = true
where o.con_factura is null
  and exists (select 1 from public.solicitudes_factura s where s.orden_id = o.id and s.estado <> 'cancelada');

create or replace function public.definir_factura_orden(p_orden uuid, p_con_factura boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.puede_editar_orden(p_orden) then
    raise exception 'Sin permiso para modificar esta orden' using errcode = '42501';
  end if;
  update public.ordenes set con_factura = p_con_factura where id = p_orden;
end;
$$;
revoke execute on function public.definir_factura_orden(uuid, boolean) from public, anon;
grant execute on function public.definir_factura_orden(uuid, boolean) to authenticated;

-- Al pedir la factura, la orden queda "con factura".
create or replace function private.orden_con_factura_por_solicitud()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.ordenes set con_factura = true
  where id = new.orden_id and con_factura is distinct from true;
  return null;
end;
$$;
drop trigger if exists trg_solicitud_marca_con_factura on public.solicitudes_factura;
create trigger trg_solicitud_marca_con_factura
  after insert on public.solicitudes_factura
  for each row execute function private.orden_con_factura_por_solicitud();

-- ================================================================== 4. COMPROBANTE → CUENTA
alter table public.comprobantes_pago add column if not exists cuenta_uso text;
alter table public.comprobantes_pago drop constraint if exists comprobantes_pago_cuenta_chk;
alter table public.comprobantes_pago add constraint comprobantes_pago_cuenta_chk
  check (cuenta_uso is null or cuenta_uso in ('con_factura', 'sin_factura'));

-- ================================================================== 5. FUNCIONES PÚBLICAS
drop function if exists public.enviar_comprobante_pago(uuid, text, numeric, date, text, text, text);

create or replace function public.enviar_comprobante_pago(
  p_token uuid, p_archivo text, p_monto numeric, p_fecha date,
  p_referencia text default null, p_nombre text default null, p_comentario text default null,
  p_cuenta text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  o record;
  v_tipo text;
  v_pagado numeric;
  v_saldo numeric;
  v_monto numeric := round(p_monto, 2);
  v_ref text := nullif(btrim(coalesce(p_referencia, '')), '');
  v_nombre text := nullif(regexp_replace(btrim(coalesce(p_nombre, '')), '\s+', ' ', 'g'), '');
  v_coment text := nullif(btrim(coalesce(p_comentario, '')), '');
  v_hoy date := (private.ahora_local())::date;
  v_cuenta text;
  v_banco text;
  v_id uuid;
begin
  if (select auth.uid()) is not null then
    raise exception 'Con sesión iniciada registra el abono desde la orden; este formulario es para el cliente.' using errcode = '42501';
  end if;
  select ord.id, ord.folio, ord.total, ord.vendedor_id, ord.fecha_creacion, ord.con_factura, eo.nombre as estado,
         coalesce(c.nombre_comercial, c.razon_social) as cliente
    into o
  from public.ordenes ord
  left join public.estados_orden eo on eo.id = ord.estado_id
  left join public.clientes c on c.id = ord.cliente_id
  where ord.token_seguimiento = p_token
  for update of ord;
  if not found then
    raise exception 'El enlace no es válido';
  end if;
  if o.estado = 'Cancelada' then
    raise exception 'El pedido está cancelado';
  end if;
  if p_archivo is null or split_part(p_archivo, '/', 1) <> p_token::text then
    raise exception 'El archivo no corresponde a este pedido';
  end if;
  select ob.metadata ->> 'mimetype' into v_tipo
  from storage.objects ob where ob.bucket_id = 'comprobantes' and ob.name = p_archivo;
  if not found then
    raise exception 'No encontramos el archivo; vuelve a adjuntarlo';
  end if;
  if exists (select 1 from public.comprobantes_pago cp where cp.archivo = p_archivo) then
    raise exception 'Ese comprobante ya se envió';
  end if;
  if (select count(*) from public.comprobantes_pago cp where cp.orden_id = o.id and cp.estado = 'pendiente') >= 3 then
    raise exception 'Ya tienes 3 comprobantes en revisión; espera a que los confirmemos';
  end if;
  select coalesce(sum(p.monto), 0) into v_pagado from public.pagos p where p.orden_id = o.id;
  v_saldo := greatest(o.total - v_pagado, 0);
  if v_saldo <= 0 then
    raise exception 'Este pedido ya está liquidado';
  end if;
  if v_monto is null or v_monto <= 0 then
    raise exception 'Indica el monto que pagaste';
  end if;
  if v_monto > v_saldo then
    raise exception 'El monto ($%) es mayor que el saldo del pedido ($%)', v_monto, v_saldo;
  end if;
  if p_fecha is null or p_fecha > v_hoy or p_fecha < o.fecha_creacion - 60 then
    raise exception 'Revisa la fecha del pago';
  end if;
  if char_length(coalesce(v_ref, '')) > 100 or char_length(coalesce(v_nombre, '')) > 120
     or char_length(coalesce(v_coment, '')) > 500 then
    raise exception 'Algún dato es demasiado largo';
  end if;

  -- Si la orden ya dice con o sin factura, esa es la cuenta; si no, la que eligió el cliente.
  v_cuenta := case o.con_factura when true then 'con_factura' when false then 'sin_factura'
                else nullif(btrim(coalesce(p_cuenta, '')), '') end;
  if v_cuenta is not null and v_cuenta not in ('con_factura', 'sin_factura') then
    raise exception 'Cuenta no válida';
  end if;
  select cd.banco into v_banco from public.cuentas_deposito cd where cd.uso = v_cuenta;

  insert into public.comprobantes_pago (orden_id, archivo, tipo_archivo, monto, fecha_pago, referencia, nombre, comentario, cuenta_uso)
  values (o.id, p_archivo, v_tipo, v_monto, p_fecha, v_ref, v_nombre, v_coment, v_cuenta)
  returning id into v_id;

  -- Al vendedor de la orden y a los administradores primarios.
  insert into public.notificaciones
    (envio_id, destinatario_id, destinatario_nombre, remitente_id, remitente_nombre, titulo, mensaje, enlace)
  select gen_random_uuid(), u.id, u.nombre, null, 'Aviso automático',
         left(format('Comprobante de pago de %s por $%s', o.folio, to_char(v_monto, 'FM999,999,990.00')), 120),
         left(concat_ws(' ',
           format('%s subió un comprobante del %s', coalesce(v_nombre, o.cliente, 'El cliente'), to_char(p_fecha, 'DD/MM/YYYY'))
             || coalesce(format(' (depósito a %s, %s)', v_banco,
                  case v_cuenta when 'con_factura' then 'con factura' else 'sin factura' end), '') || '.',
           case when v_ref is not null then format('Referencia: %s.', v_ref) end,
           'Revísalo en la orden y confírmalo para registrar el abono.'), 2000),
         '/ordenes/' || o.id
  from public.usuarios u
  join public.roles ro on ro.id = u.rol_id
  where u.estado = 'activo' and (u.id = o.vendedor_id or ro.nombre = 'admin_primario');

  return jsonb_build_object('id', v_id, 'monto', v_monto, 'cuenta', v_cuenta);
end;
$$;
revoke execute on function public.enviar_comprobante_pago(uuid, text, numeric, date, text, text, text, text) from public;
grant execute on function public.enviar_comprobante_pago(uuid, text, numeric, date, text, text, text, text) to anon, authenticated;

-- Seguimiento: igual que en comprobantes_prospectos_catalogo.sql; "pago" ahora trae las
-- cuentas que aplican a la orden y los correos para avisar del depósito.
create or replace function public.seguimiento_orden(p_token uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  o record;
  v_pagado numeric;
  v_productos jsonb;
  v_encuesta jsonb;
  v_pago jsonb;
  v_comprobantes jsonb;
begin
  if p_token is null then
    return null;
  end if;
  select ord.id, ord.folio, ord.fecha_creacion, ord.fecha_entrega, ord.total, ord.anticipo, ord.con_factura,
         coalesce(c.nombre_comercial, c.razon_social) as cliente,
         eo.nombre as estado,
         split_part(trim(coalesce(u.nombre, '')), ' ', 1) as vendedor,
         case when u.estado = 'activo' then nullif(btrim(u.email), '') end as vendedor_correo
    into o
  from public.ordenes ord
  left join public.clientes c on c.id = ord.cliente_id
  left join public.estados_orden eo on eo.id = ord.estado_id
  left join public.usuarios u on u.id = ord.vendedor_id
  where ord.token_seguimiento = p_token;
  if not found then
    return null;
  end if;

  -- Pagos netos (los reembolsos de devoluciones son negativos).
  select greatest(coalesce(o.anticipo, 0), coalesce(sum(p.monto), 0)) into v_pagado
  from public.pagos p where p.orden_id = o.id;

  select coalesce(jsonb_agg(jsonb_build_object(
           'descripcion', coalesce(d.descripcion, pr.nombre, 'Producto'),
           'talla', d.talla,
           'color', d.color,
           'cantidad', d.cantidad - coalesce(d.cantidad_devuelta, 0),
           'talleres', coalesce((
             select jsonb_agg(jsonb_build_object(
                      'taller', t.nombre,
                      'estado', pt.estado,
                      'inicio', pt.fecha_inicio,
                      'fin', pt.fecha_fin))
             from public.produccion_taller pt
             join public.talleres t on t.id = pt.taller_id
             where pt.orden_detalle_id = d.id), '[]'::jsonb)
         ) order by d.created_at), '[]'::jsonb)
    into v_productos
  from public.orden_detalles d
  left join public.productos pr on pr.id = d.producto_id
  where d.orden_id = o.id;

  -- Encuesta: solo cuando ya se entregó.
  if o.estado = 'Entregada' then
    select jsonb_build_object('respondida', true, 'calificacion', e.calificacion)
      into v_encuesta
    from public.encuestas_entrega e where e.orden_id = o.id;
    v_encuesta := coalesce(v_encuesta, jsonb_build_object('respondida', false));
  end if;

  -- Datos para pagar: solo con saldo. Si la orden dice con o sin factura, solo esa cuenta.
  if coalesce(o.estado, '') <> 'Cancelada' and o.total - v_pagado > 0 then
    v_pago := jsonb_build_object(
      'acepta_comprobantes', true,
      'con_factura', o.con_factura,
      'cuentas', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'uso', cd.uso,
                 'banco', cd.banco,
                 'titular', cd.titular,
                 'rfc', cd.rfc,
                 'cuenta', cd.numero_cuenta,
                 'clabe', cd.clabe,
                 'tarjeta', cd.tarjeta,
                 'concepto', cd.concepto,
                 'nota', cd.nota) order by cd.uso)
        from public.cuentas_deposito cd
        where cd.activa
          and (o.con_factura is null or cd.uso = case when o.con_factura then 'con_factura' else 'sin_factura' end)),
        '[]'::jsonb),
      'correo', o.vendedor_correo,
      'correo_copia', (select nullif(btrim(f.correo_copia_depositos), '') from public.empresa_fiscal f limit 1));
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'enviado', cp.created_at,
           'fecha_pago', cp.fecha_pago,
           'monto', cp.monto,
           'estado', cp.estado,
           'motivo', cp.motivo_rechazo) order by cp.created_at desc), '[]'::jsonb)
    into v_comprobantes
  from (select * from public.comprobantes_pago where orden_id = o.id order by created_at desc limit 10) cp;

  return jsonb_build_object(
    'folio', o.folio,
    'cliente', o.cliente,
    'vendedor', nullif(o.vendedor, ''),
    'estado', o.estado,
    'fecha_creacion', o.fecha_creacion,
    'fecha_entrega', o.fecha_entrega,
    'total', o.total,
    'pagado', least(v_pagado, o.total),
    'saldo', greatest(o.total - v_pagado, 0),
    'empresa', (select coalesce(e.nombre_comercial, e.razon_social) from public.empresa_fiscal e limit 1),
    'productos', v_productos,
    'encuesta', v_encuesta,
    'pago', v_pago,
    'comprobantes', v_comprobantes,
    'consultado', now()
  );
end;
$$;
revoke execute on function public.seguimiento_orden(uuid) from public;
grant execute on function public.seguimiento_orden(uuid) to anon, authenticated;
