-- =====================================================================
-- comprobantes_prospectos_catalogo.sql — Comprobante de pago desde el enlace,
-- prospectos y catálogo compartible
-- =====================================================================
-- Requiere: seguimiento_publico.sql, cotizaciones.sql, listas_precios.sql,
-- herramientas_vendedor.sql y encuesta_muestras.sql.
--
--  1. Comprobante de pago (comprobantes_pago). En el enlace de seguimiento
--     (/pedido/<token>) el cliente ve la CLABE de la empresa y sube la foto o el PDF de
--     su transferencia, con el monto y la fecha. Va a un espacio PRIVADO (bucket
--     `comprobantes`): solo imagen o PDF, 5 MB máximo, 10 archivos por orden y 3
--     comprobantes en revisión a la vez. El abono NO se registra hasta que el vendedor
--     de la orden o el administrador primario lo confirma (o lo rechaza con motivo).
--     La CLABE, el banco y el titular se capturan en Configuración fiscal.
--       - public.enviar_comprobante_pago(token, archivo, monto, fecha, referencia, nombre, comentario)
--       - public.confirmar_comprobante_pago(id, monto, fecha, metodo)
--       - public.rechazar_comprobante_pago(id, motivo)
--       - public.seguimiento_orden(token) → ahora incluye "pago" y "comprobantes"
--
--  2. Prospectos (prospectos). Cada vendedor lleva sus prospectos por etapa: nuevo,
--     contactado, cotizado, negociación, ganado o perdido (con motivo). Al cotizar a
--     alguien que no está en el catálogo de clientes, la cotización se liga a su
--     prospecto (o se crea uno). Cuando se le hace una orden pasa a "ganado" y queda en
--     el catálogo de clientes. Los nombres sueltos de cotizaciones anteriores se importan.
--       - public.ganar_prospecto(id) → lo pasa al catálogo de clientes sin orden
--
--  3. Catálogo compartible (catalogos_compartidos). Enlace /catalogo/<token> con los
--     productos (todas o algunas categorías), con o sin precios; si se hace para un
--     cliente, con sus precios especiales (listas de precios). El visitante arma una
--     lista y pide cotización (solicitudes_catalogo): se avisa al vendedor y, si no es
--     cliente, se crea su prospecto.
--       - public.catalogo_publico(token)
--       - public.solicitar_desde_catalogo(token, nombre, empresa, telefono, email, mensaje, productos)
--
--  4. public.mis_pendientes(): igual que en encuesta_muestras.sql, más comprobantes por
--     revisar, prospectos por contactar y solicitudes del catálogo. (Versión vigente.)
-- =====================================================================

-- ================================================================== 1. COMPROBANTE DE PAGO

-- Datos para transferencias (se muestran al cliente en su enlace).
alter table public.empresa_fiscal
  add column if not exists banco text,
  add column if not exists clabe text,
  add column if not exists titular_cuenta text;
alter table public.empresa_fiscal drop constraint if exists empresa_fiscal_clabe_chk;
alter table public.empresa_fiscal add constraint empresa_fiscal_clabe_chk
  check (clabe is null or clabe ~ '^[0-9]{18}$');
alter table public.empresa_fiscal drop constraint if exists empresa_fiscal_banco_chk;
alter table public.empresa_fiscal add constraint empresa_fiscal_banco_chk
  check (char_length(coalesce(banco, '')) <= 60 and char_length(coalesce(titular_cuenta, '')) <= 150);

-- Espacio privado: solo imagen o PDF de hasta 5 MB.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('comprobantes', 'comprobantes', false, 5242880,
        array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create table if not exists public.comprobantes_pago (
  id uuid primary key default gen_random_uuid(),
  orden_id uuid not null references public.ordenes(id) on delete cascade,
  archivo text not null unique,
  tipo_archivo text,
  monto numeric(12, 2) not null check (monto > 0),
  fecha_pago date not null,
  referencia text check (referencia is null or char_length(referencia) <= 100),
  nombre text check (nombre is null or char_length(nombre) <= 120),
  comentario text check (comentario is null or char_length(comentario) <= 500),
  estado text not null default 'pendiente' check (estado in ('pendiente', 'confirmado', 'rechazado')),
  motivo_rechazo text check (motivo_rechazo is null or char_length(motivo_rechazo) <= 300),
  pago_id uuid references public.pagos(id) on delete set null,
  revisado_por uuid references public.usuarios(id) on delete set null,
  revisado_at timestamptz,
  created_at timestamptz not null default now(),
  constraint comprobantes_revision_chk check ((estado = 'pendiente') = (revisado_at is null)),
  constraint comprobantes_rechazo_chk check (estado <> 'rechazado' or motivo_rechazo is not null)
);
comment on table public.comprobantes_pago is
  'Comprobantes de transferencia que sube el cliente desde su enlace de seguimiento. El abono se registra al confirmarlo.';
create index if not exists comprobantes_pago_orden on public.comprobantes_pago (orden_id, created_at desc);
create index if not exists comprobantes_pago_pendientes on public.comprobantes_pago (created_at) where estado = 'pendiente';

alter table public.comprobantes_pago enable row level security;
drop policy if exists lectura on public.comprobantes_pago;
create policy lectura on public.comprobantes_pago for select to authenticated
  using ((select private.current_user_role()) = 'admin_secundario' or private.puede_editar_orden(orden_id));
-- Altas y cambios solo por las funciones de abajo.
revoke all on public.comprobantes_pago from anon, authenticated;
grant select on public.comprobantes_pago to authenticated;

-- ¿Se puede subir este archivo? Ruta: <token de seguimiento>/<uuid>.<jpg|png|webp|pdf>,
-- la orden existe, no está cancelada ni liquidada y no pasa de 10 archivos.
-- Va en `public` porque la regla de subida la evalúa el visitante sin sesión (anon), que
-- no tiene acceso al esquema `private`. Solo responde sí o no.
create or replace function public.ruta_comprobante_valida(p_nombre text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_token uuid;
  v_orden uuid;
  v_total numeric;
  v_estado text;
  v_pagado numeric;
  v_archivos integer;
begin
  if p_nombre is null or p_nombre !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp|pdf)$' then
    return false;
  end if;
  v_token := split_part(p_nombre, '/', 1)::uuid;
  select o.id, o.total, eo.nombre into v_orden, v_total, v_estado
  from public.ordenes o
  left join public.estados_orden eo on eo.id = o.estado_id
  where o.token_seguimiento = v_token;
  if v_orden is null or coalesce(v_estado, '') = 'Cancelada' then
    return false;
  end if;
  select coalesce(sum(p.monto), 0) into v_pagado from public.pagos p where p.orden_id = v_orden;
  if v_total - v_pagado <= 0 then
    return false;
  end if;
  select count(*) into v_archivos from storage.objects
  where bucket_id = 'comprobantes' and name like v_token::text || '/%';
  return v_archivos < 10;
end;
$$;
revoke execute on function public.ruta_comprobante_valida(text) from public;
grant execute on function public.ruta_comprobante_valida(text) to anon, authenticated;

-- Quién puede ver el archivo: quien puede ver el comprobante.
create or replace function private.puede_ver_comprobante(p_nombre text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.comprobantes_pago cp
    where cp.archivo = p_nombre
      and (private.current_user_role() = 'admin_secundario' or private.puede_editar_orden(cp.orden_id)))
$$;
revoke execute on function private.puede_ver_comprobante(text) from public, anon;
grant execute on function private.puede_ver_comprobante(text) to authenticated;

drop policy if exists comprobantes_subida on storage.objects;
create policy comprobantes_subida on storage.objects for insert to anon
  with check (bucket_id = 'comprobantes' and public.ruta_comprobante_valida(name));
drop policy if exists comprobantes_lectura on storage.objects;
create policy comprobantes_lectura on storage.objects for select to authenticated
  using (bucket_id = 'comprobantes' and private.puede_ver_comprobante(name));

-- El cliente (sin sesión) registra el comprobante que ya subió.
create or replace function public.enviar_comprobante_pago(
  p_token uuid, p_archivo text, p_monto numeric, p_fecha date,
  p_referencia text default null, p_nombre text default null, p_comentario text default null)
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
  v_id uuid;
begin
  if (select auth.uid()) is not null then
    raise exception 'Con sesión iniciada registra el abono desde la orden; este formulario es para el cliente.' using errcode = '42501';
  end if;
  select ord.id, ord.folio, ord.total, ord.vendedor_id, ord.fecha_creacion, eo.nombre as estado,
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

  insert into public.comprobantes_pago (orden_id, archivo, tipo_archivo, monto, fecha_pago, referencia, nombre, comentario)
  values (o.id, p_archivo, v_tipo, v_monto, p_fecha, v_ref, v_nombre, v_coment)
  returning id into v_id;

  -- Al vendedor de la orden y a los administradores primarios.
  insert into public.notificaciones
    (envio_id, destinatario_id, destinatario_nombre, remitente_id, remitente_nombre, titulo, mensaje, enlace)
  select gen_random_uuid(), u.id, u.nombre, null, 'Aviso automático',
         left(format('Comprobante de pago de %s por $%s', o.folio, to_char(v_monto, 'FM999,999,990.00')), 120),
         left(concat_ws(' ',
           format('%s subió un comprobante de transferencia del %s.', coalesce(v_nombre, o.cliente, 'El cliente'), to_char(p_fecha, 'DD/MM/YYYY')),
           case when v_ref is not null then format('Referencia: %s.', v_ref) end,
           'Revísalo en la orden y confírmalo para registrar el abono.'), 2000),
         '/ordenes/' || o.id
  from public.usuarios u
  join public.roles ro on ro.id = u.rol_id
  where u.estado = 'activo' and (u.id = o.vendedor_id or ro.nombre = 'admin_primario');

  return jsonb_build_object('id', v_id, 'monto', v_monto);
end;
$$;
revoke execute on function public.enviar_comprobante_pago(uuid, text, numeric, date, text, text, text) from public;
grant execute on function public.enviar_comprobante_pago(uuid, text, numeric, date, text, text, text) to anon, authenticated;

-- Confirmar: registra el abono (los triggers de pagos validan el saldo y actualizan el estado de pago).
create or replace function public.confirmar_comprobante_pago(
  p_id uuid, p_monto numeric default null, p_fecha date default null, p_metodo text default 'Transferencia')
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  cp public.comprobantes_pago%rowtype;
  v_monto numeric;
  v_metodo text := coalesce(nullif(btrim(p_metodo), ''), 'Transferencia');
  v_metodo_id uuid;
  v_pago uuid;
begin
  select * into cp from public.comprobantes_pago where id = p_id for update;
  if not found or not private.puede_editar_orden(cp.orden_id) then
    raise exception 'Comprobante no encontrado o sin permiso para confirmarlo' using errcode = '42501';
  end if;
  if cp.estado <> 'pendiente' then
    raise exception 'El comprobante ya fue %', cp.estado;
  end if;
  v_monto := round(coalesce(p_monto, cp.monto), 2);
  if v_monto <= 0 then
    raise exception 'El monto debe ser mayor a cero';
  end if;
  select id into v_metodo_id from public.metodos_pago where nombre = v_metodo;
  if v_metodo_id is null then
    raise exception 'Método de pago no válido: %', v_metodo;
  end if;

  insert into public.pagos (orden_id, fecha, monto, metodo_pago, metodo_pago_id, referencia)
  values (cp.orden_id, coalesce(p_fecha, cp.fecha_pago), v_monto, v_metodo, v_metodo_id,
          left(coalesce(cp.referencia, 'Comprobante en línea'), 100))
  returning id into v_pago;

  update public.comprobantes_pago
     set estado = 'confirmado', pago_id = v_pago, revisado_por = private.mi_usuario_id(), revisado_at = now()
   where id = p_id;
  return v_pago;
end;
$$;
revoke execute on function public.confirmar_comprobante_pago(uuid, numeric, date, text) from public, anon;
grant execute on function public.confirmar_comprobante_pago(uuid, numeric, date, text) to authenticated;

create or replace function public.rechazar_comprobante_pago(p_id uuid, p_motivo text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  cp public.comprobantes_pago%rowtype;
  v_motivo text := nullif(btrim(coalesce(p_motivo, '')), '');
begin
  select * into cp from public.comprobantes_pago where id = p_id for update;
  if not found or not private.puede_editar_orden(cp.orden_id) then
    raise exception 'Comprobante no encontrado o sin permiso para revisarlo' using errcode = '42501';
  end if;
  if cp.estado <> 'pendiente' then
    raise exception 'El comprobante ya fue %', cp.estado;
  end if;
  if v_motivo is null then
    raise exception 'Escribe el motivo: el cliente lo verá en su enlace';
  end if;
  update public.comprobantes_pago
     set estado = 'rechazado', motivo_rechazo = left(v_motivo, 300),
         revisado_por = private.mi_usuario_id(), revisado_at = now()
   where id = p_id;
end;
$$;
revoke execute on function public.rechazar_comprobante_pago(uuid, text) from public, anon;
grant execute on function public.rechazar_comprobante_pago(uuid, text) to authenticated;

-- Seguimiento: igual que en encuesta_muestras.sql, más "pago" (datos para transferir,
-- solo con saldo) y "comprobantes" (lo que ha enviado el cliente y cómo va).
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
  select ord.id, ord.folio, ord.fecha_creacion, ord.fecha_entrega, ord.total, ord.anticipo,
         coalesce(c.nombre_comercial, c.razon_social) as cliente,
         eo.nombre as estado,
         split_part(trim(coalesce(u.nombre, '')), ' ', 1) as vendedor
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

  -- Datos para transferir: solo si hay saldo y la empresa capturó su CLABE.
  if coalesce(o.estado, '') <> 'Cancelada' and o.total - v_pagado > 0 then
    select jsonb_build_object('banco', f.banco, 'clabe', f.clabe, 'titular', coalesce(f.titular_cuenta, f.razon_social))
      into v_pago
    from public.empresa_fiscal f where f.clabe is not null limit 1;
    v_pago := coalesce(v_pago, '{}'::jsonb) || jsonb_build_object('acepta_comprobantes', true);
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

-- ================================================================== 2. PROSPECTOS
create table if not exists public.prospectos (
  id uuid primary key default gen_random_uuid(),
  nombre text not null check (char_length(nombre) between 1 and 200),
  contacto text check (contacto is null or char_length(contacto) <= 120),
  telefono text check (telefono is null or char_length(telefono) <= 40),
  email text check (email is null or char_length(email) <= 160),
  origen text not null default 'otro'
    check (origen in ('recomendacion', 'redes', 'sitio_web', 'visita', 'llamada', 'expo', 'catalogo', 'cotizacion', 'otro')),
  interes text check (interes is null or char_length(interes) <= 500),
  valor_estimado numeric(12, 2) check (valor_estimado is null or valor_estimado >= 0),
  etapa text not null default 'nuevo'
    check (etapa in ('nuevo', 'contactado', 'cotizado', 'negociacion', 'ganado', 'perdido')),
  motivo_perdida text
    check (motivo_perdida in ('precio', 'tiempo_entrega', 'competencia', 'sin_respuesta', 'sin_presupuesto', 'calidad', 'otro')),
  nota_perdida text check (nota_perdida is null or char_length(nota_perdida) <= 300),
  proximo_contacto date,
  notas text check (notas is null or char_length(notas) <= 1000),
  vendedor_id uuid not null default private.mi_usuario_id() references public.usuarios(id),
  cliente_id uuid references public.clientes(id) on delete set null,
  orden_id uuid references public.ordenes(id) on delete set null,
  etapa_at timestamptz not null default now(),
  cerrado_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint prospectos_perdida_chk check ((etapa = 'perdido') = (motivo_perdida is not null)),
  constraint prospectos_cierre_chk check ((etapa in ('ganado', 'perdido')) = (cerrado_at is not null))
);
comment on table public.prospectos is
  'Posibles clientes de cada vendedor, por etapa (nuevo → contactado → cotizado → negociación → ganado/perdido).';
create index if not exists prospectos_vendedor on public.prospectos (vendedor_id, etapa);
create index if not exists prospectos_nombre on public.prospectos (upper(nombre));
-- Un solo prospecto abierto por nombre para cada vendedor.
create unique index if not exists prospectos_abierto_uk on public.prospectos (vendedor_id, upper(nombre))
  where etapa not in ('ganado', 'perdido');

create or replace function private.preparar_prospecto()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.nombre := regexp_replace(btrim(coalesce(new.nombre, '')), '\s+', ' ', 'g');
  new.contacto := nullif(btrim(coalesce(new.contacto, '')), '');
  new.telefono := nullif(btrim(coalesce(new.telefono, '')), '');
  new.email := nullif(lower(btrim(coalesce(new.email, ''))), '');
  new.interes := nullif(btrim(coalesce(new.interes, '')), '');
  new.notas := nullif(btrim(coalesce(new.notas, '')), '');
  new.nota_perdida := nullif(btrim(coalesce(new.nota_perdida, '')), '');
  if new.nombre = '' then
    raise exception 'Indica el nombre del prospecto';
  end if;

  if tg_op = 'INSERT' then
    -- Quien ya es cliente se atiende desde Historial de clientes.
    if new.etapa <> 'ganado' and new.origen not in ('cotizacion', 'catalogo') and exists (
         select 1 from public.clientes c
         where upper(btrim(c.razon_social)) = upper(new.nombre) or upper(btrim(c.nombre_comercial)) = upper(new.nombre)) then
      raise exception '"%" ya está en el catálogo de clientes; búscalo en Historial de clientes.', new.nombre;
    end if;
  elsif new.etapa is distinct from old.etapa then
    new.etapa_at := now();
  end if;

  if new.etapa in ('ganado', 'perdido') then
    if tg_op = 'UPDATE' and old.etapa is distinct from new.etapa then
      new.cerrado_at := now();
    end if;
    new.cerrado_at := coalesce(new.cerrado_at, now());
  else
    new.cerrado_at := null;
  end if;

  if new.etapa <> 'perdido' then
    new.motivo_perdida := null;
    new.nota_perdida := null;
  elsif new.motivo_perdida is null then
    raise exception 'Indica por qué se perdió el prospecto';
  end if;

  -- Ganado: se liga a su ficha del catálogo de clientes.
  if new.etapa = 'ganado' and new.cliente_id is null then
    select c.id into new.cliente_id from public.clientes c
    where upper(btrim(c.razon_social)) = upper(new.nombre) or upper(btrim(c.nombre_comercial)) = upper(new.nombre)
    order by c.created_at limit 1;
  end if;

  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists trg_preparar_prospecto on public.prospectos;
create trigger trg_preparar_prospecto before insert or update on public.prospectos
  for each row execute function private.preparar_prospecto();

alter table public.prospectos enable row level security;
drop policy if exists lectura on public.prospectos;
create policy lectura on public.prospectos for select to authenticated
  using ((select private.current_user_role()) in ('admin_primario', 'admin_secundario')
         or vendedor_id = (select private.mi_usuario_id()));
drop policy if exists alta on public.prospectos;
create policy alta on public.prospectos for insert to authenticated
  with check ((select private.current_user_role()) = 'admin_primario'
              or ((select private.current_user_role()) in ('admin_secundario', 'vendedor')
                  and vendedor_id = (select private.mi_usuario_id())));
drop policy if exists edicion on public.prospectos;
create policy edicion on public.prospectos for update to authenticated
  using ((select private.current_user_role()) = 'admin_primario' or vendedor_id = (select private.mi_usuario_id()))
  with check ((select private.current_user_role()) = 'admin_primario' or vendedor_id = (select private.mi_usuario_id()));
drop policy if exists baja on public.prospectos;
create policy baja on public.prospectos for delete to authenticated
  using ((select private.current_user_role()) = 'admin_primario'
         or (vendedor_id = (select private.mi_usuario_id()) and etapa <> 'ganado'));
revoke all on public.prospectos from anon, authenticated;
grant select, insert, update, delete on public.prospectos to authenticated;

-- Cotizaciones ligadas a su prospecto.
alter table public.cotizaciones
  add column if not exists prospecto_id uuid references public.prospectos(id) on delete set null;
create index if not exists cotizaciones_prospecto on public.cotizaciones (prospecto_id);

-- Importa los nombres sueltos de cotizaciones anteriores (una vez; no repite los ya importados).
with grupos as (
  select q.vendedor_id, upper(btrim(q.cliente_nombre)) as clave,
         (array_agg(btrim(q.cliente_nombre) order by q.created_at desc))[1] as nombre,
         (array_agg(q.cliente_telefono order by q.created_at desc) filter (where q.cliente_telefono is not null))[1] as telefono,
         (array_agg(q.cliente_email order by q.created_at desc) filter (where q.cliente_email is not null))[1] as email,
         min(q.created_at) as creado,
         bool_or(q.estado = 'convertida') as ganado,
         (array_agg(q.orden_id order by q.cerrada_at desc nulls last) filter (where q.estado = 'convertida'))[1] as orden_id,
         bool_or(q.estado = 'aceptada') as aceptada,
         bool_or(q.estado in ('borrador', 'enviada') and q.vigencia >= current_date) as abierta,
         bool_or(q.estado = 'rechazada') as rechazada,
         (array_agg(q.motivo_rechazo order by q.cerrada_at desc nulls last) filter (where q.motivo_rechazo is not null))[1] as motivo,
         max(coalesce(q.cerrada_at, q.updated_at, q.created_at)) as cerrado
  from public.cotizaciones q
  where q.cliente_id is null and q.prospecto_id is null and btrim(coalesce(q.cliente_nombre, '')) <> ''
  group by q.vendedor_id, upper(btrim(q.cliente_nombre))
)
insert into public.prospectos
  (nombre, telefono, email, origen, etapa, motivo_perdida, nota_perdida, vendedor_id, orden_id, cliente_id,
   created_at, etapa_at, cerrado_at)
select g.nombre, g.telefono, g.email, 'cotizacion',
       case when g.ganado then 'ganado' when g.aceptada then 'negociacion' when g.abierta then 'cotizado' else 'perdido' end,
       case when g.ganado or g.aceptada or g.abierta then null when g.rechazada then 'otro' else 'sin_respuesta' end,
       case when not (g.ganado or g.aceptada or g.abierta) then
         left(coalesce(g.motivo, case when g.rechazada then 'Rechazó la cotización' else 'La cotización venció sin respuesta' end), 300) end,
       g.vendedor_id, g.orden_id, (select o.cliente_id from public.ordenes o where o.id = g.orden_id),
       g.creado, g.cerrado,
       case when g.ganado or not (g.aceptada or g.abierta) then g.cerrado end
from grupos g
where not exists (select 1 from public.prospectos p
                  where p.vendedor_id = g.vendedor_id and upper(p.nombre) = g.clave);

update public.cotizaciones q
   set prospecto_id = p.id
  from public.prospectos p
 where q.cliente_id is null and q.prospecto_id is null
   and p.vendedor_id = q.vendedor_id and upper(p.nombre) = upper(btrim(q.cliente_nombre));

-- Al guardar una cotización para alguien que no es cliente: se liga a su prospecto (o se crea).
create or replace function private.ligar_cotizacion_prospecto()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if new.cliente_id is not null then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.prospecto_id is not null
     and upper(btrim(new.cliente_nombre)) = upper(btrim(old.cliente_nombre)) then
    return new;
  end if;

  v_id := case when tg_op = 'INSERT' then new.prospecto_id end;
  if v_id is null then
    select p.id into v_id from public.prospectos p
    where p.vendedor_id = new.vendedor_id and upper(p.nombre) = upper(btrim(new.cliente_nombre))
    order by (p.etapa not in ('ganado', 'perdido')) desc, p.created_at desc
    limit 1;
  end if;

  if v_id is null then
    insert into public.prospectos (nombre, telefono, email, origen, etapa, vendedor_id)
    values (btrim(new.cliente_nombre), new.cliente_telefono, new.cliente_email, 'cotizacion', 'cotizado', new.vendedor_id)
    returning id into v_id;
  else
    -- Si se había perdido y vuelve a pedir cotización, se reactiva.
    update public.prospectos
       set etapa = case when etapa in ('nuevo', 'contactado', 'perdido') then 'cotizado' else etapa end,
           telefono = coalesce(telefono, new.cliente_telefono),
           email = coalesce(email, new.cliente_email)
     where id = v_id;
  end if;
  new.prospecto_id := v_id;
  return new;
end;
$$;
drop trigger if exists trg_cotizacion_prospecto on public.cotizaciones;
create trigger trg_cotizacion_prospecto before insert or update of cliente_nombre, cliente_id on public.cotizaciones
  for each row execute function private.ligar_cotizacion_prospecto();

-- Aceptada → negociación; convertida en orden → ganado.
create or replace function private.avanzar_prospecto_por_cotizacion()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.prospecto_id is null or new.estado is not distinct from old.estado then
    return null;
  end if;
  if new.estado = 'aceptada' then
    update public.prospectos set etapa = 'negociacion'
     where id = new.prospecto_id and etapa in ('nuevo', 'contactado', 'cotizado');
  elsif new.estado = 'convertida' then
    update public.prospectos
       set etapa = 'ganado',
           orden_id = coalesce(orden_id, new.orden_id),
           cliente_id = coalesce(cliente_id, (select o.cliente_id from public.ordenes o where o.id = new.orden_id))
     where id = new.prospecto_id and etapa <> 'ganado';
  end if;
  return null;
end;
$$;
drop trigger if exists trg_cotizacion_avanza_prospecto on public.cotizaciones;
create trigger trg_cotizacion_avanza_prospecto after update of estado on public.cotizaciones
  for each row execute function private.avanzar_prospecto_por_cotizacion();

-- Una orden para alguien que era prospecto (con o sin cotización) lo gana.
create or replace function private.ganar_prospecto_por_orden()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.cliente_id is null then
    return null;
  end if;
  update public.prospectos p
     set etapa = 'ganado', cliente_id = new.cliente_id, orden_id = coalesce(p.orden_id, new.id)
    from public.clientes c
   where c.id = new.cliente_id and p.etapa <> 'ganado'
     and (upper(p.nombre) = upper(btrim(c.razon_social)) or upper(p.nombre) = upper(btrim(c.nombre_comercial)));
  return null;
end;
$$;
drop trigger if exists trg_orden_gana_prospecto on public.ordenes;
create trigger trg_orden_gana_prospecto after insert on public.ordenes
  for each row execute function private.ganar_prospecto_por_orden();

-- Ganado sin orden: lo pasa al catálogo de clientes (o lo liga si ya existe).
create or replace function public.ganar_prospecto(p_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  p public.prospectos%rowtype;
  v_cliente uuid;
begin
  select * into p from public.prospectos where id = p_id for update;
  if not found or not (private.current_user_role() = 'admin_primario'
                       or (private.current_user_role() in ('admin_secundario', 'vendedor') and p.vendedor_id = private.mi_usuario_id())) then
    raise exception 'Prospecto no encontrado o sin permiso' using errcode = '42501';
  end if;
  v_cliente := p.cliente_id;
  if v_cliente is null then
    select c.id into v_cliente from public.clientes c
    where upper(btrim(c.razon_social)) = upper(p.nombre) or upper(btrim(c.nombre_comercial)) = upper(p.nombre)
    order by c.created_at limit 1;
  end if;
  if v_cliente is null then
    insert into public.clientes (razon_social, contacto, telefono, email, notas)
    values (p.nombre, p.contacto, p.telefono, p.email, left(concat_ws(' ', 'Alta desde prospectos.', p.interes), 1000))
    returning id into v_cliente;
  end if;
  update public.prospectos set etapa = 'ganado', cliente_id = v_cliente where id = p_id;
  return v_cliente;
end;
$$;
revoke execute on function public.ganar_prospecto(uuid) from public, anon;
grant execute on function public.ganar_prospecto(uuid) to authenticated;

-- ================================================================== 3. CATÁLOGO COMPARTIBLE
create table if not exists public.catalogos_compartidos (
  id uuid primary key default gen_random_uuid(),
  token uuid not null unique default gen_random_uuid(),
  titulo text not null check (char_length(titulo) between 1 and 120),
  mensaje text check (mensaje is null or char_length(mensaje) <= 500),
  cliente_id uuid references public.clientes(id) on delete set null,
  mostrar_precios boolean not null default true,
  categorias uuid[],
  solo_con_foto boolean not null default false,
  activo boolean not null default true,
  vence_el date,
  vendedor_id uuid not null default private.mi_usuario_id() references public.usuarios(id),
  vistas integer not null default 0,
  ultima_vista_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.catalogos_compartidos is
  'Enlaces /catalogo/<token> con productos (y precios, opcionalmente los de un cliente) para mandar a clientes y prospectos.';
create index if not exists catalogos_compartidos_vendedor on public.catalogos_compartidos (vendedor_id);

alter table public.catalogos_compartidos enable row level security;
drop policy if exists lectura on public.catalogos_compartidos;
create policy lectura on public.catalogos_compartidos for select to authenticated
  using ((select private.current_user_role()) in ('admin_primario', 'admin_secundario')
         or vendedor_id = (select private.mi_usuario_id()));
drop policy if exists alta on public.catalogos_compartidos;
create policy alta on public.catalogos_compartidos for insert to authenticated
  with check ((select private.current_user_role()) in ('admin_primario', 'admin_secundario', 'vendedor')
              and vendedor_id = (select private.mi_usuario_id()));
drop policy if exists edicion on public.catalogos_compartidos;
create policy edicion on public.catalogos_compartidos for update to authenticated
  using ((select private.current_user_role()) = 'admin_primario' or vendedor_id = (select private.mi_usuario_id()))
  with check ((select private.current_user_role()) = 'admin_primario' or vendedor_id = (select private.mi_usuario_id()));
drop policy if exists baja on public.catalogos_compartidos;
create policy baja on public.catalogos_compartidos for delete to authenticated
  using ((select private.current_user_role()) = 'admin_primario' or vendedor_id = (select private.mi_usuario_id()));
revoke all on public.catalogos_compartidos from anon, authenticated;
grant select, insert, delete on public.catalogos_compartidos to authenticated;
grant update (titulo, mensaje, cliente_id, mostrar_precios, categorias, solo_con_foto, activo, vence_el, token, updated_at)
  on public.catalogos_compartidos to authenticated;

create table if not exists public.solicitudes_catalogo (
  id uuid primary key default gen_random_uuid(),
  catalogo_id uuid not null references public.catalogos_compartidos(id) on delete cascade,
  vendedor_id uuid not null references public.usuarios(id),
  prospecto_id uuid references public.prospectos(id) on delete set null,
  cliente_id uuid references public.clientes(id) on delete set null,
  nombre text not null check (char_length(nombre) between 1 and 120),
  empresa text check (empresa is null or char_length(empresa) <= 200),
  telefono text check (telefono is null or char_length(telefono) <= 40),
  email text check (email is null or char_length(email) <= 160),
  mensaje text check (mensaje is null or char_length(mensaje) <= 1000),
  productos jsonb not null check (jsonb_typeof(productos) = 'array'),
  piezas integer not null default 0,
  atendida_at timestamptz,
  created_at timestamptz not null default now()
);
comment on table public.solicitudes_catalogo is
  'Pedidos de cotización que llegan desde un catálogo compartido.';
create index if not exists solicitudes_catalogo_vendedor on public.solicitudes_catalogo (vendedor_id, created_at desc);

alter table public.solicitudes_catalogo enable row level security;
drop policy if exists lectura on public.solicitudes_catalogo;
create policy lectura on public.solicitudes_catalogo for select to authenticated
  using ((select private.current_user_role()) in ('admin_primario', 'admin_secundario')
         or vendedor_id = (select private.mi_usuario_id()));
drop policy if exists edicion on public.solicitudes_catalogo;
create policy edicion on public.solicitudes_catalogo for update to authenticated
  using ((select private.current_user_role()) = 'admin_primario' or vendedor_id = (select private.mi_usuario_id()))
  with check ((select private.current_user_role()) = 'admin_primario' or vendedor_id = (select private.mi_usuario_id()));
revoke all on public.solicitudes_catalogo from anon, authenticated;
grant select on public.solicitudes_catalogo to authenticated;
grant update (atendida_at) on public.solicitudes_catalogo to authenticated;

-- Productos visibles de un catálogo, con su precio (el del cliente si el catálogo es para uno).
create or replace function private.productos_catalogo(p_catalogo uuid)
returns table (
  id uuid, nombre text, categoria text, tipo_prenda text, imagen_url text, composicion text, incluye text,
  tallas text[], colores text[], precio_base numeric, precio numeric, escalas jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  with cat as (
    select * from public.catalogos_compartidos where id = p_catalogo
  ),
  general as (
    select pc.descuento_pct from public.precios_cliente pc, cat
    where pc.cliente_id = cat.cliente_id and pc.producto_id is null
      and (pc.vigente_hasta is null or pc.vigente_hasta >= (private.ahora_local())::date)
    limit 1
  ),
  base as (
    select p.*, cp.nombre as categoria_nombre,
           (select min(v.precio) from public.variantes_producto v where v.producto_id = p.id and v.precio > 0) as desde
    from public.productos p
    cross join cat
    left join public.categorias_producto cp on cp.id = p.categoria_id
    where (cat.categorias is null or p.categoria_id = any (cat.categorias))
      and (not cat.solo_con_foto or p.imagen_url is not null)
  )
  select b.id, b.nombre, b.categoria_nombre, b.tipo_prenda, b.imagen_url, b.composicion, b.incluye,
         coalesce((select array_agg(distinct v.talla) from public.variantes_producto v
                   where v.producto_id = b.id and btrim(coalesce(v.talla, '')) <> ''), '{}'),
         coalesce((select array_agg(distinct v.color) from public.variantes_producto v
                   where v.producto_id = b.id and btrim(coalesce(v.color, '')) <> ''), '{}'),
         case when cat.mostrar_precios then b.desde end,
         case when not cat.mostrar_precios or b.desde is null then null
              when pc.precio is not null then pc.precio
              when coalesce(pc.descuento_pct, (select descuento_pct from general), 0) > 0
                then round(b.desde * (1 - coalesce(pc.descuento_pct, (select descuento_pct from general)) / 100), 2)
              else b.desde end,
         case when cat.mostrar_precios then coalesce((
           select jsonb_agg(jsonb_build_object('min', e.cantidad_min, 'pct', e.descuento_pct) order by e.cantidad_min)
           from public.escalas_mayoreo e
           where e.producto_id = b.id
              or (e.producto_id is null and not exists (select 1 from public.escalas_mayoreo e2 where e2.producto_id = b.id))
         ), '[]'::jsonb) else '[]'::jsonb end
  from base b
  cross join cat
  left join lateral (
    select x.precio, x.descuento_pct from public.precios_cliente x
    where x.cliente_id = cat.cliente_id and x.producto_id = b.id
      and (x.vigente_hasta is null or x.vigente_hasta >= (private.ahora_local())::date)
    limit 1
  ) pc on true
  order by b.categoria_nombre nulls last, b.nombre
$$;
revoke execute on function private.productos_catalogo(uuid) from public, anon;

create or replace function public.catalogo_publico(p_token uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.catalogos_compartidos%rowtype;
  v_hoy date := (private.ahora_local())::date;
  v_vendedor text;
  v_empresa text := (select coalesce(f.nombre_comercial, f.razon_social) from public.empresa_fiscal f limit 1);
begin
  if p_token is null then
    return null;
  end if;
  select * into c from public.catalogos_compartidos where token = p_token;
  if not found then
    return null;
  end if;
  select split_part(trim(coalesce(u.nombre, '')), ' ', 1) into v_vendedor from public.usuarios u where u.id = c.vendedor_id;

  if not c.activo or (c.vence_el is not null and c.vence_el < v_hoy) then
    return jsonb_build_object('disponible', false, 'empresa', v_empresa, 'vendedor', nullif(v_vendedor, ''));
  end if;

  -- Solo cuenta si lo abre alguien sin sesión.
  if (select auth.uid()) is null then
    update public.catalogos_compartidos set vistas = vistas + 1, ultima_vista_at = now() where id = c.id;
  end if;

  return jsonb_build_object(
    'disponible', true,
    'empresa', v_empresa,
    'titulo', c.titulo,
    'mensaje', c.mensaje,
    'cliente', (select coalesce(cl.nombre_comercial, cl.razon_social) from public.clientes cl where cl.id = c.cliente_id),
    'vendedor', nullif(v_vendedor, ''),
    'mostrar_precios', c.mostrar_precios,
    'vence_el', c.vence_el,
    'productos', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', p.id, 'nombre', p.nombre, 'categoria', p.categoria, 'tipo_prenda', p.tipo_prenda,
               'imagen_url', p.imagen_url, 'composicion', p.composicion, 'incluye', p.incluye,
               'tallas', to_jsonb(p.tallas), 'colores', to_jsonb(p.colores),
               'precio_base', p.precio_base, 'precio', p.precio, 'escalas', p.escalas)), '[]'::jsonb)
      from private.productos_catalogo(c.id) p)
  );
end;
$$;
revoke execute on function public.catalogo_publico(uuid) from public;
grant execute on function public.catalogo_publico(uuid) to anon, authenticated;

-- El visitante pide cotización de lo que eligió.
create or replace function public.solicitar_desde_catalogo(
  p_token uuid, p_nombre text, p_empresa text, p_telefono text, p_email text, p_mensaje text, p_productos jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.catalogos_compartidos%rowtype;
  v_hoy date := (private.ahora_local())::date;
  v_nombre text := nullif(regexp_replace(btrim(coalesce(p_nombre, '')), '\s+', ' ', 'g'), '');
  v_empresa text := nullif(regexp_replace(btrim(coalesce(p_empresa, '')), '\s+', ' ', 'g'), '');
  v_tel text := nullif(btrim(coalesce(p_telefono, '')), '');
  v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_mensaje text := nullif(btrim(coalesce(p_mensaje, '')), '');
  v_quien text;
  v_cliente uuid;
  v_prospecto uuid;
  v_lista jsonb := '[]'::jsonb;
  v_item jsonb;
  v_prod record;
  v_cant integer;
  v_piezas integer := 0;
  v_id uuid;
  v_destino uuid;
begin
  if (select auth.uid()) is not null then
    raise exception 'Este formulario es para el cliente; con sesión iniciada haz la cotización desde el sistema.' using errcode = '42501';
  end if;
  select * into c from public.catalogos_compartidos where token = p_token for update;
  if not found or not c.activo or (c.vence_el is not null and c.vence_el < v_hoy) then
    raise exception 'Este catálogo ya no está disponible';
  end if;
  if v_nombre is null then
    raise exception 'Escribe tu nombre';
  end if;
  if v_tel is null and v_email is null then
    raise exception 'Déjanos un teléfono o un correo para enviarte la cotización';
  end if;
  if v_tel is not null and v_tel !~ '^[0-9 +()-]{7,20}$' then
    raise exception 'Revisa el teléfono';
  end if;
  if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Revisa el correo';
  end if;
  if char_length(v_nombre) > 120 or char_length(coalesce(v_empresa, '')) > 200 or char_length(coalesce(v_mensaje, '')) > 1000 then
    raise exception 'Algún dato es demasiado largo';
  end if;
  if jsonb_typeof(p_productos) is distinct from 'array' or jsonb_array_length(p_productos) = 0 then
    raise exception 'Elige al menos un producto';
  end if;
  if jsonb_array_length(p_productos) > 30 then
    raise exception 'Máximo 30 productos por solicitud';
  end if;
  -- Freno contra envíos repetidos.
  if (select count(*) from public.solicitudes_catalogo s where s.catalogo_id = c.id and s.created_at > now() - interval '1 day') >= 20 then
    raise exception 'Recibimos muchas solicitudes de este catálogo hoy; escríbele directamente a tu asesor.';
  end if;
  if v_tel is not null and (select count(*) from public.solicitudes_catalogo s
                            where s.telefono = v_tel and s.created_at > now() - interval '1 hour') >= 3 then
    raise exception 'Ya recibimos tus solicitudes; en breve te contactamos.';
  end if;

  for v_item in select * from jsonb_array_elements(p_productos) loop
    v_cant := case when (v_item ->> 'cantidad') ~ '^[0-9]{1,6}$' then (v_item ->> 'cantidad')::integer end;
    if v_cant is null or v_cant < 1 then
      raise exception 'Revisa las cantidades (mínimo 1 pieza)';
    end if;
    select p.id, p.nombre, p.precio into v_prod
    from private.productos_catalogo(c.id) p
    where p.id::text = v_item ->> 'producto_id';
    if not found then
      raise exception 'Uno de los productos ya no está en el catálogo';
    end if;
    v_piezas := v_piezas + v_cant;
    v_lista := v_lista || jsonb_build_object(
      'producto_id', v_prod.id, 'nombre', v_prod.nombre, 'cantidad', v_cant, 'precio', v_prod.precio,
      'talla', left(nullif(btrim(coalesce(v_item ->> 'talla', '')), ''), 40),
      'color', left(nullif(btrim(coalesce(v_item ->> 'color', '')), ''), 60));
  end loop;

  v_quien := coalesce(v_empresa, v_nombre);
  -- ¿Es cliente? (el del catálogo o uno del catálogo de clientes con ese nombre)
  v_cliente := c.cliente_id;
  if v_cliente is null then
    select cl.id into v_cliente from public.clientes cl
    where upper(btrim(cl.razon_social)) = upper(v_quien) or upper(btrim(cl.nombre_comercial)) = upper(v_quien)
    order by cl.created_at limit 1;
  end if;

  -- Si no, es prospecto del vendedor del catálogo.
  if v_cliente is null then
    select p.id into v_prospecto from public.prospectos p
    where p.vendedor_id = c.vendedor_id and upper(p.nombre) = upper(v_quien) and p.etapa not in ('ganado', 'perdido');
    if v_prospecto is null then
      insert into public.prospectos (nombre, contacto, telefono, email, origen, etapa, interes, vendedor_id)
      values (v_quien, case when v_empresa is not null then v_nombre end, v_tel, v_email, 'catalogo', 'nuevo',
              left((select string_agg(format('%s × %s', x ->> 'cantidad', x ->> 'nombre'), ', ') from jsonb_array_elements(v_lista) x), 500),
              c.vendedor_id)
      returning id into v_prospecto;
    else
      update public.prospectos
         set telefono = coalesce(telefono, v_tel), email = coalesce(email, v_email),
             contacto = coalesce(contacto, case when v_empresa is not null then v_nombre end)
       where id = v_prospecto;
    end if;
  end if;

  insert into public.solicitudes_catalogo
    (catalogo_id, vendedor_id, prospecto_id, cliente_id, nombre, empresa, telefono, email, mensaje, productos, piezas)
  values (c.id, c.vendedor_id, v_prospecto, v_cliente, v_nombre, v_empresa, v_tel, v_email, v_mensaje, v_lista, v_piezas)
  returning id into v_id;

  -- Aviso al vendedor del catálogo (o, si ya no está activo, a los administradores primarios).
  select u.id into v_destino from public.usuarios u where u.id = c.vendedor_id and u.estado = 'activo';
  insert into public.notificaciones
    (envio_id, destinatario_id, destinatario_nombre, remitente_id, remitente_nombre, titulo, mensaje, enlace)
  select gen_random_uuid(), u.id, u.nombre, null, 'Aviso automático',
         left(format('%s pidió cotización desde el catálogo', v_quien), 120),
         left(concat_ws(' ',
           format('%s producto(s), %s pieza(s) del catálogo "%s".', jsonb_array_length(v_lista), v_piezas, c.titulo),
           case when v_prospecto is not null then 'Se agregó a tus prospectos.' end,
           concat_ws(' · ', v_tel, v_email),
           case when v_mensaje is not null then format('Mensaje: "%s"', left(v_mensaje, 300)) end), 2000),
         '/catalogos/compartidos'
  from public.usuarios u
  join public.roles ro on ro.id = u.rol_id
  where u.estado = 'activo'
    and ((v_destino is not null and u.id = v_destino) or (v_destino is null and ro.nombre = 'admin_primario'));

  return jsonb_build_object('id', v_id, 'productos', jsonb_array_length(v_lista), 'piezas', v_piezas);
end;
$$;
revoke execute on function public.solicitar_desde_catalogo(uuid, text, text, text, text, text, jsonb) from public;
grant execute on function public.solicitar_desde_catalogo(uuid, text, text, text, text, text, jsonb) to anon, authenticated;

-- ================================================================== 4. MIS PENDIENTES
-- Igual que en encuesta_muestras.sql, con comprobantes, prospectos y solicitudes del catálogo.
create or replace function public.mis_pendientes()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_yo uuid := private.mi_usuario_id();
  v_rol text := coalesce(private.current_user_role(), '');
  v_hoy date := (private.ahora_local())::date;
  v_items jsonb := '[]'::jsonb;
begin
  if v_yo is null or v_rol not in ('admin_primario', 'admin_secundario', 'vendedor') then
    return '[]'::jsonb;
  end if;

  with
  -- Seguimientos programados en la bitácora que ya tocan (último contacto propio con el cliente).
  seguimientos as (
    select 'seguimiento'::text as tipo,
           case when k.proximo_contacto < v_hoy then 1 else 2 end as prioridad,
           format('Contactar a %s', coalesce(c.nombre_comercial, c.razon_social)) as titulo,
           concat_ws(' · ',
             case when k.proximo_contacto < v_hoy then format('programado hace %s día(s)', v_hoy - k.proximo_contacto) else 'programado para hoy' end,
             left(k.notas, 140)) as detalle,
           k.proximo_contacto as fecha,
           '/clientes/historial/' || k.cliente_id as enlace,
           'Ver cliente'::text as accion,
           null::numeric as monto
    from public.contactos_cliente k
    join public.clientes c on c.id = k.cliente_id
    where k.usuario_id = v_yo
      and k.proximo_contacto between v_hoy - 60 and v_hoy
      and not exists (select 1 from public.contactos_cliente k2
                      where k2.cliente_id = k.cliente_id and k2.usuario_id = v_yo and k2.fecha > k.fecha)
  ),
  -- Una sola entrada por cotización: la situación más importante.
  cot as (
    select q.*,
           case
             when q.estado = 'aceptada' and q.orden_id is null then 'cot_aceptada'
             when q.estado = 'enviada' and q.respuesta_tipo = 'cambios' and q.updated_at <= q.respuesta_at then 'cot_cambios'
             when q.estado in ('borrador', 'enviada') and q.vigencia between v_hoy and v_hoy + 3 then 'cot_por_vencer'
             when q.estado = 'enviada' and q.vigencia >= v_hoy and q.respuesta_at is null
                  and coalesce(q.enviada_at, q.created_at) < now() - interval '3 days' then 'cot_sin_respuesta'
             when q.estado = 'borrador' and q.vigencia >= v_hoy and q.created_at < now() - interval '1 day' then 'cot_sin_enviar'
           end as situacion
    from public.cotizaciones q
    where q.vendedor_id = v_yo and q.estado in ('borrador', 'enviada', 'aceptada')
  ),
  cotizaciones as (
    select cot.situacion as tipo,
           case cot.situacion when 'cot_aceptada' then 1 when 'cot_cambios' then 1 when 'cot_por_vencer' then 2 else 3 end as prioridad,
           case cot.situacion
             when 'cot_aceptada' then format('%s aceptó la cotización %s', cot.cliente_nombre, cot.folio)
             when 'cot_cambios' then format('%s pidió cambios a %s', cot.cliente_nombre, cot.folio)
             when 'cot_por_vencer' then format('Vence la cotización %s (%s)', cot.folio, cot.cliente_nombre)
             when 'cot_sin_respuesta' then format('Sin respuesta: %s (%s)', cot.folio, cot.cliente_nombre)
             else format('Cotización sin enviar: %s (%s)', cot.folio, cot.cliente_nombre)
           end as titulo,
           case cot.situacion
             when 'cot_aceptada' then concat_ws(' · ', 'conviértela en orden', case when cot.respuesta_nombre is not null then 'aceptó ' || cot.respuesta_nombre end)
             when 'cot_cambios' then left(cot.respuesta_comentario, 200)
             when 'cot_por_vencer' then case when cot.vigencia = v_hoy then 'vence hoy' else format('vence en %s día(s)', cot.vigencia - v_hoy) end
                                         || case when cot.veces_vista > 0 then format(' · la vio %s vez(es)', cot.veces_vista) else ' · no la ha abierto' end
             when 'cot_sin_respuesta' then format('enviada hace %s días', (v_hoy - (coalesce(cot.enviada_at, cot.created_at) at time zone 'America/Monterrey')::date))
                                            || case when cot.veces_vista > 0 then format(' · la vio %s vez(es)', cot.veces_vista) else ' · no la ha abierto' end
             else 'mándala al cliente'
           end as detalle,
           cot.vigencia as fecha,
           '/cotizaciones?q=' || cot.folio as enlace,
           case cot.situacion when 'cot_aceptada' then 'Convertir' when 'cot_cambios' then 'Editar' else 'Ver cotización' end as accion,
           cot.total as monto
    from cot where cot.situacion is not null
  ),
  -- Autorizaciones aprobadas que aún no se usan.
  autorizaciones as (
    select 'autorizacion'::text, case when a.vence <= v_hoy + 1 then 1 else 2 end,
           format('Autorización aprobada: %s', a.cliente_nombre),
           case when a.vence = v_hoy then 'vence hoy: crea la orden' else format('vence el %s: crea la orden', to_char(a.vence, 'DD/MM')) end,
           a.vence, '/autorizaciones', 'Crear orden', a.total
    from public.autorizaciones_venta a
    where a.solicitante_id = v_yo and a.estado = 'aprobada' and a.orden_id is null and a.vence >= v_hoy
  ),
  -- Saldos vencidos de sus órdenes, por cliente.
  cobranza as (
    select 'cobranza'::text, case when max(s.dias_vencido) > 30 then 1 else 2 end,
           format('Cobrar a %s', s.cliente),
           format('%s orden(es) vencida(s) · hasta %s días', count(*), max(s.dias_vencido)),
           min(s.vencimiento), '/cobranza?q=' || s.cliente, 'Ver saldo', sum(s.saldo)
    from public.cartera_por_cobrar() s
    where s.vendedor_id = v_yo and s.dias_vencido > 0 and s.saldo > 0
    group by s.cliente
  ),
  -- Órdenes: listas para entregar, atrasadas o que se entregan en 2 días.
  ordenes as (
    select case when eo.nombre = 'Lista para Entrega' then 'orden_lista'
                when o.fecha_entrega < v_hoy then 'orden_atrasada' else 'orden_proxima' end,
           case when eo.nombre = 'Lista para Entrega' then 2 when o.fecha_entrega < v_hoy then 1 else 2 end,
           case when eo.nombre = 'Lista para Entrega' then format('%s está lista: avisa a %s', o.folio, coalesce(cl.nombre_comercial, cl.razon_social, 'el cliente'))
                when o.fecha_entrega < v_hoy then format('%s va atrasada (%s)', o.folio, coalesce(cl.nombre_comercial, cl.razon_social, 'sin cliente'))
                else format('%s se entrega pronto (%s)', o.folio, coalesce(cl.nombre_comercial, cl.razon_social, 'sin cliente')) end,
           case when eo.nombre = 'Lista para Entrega' then 'avísale y coordina la entrega'
                when o.fecha_entrega < v_hoy then format('debió entregarse el %s · va en %s: avisa al cliente', to_char(o.fecha_entrega, 'DD/MM'), lower(coalesce(eo.nombre, 'producción')))
                else format('entrega el %s · va en %s', to_char(o.fecha_entrega, 'DD/MM'), lower(coalesce(eo.nombre, 'producción'))) end,
           o.fecha_entrega, '/ordenes/' || o.id, 'Ver orden', null::numeric
    from public.ordenes o
    left join public.estados_orden eo on eo.id = o.estado_id
    left join public.clientes cl on cl.id = o.cliente_id
    where o.vendedor_id = v_yo
      and coalesce(eo.nombre, '') not in ('Entregada', 'Cancelada')
      and (eo.nombre = 'Lista para Entrega' or o.fecha_entrega <= v_hoy + 2)
  ),
  -- Bocetos listos para mandar o sin respuesta del cliente.
  disenos as (
    select case when p.estado = 'por_enviar' then 'diseno_por_enviar' else 'diseno_sin_respuesta' end,
           case when p.estado = 'por_enviar' then 1 else 3 end,
           case when p.estado = 'por_enviar' then format('Boceto listo para enviar: %s', o.folio)
                else format('Boceto sin respuesta: %s', o.folio) end,
           concat_ws(' · ', coalesce(cl.nombre_comercial, cl.razon_social), format('versión %s', p.version),
                     case when p.estado = 'enviada' then format('enviado hace %s días', v_hoy - (p.enviada_at at time zone 'America/Monterrey')::date) end),
           (p.subida_at at time zone 'America/Monterrey')::date, '/ordenes/' || o.id,
           case when p.estado = 'por_enviar' then 'Enviar' else 'Ver orden' end, null::numeric
    from public.propuestas_diseno p
    join public.ordenes o on o.id = p.orden_id
    left join public.estados_orden eo on eo.id = o.estado_id
    left join public.clientes cl on cl.id = o.cliente_id
    where o.vendedor_id = v_yo
      and coalesce(eo.nombre, '') not in ('Entregada', 'Cancelada')
      and (p.estado = 'por_enviar' or (p.estado = 'enviada' and p.enviada_at < now() - interval '2 days'))
  ),
  -- Listas de tallas: fecha de cierre cerca o pasada, o cerradas sin orden.
  tallas as (
    select case when l.estado = 'cerrada' then 'tallas_sin_orden' else 'tallas_cierre' end,
           case when l.estado = 'abierta' and l.cierra < v_hoy then 1 else 2 end,
           case when l.estado = 'cerrada' then format('Crea la orden de "%s"', l.titulo)
                when l.cierra < v_hoy then format('Ya cerró la captura de "%s"', l.titulo)
                else format('Cierra la captura de "%s"', l.titulo) end,
           concat_ws(' · ', l.cliente_nombre,
                     format('%s persona(s)', (select count(*) from public.listas_tallas_respuestas r where r.lista_id = l.id and not r.precargada)),
                     case when exists (select 1 from public.listas_tallas_respuestas r where r.lista_id = l.id and r.precargada)
                          then format('%s por confirmar', (select count(*) from public.listas_tallas_respuestas r where r.lista_id = l.id and r.precargada)) end,
                     case when l.estado = 'abierta' and l.cierra >= v_hoy then
                       case when l.cierra = v_hoy then 'cierra hoy' else format('cierra el %s', to_char(l.cierra, 'DD/MM')) end end),
           coalesce(l.cierra, (l.updated_at at time zone 'America/Monterrey')::date), '/tallas/' || l.id,
           case when l.estado = 'cerrada' or l.cierra < v_hoy then 'Crear orden' else 'Ver lista' end, null::numeric
    from public.listas_tallas l
    where l.vendedor_id = v_yo and l.orden_id is null
      and (l.estado = 'cerrada' or l.cierra <= v_hoy + 2)
  ),
  -- Facturas que administración rechazó en la última semana.
  facturas as (
    select 'factura_rechazada'::text, 2,
           format('Factura rechazada: %s', o.folio),
           left(coalesce(s.respuesta, 'revisa los datos fiscales'), 200),
           (s.atendida_at at time zone 'America/Monterrey')::date, '/ordenes/' || o.id, 'Ver orden', null::numeric
    from public.solicitudes_factura s
    join public.ordenes o on o.id = s.orden_id
    where s.solicitada_por = v_yo and s.estado = 'rechazada' and s.atendida_at > now() - interval '7 days'
  ),
  -- Muestras prestadas que ya deben regresar (o regresan en 2 días).
  muestras as (
    select case when m.regresa_el < v_hoy then 'muestra_vencida' else 'muestra_por_regresar' end,
           case when m.regresa_el < v_hoy then 1 else 2 end,
           case when m.regresa_el < v_hoy then format('Muestra sin regresar: %s', m.cliente_nombre)
                else format('Recoger muestra de %s', m.cliente_nombre) end,
           concat_ws(' · ', format('%s × %s', m.piezas, m.descripcion),
                     case when m.regresa_el < v_hoy then format('debía regresar el %s (hace %s día(s))', to_char(m.regresa_el, 'DD/MM'), v_hoy - m.regresa_el)
                          when m.regresa_el = v_hoy then 'regresa hoy'
                          else format('regresa el %s', to_char(m.regresa_el, 'DD/MM')) end,
                     case when m.recibio is not null then 'la tiene ' || m.recibio end),
           m.regresa_el, '/muestras?q=' || m.cliente_nombre, 'Ver muestra', null::numeric
    from public.muestras_prestadas m
    where m.vendedor_id = v_yo and m.devuelta_el is null and m.regresa_el <= v_hoy + 2
  ),
  -- Calificaciones de 3 o menos de la última semana: llamar antes de perder al cliente.
  encuestas as (
    select 'encuesta_baja'::text, 1,
           format('%s calificó %s con %s de 5', coalesce(cl.nombre_comercial, cl.razon_social, 'El cliente'), o.folio, e.calificacion),
           coalesce(left(e.comentario, 200), 'sin comentario: llámale para saber qué pasó'),
           (e.created_at at time zone 'America/Monterrey')::date, '/ordenes/' || o.id, 'Ver orden', null::numeric
    from public.encuestas_entrega e
    join public.ordenes o on o.id = e.orden_id
    left join public.clientes cl on cl.id = o.cliente_id
    where o.vendedor_id = v_yo and e.calificacion <= 3 and e.created_at > now() - interval '7 days'
  ),
  -- Comprobantes de pago que subió el cliente y nadie ha revisado (el primario ve todos).
  comprobantes as (
    select 'comprobante_pago'::text, 1,
           format('Comprobante de pago por revisar: %s', o.folio),
           concat_ws(' · ', coalesce(cl.nombre_comercial, cl.razon_social),
                     format('pagó el %s', to_char(cp.fecha_pago, 'DD/MM')),
                     case when cp.referencia is not null then 'ref. ' || cp.referencia end,
                     'confírmalo para registrar el abono'),
           (cp.created_at at time zone 'America/Monterrey')::date, '/ordenes/' || o.id, 'Revisar', cp.monto
    from public.comprobantes_pago cp
    join public.ordenes o on o.id = cp.orden_id
    left join public.clientes cl on cl.id = o.cliente_id
    where cp.estado = 'pendiente' and (o.vendedor_id = v_yo or v_rol = 'admin_primario')
  ),
  -- Prospectos: seguimiento programado que ya toca, o nuevos sin contactar.
  prospectos as (
    select case when p.proximo_contacto is not null then 'prospecto_seguimiento' else 'prospecto_nuevo' end,
           case when p.proximo_contacto < v_hoy then 1 when p.proximo_contacto is null and p.origen = 'catalogo' then 1 else 2 end,
           case when p.proximo_contacto is not null then format('Dar seguimiento a %s', p.nombre)
                else format('Prospecto nuevo: %s', p.nombre) end,
           concat_ws(' · ',
             case when p.proximo_contacto < v_hoy then format('programado hace %s día(s)', v_hoy - p.proximo_contacto)
                  when p.proximo_contacto = v_hoy then 'programado para hoy'
                  else 'aún no lo contactas' end,
             p.contacto, p.telefono, left(p.interes, 120)),
           coalesce(p.proximo_contacto, (p.created_at at time zone 'America/Monterrey')::date),
           '/prospectos?q=' || p.nombre, 'Ver prospecto', p.valor_estimado
    from public.prospectos p
    where p.vendedor_id = v_yo and p.etapa not in ('ganado', 'perdido')
      and (p.proximo_contacto between v_hoy - 60 and v_hoy
           or (p.etapa = 'nuevo' and p.proximo_contacto is null
               and not exists (select 1 from public.solicitudes_catalogo s where s.prospecto_id = p.id and s.atendida_at is null)))
  ),
  -- Pedidos de cotización desde un catálogo compartido sin atender.
  catalogo as (
    select 'catalogo_solicitud'::text, 1,
           format('%s pidió cotización desde el catálogo', coalesce(s.empresa, s.nombre)),
           concat_ws(' · ', format('%s producto(s), %s pzs', jsonb_array_length(s.productos), s.piezas), s.telefono, s.email, left(s.mensaje, 120)),
           (s.created_at at time zone 'America/Monterrey')::date, '/catalogos/compartidos', 'Cotizar', null::numeric
    from public.solicitudes_catalogo s
    where s.vendedor_id = v_yo and s.atendida_at is null
  ),
  todo as (
    select * from seguimientos
    union all select * from cotizaciones
    union all select * from autorizaciones
    union all select * from cobranza
    union all select * from ordenes
    union all select * from disenos
    union all select * from tallas
    union all select * from facturas
    union all select * from muestras
    union all select * from encuestas
    union all select * from comprobantes
    union all select * from prospectos
    union all select * from catalogo
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'tipo', t.tipo, 'prioridad', t.prioridad, 'titulo', t.titulo, 'detalle', nullif(t.detalle, ''),
           'fecha', t.fecha, 'enlace', t.enlace, 'accion', t.accion, 'monto', t.monto)
         order by t.prioridad, t.fecha nulls last, t.titulo), '[]'::jsonb)
    into v_items
  from todo t;

  return v_items;
end;
$$;
comment on function public.mis_pendientes() is
  'Pendientes del usuario de todos los módulos de ventas (incluye comprobantes, prospectos y catálogo), con prioridad y enlace.';
revoke execute on function public.mis_pendientes() from public, anon;
grant execute on function public.mis_pendientes() to authenticated;
