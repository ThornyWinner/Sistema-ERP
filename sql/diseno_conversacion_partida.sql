-- =====================================================================
-- diseno_conversacion_partida.sql — Conversación interna por producto
-- (plan de Diseño del 7 de diciembre de 2026, mejora #6).
-- =====================================================================
-- Un hilo de mensajes dentro de cada partida (orden_detalles) entre vendedor, Diseño,
-- administración y los talleres por los que pasa el producto, con menciones y un adjunto
-- por mensaje. Sustituye los WhatsApp que se pierden y queda como historial junto a las
-- versiones del boceto. Los mensajes no se editan ni se borran.
--
--   1. mensajes_partida y mensajes_partida_lecturas (lo último que leyó cada quien).
--   2. Quién participa: puede leer quien ve la orden. Se puede mencionar a los
--      administradores, al vendedor de la orden y a la gente de los talleres por los que
--      pasa ESTE producto (participantes_partida).
--   3. enviar_mensaje_partida(): guarda el mensaje y avisa a los mencionados y a quienes
--      siguen la partida (vendedor, diseñador asignado y quienes ya escribieron). Cada
--      aviso lleva a la pantalla de su rol con la conversación abierta.
--   4. mensajes_partida(), marcar_mensajes_leidos() y mensajes_sin_leer() (insignias).
--   5. Adjuntos en el bucket «disenos»: <orden>/<partida>/msg-<...>; los sube quien ve la
--      orden; quien lo subió puede borrarlo mientras no esté en un mensaje.
--   6. Realtime: la tabla entra a la publicación (cada quien recibe solo lo que ve).
--
-- Requiere: aprobacion_disenos.sql y diseno_marca_agua_vivo.sql. Se puede ejecutar más de una vez.
-- Prueba: sql/probar_diseno_conversacion_partida.sql
-- =====================================================================
begin;

-- =================================================================== 1. tablas
create table if not exists public.mensajes_partida (
  id uuid primary key default gen_random_uuid(),
  orden_id uuid not null references public.ordenes (id) on delete cascade,
  orden_detalle_id uuid not null references public.orden_detalles (id) on delete cascade,
  autor_id uuid references public.usuarios (id) on delete set null,
  autor_nombre text not null,
  autor_rol text,
  texto text not null default '' check (char_length(texto) <= 2000),
  menciones uuid[] not null default '{}',
  adjunto_path text,
  adjunto_nombre text check (adjunto_nombre is null or char_length(adjunto_nombre) <= 200),
  adjunto_tipo text check (adjunto_tipo is null or char_length(adjunto_tipo) <= 100),
  created_at timestamptz not null default now(),
  check (btrim(texto) <> '' or adjunto_path is not null)
);
create index if not exists mensajes_partida_detalle_idx on public.mensajes_partida (orden_detalle_id, created_at);
create index if not exists mensajes_partida_orden_idx on public.mensajes_partida (orden_id);

comment on table public.mensajes_partida is
  'Conversación interna por producto: vendedor, Diseño, administración y talleres (sql/diseno_conversacion_partida.sql).';

create table if not exists public.mensajes_partida_lecturas (
  usuario_id uuid not null references public.usuarios (id) on delete cascade,
  orden_detalle_id uuid not null references public.orden_detalles (id) on delete cascade,
  leido_at timestamptz not null default now(),
  primary key (usuario_id, orden_detalle_id)
);

alter table public.mensajes_partida enable row level security;
alter table public.mensajes_partida_lecturas enable row level security;
revoke all on public.mensajes_partida from public, anon, authenticated;
revoke all on public.mensajes_partida_lecturas from public, anon, authenticated;

-- Solo lectura directa (la usa Realtime); todo lo demás va por las funciones.
grant select on public.mensajes_partida to authenticated;
drop policy if exists mensajes_partida_lectura on public.mensajes_partida;
create policy mensajes_partida_lectura on public.mensajes_partida for select to authenticated
  using ((select private.puede_ver_orden(orden_id)));

-- =================================================================== 2. participantes
-- Taller de un rol (el mismo mapeo que private.mi_taller_id).
create or replace function private.taller_de_rol(p_rol text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_rol
    when 'disenador' then 'diseno'
    when 'sublimador' then 'sublimacion'
    when 'cortador' then 'corte'
    when 'costurera' then 'costura'
    when 'bordador' then 'bordado'
  end
$$;
revoke execute on function private.taller_de_rol(text) from public, anon, authenticated;

-- ¿Este usuario participa en la conversación de esta partida?
create or replace function private.participa_en_partida(p_usuario uuid, p_detalle uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select case
      when r.nombre in ('admin_primario', 'admin_secundario') then true
      when r.nombre = 'vendedor' then o.vendedor_id = u.id
      else exists (select 1 from public.produccion_taller pt
                   join public.talleres t on t.id = pt.taller_id
                   where pt.orden_detalle_id = d.id and t.nombre = private.taller_de_rol(r.nombre))
    end
    from public.usuarios u
    join public.roles r on r.id = u.rol_id
    cross join public.orden_detalles d
    join public.ordenes o on o.id = d.orden_id
    where u.id = p_usuario and u.estado = 'activo' and d.id = p_detalle), false)
$$;
revoke execute on function private.participa_en_partida(uuid, uuid) from public, anon, authenticated;

create or replace function public.participantes_partida(p_detalle uuid)
returns table (id uuid, nombre text, rol text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_orden uuid;
begin
  select d.orden_id into v_orden from public.orden_detalles d where d.id = p_detalle;
  if v_orden is null or not private.puede_ver_orden(v_orden) then
    raise exception 'Sin permiso para esta orden' using errcode = '42501';
  end if;
  return query
    select u.id, u.nombre, r.nombre
    from public.usuarios u join public.roles r on r.id = u.rol_id
    where u.estado = 'activo' and u.id is distinct from private.mi_usuario_id()
      and private.participa_en_partida(u.id, p_detalle)
    order by case r.nombre when 'vendedor' then 0 when 'disenador' then 1
                           when 'admin_primario' then 3 when 'admin_secundario' then 3 else 2 end, u.nombre;
end;
$$;
revoke execute on function public.participantes_partida(uuid) from public, anon;
grant execute on function public.participantes_partida(uuid) to authenticated;

-- =================================================================== 3. enviar
create or replace function public.enviar_mensaje_partida(
  p_detalle uuid, p_texto text, p_menciones uuid[] default '{}',
  p_adjunto text default null, p_adjunto_nombre text default null, p_adjunto_tipo text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_yo uuid := private.mi_usuario_id();
  v_yo_nombre text;
  v_rol text := private.current_user_role();
  v_orden uuid;
  v_folio text;
  v_vendedor uuid;
  v_producto text;
  v_texto text := btrim(coalesce(p_texto, ''));
  v_menciones uuid[];
  v_seguidores uuid[];
  v_id uuid;
  v_envio uuid := gen_random_uuid();
begin
  select d.orden_id, o.folio, o.vendedor_id,
         left(coalesce(nullif(btrim(p.nombre), ''), nullif(btrim(d.descripcion), ''),
                       nullif(btrim(d.tipo_prenda), ''), 'Producto'), 60)
    into v_orden, v_folio, v_vendedor, v_producto
  from public.orden_detalles d
  join public.ordenes o on o.id = d.orden_id
  left join public.productos p on p.id = d.producto_id
  where d.id = p_detalle;
  if v_orden is null then
    raise exception 'El producto no existe';
  end if;
  if v_yo is null or not private.puede_ver_orden(v_orden) then
    raise exception 'Sin permiso para esta orden' using errcode = '42501';
  end if;
  if v_texto = '' and p_adjunto is null then
    raise exception 'Escribe un mensaje o adjunta un archivo';
  end if;
  if char_length(v_texto) > 2000 then
    raise exception 'El mensaje es muy largo (máximo 2000 caracteres)';
  end if;
  if p_adjunto is not null and p_adjunto not like v_orden::text || '/' || p_detalle::text || '/msg-%' then
    raise exception 'Ruta de adjunto inválida';
  end if;

  -- Solo se puede mencionar a quien participa en la partida.
  select coalesce(array_agg(distinct m), '{}') into v_menciones
  from unnest(coalesce(p_menciones, '{}')) m
  where m is distinct from v_yo and private.participa_en_partida(m, p_detalle);

  select u.nombre into v_yo_nombre from public.usuarios u where u.id = v_yo;

  insert into public.mensajes_partida (orden_id, orden_detalle_id, autor_id, autor_nombre, autor_rol, texto, menciones,
                                       adjunto_path, adjunto_nombre, adjunto_tipo)
  values (v_orden, p_detalle, v_yo, coalesce(v_yo_nombre, 'Usuario'), v_rol, v_texto, v_menciones,
          p_adjunto, left(nullif(btrim(coalesce(p_adjunto_nombre, '')), ''), 200), left(p_adjunto_tipo, 100))
  returning id into v_id;

  -- Quien escribe ya leyó todo hasta aquí.
  insert into public.mensajes_partida_lecturas (usuario_id, orden_detalle_id, leido_at)
  values (v_yo, p_detalle, now())
  on conflict (usuario_id, orden_detalle_id) do update set leido_at = excluded.leido_at;

  -- Siguen la partida: el vendedor, los diseñadores asignados y quienes ya escribieron.
  select coalesce(array_agg(distinct s), '{}') into v_seguidores
  from (
    select v_vendedor as s
    union all
    select pt.usuario_id from public.produccion_taller pt
    join public.talleres t on t.id = pt.taller_id and t.nombre = 'diseno'
    where pt.orden_detalle_id = p_detalle
    union all
    select m.autor_id from public.mensajes_partida m where m.orden_detalle_id = p_detalle
  ) x
  where s is not null and s is distinct from v_yo and not (s = any(v_menciones))
    and private.participa_en_partida(s, p_detalle);

  insert into public.notificaciones
    (envio_id, destinatario_id, destinatario_nombre, remitente_id, remitente_nombre, titulo, mensaje, enlace)
  select v_envio, u.id, u.nombre, v_yo, coalesce(v_yo_nombre, 'Usuario'),
         left(case when u.id = any(v_menciones)
                   then format('%s te mencionó · %s · %s', coalesce(v_yo_nombre, 'Alguien'), v_folio, v_producto)
                   else format('Mensaje nuevo · %s · %s', v_folio, v_producto) end, 120),
         left(coalesce(nullif(v_texto, ''), 'Adjuntó un archivo: ' || coalesce(p_adjunto_nombre, 'archivo')), 2000),
         case when r.nombre in ('admin_primario', 'admin_secundario', 'vendedor')
                then '/ordenes/' || v_orden || '?conversacion=' || p_detalle
              when r.nombre = 'disenador'
                then '/talleres/diseno/orden/' || v_orden || '?conversacion=' || p_detalle
              else '/talleres/' || private.taller_de_rol(r.nombre) || '?conversacion=' || p_detalle end
  from public.usuarios u
  join public.roles r on r.id = u.rol_id
  where u.estado = 'activo' and (u.id = any(v_menciones) or u.id = any(v_seguidores));

  return v_id;
end;
$$;
revoke execute on function public.enviar_mensaje_partida(uuid, text, uuid[], text, text, text) from public, anon;
grant execute on function public.enviar_mensaje_partida(uuid, text, uuid[], text, text, text) to authenticated;

-- =================================================================== 4. leer
create or replace function public.mensajes_partida(p_detalle uuid)
returns table (id uuid, autor_id uuid, autor_nombre text, autor_rol text, texto text, menciones jsonb,
               adjunto_path text, adjunto_nombre text, adjunto_tipo text, created_at timestamptz, mio boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_orden uuid;
  v_yo uuid := private.mi_usuario_id();
begin
  select d.orden_id into v_orden from public.orden_detalles d where d.id = p_detalle;
  if v_orden is null or not private.puede_ver_orden(v_orden) then
    raise exception 'Sin permiso para esta orden' using errcode = '42501';
  end if;
  return query
    select m.id, m.autor_id, m.autor_nombre, m.autor_rol, m.texto,
           coalesce((select jsonb_agg(jsonb_build_object('id', u.id, 'nombre', u.nombre) order by u.nombre)
                     from public.usuarios u where u.id = any(m.menciones)), '[]'::jsonb),
           m.adjunto_path, m.adjunto_nombre, m.adjunto_tipo, m.created_at, m.autor_id = v_yo
    from public.mensajes_partida m
    where m.orden_detalle_id = p_detalle
    order by m.created_at, m.id;
end;
$$;
revoke execute on function public.mensajes_partida(uuid) from public, anon;
grant execute on function public.mensajes_partida(uuid) to authenticated;

create or replace function public.marcar_mensajes_leidos(p_detalle uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_orden uuid;
  v_yo uuid := private.mi_usuario_id();
begin
  select d.orden_id into v_orden from public.orden_detalles d where d.id = p_detalle;
  if v_yo is null or v_orden is null or not private.puede_ver_orden(v_orden) then
    raise exception 'Sin permiso para esta orden' using errcode = '42501';
  end if;
  insert into public.mensajes_partida_lecturas (usuario_id, orden_detalle_id, leido_at)
  values (v_yo, p_detalle, now())
  on conflict (usuario_id, orden_detalle_id) do update set leido_at = excluded.leido_at;
end;
$$;
revoke execute on function public.marcar_mensajes_leidos(uuid) from public, anon;
grant execute on function public.marcar_mensajes_leidos(uuid) to authenticated;

-- Mensajes de otros que no he leído, por partida (de una orden o de todas las que veo).
create or replace function public.mensajes_sin_leer(p_orden uuid default null)
returns table (orden_id uuid, orden_detalle_id uuid, sin_leer integer, menciones integer, total integer)
language sql
stable
security definer
set search_path = ''
as $$
  select m.orden_id, m.orden_detalle_id,
         (count(*) filter (where m.autor_id is distinct from private.mi_usuario_id()
                             and m.created_at > coalesce(l.leido_at, '-infinity')))::integer,
         (count(*) filter (where m.autor_id is distinct from private.mi_usuario_id()
                             and m.created_at > coalesce(l.leido_at, '-infinity')
                             and private.mi_usuario_id() = any(m.menciones)))::integer,
         count(*)::integer
  from public.mensajes_partida m
  left join public.mensajes_partida_lecturas l
    on l.orden_detalle_id = m.orden_detalle_id and l.usuario_id = private.mi_usuario_id()
  where (p_orden is null or m.orden_id = p_orden)
    and private.puede_ver_orden(m.orden_id)
  group by m.orden_id, m.orden_detalle_id, l.leido_at
$$;
revoke execute on function public.mensajes_sin_leer(uuid) from public, anon;
grant execute on function public.mensajes_sin_leer(uuid) to authenticated;

-- =================================================================== 5. adjuntos
-- «msg-» en el nombre del archivo = adjunto de la conversación.
create or replace function private.tipo_archivo_diseno(p_nombre text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when split_part(p_nombre, '/', 3) like 'ref-%' then 'referencia'
              when split_part(p_nombre, '/', 3) like 'cli-%' then 'referencia'
              when split_part(p_nombre, '/', 3) like 'muestra-%' then 'muestra'
              when split_part(p_nombre, '/', 3) like 'cliente-%' then 'vista_cliente'
              when split_part(p_nombre, '/', 3) like 'final-%' then 'final'
              when split_part(p_nombre, '/', 3) like 'msg-%' then 'mensaje'
              else 'boceto' end
$$;

drop policy if exists disenos_alta_mensajes on storage.objects;
create policy disenos_alta_mensajes on storage.objects for insert to authenticated
  with check (
    bucket_id = 'disenos'
    and private.tipo_archivo_diseno(name) = 'mensaje'
    and private.orden_de_ruta_diseno(name) is not null
    and name ~* '\.(png|jpe?g|webp|gif|heic|pdf|ai|cdr|eps|svg|psd|zip|dst|pes|emb|xlsx?|docx?|csv|txt)$'
    and (select private.puede_ver_orden(private.orden_de_ruta_diseno(name)))
  );

-- Quien lo subió lo puede borrar mientras no esté en un mensaje (p. ej. si falló el envío).
drop policy if exists disenos_baja_mensajes on storage.objects;
create policy disenos_baja_mensajes on storage.objects for delete to authenticated
  using (
    bucket_id = 'disenos'
    and private.tipo_archivo_diseno(name) = 'mensaje'
    and owner_id = (select auth.uid())::text
    and not exists (select 1 from public.mensajes_partida m where m.adjunto_path = name)
  );

-- =================================================================== 6. Realtime
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'mensajes_partida') then
    alter publication supabase_realtime add table public.mensajes_partida;
  end if;
end;
$$;

commit;
