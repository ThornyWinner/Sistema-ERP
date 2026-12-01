-- =====================================================================
-- herramientas_vendedor.sql — Cotización en línea, padrón de tallas por cliente y
-- bandeja "Mis pendientes"
-- =====================================================================
-- Requiere: cotizaciones.sql, listas_tallas.sql, historial_clientes.sql, cobranza.sql,
-- autorizaciones_venta.sql, aprobacion_disenos.sql y solicitudes_factura.sql.
--
--  1. Cotización en línea. Cada cotización tiene un enlace /cotizacion/<token> que el
--     cliente abre SIN iniciar sesión: ve los productos, precios y vigencia, y responde
--     "Acepto", "Pedir cambios" (con comentario) o "No me interesa" (con motivo). El
--     vendedor recibe un aviso; si acepta, solo falta convertirla en orden. Abrir el
--     enlace marca la cotización como enviada y deja la hora de la primera y la última
--     vez que se vio (si lo abre alguien con sesión, como el vendedor, no cuenta).
--       - public.cotizacion_publica(token)  (rol anon)
--       - public.responder_cotizacion_publica(token, respuesta, nombre, comentario)
--
--  2. Padrón de tallas por cliente (padron_tallas). Cada vez que una persona captura
--     o corrige sus tallas en una lista de un cliente del catálogo, se guarda su talla
--     de cada prenda. La siguiente lista de ese cliente se puede "precargar": aparecen
--     todas las personas con su talla ya puesta y solo confirman o cambian desde el
--     enlace. Las tallas se guardan por producto, por nombre de prenda y por tipo de
--     prenda; al precargar se usa la más específica que exista en la nueva lista.
--       - public.precargar_lista_desde_padron(lista)
--
--  3. public.mis_pendientes(): lo que el usuario tiene que hacer hoy, de todos los
--     módulos (seguimientos, cotizaciones, autorizaciones, cobranza, órdenes, diseños,
--     listas de tallas y facturas), con prioridad y a dónde ir.
-- =====================================================================

-- ================================================================== 1. COTIZACIÓN EN LÍNEA
alter table public.cotizaciones
  add column if not exists token_publico uuid not null default gen_random_uuid(),
  add column if not exists vista_at timestamptz,
  add column if not exists ultima_vista_at timestamptz,
  add column if not exists veces_vista integer not null default 0,
  add column if not exists respuesta_tipo text,
  add column if not exists respuesta_nombre text,
  add column if not exists respuesta_comentario text,
  add column if not exists respuesta_at timestamptz;

alter table public.cotizaciones drop constraint if exists cotizaciones_respuesta_tipo_check;
alter table public.cotizaciones add constraint cotizaciones_respuesta_tipo_check
  check (respuesta_tipo is null or respuesta_tipo in ('aceptada', 'cambios', 'rechazada'));

create unique index if not exists cotizaciones_token_publico on public.cotizaciones (token_publico);

comment on column public.cotizaciones.token_publico is 'Token del enlace público /cotizacion/<token>.';
comment on column public.cotizaciones.respuesta_tipo is
  'Última respuesta del cliente desde el enlace: aceptada, cambios o rechazada. Si es "cambios" y updated_at es posterior, el vendedor ya la editó.';

-- Lo que ve el cliente. Datos limitados: sin teléfonos, correos ni datos internos.
create or replace function public.cotizacion_publica(p_token uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  c public.cotizaciones%rowtype;
  v_hoy date := (private.ahora_local())::date;
  v_vendedor text;
begin
  if p_token is null then
    return null;
  end if;
  select * into c from public.cotizaciones where token_publico = p_token;
  if not found then
    return null;
  end if;

  -- Solo cuenta si la abre alguien sin sesión (el cliente, no el vendedor probando).
  if (select auth.uid()) is null and c.estado in ('borrador', 'enviada', 'aceptada') then
    update public.cotizaciones
       set vista_at = coalesce(vista_at, now()),
           ultima_vista_at = now(),
           veces_vista = veces_vista + 1,
           -- Si el cliente la abrió, ya se le envió.
           estado = case when estado = 'borrador' then 'enviada' else estado end,
           enviada_at = case when estado = 'borrador' then coalesce(enviada_at, now()) else enviada_at end
     where id = c.id
    returning * into c;
  end if;

  select split_part(trim(coalesce(u.nombre, '')), ' ', 1) into v_vendedor
  from public.usuarios u where u.id = c.vendedor_id;

  return jsonb_build_object(
    'empresa', (select coalesce(f.nombre_comercial, f.razon_social) from public.empresa_fiscal f limit 1),
    'folio', c.folio,
    'cliente', c.cliente_nombre,
    'vendedor', nullif(v_vendedor, ''),
    'fecha', c.fecha,
    'vigencia', c.vigencia,
    'estado', c.estado,
    'vencida', c.estado in ('borrador', 'enviada') and c.vigencia < v_hoy,
    'abierta', c.estado in ('borrador', 'enviada') and c.vigencia >= v_hoy,
    'subtotal', c.subtotal,
    'descuento', c.descuento,
    'iva', c.iva,
    'total', c.total,
    'notas', c.notas,
    'partidas', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'nombre', p.nombre,
               'cantidad', p.cantidad,
               'precio_unitario', p.precio_unitario,
               'talla', nullif(p.captura ->> 'talla', ''),
               'color', nullif(p.captura ->> 'color', ''),
               'corte', nullif(p.captura ->> 'corte', ''),
               'manga', nullif(p.captura ->> 'manga', ''),
               'marca', nullif(p.captura ->> 'marca', ''),
               'bordado', case when p.captura -> 'requiereBordado' = 'true'::jsonb
                               then coalesce(nullif(p.captura ->> 'bordadoUbicacion', ''), 'Sí') end)
             order by p.posicion), '[]'::jsonb)
      from public.cotizacion_partidas p where p.cotizacion_id = c.id),
    'respuesta', case when c.respuesta_at is not null then jsonb_build_object(
                   'tipo', c.respuesta_tipo,
                   'nombre', c.respuesta_nombre,
                   'comentario', c.respuesta_comentario,
                   'fecha', c.respuesta_at,
                   -- El vendedor ya actualizó la cotización después de los cambios.
                   'atendida', c.updated_at > c.respuesta_at) end
  );
end;
$$;
comment on function public.cotizacion_publica(uuid) is
  'Cotización para el enlace público (sin sesión). Datos limitados.';
revoke execute on function public.cotizacion_publica(uuid) from public;
grant execute on function public.cotizacion_publica(uuid) to anon, authenticated;

create or replace function public.responder_cotizacion_publica(
  p_token uuid,
  p_respuesta text,
  p_nombre text,
  p_comentario text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.cotizaciones%rowtype;
  v_nombre text := regexp_replace(btrim(coalesce(p_nombre, '')), '\s+', ' ', 'g');
  v_coment text := nullif(btrim(coalesce(p_comentario, '')), '');
  v_hoy date := (private.ahora_local())::date;
  v_titulo text;
  v_mensaje text;
begin
  select * into c from public.cotizaciones where token_publico = p_token for update;
  if not found then
    raise exception 'El enlace no es válido';
  end if;
  if c.estado = 'aceptada' then
    raise exception 'Ya aceptaste esta cotización. Tu vendedor te contactará para confirmar el pedido.';
  elsif c.estado = 'convertida' then
    raise exception 'Esta cotización ya es un pedido en proceso.';
  elsif c.estado = 'rechazada' then
    raise exception 'Esta cotización se cerró. Si te interesa, pide a tu vendedor una nueva.';
  end if;
  if c.vigencia < v_hoy then
    raise exception 'La cotización venció el %. Pide a tu vendedor una actualizada.', to_char(c.vigencia, 'DD/MM/YYYY');
  end if;
  if p_respuesta is null or p_respuesta not in ('aceptada', 'cambios', 'rechazada') then
    raise exception 'Elige una respuesta';
  end if;
  if char_length(v_nombre) < 2 or char_length(v_nombre) > 120 then
    raise exception 'Escribe tu nombre completo';
  end if;
  if p_respuesta = 'cambios' and v_coment is null then
    raise exception 'Cuéntanos qué cambios necesitas';
  end if;
  if char_length(coalesce(v_coment, '')) > 2000 then
    raise exception 'El comentario es muy largo (máximo 2000 caracteres)';
  end if;

  -- updated_at NO se toca: así se sabe si el vendedor la editó después de los cambios.
  update public.cotizaciones
     set respuesta_tipo = p_respuesta,
         respuesta_nombre = v_nombre,
         respuesta_comentario = v_coment,
         respuesta_at = now(),
         estado = case p_respuesta when 'aceptada' then 'aceptada'
                                   when 'rechazada' then 'rechazada'
                                   else 'enviada' end,
         enviada_at = coalesce(enviada_at, now()),
         motivo_rechazo = case when p_respuesta = 'rechazada'
                               then coalesce(v_coment, 'Sin motivo (respondió desde el enlace)')
                               else motivo_rechazo end,
         cerrada_at = case when p_respuesta = 'rechazada' then now() else cerrada_at end
   where id = c.id;

  v_titulo := left(case p_respuesta
      when 'aceptada' then format('Cotización aceptada: %s', c.folio)
      when 'cambios' then format('Piden cambios a la cotización %s', c.folio)
      else format('Cotización rechazada: %s', c.folio) end, 120);
  v_mensaje := left(case p_respuesta
      when 'aceptada' then format('%s (%s) aceptó la cotización por $%s desde el enlace. Conviértela en orden.',
                                  v_nombre, c.cliente_nombre, to_char(c.total, 'FM999,999,990.00'))
      when 'cambios' then format('%s (%s) pide: %s', v_nombre, c.cliente_nombre, v_coment)
      else format('%s (%s) no la aceptó.%s', v_nombre, c.cliente_nombre,
                  case when v_coment is not null then ' Motivo: ' || v_coment else '' end) end, 2000);

  -- Al vendedor; si ya no está activo, a los administradores primarios.
  insert into public.notificaciones
    (envio_id, destinatario_id, destinatario_nombre, remitente_id, remitente_nombre, titulo, mensaje, enlace)
  select gen_random_uuid(), u.id, u.nombre, null, 'Aviso automático', v_titulo, v_mensaje,
         '/cotizaciones?q=' || c.folio
  from public.usuarios u
  join public.roles ro on ro.id = u.rol_id
  where u.estado = 'activo'
    and (u.id = c.vendedor_id
         or (ro.nombre = 'admin_primario'
             and not exists (select 1 from public.usuarios v where v.id = c.vendedor_id and v.estado = 'activo')));

  return jsonb_build_object('tipo', p_respuesta, 'nombre', v_nombre);
end;
$$;
revoke execute on function public.responder_cotizacion_publica(uuid, text, text, text) from public;
grant execute on function public.responder_cotizacion_publica(uuid, text, text, text) to anon, authenticated;

-- ================================================================== 2. PADRÓN DE TALLAS
alter table public.listas_tallas_respuestas
  add column if not exists precargada boolean not null default false;
comment on column public.listas_tallas_respuestas.precargada is
  'true = se copió del padrón del cliente y la persona aún no la confirma desde el enlace.';

create table if not exists public.padron_tallas (
  id uuid primary key default gen_random_uuid(),
  cliente_id uuid not null references public.clientes(id) on delete cascade,
  nombre text not null check (char_length(btrim(nombre)) between 2 and 120),
  area text check (area is null or char_length(area) <= 120),
  -- Talla por prenda: "p:<producto_id>", "n:<nombre de la prenda>" y "t:<tipo de prenda>".
  tallas jsonb not null default '{}'::jsonb check (jsonb_typeof(tallas) = 'object'),
  lista_id uuid references public.listas_tallas(id) on delete set null,
  actualizado_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
comment on table public.padron_tallas is
  'Tallas de cada persona de un cliente, tomadas de sus listas de tallas, para precargar la siguiente.';
create unique index if not exists padron_tallas_persona on public.padron_tallas (cliente_id, lower(btrim(nombre)));
create index if not exists padron_tallas_lista on public.padron_tallas (lista_id);

alter table public.padron_tallas enable row level security;
drop policy if exists lectura on public.padron_tallas;
create policy lectura on public.padron_tallas for select to authenticated
  using ((select private.current_user_role()) in ('admin_primario', 'admin_secundario', 'vendedor'));
drop policy if exists edicion on public.padron_tallas;
create policy edicion on public.padron_tallas for update to authenticated
  using ((select private.current_user_role()) in ('admin_primario', 'admin_secundario', 'vendedor'))
  with check ((select private.current_user_role()) in ('admin_primario', 'admin_secundario', 'vendedor'));
drop policy if exists baja on public.padron_tallas;
create policy baja on public.padron_tallas for delete to authenticated
  using ((select private.current_user_role()) in ('admin_primario', 'admin_secundario', 'vendedor'));
revoke all on public.padron_tallas from anon, authenticated;
grant select, update, delete on public.padron_tallas to authenticated;

-- Nombre de prenda comparable ("Camisa  Oxford" = "camisa oxford").
create or replace function private.norm_prenda(p text)
returns text
language sql
immutable
set search_path = ''
as $$
  select lower(regexp_replace(btrim(coalesce(p, '')), '\s+', ' ', 'g'))
$$;
revoke execute on function private.norm_prenda(text) from public, anon, authenticated;

-- Claves con que se guarda la talla de una prenda de la lista (de la más a la menos específica).
create or replace function private.claves_prenda(p jsonb)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array_remove(array[
    'p:' || nullif(p ->> 'productoId', ''),
    'n:' || nullif(private.norm_prenda(p ->> 'nombre'), ''),
    't:' || nullif(p ->> 'tipoPrenda', '')
  ], null)
$$;
revoke execute on function private.claves_prenda(jsonb) from public, anon, authenticated;

-- Guarda en el padrón lo que capturó una persona (si la lista es de un cliente del catálogo).
create or replace function private.padron_desde_respuesta(r public.listas_tallas_respuestas)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  l public.listas_tallas%rowtype;
  p jsonb;
  v_talla text;
  v_clave text;
  v_mapa jsonb := '{}'::jsonb;
begin
  if r.precargada then
    return;
  end if;
  select * into l from public.listas_tallas where id = r.lista_id;
  if not found or l.cliente_id is null then
    return;
  end if;
  for p in select * from jsonb_array_elements(l.productos) loop
    v_talla := nullif(btrim(r.tallas ->> (p ->> 'clave')), '');
    if v_talla is not null then
      foreach v_clave in array private.claves_prenda(p) loop
        v_mapa := v_mapa || jsonb_build_object(v_clave, v_talla);
      end loop;
    end if;
  end loop;
  if v_mapa = '{}'::jsonb then
    return;
  end if;

  insert into public.padron_tallas as pt (cliente_id, nombre, area, tallas, lista_id, actualizado_at)
  values (l.cliente_id, regexp_replace(btrim(r.nombre), '\s+', ' ', 'g'), nullif(btrim(r.area), ''), v_mapa, l.id, now())
  on conflict (cliente_id, lower(btrim(nombre))) do update
    -- El nombre se queda como se capturó la primera vez (si alguien lo escribe después en
    -- minúsculas, el padrón no cambia); solo se actualizan área y tallas.
    set area = coalesce(excluded.area, pt.area),
        -- Lo nuevo reemplaza lo anterior de esas prendas y conserva el resto.
        tallas = pt.tallas || excluded.tallas,
        lista_id = excluded.lista_id,
        actualizado_at = now();
end;
$$;
revoke execute on function private.padron_desde_respuesta(public.listas_tallas_respuestas) from public, anon, authenticated;

create or replace function private.trg_padron_tallas()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.padron_desde_respuesta(new);
  return null;
end;
$$;
revoke execute on function private.trg_padron_tallas() from public, anon, authenticated;

drop trigger if exists trg_padron_tallas on public.listas_tallas_respuestas;
create trigger trg_padron_tallas
  after insert or update on public.listas_tallas_respuestas
  for each row execute function private.trg_padron_tallas();

-- Carga inicial con lo ya capturado (lo más reciente gana).
do $$
declare
  r public.listas_tallas_respuestas%rowtype;
begin
  for r in
    select x.* from public.listas_tallas_respuestas x
    join public.listas_tallas l on l.id = x.lista_id
    where l.cliente_id is not null and not x.precargada
    order by x.updated_at
  loop
    perform private.padron_desde_respuesta(r);
  end loop;
end $$;

-- Copia a la lista las personas del padrón del cliente que aún no están en ella, con la
-- talla que tenían de cada prenda (solo si esa talla existe en la nueva lista).
-- Devuelve { agregadas, sin_coincidencia }.
create or replace function public.precargar_lista_desde_padron(p_lista uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  l public.listas_tallas%rowtype;
  pad record;
  p jsonb;
  v_talla text;
  v_clave text;
  v_tallas jsonb;
  v_agregadas integer := 0;
  v_sin integer := 0;
  v_total integer;
begin
  select * into l from public.listas_tallas where id = p_lista for update;
  if not found or not private.puede_editar_lista_tallas(p_lista) then
    raise exception 'Lista no encontrada o sin permiso' using errcode = '42501';
  end if;
  if l.estado <> 'abierta' then
    raise exception 'La lista está cerrada';
  end if;
  if l.cliente_id is null then
    raise exception 'La lista no está ligada a un cliente del catálogo: escribe la razón social tal como está en Clientes';
  end if;
  select count(*) into v_total from public.listas_tallas_respuestas where lista_id = l.id;

  for pad in
    select * from public.padron_tallas pt
    where pt.cliente_id = l.cliente_id
      and not exists (select 1 from public.listas_tallas_respuestas r
                      where r.lista_id = l.id and lower(btrim(r.nombre)) = lower(btrim(pt.nombre)))
    order by pt.nombre
  loop
    exit when v_total >= 1000;
    v_tallas := '{}'::jsonb;
    for p in select * from jsonb_array_elements(l.productos) loop
      v_talla := null;
      foreach v_clave in array private.claves_prenda(p) loop
        v_talla := pad.tallas ->> v_clave;
        exit when v_talla is not null;
      end loop;
      if v_talla is not null
         and exists (select 1 from jsonb_array_elements_text(coalesce(p -> 'tallas', '[]'::jsonb)) t where t = v_talla) then
        v_tallas := v_tallas || jsonb_build_object(p ->> 'clave', v_talla);
      end if;
    end loop;

    if v_tallas = '{}'::jsonb then
      v_sin := v_sin + 1;
      continue;
    end if;
    insert into public.listas_tallas_respuestas (lista_id, nombre, area, tallas, precargada)
    values (l.id, pad.nombre, pad.area, v_tallas, true);
    v_agregadas := v_agregadas + 1;
    v_total := v_total + 1;
  end loop;

  return jsonb_build_object('agregadas', v_agregadas, 'sin_coincidencia', v_sin);
end;
$$;
revoke execute on function public.precargar_lista_desde_padron(uuid) from public, anon;
grant execute on function public.precargar_lista_desde_padron(uuid) to authenticated;

-- Enlace público: además de quién ya capturó, quién está precargado y falta confirmar
-- (con su talla, para que la confirme o la cambie).
create or replace function public.lista_tallas_publica(p_token uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  l public.listas_tallas%rowtype;
  v_hoy date := (private.ahora_local())::date;
begin
  select * into l from public.listas_tallas where token = p_token;
  if not found then
    return null;
  end if;

  return jsonb_build_object(
    'titulo', l.titulo,
    'cliente', l.cliente_nombre,
    'instrucciones', l.instrucciones,
    'cierra', l.cierra,
    'abierta', l.estado = 'abierta' and (l.cierra is null or l.cierra >= v_hoy),
    'empresa', (select coalesce(e.nombre_comercial, e.razon_social) from public.empresa_fiscal e limit 1),
    'productos', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'clave', p ->> 'clave',
               'nombre', p ->> 'nombre',
               'color', p ->> 'color',
               'tallas', coalesce(p -> 'tallas', '[]'::jsonb))), '[]'::jsonb)
      from jsonb_array_elements(l.productos) p),
    -- Quién ya capturó (solo el nombre), para no repetirse.
    'capturados', (
      select coalesce(jsonb_agg(r.nombre order by r.nombre), '[]'::jsonb)
      from public.listas_tallas_respuestas r where r.lista_id = l.id and not r.precargada),
    'por_confirmar', (
      select coalesce(jsonb_agg(jsonb_build_object('nombre', r.nombre, 'area', r.area, 'tallas', r.tallas) order by r.nombre), '[]'::jsonb)
      from public.listas_tallas_respuestas r where r.lista_id = l.id and r.precargada)
  );
end;
$$;
revoke execute on function public.lista_tallas_publica(uuid) from public;
grant execute on function public.lista_tallas_publica(uuid) to anon, authenticated;

-- Igual que en listas_tallas.sql; al responder, la persona deja de estar "por confirmar".
create or replace function public.registrar_tallas_publica(
  p_token uuid,
  p_nombre text,
  p_area text,
  p_tallas jsonb,
  p_notas text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  l public.listas_tallas%rowtype;
  v_nombre text := regexp_replace(trim(coalesce(p_nombre, '')), '\s+', ' ', 'g');
  v_tallas jsonb := '{}'::jsonb;
  p jsonb;
  v_talla text;
  v_existia boolean;
begin
  select * into l from public.listas_tallas where token = p_token for share;
  if not found then
    raise exception 'El enlace no es válido';
  end if;
  if l.estado <> 'abierta' or (l.cierra is not null and l.cierra < (private.ahora_local())::date) then
    raise exception 'Esta lista ya se cerró. Comunícate con tu contacto para cualquier cambio.';
  end if;
  if length(v_nombre) < 2 or length(v_nombre) > 120 then
    raise exception 'Escribe tu nombre completo';
  end if;
  if p_tallas is null or jsonb_typeof(p_tallas) <> 'object' then
    raise exception 'Elige tus tallas';
  end if;

  for p in select * from jsonb_array_elements(l.productos) loop
    v_talla := nullif(trim(p_tallas ->> (p ->> 'clave')), '');
    if v_talla is not null then
      if not exists (select 1 from jsonb_array_elements_text(coalesce(p -> 'tallas', '[]'::jsonb)) t where t = v_talla) then
        raise exception 'La talla % no está disponible para %', v_talla, p ->> 'nombre';
      end if;
      v_tallas := v_tallas || jsonb_build_object(p ->> 'clave', v_talla);
    end if;
  end loop;
  if v_tallas = '{}'::jsonb then
    raise exception 'Elige la talla de al menos una prenda';
  end if;

  v_existia := exists (select 1 from public.listas_tallas_respuestas r
                       where r.lista_id = l.id and lower(trim(r.nombre)) = lower(v_nombre) and not r.precargada);
  if not exists (select 1 from public.listas_tallas_respuestas r
                 where r.lista_id = l.id and lower(trim(r.nombre)) = lower(v_nombre))
     and (select count(*) from public.listas_tallas_respuestas r where r.lista_id = l.id) >= 1000 then
    raise exception 'La lista ya está llena. Comunícate con tu contacto.';
  end if;

  insert into public.listas_tallas_respuestas (lista_id, nombre, area, tallas, notas, precargada)
  values (l.id, v_nombre, left(nullif(trim(p_area), ''), 120), v_tallas, left(nullif(trim(p_notas), ''), 300), false)
  on conflict (lista_id, lower(trim(nombre))) do update
    set area = excluded.area, tallas = excluded.tallas, notas = excluded.notas, precargada = false, updated_at = now();

  return jsonb_build_object('actualizado', v_existia, 'nombre', v_nombre);
end;
$$;
revoke execute on function public.registrar_tallas_publica(uuid, text, text, jsonb, text) from public;
grant execute on function public.registrar_tallas_publica(uuid, text, text, jsonb, text) to anon, authenticated;

-- ================================================================== 3. MIS PENDIENTES
-- Nota: sql/encuesta_muestras.sql redefine esta función (agrega muestras y encuestas);
-- si se vuelve a correr este script, hay que correr aquel después.
-- Cada pendiente: { tipo, prioridad (1 urgente, 2 hoy, 3 esta semana), titulo, detalle,
-- fecha, enlace, accion, monto }. Solo lo del usuario que pregunta (sus clientes,
-- cotizaciones, órdenes y listas).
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
  todo as (
    select * from seguimientos
    union all select * from cotizaciones
    union all select * from autorizaciones
    union all select * from cobranza
    union all select * from ordenes
    union all select * from disenos
    union all select * from tallas
    union all select * from facturas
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
  'Pendientes del usuario de todos los módulos de ventas, con prioridad y enlace.';
revoke execute on function public.mis_pendientes() from public, anon;
grant execute on function public.mis_pendientes() to authenticated;
