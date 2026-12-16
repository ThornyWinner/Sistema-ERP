-- =============================================================================
-- mayoreo_precio_por_rango.sql — Mayoreo con precio por pieza según la cantidad y
-- precio mínimo por producto (negociación cliente-vendedor).
-- =============================================================================
-- Antes el mayoreo era un % de descuento a partir de N piezas (general o por producto)
-- y el vendedor solo podía bajar el total con un descuento de hasta cierto %. En la
-- práctica el precio se fija por cantidad de prendas y se negocia con el cliente:
--
--  1. escalas_mayoreo: cada producto tiene sus rangos con PRECIO POR PIEZA
--     (p. ej. desde 1 pza $250, desde 12 $230, desde 50 $210). Ya no hay escalas
--     generales ni en %. Las escalas anteriores (en %) se BORRAN: hay que capturar los
--     precios de nuevo en Catálogos → Listas de precios.
--     El precio del rango aplica a todas las tallas del producto.
--  2. productos.precio_minimo: lo menos que se puede cobrar por pieza. El vendedor puede
--     escribir el precio que negoció; si queda debajo del mínimo, la BD rechaza la
--     partida salvo que el administrador primario lo autorice (o que la capture él).
--  3. autorizaciones_venta.bajo_minimo: lo que la orden queda por debajo de los mínimos
--     (pesos, antes de IVA) que se pide autorizar, junto al descuento y al crédito.
--  4. public.guardar_mayoreo_producto(producto, escalas, precio_minimo): el admin
--     primario guarda los rangos y el mínimo de un producto (reemplaza a
--     guardar_escalas_mayoreo).
--
-- Requiere sql/listas_precios.sql, sql/politicas_venta.sql y sql/autorizaciones_venta.sql.
-- Se puede correr más de una vez. Correr en Supabase → SQL Editor.
-- =============================================================================

-- ------------------------------------------------------------------ 1. escalas con precio
alter table public.escalas_mayoreo add column if not exists precio numeric(12,2);
alter table public.escalas_mayoreo alter column descuento_pct drop not null;

-- Las escalas en % (modelo anterior) ya no aplican.
delete from public.escalas_mayoreo where precio is null;

alter table public.escalas_mayoreo drop constraint if exists escalas_mayoreo_cantidad_min_check;
alter table public.escalas_mayoreo drop constraint if exists escalas_mayoreo_precio_rango;
alter table public.escalas_mayoreo add constraint escalas_mayoreo_precio_rango
  check (cantidad_min >= 1 and precio > 0 and producto_id is not null);

comment on table public.escalas_mayoreo is
  'Mayoreo: precio por pieza de un producto a partir de cierta cantidad (todas las tallas).';
comment on column public.escalas_mayoreo.precio is
  'Precio por pieza (antes de IVA) desde cantidad_min piezas del mismo producto en la orden.';
comment on column public.escalas_mayoreo.descuento_pct is
  'Obsoleto (mayoreo en %). Ya no se usa.';

-- ------------------------------------------------------------------ 2. precio mínimo
alter table public.productos add column if not exists precio_minimo numeric(12,2);
alter table public.productos drop constraint if exists productos_precio_minimo_check;
alter table public.productos add constraint productos_precio_minimo_check
  check (precio_minimo is null or precio_minimo > 0);
comment on column public.productos.precio_minimo is
  'Precio mínimo por pieza (antes de IVA) al negociar; debajo de él la venta requiere autorización del admin primario.';

-- ------------------------------------------------------------------ 3. guardar (admin primario)
drop function if exists public.guardar_escalas_mayoreo(uuid, jsonb);

-- p_escalas: [{"cantidad_min": 1, "precio": 250}, {"cantidad_min": 12, "precio": 230}]; [] las borra.
create or replace function public.guardar_mayoreo_producto(p_producto uuid, p_escalas jsonb, p_precio_minimo numeric)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_malas integer;
begin
  if coalesce(private.current_user_role(), '') <> 'admin_primario' then
    raise exception 'Solo el administrador primario cambia los precios' using errcode = '42501';
  end if;
  if p_producto is null or not exists (select 1 from public.productos where id = p_producto) then
    raise exception 'Elige el producto';
  end if;
  if jsonb_typeof(coalesce(p_escalas, '[]'::jsonb)) <> 'array' then
    raise exception 'Los rangos deben ser una lista';
  end if;
  if p_precio_minimo is not null and p_precio_minimo <= 0 then
    raise exception 'El precio mínimo debe ser mayor a cero (o vacío para no tener mínimo)';
  end if;

  delete from public.escalas_mayoreo where producto_id = p_producto;
  insert into public.escalas_mayoreo (producto_id, cantidad_min, precio)
  select p_producto, (e->>'cantidad_min')::integer, round((e->>'precio')::numeric, 2)
    from jsonb_array_elements(coalesce(p_escalas, '[]'::jsonb)) e;

  -- A más piezas, el precio no puede subir; ningún rango debajo del mínimo.
  select count(*) into v_malas
    from (select precio, lag(precio) over (order by cantidad_min) as anterior
            from public.escalas_mayoreo where producto_id = p_producto) x
   where x.anterior is not null and x.precio > x.anterior;
  if v_malas > 0 then
    raise exception 'A más piezas, el precio por pieza no puede ser mayor';
  end if;
  if p_precio_minimo is not null and exists (
       select 1 from public.escalas_mayoreo where producto_id = p_producto and precio < p_precio_minimo) then
    raise exception 'Ningún rango puede quedar debajo del precio mínimo ($%)', to_char(p_precio_minimo, 'FM999,999,990.00');
  end if;

  update public.productos set precio_minimo = round(p_precio_minimo, 2) where id = p_producto;
end;
$$;

revoke execute on function public.guardar_mayoreo_producto(uuid, jsonb, numeric) from public, anon;
grant execute on function public.guardar_mayoreo_producto(uuid, jsonb, numeric) to authenticated;

-- ------------------------------------------------------------------ 4. autorizaciones
alter table public.autorizaciones_venta add column if not exists bajo_minimo numeric(12,2);
alter table public.autorizaciones_venta drop constraint if exists autorizaciones_venta_bajo_minimo_check;
alter table public.autorizaciones_venta add constraint autorizaciones_venta_bajo_minimo_check
  check (bajo_minimo is null or bajo_minimo > 0);
alter table public.autorizaciones_venta drop constraint if exists autorizaciones_venta_algo;
alter table public.autorizaciones_venta add constraint autorizaciones_venta_algo
  check (descuento is not null or saldo is not null or bajo_minimo is not null);
comment on column public.autorizaciones_venta.bajo_minimo is
  'Pesos (antes de IVA) que la orden queda por debajo de los precios mínimos de sus productos.';

-- 4a. Solicitar: un parámetro más (bajo_minimo).
drop function if exists public.solicitar_autorizacion_venta(text, numeric, numeric, numeric, numeric, text, text, jsonb);
create or replace function public.solicitar_autorizacion_venta(
  p_cliente text,
  p_descuento numeric,
  p_saldo numeric,
  p_subtotal numeric,
  p_total numeric,
  p_motivo text,
  p_justificacion text,
  p_captura jsonb,
  p_bajo_minimo numeric default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rol text := private.current_user_role();
  v_yo uuid := private.mi_usuario_id();
  v_nombre text;
  v_cliente uuid;
  v_id uuid;
  v_envio uuid := gen_random_uuid();
  v_fmt constant text := 'FM999,999,990.00';
begin
  if v_rol is null or v_rol not in ('vendedor', 'admin_secundario') then
    raise exception 'Solo vendedores y el administrador secundario piden autorizaciones (el primario no las necesita)'
      using errcode = '42501';
  end if;
  if coalesce(trim(p_cliente), '') = '' then
    raise exception 'Captura el cliente antes de pedir la autorización';
  end if;
  if coalesce(p_descuento, 0) <= 0 and p_saldo is null and coalesce(p_bajo_minimo, 0) <= 0 then
    raise exception 'Indica qué se autoriza: el descuento, el saldo a crédito o el precio debajo del mínimo';
  end if;
  if length(trim(coalesce(p_justificacion, ''))) < 3 then
    raise exception 'Explica brevemente por qué se necesita la excepción';
  end if;
  if p_captura is null or jsonb_typeof(p_captura) <> 'object' or pg_column_size(p_captura) > 200000 then
    raise exception 'La captura de la orden no es válida';
  end if;

  select nombre into v_nombre from public.usuarios where id = v_yo;
  select id into v_cliente from public.clientes
  where upper(trim(razon_social)) = upper(trim(p_cliente))
  order by created_at limit 1;

  insert into public.autorizaciones_venta
    (solicitante_id, cliente_id, cliente_nombre, descuento, saldo, bajo_minimo, subtotal, total,
     motivo_bloqueo, justificacion, captura)
  values
    (v_yo, v_cliente, trim(p_cliente), nullif(round(coalesce(p_descuento, 0), 2), 0),
     case when p_saldo is not null then round(greatest(p_saldo, 0), 2) end,
     nullif(round(greatest(coalesce(p_bajo_minimo, 0), 0), 2), 0),
     round(p_subtotal, 2), round(p_total, 2),
     left(nullif(trim(p_motivo), ''), 1000), trim(p_justificacion), p_captura)
  returning id into v_id;

  insert into public.notificaciones
    (envio_id, destinatario_id, destinatario_nombre, remitente_id, remitente_nombre, titulo, mensaje, enlace)
  select v_envio, u.id, u.nombre, v_yo, v_nombre,
         left(format('Autorización solicitada: %s', trim(p_cliente)), 120),
         format('%s pide autorizar una orden de %s por $%s.%s%s%s Motivo: %s',
                v_nombre, trim(p_cliente), to_char(coalesce(p_total, 0), v_fmt),
                case when coalesce(p_descuento, 0) > 0
                     then format(' Descuento: $%s.', to_char(p_descuento, v_fmt)) else '' end,
                case when p_saldo is not null
                     then format(' Saldo a crédito: $%s.', to_char(p_saldo, v_fmt)) else '' end,
                case when coalesce(p_bajo_minimo, 0) > 0
                     then format(' Debajo del precio mínimo: $%s.', to_char(p_bajo_minimo, v_fmt)) else '' end,
                trim(p_justificacion)),
         '/autorizaciones'
  from public.usuarios u
  join public.roles r on r.id = u.rol_id
  where r.nombre = 'admin_primario' and u.estado = 'activo';

  return v_id;
end;
$$;

revoke execute on function public.solicitar_autorizacion_venta(text, numeric, numeric, numeric, numeric, text, text, jsonb, numeric) from public, anon;
grant execute on function public.solicitar_autorizacion_venta(text, numeric, numeric, numeric, numeric, text, text, jsonb, numeric) to authenticated;

-- 4b. Resolver: igual que antes; el aviso al vendedor menciona el precio bajo el mínimo.
create or replace function public.resolver_autorizacion_venta(
  p_id uuid,
  p_aprobar boolean,
  p_comentario text default null,
  p_descuento numeric default null,
  p_saldo numeric default null,
  p_dias_vigencia integer default 7
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_yo uuid := private.mi_usuario_id();
  v_nombre text;
  a public.autorizaciones_venta%rowtype;
  v_vence date;
  v_fmt constant text := 'FM999,999,990.00';
begin
  if coalesce(private.current_user_role(), '') <> 'admin_primario' then
    raise exception 'Solo el administrador primario autoriza excepciones' using errcode = '42501';
  end if;

  select * into a from public.autorizaciones_venta where id = p_id for update;
  if not found then
    raise exception 'La solicitud no existe';
  end if;
  if a.estado <> 'pendiente' then
    raise exception 'La solicitud ya fue %', a.estado;
  end if;
  if not p_aprobar and length(trim(coalesce(p_comentario, ''))) < 3 then
    raise exception 'Escribe el motivo del rechazo para el vendedor';
  end if;

  select nombre into v_nombre from public.usuarios where id = v_yo;

  if p_aprobar then
    v_vence := (private.ahora_local())::date + greatest(coalesce(p_dias_vigencia, 7), 1);
    update public.autorizaciones_venta
       set estado = 'aprobada',
           descuento = case when a.descuento is null then null
                            else round(coalesce(nullif(p_descuento, 0), a.descuento), 2) end,
           saldo = case when a.saldo is null then null
                        else round(greatest(coalesce(p_saldo, a.saldo), 0), 2) end,
           vence = v_vence,
           comentario = nullif(trim(p_comentario), ''),
           resuelta_por = v_yo,
           resuelta_at = now()
     where id = p_id
     returning * into a;
  else
    update public.autorizaciones_venta
       set estado = 'rechazada', comentario = trim(p_comentario), resuelta_por = v_yo, resuelta_at = now()
     where id = p_id
     returning * into a;
  end if;

  insert into public.notificaciones
    (envio_id, destinatario_id, destinatario_nombre, remitente_id, remitente_nombre, titulo, mensaje, enlace)
  select gen_random_uuid(), u.id, u.nombre, v_yo, v_nombre,
         left(format('Autorización %s: %s', case when p_aprobar then 'aprobada' else 'rechazada' end, a.cliente_nombre), 120),
         case when p_aprobar then
           format('%s autorizó la orden de %s.%s%s%s Vigente hasta el %s: entra a Autorizaciones y crea la orden.%s',
                  v_nombre, a.cliente_nombre,
                  case when a.descuento is not null then format(' Descuento: $%s.', to_char(a.descuento, v_fmt)) else '' end,
                  case when a.saldo is not null then format(' Saldo a crédito: $%s.', to_char(a.saldo, v_fmt)) else '' end,
                  case when a.bajo_minimo is not null
                       then format(' Debajo del precio mínimo: $%s.', to_char(a.bajo_minimo, v_fmt)) else '' end,
                  to_char(a.vence, 'DD/MM/YYYY'),
                  case when a.comentario is not null then ' Nota: ' || a.comentario else '' end)
         else
           format('%s no autorizó la orden de %s. Motivo: %s', v_nombre, a.cliente_nombre, a.comentario)
         end,
         '/autorizaciones'
  from public.usuarios u
  where u.id = a.solicitante_id;
end;
$$;

-- 4c. ¿Hay autorización? Nuevo tipo 'precio_minimo' (p_monto = pesos debajo de los mínimos).
create or replace function private.autorizacion_cubre(p_tipo text, p_orden uuid, p_cliente uuid, p_monto numeric)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_yo uuid := private.mi_usuario_id();
  v_id uuid;
begin
  if v_yo is null or p_cliente is null then
    return false;
  end if;

  select a.id into v_id
  from public.autorizaciones_venta a
  join public.clientes c on c.id = p_cliente
  where a.solicitante_id = v_yo
    and a.estado = 'aprobada'
    and a.vence >= (private.ahora_local())::date
    and (a.orden_id is null or a.orden_id = p_orden)
    and (a.cliente_id = p_cliente or upper(trim(a.cliente_nombre)) = upper(trim(c.razon_social)))
    and case p_tipo
          when 'descuento' then a.descuento >= coalesce(p_monto, 0) - 0.005
          when 'precio_minimo' then a.bajo_minimo >= coalesce(p_monto, 0) - 0.005
          -- ErpDataContext.crearOrden aplica el descuento al final: mientras tanto el
          -- saldo de la orden incluye el descuento capturado (con su IVA).
          else a.saldo + round(case when jsonb_typeof(a.captura -> 'descuento') = 'number'
                                    then greatest((a.captura ->> 'descuento')::numeric, 0) else 0 end * 1.16, 2)
               >= coalesce(p_monto, 0) - 0.005
        end
  -- Primero la que ya está ligada a esta orden; si no, la más antigua.
  order by (a.orden_id is not distinct from p_orden) desc, a.created_at
  limit 1
  for update of a;

  if v_id is null then
    return false;
  end if;

  update public.autorizaciones_venta
     set orden_id = p_orden, usada_at = coalesce(usada_at, now()), cliente_id = coalesce(cliente_id, p_cliente)
   where id = v_id;
  return true;
end;
$$;
revoke execute on function private.autorizacion_cubre(text, uuid, uuid, numeric) from public, anon, authenticated;

-- ------------------------------------------------------------------ 5. hacer cumplir el mínimo
-- Al guardar una partida debajo del precio mínimo de su producto (alta, o al editar si
-- baja el precio, cambia el producto o suben las piezas), la orden necesita una
-- autorización que cubra lo que TODAS sus partidas quedan debajo de los mínimos.
-- El administrador primario está exento (private.politicas_aplican).
create or replace function private.trg_partida_precio_minimo()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_min numeric;
  v_producto text;
  v_cliente uuid;
  v_falta numeric;
  v_fmt constant text := 'FM999,999,990.00';
begin
  if not private.politicas_aplican() or new.producto_id is null then
    return new;
  end if;
  select precio_minimo, nombre into v_min, v_producto from public.productos where id = new.producto_id;
  if v_min is null or coalesce(new.precio_unitario, 0) >= v_min - 0.005 then
    return new;
  end if;
  if tg_op = 'UPDATE'
     and new.producto_id is not distinct from old.producto_id
     and coalesce(new.precio_unitario, 0) >= coalesce(old.precio_unitario, 0) - 0.005
     and new.cantidad <= old.cantidad then
    return new;
  end if;

  select o.cliente_id into v_cliente from public.ordenes o where o.id = new.orden_id;

  select coalesce(sum(round((d.cantidad - d.cantidad_devuelta) * (p.precio_minimo - coalesce(d.precio_unitario, 0)), 2)), 0)
    into v_falta
    from public.orden_detalles d
    join public.productos p on p.id = d.producto_id
   where d.orden_id = new.orden_id
     and d.id <> new.id
     and p.precio_minimo is not null
     and coalesce(d.precio_unitario, 0) < p.precio_minimo;
  v_falta := v_falta + round((new.cantidad - coalesce(new.cantidad_devuelta, 0)) * (v_min - coalesce(new.precio_unitario, 0)), 2);

  if v_falta <= 0 or private.autorizacion_cubre('precio_minimo', new.orden_id, v_cliente, v_falta) then
    return new;
  end if;

  raise exception '"%" a $% por pieza queda debajo del precio mínimo ($%). Pide autorización al administrador.',
    v_producto, to_char(coalesce(new.precio_unitario, 0), v_fmt), to_char(v_min, v_fmt)
    using errcode = 'P0001', hint = 'politica_precio_minimo';
end;
$$;
revoke execute on function private.trg_partida_precio_minimo() from public, anon, authenticated;

drop trigger if exists trg_orden_detalles_precio_minimo on public.orden_detalles;
create trigger trg_orden_detalles_precio_minimo
  before insert or update of precio_unitario, producto_id, cantidad on public.orden_detalles
  for each row execute function private.trg_partida_precio_minimo();
