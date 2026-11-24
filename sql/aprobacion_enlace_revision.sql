-- =====================================================================
-- aprobacion_enlace_revision.sql — El cliente aprueba el boceto desde un enlace, y
-- revisión técnica del archivo final antes de terminar Diseño
-- =====================================================================
-- Requiere sql/aprobacion_disenos.sql y sql/diseno_biblioteca_fichas.sql.
--
--  1. Aprobación por enlace (enlaces_aprobacion). Al enviar el boceto, el vendedor
--     genera un enlace firmado de 30 días a la imagen (el bucket `disenos` sigue
--     privado) y preparar_enlace_aprobacion() le da un token. El cliente abre
--     /aprobar-diseno/<token> SIN iniciar sesión, ve el boceto y presiona
--     "Aprobar" (con su nombre) o "Pedir cambios" (con comentario):
--       - public.propuesta_publica(token): lo que ve la página (rol anon). Registra
--         la primera vez que lo abre (el vendedor lo ve: "lo abrió hace 2 h").
--       - public.responder_propuesta_publica(...): registra la respuesta como si la
--         hubiera capturado el vendedor (canal "enlace") y avisa al vendedor y a Diseño.
--     Si Diseño sube una versión nueva, el enlace viejo lleva a la nueva (si ya se
--     envió) o avisa que viene en camino. Solo se responde una vez por versión.
--
--  2. Revisión técnica (revisiones_diseno). Con el diseño ya aprobado, el diseñador
--     marca una lista según los talleres del producto (textos en curvas, escala 1:1,
--     espejo para sublimación, ponchado probado…). Diseño no se puede terminar sin la
--     lista completa de la versión aprobada vigente (el admin primario puede saltarlo).
--     Si se sube una versión nueva, hay que revisar otra vez.
-- =====================================================================

-- ------------------------------------------------------------------ 1. canal "enlace"
alter table public.propuestas_diseno drop constraint if exists propuestas_diseno_respuesta_canal_check;
alter table public.propuestas_diseno add constraint propuestas_diseno_respuesta_canal_check
  check (respuesta_canal is null
         or respuesta_canal in ('whatsapp', 'correo', 'telefono', 'presencial', 'enlace', 'otro'));

-- ------------------------------------------------------------------ 2. enlaces
create table if not exists public.enlaces_aprobacion (
  propuesta_id uuid primary key references public.propuestas_diseno(id) on delete cascade,
  orden_id uuid not null references public.ordenes(id) on delete cascade,
  token uuid not null unique default gen_random_uuid(),
  -- Enlace firmado de Storage a la imagen del boceto (lo genera el vendedor con su sesión).
  url_archivo text not null check (char_length(url_archivo) <= 2000),
  url_expira timestamptz not null,
  abierto_at timestamptz,
  ultimo_abierto_at timestamptz,
  veces_abierto integer not null default 0,
  creado_por uuid references public.usuarios(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.enlaces_aprobacion is
  'Enlace público (/aprobar-diseno/<token>) para que el cliente apruebe o pida cambios a una versión del boceto.';
create index if not exists enlaces_aprobacion_orden_idx on public.enlaces_aprobacion (orden_id);

alter table public.enlaces_aprobacion enable row level security;
-- Solo quien manda el boceto ve el token (los talleres no deben poder aprobar por el cliente).
drop policy if exists enlaces_lectura on public.enlaces_aprobacion;
create policy enlaces_lectura on public.enlaces_aprobacion for select to authenticated
  using ((select private.puede_editar_orden(orden_id)));
revoke all on public.enlaces_aprobacion from anon, authenticated;
grant select on public.enlaces_aprobacion to authenticated;

-- Crea (o renueva al reenviar) el enlace de una versión; devuelve el token.
create or replace function public.preparar_enlace_aprobacion(p_id uuid, p_url text, p_segundos integer)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.propuestas_diseno%rowtype;
  v_token uuid;
begin
  select * into v from public.propuestas_diseno where id = p_id;
  if not found then
    raise exception 'La propuesta no existe';
  end if;
  if not private.puede_editar_orden(v.orden_id) then
    raise exception 'Sin permiso para esta orden' using errcode = '42501';
  end if;
  if v.estado not in ('por_enviar', 'enviada') then
    raise exception 'Esta versión ya no está pendiente (estado: %)', v.estado;
  end if;
  -- El enlace firmado debe ser del archivo de esta misma versión.
  if p_url is null or position('/storage/v1/object/sign/disenos/' || v.archivo_path || '?' in p_url) = 0 then
    raise exception 'Enlace de archivo inválido';
  end if;
  if p_segundos is null or p_segundos < 3600 or p_segundos > 60 * 24 * 3600 then
    raise exception 'Vigencia inválida';
  end if;

  insert into public.enlaces_aprobacion as e (propuesta_id, orden_id, url_archivo, url_expira, creado_por)
  values (p_id, v.orden_id, p_url, now() + make_interval(secs => p_segundos), private.mi_usuario_id())
  on conflict (propuesta_id) do update
    set url_archivo = excluded.url_archivo, url_expira = excluded.url_expira, updated_at = now()
  returning e.token into v_token;
  return v_token;
end;
$$;
revoke execute on function public.preparar_enlace_aprobacion(uuid, text, integer) from public, anon;
grant execute on function public.preparar_enlace_aprobacion(uuid, text, integer) to authenticated;

-- ------------------------------------------------------------------ 3. página pública
create or replace function public.propuesta_publica(p_token uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  e public.enlaces_aprobacion%rowtype;
  p public.propuestas_diseno%rowtype;
  o record;
  v_nueva_token uuid;
  v_hay_nueva boolean;
  v_piezas integer;
  v_tallas jsonb;
  v_pendiente boolean;
  v_vigente boolean;
begin
  if p_token is null then
    return null;
  end if;
  select * into e from public.enlaces_aprobacion where token = p_token;
  if not found then
    return null;
  end if;
  select * into p from public.propuestas_diseno where id = e.propuesta_id;

  select ord.folio, ord.fecha_entrega, coalesce(c.nombre_comercial, c.razon_social) as cliente,
         split_part(trim(coalesce(u.nombre, '')), ' ', 1) as vendedor,
         coalesce(d.descripcion, pr.nombre, 'Producto') as producto,
         coalesce(v.color, d.color) as color, eo.nombre as estado_orden
    into o
  from public.ordenes ord
  join public.orden_detalles d on d.id = p.orden_detalle_id
  left join public.productos pr on pr.id = d.producto_id
  left join public.variantes_producto v on v.id = d.variante_id
  left join public.clientes c on c.id = ord.cliente_id
  left join public.usuarios u on u.id = ord.vendedor_id
  left join public.estados_orden eo on eo.id = ord.estado_id
  where ord.id = p.orden_id;

  -- Piezas y tallas del mismo producto y color en la orden.
  select coalesce(sum(d.cantidad - coalesce(d.cantidad_devuelta, 0)), 0)::integer,
         coalesce(jsonb_agg(jsonb_build_object('talla', coalesce(vv.talla, d.talla), 'piezas', d.cantidad - coalesce(d.cantidad_devuelta, 0))
                            order by d.created_at) filter (where coalesce(vv.talla, d.talla) is not null), '[]'::jsonb)
    into v_piezas, v_tallas
  from public.orden_detalles d
  left join public.productos pr on pr.id = d.producto_id
  left join public.variantes_producto vv on vv.id = d.variante_id
  where d.orden_id = p.orden_id
    and lower(btrim(coalesce(d.descripcion, pr.nombre, ''))) = lower(btrim(o.producto))
    and lower(btrim(coalesce(vv.color, d.color, ''))) = lower(btrim(coalesce(o.color, '')));

  -- ¿Hay una versión más nueva del mismo producto?
  select exists (select 1 from public.propuestas_diseno x
                 where x.orden_detalle_id = p.orden_detalle_id and x.version > p.version)
    into v_hay_nueva;
  select ea.token into v_nueva_token
  from public.propuestas_diseno x
  join public.enlaces_aprobacion ea on ea.propuesta_id = x.id
  where x.orden_detalle_id = p.orden_detalle_id and x.version > p.version
    and x.estado in ('por_enviar', 'enviada', 'aprobada')
  order by x.version desc limit 1;

  v_pendiente := p.estado in ('por_enviar', 'enviada') and coalesce(o.estado_orden, '') <> 'Cancelada';
  v_vigente := e.url_expira > now();

  if v_pendiente then
    update public.enlaces_aprobacion
    set abierto_at = coalesce(abierto_at, now()), ultimo_abierto_at = now(), veces_abierto = veces_abierto + 1
    where propuesta_id = e.propuesta_id;
  end if;

  return jsonb_build_object(
    'empresa', (select coalesce(f.nombre_comercial, f.razon_social) from public.empresa_fiscal f limit 1),
    'folio', o.folio,
    'cliente', o.cliente,
    'vendedor', nullif(o.vendedor, ''),
    'producto', o.producto,
    'color', o.color,
    'piezas', v_piezas,
    'tallas', v_tallas,
    'fecha_entrega', o.fecha_entrega,
    'version', p.version,
    'estado', p.estado,
    'pendiente', v_pendiente,
    'cancelada', coalesce(o.estado_orden, '') = 'Cancelada',
    'url', case when v_vigente and p.estado <> 'reemplazada' then e.url_archivo end,
    'es_pdf', lower(p.archivo_path) like '%.pdf',
    'vencido', not v_vigente,
    'respuesta', case when p.respuesta_registrada_at is not null then jsonb_build_object(
                   'fecha', p.respuesta_fecha, 'quien', p.respuesta_quien, 'comentarios', p.respuesta_comentarios,
                   'canal', p.respuesta_canal) end,
    'hay_nueva', v_hay_nueva,
    'nueva_token', v_nueva_token
  );
end;
$$;
comment on function public.propuesta_publica(uuid) is
  'Boceto para el enlace público de aprobación (sin sesión). Datos limitados.';
revoke execute on function public.propuesta_publica(uuid) from public;
grant execute on function public.propuesta_publica(uuid) to anon, authenticated;

create or replace function public.responder_propuesta_publica(
  p_token uuid,
  p_aprobada boolean,
  p_nombre text,
  p_comentarios text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  e public.enlaces_aprobacion%rowtype;
  p public.propuestas_diseno%rowtype;
  v_nombre text := regexp_replace(btrim(coalesce(p_nombre, '')), '\s+', ' ', 'g');
  v_coment text := nullif(btrim(coalesce(p_comentarios, '')), '');
  v_orden record;
begin
  select * into e from public.enlaces_aprobacion where token = p_token;
  if not found then
    raise exception 'El enlace no es válido';
  end if;
  select * into p from public.propuestas_diseno where id = e.propuesta_id for update;
  if p.estado = 'reemplazada' then
    raise exception 'Hay una versión más nueva de este diseño. Pide el enlace actualizado a tu vendedor.';
  end if;
  if p.estado not in ('por_enviar', 'enviada') then
    raise exception 'Este diseño ya fue respondido. Si necesitas otro cambio, comunícate con tu vendedor.';
  end if;
  if e.url_expira <= now() then
    raise exception 'El enlace venció. Pide a tu vendedor que te lo vuelva a enviar.';
  end if;
  if p_aprobada is null then
    raise exception 'Elige si apruebas el diseño o pides cambios';
  end if;
  if char_length(v_nombre) < 2 or char_length(v_nombre) > 120 then
    raise exception 'Escribe tu nombre completo';
  end if;
  if not p_aprobada and v_coment is null then
    raise exception 'Cuéntanos qué cambios necesitas';
  end if;
  if char_length(coalesce(v_coment, '')) > 2000 then
    raise exception 'El comentario es muy largo (máximo 2000 caracteres)';
  end if;

  select o.folio, o.vendedor_id, eo.nombre as estado into v_orden
  from public.ordenes o left join public.estados_orden eo on eo.id = o.estado_id
  where o.id = p.orden_id;
  if coalesce(v_orden.estado, '') = 'Cancelada' then
    raise exception 'El pedido está cancelado. Comunícate con tu vendedor.';
  end if;

  update public.propuestas_diseno
  set estado = case when p_aprobada then 'aprobada' else 'rechazada' end,
      enviada_at = coalesce(enviada_at, e.created_at),
      respuesta_fecha = (private.ahora_local())::date,
      respuesta_quien = v_nombre,
      respuesta_canal = 'enlace',
      respuesta_comentarios = v_coment,
      respuesta_registrada_por = null,
      respuesta_registrada_at = now()
  where id = p.id;

  perform private.avisar_diseno(array[v_orden.vendedor_id, p.subida_por], array['disenador'],
    case when p_aprobada then format('El cliente aprobó el diseño: %s (v%s)', v_orden.folio, p.version)
         else format('El cliente pidió cambios: %s (v%s)', v_orden.folio, p.version) end,
    case when p_aprobada then format('%s lo aprobó desde el enlace. Ya puede terminarse en Diseño (tras la revisión técnica).', v_nombre)
         else format('%s pidió desde el enlace: %s', v_nombre, v_coment) end,
    '/ordenes/' || p.orden_id);

  return jsonb_build_object('estado', case when p_aprobada then 'aprobada' else 'rechazada' end, 'nombre', v_nombre);
end;
$$;
revoke execute on function public.responder_propuesta_publica(uuid, boolean, text, text) from public;
grant execute on function public.responder_propuesta_publica(uuid, boolean, text, text) to anon, authenticated;

-- ------------------------------------------------------------------ 4. revisión técnica
-- Lista de puntos según los talleres por los que pasa el producto.
create or replace function private.items_revision(p_detalle uuid)
returns table (clave text, grupo text, texto text)
language sql
stable
security definer
set search_path = ''
as $$
  with talleres as (
    select t.nombre from public.produccion_taller pt join public.talleres t on t.id = pt.taller_id
    where pt.orden_detalle_id = p_detalle
  ),
  catalogo (orden, clave, grupo, taller, texto) as (values
    (1,  'curvas',     'General',     null,          'Textos convertidos a curvas (no dependen de fuentes instaladas)'),
    (2,  'escala',     'General',     null,          'Medidas a escala real 1:1, iguales a las de la ficha técnica'),
    (3,  'ortografia', 'General',     null,          'Textos, nombres y números revisados contra lo que aprobó el cliente'),
    (4,  'colores',    'General',     null,          'Colores (Pantone / hilos) iguales a los aprobados'),
    (5,  'editable',   'General',     null,          'Editable final (.cdr / .ai) guardado en la biblioteca del cliente'),
    (10, 'espejo',     'Sublimación', 'sublimacion', 'Diseño en espejo para la transferencia'),
    (11, 'resolucion', 'Sublimación', 'sublimacion', 'Imágenes incrustadas a 150 dpi o más al tamaño real'),
    (12, 'perfil',     'Sublimación', 'sublimacion', 'Exportado con el perfil de color de la impresora / RIP'),
    (13, 'sangrado',   'Sublimación', 'sublimacion', 'Sangrado de al menos 1 cm en piezas que se cortan después'),
    (20, 'ponchado',   'Bordado',     'bordado',     'Ponchado probado en retazo (o simulado) y aprobado'),
    (21, 'letra',      'Bordado',     'bordado',     'Letras de 5 mm o más de alto'),
    (22, 'puntadas',   'Bordado',     'bordado',     'Puntadas y orden de colores de hilo registrados en el logo'),
    (30, 'molde',      'Corte',       'corte',       'Ubicación del diseño marcada en el molde de cada talla')
  )
  select c.clave, c.grupo, c.texto
  from catalogo c
  where c.taller is null or c.taller in (select nombre from talleres)
  order by c.orden
$$;
revoke execute on function private.items_revision(uuid) from public, anon, authenticated;

create table if not exists public.revisiones_diseno (
  orden_detalle_id uuid primary key references public.orden_detalles(id) on delete cascade,
  orden_id uuid not null references public.ordenes(id) on delete cascade,
  -- Versión aprobada que se revisó: si se sube otra, la revisión deja de valer.
  propuesta_id uuid references public.propuestas_diseno(id) on delete set null,
  marcados text[] not null default '{}',
  notas text check (notas is null or char_length(notas) <= 1000),
  completa boolean not null default false,
  revisado_por uuid references public.usuarios(id) on delete set null,
  revisado_at timestamptz not null default now()
);
comment on table public.revisiones_diseno is
  'Revisión técnica del archivo final (curvas, escala, espejo, ponchado…) antes de terminar Diseño.';
create index if not exists revisiones_diseno_orden_idx on public.revisiones_diseno (orden_id);
create index if not exists revisiones_diseno_propuesta_idx on public.revisiones_diseno (propuesta_id);

alter table public.revisiones_diseno enable row level security;
drop policy if exists revisiones_lectura on public.revisiones_diseno;
create policy revisiones_lectura on public.revisiones_diseno for select to authenticated
  using ((select private.puede_ver_orden(orden_id)));
revoke all on public.revisiones_diseno from anon, authenticated;
grant select on public.revisiones_diseno to authenticated;

-- Versión aprobada vigente del producto (la más nueva aprobada; null si no hay).
create or replace function private.aprobada_vigente(p_detalle uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select id from public.propuestas_diseno
  where orden_detalle_id = p_detalle and estado = 'aprobada'
  order by version desc limit 1
$$;
revoke execute on function private.aprobada_vigente(uuid) from public, anon, authenticated;

-- ¿La revisión está completa para la versión aprobada vigente y los talleres actuales?
create or replace function private.revision_completa(p_detalle uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.revisiones_diseno r
    where r.orden_detalle_id = p_detalle
      and r.propuesta_id is not distinct from private.aprobada_vigente(p_detalle)
      and r.propuesta_id is not null
      and not exists (select 1 from private.items_revision(p_detalle) i where not (i.clave = any(r.marcados)))
  )
$$;
revoke execute on function private.revision_completa(uuid) from public, anon, authenticated;

create or replace function public.revision_diseno(p_detalle uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_orden uuid;
  r public.revisiones_diseno%rowtype;
  v_aprobada uuid;
  v_vigente boolean;
begin
  select orden_id into v_orden from public.orden_detalles where id = p_detalle;
  if v_orden is null or not private.puede_ver_orden(v_orden) then
    raise exception 'Sin permiso para esta orden' using errcode = '42501';
  end if;
  v_aprobada := private.aprobada_vigente(p_detalle);
  select * into r from public.revisiones_diseno where orden_detalle_id = p_detalle;
  v_vigente := found and r.propuesta_id is not null and r.propuesta_id = v_aprobada;
  return jsonb_build_object(
    'items', (select coalesce(jsonb_agg(jsonb_build_object('clave', clave, 'grupo', grupo, 'texto', texto)), '[]'::jsonb)
              from private.items_revision(p_detalle)),
    'marcados', case when v_vigente then to_jsonb(r.marcados) else '[]'::jsonb end,
    'notas', case when v_vigente then r.notas end,
    'completa', private.revision_completa(p_detalle),
    'aprobada', v_aprobada is not null,
    'desactualizada', r.orden_detalle_id is not null and not v_vigente,
    'revisado_at', case when v_vigente then r.revisado_at end,
    'revisado_por', case when v_vigente then (select nombre from public.usuarios where id = r.revisado_por) end
  );
end;
$$;
revoke execute on function public.revision_diseno(uuid) from public, anon;
grant execute on function public.revision_diseno(uuid) to authenticated;

create or replace function public.guardar_revision_diseno(p_detalle uuid, p_marcados text[], p_notas text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_orden uuid;
  v_rol text := private.current_user_role();
  v_aprobada uuid;
  v_marcados text[];
  v_completa boolean;
begin
  select orden_id into v_orden from public.orden_detalles where id = p_detalle;
  if v_orden is null then
    raise exception 'El producto de la orden no existe';
  end if;
  if not (v_rol = 'admin_primario' or (v_rol = 'disenador' and private.taller_ve_orden(v_orden))) then
    raise exception 'Solo Diseño o el administrador primario hacen la revisión técnica' using errcode = '42501';
  end if;
  v_aprobada := private.aprobada_vigente(p_detalle);
  if v_aprobada is null then
    raise exception 'Primero el cliente debe aprobar el diseño; la revisión es del archivo final aprobado';
  end if;
  -- Solo claves válidas para este producto.
  select coalesce(array_agg(i.clave), '{}') into v_marcados
  from private.items_revision(p_detalle) i where i.clave = any(coalesce(p_marcados, '{}'));
  v_completa := not exists (select 1 from private.items_revision(p_detalle) i where not (i.clave = any(v_marcados)));

  insert into public.revisiones_diseno as r (orden_detalle_id, orden_id, propuesta_id, marcados, notas, completa, revisado_por, revisado_at)
  values (p_detalle, v_orden, v_aprobada, v_marcados, left(nullif(btrim(coalesce(p_notas, '')), ''), 1000), v_completa,
          private.mi_usuario_id(), now())
  on conflict (orden_detalle_id) do update
    set propuesta_id = excluded.propuesta_id, marcados = excluded.marcados, notas = excluded.notas,
        completa = excluded.completa, revisado_por = excluded.revisado_por, revisado_at = now();

  return jsonb_build_object('completa', v_completa,
    'faltan', (select count(*) from private.items_revision(p_detalle) i where not (i.clave = any(v_marcados))));
end;
$$;
revoke execute on function public.guardar_revision_diseno(uuid, text[], text) from public, anon;
grant execute on function public.guardar_revision_diseno(uuid, text[], text) to authenticated;

-- ------------------------------------------------------------------ 5. Diseño exige aprobación y revisión
create or replace function private.exigir_diseno_aprobado()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rol text := private.current_user_role();
begin
  if new.estado = 'completed'
     and old.estado is distinct from 'completed'
     and v_rol is not null
     and v_rol <> 'admin_primario'
     and exists (select 1 from public.talleres t where t.id = new.taller_id and t.nombre = 'diseno') then
    if not exists (select 1 from public.propuestas_diseno p
                   where p.orden_detalle_id = new.orden_detalle_id and p.estado = 'aprobada') then
      raise exception 'El cliente aún no aprueba el diseño: sube el boceto y que el vendedor registre su aprobación'
        using errcode = 'check_violation';
    end if;
    if not private.revision_completa(new.orden_detalle_id) then
      raise exception 'Falta la revisión técnica del archivo final (curvas, escala, espejo, ponchado…): ábrela en la tarjeta de Diseño'
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function private.exigir_diseno_aprobado() from public, anon;
