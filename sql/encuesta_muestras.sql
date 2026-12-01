-- =====================================================================
-- encuesta_muestras.sql — Encuesta al entregar y control de muestras prestadas
-- =====================================================================
-- Requiere: seguimiento_publico.sql, avance_produccion.sql y herramientas_vendedor.sql.
--
--  1. Encuesta al entregar (encuestas_entrega). Cuando la orden está "Entregada", el
--     mismo enlace de seguimiento (/pedido/<token>) le pide al cliente una calificación
--     de 1 a 5 y un comentario. Una por orden, la contesta solo el cliente (sin sesión).
--     Avisa al vendedor y, si es de 3 o menos, también a los administradores primarios.
--       - public.seguimiento_orden(token)  → ahora incluye "encuesta"
--       - public.responder_encuesta_entrega(token, calificacion, comentario, nombre)
--
--  2. Muestras prestadas (muestras_prestadas). Qué se le prestó a un cliente (muestra,
--     muestrario de tallas…), cuántas piezas, quién la recibió y cuándo regresa. Al
--     devolverla se anota cuántas piezas regresaron (las que faltan quedan registradas).
--
--  3. public.mis_pendientes(): igual que en herramientas_vendedor.sql, más las muestras
--     por regresar o vencidas y las calificaciones bajas de la última semana.
--     (Esta es la versión vigente; si se vuelve a correr herramientas_vendedor.sql, hay
--     que correr este script después.)
-- =====================================================================

-- ================================================================== 1. ENCUESTA AL ENTREGAR
create table if not exists public.encuestas_entrega (
  orden_id uuid primary key references public.ordenes(id) on delete cascade,
  calificacion smallint not null check (calificacion between 1 and 5),
  comentario text check (comentario is null or char_length(comentario) <= 1000),
  nombre text check (nombre is null or char_length(nombre) <= 120),
  created_at timestamptz not null default now()
);
comment on table public.encuestas_entrega is
  'Calificación (1 a 5) y comentario del cliente al recibir su pedido, desde el enlace de seguimiento.';
create index if not exists encuestas_entrega_fecha on public.encuestas_entrega (created_at desc);

alter table public.encuestas_entrega enable row level security;
drop policy if exists lectura on public.encuestas_entrega;
create policy lectura on public.encuestas_entrega for select to authenticated
  using ((select private.current_user_role()) in ('admin_primario', 'admin_secundario')
         or exists (select 1 from public.ordenes o
                    where o.id = orden_id and o.vendedor_id = (select private.mi_usuario_id())));
revoke all on public.encuestas_entrega from anon, authenticated;
grant select on public.encuestas_entrega to authenticated;

-- Seguimiento público: igual que en seguimiento_publico.sql, más el estado de la encuesta.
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
    'consultado', now()
  );
end;
$$;
comment on function public.seguimiento_orden(uuid) is
  'Avance de una orden para el enlace público de seguimiento (sin sesión). Datos limitados; incluye la encuesta al entregar.';
revoke execute on function public.seguimiento_orden(uuid) from public;
grant execute on function public.seguimiento_orden(uuid) to anon, authenticated;

create or replace function public.responder_encuesta_entrega(
  p_token uuid,
  p_calificacion integer,
  p_comentario text default null,
  p_nombre text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  o record;
  v_coment text := nullif(btrim(coalesce(p_comentario, '')), '');
  v_nombre text := nullif(regexp_replace(btrim(coalesce(p_nombre, '')), '\s+', ' ', 'g'), '');
  v_titulo text;
  v_mensaje text;
begin
  -- La contesta el cliente desde su enlace, no alguien con sesión en el sistema.
  if (select auth.uid()) is not null then
    raise exception 'La encuesta la contesta el cliente desde su enlace.' using errcode = '42501';
  end if;
  select ord.id, ord.folio, ord.vendedor_id, eo.nombre as estado,
         coalesce(c.nombre_comercial, c.razon_social, 'El cliente') as cliente
    into o
  from public.ordenes ord
  left join public.estados_orden eo on eo.id = ord.estado_id
  left join public.clientes c on c.id = ord.cliente_id
  where ord.token_seguimiento = p_token
  for update of ord;
  if not found then
    raise exception 'El enlace no es válido';
  end if;
  if o.estado is distinct from 'Entregada' then
    raise exception 'La encuesta se abre cuando recibas tu pedido.';
  end if;
  if exists (select 1 from public.encuestas_entrega e where e.orden_id = o.id) then
    raise exception 'Ya calificaste este pedido. ¡Gracias!';
  end if;
  if p_calificacion is null or p_calificacion < 1 or p_calificacion > 5 then
    raise exception 'Elige una calificación de 1 a 5';
  end if;
  if char_length(coalesce(v_coment, '')) > 1000 then
    raise exception 'El comentario es muy largo (máximo 1000 caracteres)';
  end if;
  if char_length(coalesce(v_nombre, '')) > 120 then
    raise exception 'El nombre es muy largo';
  end if;

  insert into public.encuestas_entrega (orden_id, calificacion, comentario, nombre)
  values (o.id, p_calificacion, v_coment, v_nombre);

  v_titulo := left(format('%s calificó %s con %s de 5', o.cliente, o.folio, p_calificacion), 120);
  v_mensaje := left(concat_ws(' ',
                 case when p_calificacion <= 3 then 'Calificación baja: conviene llamarle hoy.' end,
                 case when v_coment is not null then format('Comentario: "%s"', v_coment) else 'Sin comentario.' end,
                 case when v_nombre is not null then format('(%s)', v_nombre) end), 2000);

  -- Al vendedor (si está activo) y, si es baja, a los administradores primarios.
  insert into public.notificaciones
    (envio_id, destinatario_id, destinatario_nombre, remitente_id, remitente_nombre, titulo, mensaje, enlace)
  select gen_random_uuid(), u.id, u.nombre, null, 'Aviso automático', v_titulo, v_mensaje, '/ordenes/' || o.id
  from public.usuarios u
  join public.roles ro on ro.id = u.rol_id
  where u.estado = 'activo'
    and (u.id = o.vendedor_id or (p_calificacion <= 3 and ro.nombre = 'admin_primario'));

  return jsonb_build_object('calificacion', p_calificacion);
end;
$$;
revoke execute on function public.responder_encuesta_entrega(uuid, integer, text, text) from public;
grant execute on function public.responder_encuesta_entrega(uuid, integer, text, text) to anon, authenticated;

-- ================================================================== 2. MUESTRAS PRESTADAS
create table if not exists public.muestras_prestadas (
  id uuid primary key default gen_random_uuid(),
  cliente_id uuid references public.clientes(id) on delete set null,
  cliente_nombre text not null check (char_length(btrim(cliente_nombre)) between 1 and 200),
  descripcion text not null check (char_length(btrim(descripcion)) between 1 and 300),
  piezas integer not null default 1 check (piezas between 1 and 10000),
  -- Quién la recibió del lado del cliente.
  recibio text check (recibio is null or char_length(recibio) <= 120),
  prestada_el date not null default (now() at time zone 'America/Monterrey')::date,
  regresa_el date not null,
  devuelta_el date,
  -- Piezas que regresaron (si son menos que las prestadas, las demás se perdieron).
  devueltas integer,
  notas text check (notas is null or char_length(notas) <= 500),
  vendedor_id uuid not null default private.mi_usuario_id() references public.usuarios(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (regresa_el >= prestada_el),
  check (devuelta_el is null or devuelta_el >= prestada_el),
  check ((devuelta_el is null) = (devueltas is null)),
  check (devueltas is null or (devueltas >= 0 and devueltas <= piezas))
);
comment on table public.muestras_prestadas is
  'Muestras y muestrarios de tallas prestados a clientes: qué, cuántas piezas, quién la recibió, cuándo regresa y cuántas regresaron.';
create index if not exists muestras_prestadas_pendientes on public.muestras_prestadas (vendedor_id, regresa_el) where devuelta_el is null;
create index if not exists muestras_prestadas_cliente on public.muestras_prestadas (cliente_id);

-- Limpia los textos, liga el cliente del catálogo por su razón social y fecha el cambio.
create or replace function private.trg_muestras_prestadas()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.cliente_nombre := regexp_replace(btrim(new.cliente_nombre), '\s+', ' ', 'g');
  new.descripcion := btrim(new.descripcion);
  new.recibio := nullif(btrim(new.recibio), '');
  new.notas := nullif(btrim(new.notas), '');
  new.updated_at := now();
  if tg_op = 'INSERT' or new.cliente_nombre is distinct from old.cliente_nombre then
    select id into new.cliente_id from public.clientes
    where upper(btrim(razon_social)) = upper(new.cliente_nombre)
       or upper(btrim(nombre_comercial)) = upper(new.cliente_nombre)
    order by (upper(btrim(razon_social)) = upper(new.cliente_nombre)) desc, created_at
    limit 1;
  end if;
  return new;
end;
$$;
revoke execute on function private.trg_muestras_prestadas() from public, anon, authenticated;

drop trigger if exists trg_muestras_prestadas on public.muestras_prestadas;
create trigger trg_muestras_prestadas
  before insert or update on public.muestras_prestadas
  for each row execute function private.trg_muestras_prestadas();

alter table public.muestras_prestadas enable row level security;
drop policy if exists lectura on public.muestras_prestadas;
create policy lectura on public.muestras_prestadas for select to authenticated
  using ((select private.current_user_role()) in ('admin_primario', 'admin_secundario')
         or vendedor_id = (select private.mi_usuario_id()));
drop policy if exists alta on public.muestras_prestadas;
create policy alta on public.muestras_prestadas for insert to authenticated
  with check ((select private.current_user_role()) in ('admin_primario', 'admin_secundario', 'vendedor')
              and (vendedor_id = (select private.mi_usuario_id())
                   or (select private.current_user_role()) = 'admin_primario'));
drop policy if exists edicion on public.muestras_prestadas;
create policy edicion on public.muestras_prestadas for update to authenticated
  using ((select private.current_user_role()) = 'admin_primario' or vendedor_id = (select private.mi_usuario_id()))
  with check ((select private.current_user_role()) = 'admin_primario' or vendedor_id = (select private.mi_usuario_id()));
drop policy if exists baja on public.muestras_prestadas;
create policy baja on public.muestras_prestadas for delete to authenticated
  using ((select private.current_user_role()) = 'admin_primario' or vendedor_id = (select private.mi_usuario_id()));
revoke all on public.muestras_prestadas from anon, authenticated;
grant select, insert, update, delete on public.muestras_prestadas to authenticated;

-- ================================================================== 3. MIS PENDIENTES
-- Igual que en herramientas_vendedor.sql, con las secciones "muestras" y "encuestas".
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
  'Pendientes del usuario de todos los módulos de ventas (incluye muestras y encuestas), con prioridad y enlace.';
revoke execute on function public.mis_pendientes() from public, anon;
grant execute on function public.mis_pendientes() to authenticated;
