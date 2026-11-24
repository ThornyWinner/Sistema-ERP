-- =====================================================================
-- diseno_biblioteca_fichas.sql — Biblioteca de logos por cliente, ficha técnica,
-- aviso de bocetos sin respuesta y estadísticas de rondas de aprobación
-- =====================================================================
-- Requiere sql/aprobacion_disenos.sql (propuestas_diseno, private.avisar_diseno),
-- sql/rls_por_rol.sql, sql/asistencia.sql (private.ahora_local) y pg_cron.
--
--  1. Biblioteca de logos (logos_cliente): cada logo de un cliente con su técnica
--     (bordado, sublimación, vinil…), ubicación en la prenda, medidas en cm, posición,
--     colores (Pantone), colores de hilo, puntadas y tres archivos en el bucket privado
--     `logos_clientes`:
--       - vista previa (PNG/JPG/WEBP/PDF), la que se manda al cliente y sale en la ficha;
--       - archivo editable de Corel Draw o Illustrator (.cdr, .ai, .eps, .svg, .pdf);
--       - archivo de ponchado para la bordadora (.dst, .pes, .emb, .exp, .jef…).
--     Ruta: logos_clientes/<cliente_id>/<logo_id>/<archivo>.
--     Alta y edición: diseñador y admin primario. Lo consultan admins, vendedores y
--     diseñadores; los demás talleres solo los logos ligados a órdenes de su taller
--     (Bordado necesita el ponchado).
--
--  2. Logos de cada producto de la orden (orden_detalle_logos). Al repetir un pedido
--     desde el historial del cliente, copiar_logos_orden() liga a la orden nueva los
--     mismos logos que llevaba la anterior (por producto y color).
--
--  3. Ficha técnica (fichas_tecnicas): tela e indicaciones de Diseño para Corte,
--     Sublimación y Bordado. El PDF se arma en el navegador con el boceto aprobado,
--     los logos y el desglose de tallas.
--
--  4. Aviso de bocetos sin respuesta: cada hora, los bocetos enviados al cliente hace
--     48 horas o más sin respuesta avisan al vendedor; a las 96 horas, también al admin
--     primario. Si el vendedor reenvía el boceto, el conteo vuelve a empezar.
--     propuestas_diseno.primer_envio_at conserva el primer envío (para estadísticas).
--
--  5. estadisticas_diseno(desde, hasta): rondas hasta la aprobación, aprobados a la
--     primera, tiempo de respuesta del cliente, por diseñador, vendedor y cliente, y
--     bocetos esperando respuesta. Cada usuario ve solo lo de las órdenes que puede ver.
-- =====================================================================

-- ------------------------------------------------------------------ 1. bucket privado
-- Sin lista de tipos MIME: los navegadores mandan .cdr/.ai/.dst como
-- application/octet-stream (o vacío). La extensión se valida en la política y en la tabla.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('logos_clientes', 'logos_clientes', false, 52428800, null)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = null;

-- Logo de la ruta "<cliente_id>/<logo_id>/archivo" (null si no tiene ese formato).
create or replace function private.logo_de_ruta(p_nombre text)
returns uuid
language sql
immutable
set search_path = ''
as $$
  select case when p_nombre ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[^/]+$'
              then split_part(p_nombre, '/', 2)::uuid end
$$;

-- ------------------------------------------------------------------ 2. biblioteca de logos
create table if not exists public.logos_cliente (
  id uuid primary key default gen_random_uuid(),
  cliente_id uuid not null references public.clientes(id) on delete cascade,
  nombre text not null check (char_length(btrim(nombre)) between 1 and 120),
  tecnica text not null default 'bordado'
    check (tecnica in ('bordado', 'sublimacion', 'vinil', 'serigrafia', 'dtf', 'otro')),
  ubicacion text
    check (ubicacion is null or ubicacion in ('pecho_izq', 'pecho_der', 'frente', 'espalda', 'espalda_alta',
                                              'manga_izq', 'manga_der', 'cuello', 'gorra_frente', 'gorra_lateral', 'otra')),
  ancho_cm numeric(6, 2) check (ancho_cm is null or (ancho_cm > 0 and ancho_cm <= 200)),
  alto_cm numeric(6, 2) check (alto_cm is null or (alto_cm > 0 and alto_cm <= 200)),
  -- Referencia para colocarlo: "centrado, a 8 cm bajo el cuello".
  posicion text check (posicion is null or char_length(posicion) <= 300),
  -- Colores de impresión (Pantone / CMYK) y de hilo ("Madeira 1147 rojo").
  colores text[] not null default '{}' check (cardinality(colores) <= 30),
  hilos text[] not null default '{}' check (cardinality(hilos) <= 30),
  puntadas integer check (puntadas is null or (puntadas >= 0 and puntadas <= 2000000)),
  programa text check (programa is null or programa in ('corel', 'illustrator', 'otro')),
  notas text check (notas is null or char_length(notas) <= 2000),
  archivo_vista text check (archivo_vista is null or archivo_vista ~* '\.(png|jpe?g|webp|pdf)$'),
  archivo_fuente text check (archivo_fuente is null or archivo_fuente ~* '\.(cdr|ai|eps|svg|pdf)$'),
  archivo_fuente_nombre text check (archivo_fuente_nombre is null or char_length(archivo_fuente_nombre) <= 200),
  archivo_ponchado text check (archivo_ponchado is null or archivo_ponchado ~* '\.(dst|pes|emb|exp|jef|vp3|xxx|hus|pec|dsb|tbf|vip|sew)$'),
  archivo_ponchado_nombre text check (archivo_ponchado_nombre is null or char_length(archivo_ponchado_nombre) <= 200),
  activo boolean not null default true,
  creado_por uuid references public.usuarios(id) on delete set null,
  created_at timestamptz not null default now(),
  actualizado_por uuid references public.usuarios(id) on delete set null,
  updated_at timestamptz not null default now(),
  -- Los archivos deben estar en la carpeta del propio logo.
  constraint logos_cliente_rutas check (
    (archivo_vista is null or archivo_vista like cliente_id::text || '/' || id::text || '/%')
    and (archivo_fuente is null or archivo_fuente like cliente_id::text || '/' || id::text || '/%')
    and (archivo_ponchado is null or archivo_ponchado like cliente_id::text || '/' || id::text || '/%'))
);
comment on table public.logos_cliente is
  'Biblioteca de logos por cliente: técnica, ubicación, medidas, colores, hilos y archivos (vista, Corel/Illustrator, ponchado).';

create index if not exists logos_cliente_cliente_idx on public.logos_cliente (cliente_id, activo);

-- Logos ligados a cada producto de una orden.
create table if not exists public.orden_detalle_logos (
  orden_detalle_id uuid not null references public.orden_detalles(id) on delete cascade,
  logo_id uuid not null references public.logos_cliente(id) on delete cascade,
  orden_id uuid not null references public.ordenes(id) on delete cascade,
  creado_por uuid references public.usuarios(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (orden_detalle_id, logo_id)
);
comment on table public.orden_detalle_logos is
  'Logos de la biblioteca que lleva cada producto de una orden (se copian al repetir el pedido).';
create index if not exists orden_detalle_logos_logo_idx on public.orden_detalle_logos (logo_id);
create index if not exists orden_detalle_logos_orden_idx on public.orden_detalle_logos (orden_id);

-- ¿El usuario actual puede ver el logo?
create or replace function private.puede_ver_logo(p_logo uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when private.current_user_role() in ('admin_primario', 'admin_secundario', 'vendedor', 'disenador') then true
    when private.current_user_role() is null then false
    else exists (select 1 from public.orden_detalle_logos l
                 where l.logo_id = p_logo and private.taller_ve_orden(l.orden_id))
  end
$$;

create or replace function private.edita_logos()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$ select coalesce(private.current_user_role() in ('admin_primario', 'disenador'), false) $$;

revoke execute on function private.logo_de_ruta(text) from public, anon;
revoke execute on function private.puede_ver_logo(uuid) from public, anon;
revoke execute on function private.edita_logos() from public, anon;
grant execute on function private.logo_de_ruta(text) to authenticated;
grant execute on function private.puede_ver_logo(uuid) to authenticated;
grant execute on function private.edita_logos() to authenticated;

-- Fechas y autor de la última edición.
create or replace function private.logos_cliente_auditoria()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.creado_por := private.mi_usuario_id();
    new.created_at := now();
  else
    new.creado_por := old.creado_por;
    new.created_at := old.created_at;
    -- El logo no cambia de cliente (sus archivos están en la carpeta del cliente).
    if new.cliente_id is distinct from old.cliente_id then
      raise exception 'Un logo no puede pasarse a otro cliente; crea uno nuevo';
    end if;
  end if;
  new.nombre := btrim(new.nombre);
  new.actualizado_por := private.mi_usuario_id();
  new.updated_at := now();
  return new;
end;
$$;
revoke execute on function private.logos_cliente_auditoria() from public, anon, authenticated;

drop trigger if exists trg_logos_cliente_auditoria on public.logos_cliente;
create trigger trg_logos_cliente_auditoria
  before insert or update on public.logos_cliente
  for each row execute function private.logos_cliente_auditoria();

alter table public.logos_cliente enable row level security;
alter table public.orden_detalle_logos enable row level security;

drop policy if exists logos_lectura on public.logos_cliente;
create policy logos_lectura on public.logos_cliente for select to authenticated
  using ((select private.puede_ver_logo(id)));
drop policy if exists logos_alta on public.logos_cliente;
create policy logos_alta on public.logos_cliente for insert to authenticated
  with check ((select private.edita_logos()));
drop policy if exists logos_edicion on public.logos_cliente;
create policy logos_edicion on public.logos_cliente for update to authenticated
  using ((select private.edita_logos())) with check ((select private.edita_logos()));
drop policy if exists logos_baja on public.logos_cliente;
create policy logos_baja on public.logos_cliente for delete to authenticated
  using ((select private.current_user_role()) = 'admin_primario');

revoke all on public.logos_cliente from anon, authenticated;
grant select, insert, update, delete on public.logos_cliente to authenticated;

drop policy if exists logos_orden_lectura on public.orden_detalle_logos;
create policy logos_orden_lectura on public.orden_detalle_logos for select to authenticated
  using ((select private.puede_ver_orden(orden_id)));
-- Altas y bajas solo con vincular_logo() / desvincular_logo() / copiar_logos_orden().
revoke all on public.orden_detalle_logos from anon, authenticated;
grant select on public.orden_detalle_logos to authenticated;

-- Archivos del bucket.
drop policy if exists logos_clientes_lectura on storage.objects;
create policy logos_clientes_lectura on storage.objects for select to authenticated
  using (bucket_id = 'logos_clientes' and (select private.puede_ver_logo(private.logo_de_ruta(name))));

drop policy if exists logos_clientes_alta on storage.objects;
create policy logos_clientes_alta on storage.objects for insert to authenticated
  with check (bucket_id = 'logos_clientes'
              and private.logo_de_ruta(name) is not null
              and name ~* '\.(png|jpe?g|webp|pdf|cdr|ai|eps|svg|dst|pes|emb|exp|jef|vp3|xxx|hus|pec|dsb|tbf|vip|sew)$'
              and (select private.edita_logos()));

drop policy if exists logos_clientes_baja on storage.objects;
create policy logos_clientes_baja on storage.objects for delete to authenticated
  using (bucket_id = 'logos_clientes' and (select private.edita_logos()));

-- ------------------------------------------------------------------ 3. ligar logos a la orden
-- Quién liga: admin primario, el diseñador (si la orden pasa por Diseño) o quien edita la orden.
create or replace function private.puede_ligar_logos(p_orden uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.current_user_role() = 'admin_primario'
      or (private.current_user_role() = 'disenador' and private.taller_ve_orden(p_orden))
      or private.puede_editar_orden(p_orden)
$$;
revoke execute on function private.puede_ligar_logos(uuid) from public, anon, authenticated;

create or replace function public.vincular_logo(p_detalle uuid, p_logo uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_orden uuid;
  v_cliente uuid;
  v_logo public.logos_cliente%rowtype;
begin
  select o.id, o.cliente_id into v_orden, v_cliente
  from public.orden_detalles d join public.ordenes o on o.id = d.orden_id where d.id = p_detalle;
  if not found then
    raise exception 'El producto de la orden no existe';
  end if;
  if not private.puede_ligar_logos(v_orden) then
    raise exception 'Sin permiso para esta orden' using errcode = '42501';
  end if;
  select * into v_logo from public.logos_cliente where id = p_logo;
  if not found then
    raise exception 'El logo no existe';
  end if;
  if v_logo.cliente_id is distinct from v_cliente then
    raise exception 'El logo es de otro cliente';
  end if;
  insert into public.orden_detalle_logos (orden_detalle_id, logo_id, orden_id, creado_por)
  values (p_detalle, p_logo, v_orden, private.mi_usuario_id())
  on conflict do nothing;
end;
$$;

create or replace function public.desvincular_logo(p_detalle uuid, p_logo uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_orden uuid;
begin
  select orden_id into v_orden from public.orden_detalles where id = p_detalle;
  if not found then
    raise exception 'El producto de la orden no existe';
  end if;
  if not private.puede_ligar_logos(v_orden) then
    raise exception 'Sin permiso para esta orden' using errcode = '42501';
  end if;
  delete from public.orden_detalle_logos where orden_detalle_id = p_detalle and logo_id = p_logo;
end;
$$;

-- Al repetir un pedido: liga a la orden nueva los logos (activos) de la anterior. Cada
-- producto nuevo toma los logos del producto anterior con la misma descripción y color;
-- si no hay, los del mismo producto en otro color. Devuelve cuántos ligó.
create or replace function public.copiar_logos_orden(p_origen uuid, p_destino uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cli_origen uuid;
  v_cli_destino uuid;
  v_folio_origen text;
  v_folio_destino text;
  v_total integer;
begin
  select cliente_id, folio into v_cli_origen, v_folio_origen from public.ordenes where id = p_origen;
  select cliente_id, folio into v_cli_destino, v_folio_destino from public.ordenes where id = p_destino;
  if v_cli_origen is null or v_cli_destino is null then
    raise exception 'Orden no encontrada o sin cliente';
  end if;
  if v_cli_origen <> v_cli_destino then
    raise exception 'Las órdenes son de clientes distintos';
  end if;
  if not (private.puede_ver_orden(p_origen) and private.puede_ligar_logos(p_destino)) then
    raise exception 'Sin permiso para estas órdenes' using errcode = '42501';
  end if;

  with origen as (
    select lower(btrim(coalesce(d.descripcion, p.nombre, ''))) as nombre,
           lower(btrim(coalesce(v.color, d.color, ''))) as color,
           l.logo_id
    from public.orden_detalle_logos l
    join public.orden_detalles d on d.id = l.orden_detalle_id
    join public.logos_cliente lg on lg.id = l.logo_id and lg.activo
    left join public.productos p on p.id = d.producto_id
    left join public.variantes_producto v on v.id = d.variante_id
    where l.orden_id = p_origen
  ),
  destino as (
    select d.id,
           lower(btrim(coalesce(d.descripcion, p.nombre, ''))) as nombre,
           lower(btrim(coalesce(v.color, d.color, ''))) as color
    from public.orden_detalles d
    left join public.productos p on p.id = d.producto_id
    left join public.variantes_producto v on v.id = d.variante_id
    where d.orden_id = p_destino
  ),
  parejas as (
    select distinct de.id as detalle, o.logo_id
    from destino de
    join origen o on o.nombre = de.nombre
    where o.color = de.color
       or not exists (select 1 from origen o2 where o2.nombre = de.nombre and o2.color = de.color)
  ),
  ins as (
    insert into public.orden_detalle_logos (orden_detalle_id, logo_id, orden_id, creado_por)
    select detalle, logo_id, p_destino, private.mi_usuario_id() from parejas
    on conflict do nothing
    returning 1
  )
  select count(*) into v_total from ins;

  if v_total > 0 then
    perform private.avisar_diseno(null, array['disenador'],
      format('Pedido repetido: %s', v_folio_destino),
      format('Repite la orden %s. Ya tiene %s logo(s) de la biblioteca ligados: usa la misma vista como boceto.',
             v_folio_origen, v_total),
      '/talleres/diseno');
  end if;
  return v_total;
end;
$$;

revoke execute on function public.vincular_logo(uuid, uuid) from public, anon;
revoke execute on function public.desvincular_logo(uuid, uuid) from public, anon;
revoke execute on function public.copiar_logos_orden(uuid, uuid) from public, anon;
grant execute on function public.vincular_logo(uuid, uuid) to authenticated;
grant execute on function public.desvincular_logo(uuid, uuid) to authenticated;
grant execute on function public.copiar_logos_orden(uuid, uuid) to authenticated;

-- Biblioteca con el nombre del cliente y cuántas veces se ha usado cada logo.
-- (Los diseñadores no leen todo el catálogo de clientes; aquí reciben solo el nombre.)
create or replace function public.biblioteca_logos(p_cliente uuid default null)
returns table (
  id uuid, cliente_id uuid, cliente text, nombre text, tecnica text, ubicacion text,
  ancho_cm numeric, alto_cm numeric, posicion text, colores text[], hilos text[], puntadas integer,
  programa text, notas text, archivo_vista text, archivo_fuente text, archivo_fuente_nombre text,
  archivo_ponchado text, archivo_ponchado_nombre text, activo boolean, updated_at timestamptz,
  veces_usado bigint, ultima_orden text, ultima_fecha date
)
language sql
stable
security definer
set search_path = ''
as $$
  select l.id, l.cliente_id, coalesce(c.nombre_comercial, c.razon_social), l.nombre, l.tecnica, l.ubicacion,
         l.ancho_cm, l.alto_cm, l.posicion, l.colores, l.hilos, l.puntadas, l.programa, l.notas,
         l.archivo_vista, l.archivo_fuente, l.archivo_fuente_nombre, l.archivo_ponchado, l.archivo_ponchado_nombre,
         l.activo, l.updated_at, u.veces, u.folio, u.fecha
  from public.logos_cliente l
  join public.clientes c on c.id = l.cliente_id
  left join lateral (
    select count(distinct x.orden_id) as veces,
           (array_agg(o.folio order by o.fecha_creacion desc, o.created_at desc))[1] as folio,
           max(o.fecha_creacion) as fecha
    from public.orden_detalle_logos x join public.ordenes o on o.id = x.orden_id
    where x.logo_id = l.id
  ) u on true
  where (p_cliente is null or l.cliente_id = p_cliente)
    and private.puede_ver_logo(l.id)
  order by coalesce(c.nombre_comercial, c.razon_social), l.activo desc, l.nombre
$$;
revoke execute on function public.biblioteca_logos(uuid) from public, anon;
grant execute on function public.biblioteca_logos(uuid) to authenticated;

-- Clientes a los que el diseñador puede asignar un logo nuevo (id y nombre).
create or replace function public.clientes_para_logos()
returns table (id uuid, nombre text)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id, coalesce(c.nombre_comercial, c.razon_social)
  from public.clientes c
  where private.current_user_role() in ('admin_primario', 'admin_secundario', 'vendedor', 'disenador')
  order by 2
$$;
revoke execute on function public.clientes_para_logos() from public, anon;
grant execute on function public.clientes_para_logos() to authenticated;

-- ------------------------------------------------------------------ 4. ficha técnica
create table if not exists public.fichas_tecnicas (
  orden_detalle_id uuid primary key references public.orden_detalles(id) on delete cascade,
  orden_id uuid not null references public.ordenes(id) on delete cascade,
  tela text check (tela is null or char_length(tela) <= 200),
  notas_corte text check (notas_corte is null or char_length(notas_corte) <= 2000),
  notas_sublimacion text check (notas_sublimacion is null or char_length(notas_sublimacion) <= 2000),
  notas_bordado text check (notas_bordado is null or char_length(notas_bordado) <= 2000),
  notas_generales text check (notas_generales is null or char_length(notas_generales) <= 2000),
  actualizado_por uuid references public.usuarios(id) on delete set null,
  updated_at timestamptz not null default now()
);
comment on table public.fichas_tecnicas is
  'Indicaciones de Diseño para Corte, Sublimación y Bordado de cada producto (la ficha técnica en PDF).';
create index if not exists fichas_tecnicas_orden_idx on public.fichas_tecnicas (orden_id);

alter table public.fichas_tecnicas enable row level security;
drop policy if exists fichas_lectura on public.fichas_tecnicas;
create policy fichas_lectura on public.fichas_tecnicas for select to authenticated
  using ((select private.puede_ver_orden(orden_id)));
revoke all on public.fichas_tecnicas from anon, authenticated;
grant select on public.fichas_tecnicas to authenticated;

create or replace function public.guardar_ficha_tecnica(
  p_detalle uuid,
  p_tela text,
  p_notas_corte text,
  p_notas_sublimacion text,
  p_notas_bordado text,
  p_notas_generales text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_orden uuid;
  v_rol text := private.current_user_role();
begin
  select orden_id into v_orden from public.orden_detalles where id = p_detalle;
  if not found then
    raise exception 'El producto de la orden no existe';
  end if;
  if not (v_rol = 'admin_primario' or (v_rol = 'disenador' and private.taller_ve_orden(v_orden))) then
    raise exception 'Solo Diseño o el administrador primario llenan la ficha técnica' using errcode = '42501';
  end if;
  insert into public.fichas_tecnicas as f
    (orden_detalle_id, orden_id, tela, notas_corte, notas_sublimacion, notas_bordado, notas_generales,
     actualizado_por, updated_at)
  values (p_detalle, v_orden,
          nullif(btrim(coalesce(p_tela, '')), ''),
          nullif(btrim(coalesce(p_notas_corte, '')), ''),
          nullif(btrim(coalesce(p_notas_sublimacion, '')), ''),
          nullif(btrim(coalesce(p_notas_bordado, '')), ''),
          nullif(btrim(coalesce(p_notas_generales, '')), ''),
          private.mi_usuario_id(), now())
  on conflict (orden_detalle_id) do update
    set tela = excluded.tela,
        notas_corte = excluded.notas_corte,
        notas_sublimacion = excluded.notas_sublimacion,
        notas_bordado = excluded.notas_bordado,
        notas_generales = excluded.notas_generales,
        actualizado_por = excluded.actualizado_por,
        updated_at = now();
end;
$$;
revoke execute on function public.guardar_ficha_tecnica(uuid, text, text, text, text, text) from public, anon;
grant execute on function public.guardar_ficha_tecnica(uuid, text, text, text, text, text) to authenticated;

-- ------------------------------------------------------------------ 5. primer envío
-- enviada_at cambia al reenviar (reinicia el aviso de 48 h); primer_envio_at no, y es la
-- base para medir cuánto tarda el cliente en responder. veces_enviada cuenta reenvíos.
alter table public.propuestas_diseno add column if not exists primer_envio_at timestamptz;
alter table public.propuestas_diseno add column if not exists veces_enviada integer not null default 0;
update public.propuestas_diseno
set primer_envio_at = enviada_at, veces_enviada = 1
where enviada_at is not null and primer_envio_at is null;

-- Esperando respuesta: para el aviso horario.
create index if not exists propuestas_diseno_enviadas_idx
  on public.propuestas_diseno (enviada_at) where estado = 'enviada';
-- Para las estadísticas por fecha de respuesta.
create index if not exists propuestas_diseno_respuesta_idx
  on public.propuestas_diseno (respuesta_registrada_at) where respuesta_registrada_at is not null;

create or replace function public.marcar_propuesta_enviada(p_id uuid, p_canal text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.propuestas_diseno%rowtype;
begin
  select * into v from public.propuestas_diseno where id = p_id for update;
  if not found then
    raise exception 'La propuesta no existe';
  end if;
  if not private.puede_editar_orden(v.orden_id) then
    raise exception 'Sin permiso para esta orden' using errcode = '42501';
  end if;
  if v.estado not in ('por_enviar', 'enviada') then
    raise exception 'Esta versión ya no está pendiente (estado: %)', v.estado;
  end if;
  update public.propuestas_diseno
  set estado = 'enviada', enviada_at = now(), enviada_por = private.mi_usuario_id(),
      primer_envio_at = coalesce(primer_envio_at, now()),
      veces_enviada = veces_enviada + 1,
      canal_envio = nullif(btrim(coalesce(p_canal, '')), '')
  where id = p_id;
end;
$$;

-- Registrar respuesta sin "enviar" antes (p. ej. aprobación en persona) también fija el primer envío.
create or replace function private.propuesta_primer_envio()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.enviada_at is not null and new.primer_envio_at is null then
    new.primer_envio_at := new.enviada_at;
    new.veces_enviada := greatest(new.veces_enviada, 1);
  end if;
  return new;
end;
$$;
revoke execute on function private.propuesta_primer_envio() from public, anon, authenticated;

drop trigger if exists trg_propuesta_primer_envio on public.propuestas_diseno;
create trigger trg_propuesta_primer_envio
  before update on public.propuestas_diseno
  for each row execute function private.propuesta_primer_envio();

-- ------------------------------------------------------------------ 6. aviso de 48 h
create table if not exists public.avisos_boceto (
  propuesta_id uuid not null references public.propuestas_diseno(id) on delete cascade,
  tipo text not null check (tipo in ('48h', '96h')),
  -- Envío al que corresponde el aviso: si se reenvía, vuelve a contar.
  enviada_at timestamptz not null,
  created_at timestamptz not null default now(),
  primary key (propuesta_id, tipo, enviada_at)
);
comment on table public.avisos_boceto is
  'Avisos ya mandados de bocetos sin respuesta del cliente (48 h al vendedor, 96 h también al admin primario).';

alter table public.avisos_boceto enable row level security;
drop policy if exists avisos_boceto_lectura on public.avisos_boceto;
create policy avisos_boceto_lectura on public.avisos_boceto for select to authenticated
  using ((select private.current_user_role()) = 'admin_primario');
revoke all on public.avisos_boceto from anon, authenticated;
grant select on public.avisos_boceto to authenticated;

create or replace function private.recordatorios_bocetos()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_total integer := 0;
  v_tipo text;
  v_horas integer;
begin
  for r in
    select p.id, p.version, p.enviada_at, p.veces_enviada, o.id as orden_id, o.folio, o.vendedor_id,
           coalesce(c.nombre_comercial, c.razon_social, 'el cliente') as cliente,
           coalesce(d.descripcion, pr.nombre, 'Producto') as producto,
           us.estado = 'activo' as vendedor_activo
    from public.propuestas_diseno p
    join public.ordenes o on o.id = p.orden_id
    join public.orden_detalles d on d.id = p.orden_detalle_id
    left join public.productos pr on pr.id = d.producto_id
    left join public.clientes c on c.id = o.cliente_id
    left join public.usuarios us on us.id = o.vendedor_id
    left join public.estados_orden eo on eo.id = o.estado_id
    where p.estado = 'enviada'
      and p.enviada_at <= now() - interval '48 hours'
      and coalesce(eo.nombre, '') not in ('Cancelada', 'Entregada')
  loop
    v_tipo := case when r.enviada_at <= now() - interval '96 hours' then '96h' else '48h' end;
    continue when exists (select 1 from public.avisos_boceto a
                          where a.propuesta_id = r.id and a.enviada_at = r.enviada_at
                            and (a.tipo = v_tipo or a.tipo = '96h'));
    v_horas := floor(extract(epoch from now() - r.enviada_at) / 3600);

    insert into public.notificaciones
      (envio_id, destinatario_id, destinatario_nombre, remitente_id, remitente_nombre, titulo, mensaje, enlace)
    select e.envio, u.id, u.nombre, null, 'Aviso automático',
           left(format('Boceto sin respuesta: %s', r.folio), 120),
           left(format('%s no ha respondido el boceto v%s de "%s" que se le %s hace %s días (%s h). Llámale o reenvíalo; Diseño no puede avanzar sin su aprobación.%s',
                       r.cliente, r.version, r.producto,
                       case when r.veces_enviada > 1 then 'reenvió' else 'envió' end,
                       v_horas / 24, v_horas,
                       case when v_tipo = '96h' and u.id is distinct from r.vendedor_id
                            then ' (Aviso al administrador: ya pasaron más de 4 días.)' else '' end), 2000),
           '/ordenes/' || r.orden_id
    from (select gen_random_uuid() as envio) e
    cross join public.usuarios u
    join public.roles ro on ro.id = u.rol_id
    where u.estado = 'activo'
      and (u.id = r.vendedor_id
           or (ro.nombre = 'admin_primario'
               and (v_tipo = '96h' or r.vendedor_id is null or not coalesce(r.vendedor_activo, false))));

    insert into public.avisos_boceto (propuesta_id, tipo, enviada_at) values (r.id, v_tipo, r.enviada_at)
    on conflict do nothing;
    v_total := v_total + 1;
  end loop;
  return v_total;
end;
$$;
revoke execute on function private.recordatorios_bocetos() from public, anon, authenticated;

create or replace function public.enviar_recordatorios_bocetos()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(private.current_user_role(), '') <> 'admin_primario' then
    raise exception 'Solo el administrador primario puede enviar los recordatorios' using errcode = '42501';
  end if;
  return private.recordatorios_bocetos();
end;
$$;
revoke execute on function public.enviar_recordatorios_bocetos() from public, anon;
grant execute on function public.enviar_recordatorios_bocetos() to authenticated;

-- Cada hora, al minuto 20.
select cron.schedule('bocetos-sin-respuesta', '20 * * * *', $$select private.recordatorios_bocetos()$$);

-- ------------------------------------------------------------------ 7. estadísticas
-- Periodo: productos cuyo diseño se aprobó (respuesta registrada) entre p_desde y p_hasta,
-- hora de Saltillo. "Ronda" = cada versión que se le mostró al cliente.
create or replace function public.estadisticas_diseno(p_desde date, p_hasta date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_rol text := private.current_user_role();
  v_ini timestamptz;
  v_fin timestamptz;
  v jsonb;
begin
  if v_rol is null or v_rol not in ('admin_primario', 'admin_secundario', 'vendedor', 'disenador') then
    raise exception 'Sin permiso para ver estadísticas de diseño' using errcode = '42501';
  end if;
  if p_desde is null or p_hasta is null or p_hasta < p_desde or p_hasta - p_desde > 366 then
    raise exception 'Periodo inválido (máximo un año)';
  end if;
  v_ini := p_desde::timestamp at time zone 'America/Monterrey';
  v_fin := (p_hasta + 1)::timestamp at time zone 'America/Monterrey';

  with vis as (
    select p.*
    from public.propuestas_diseno p
    where private.puede_ver_orden(p.orden_id)
  ),
  -- Versión aprobada vigente de cada producto aprobado en el periodo.
  aprob as (
    select distinct on (a.orden_detalle_id) a.*
    from vis a
    where a.estado = 'aprobada' and a.respuesta_registrada_at >= v_ini and a.respuesta_registrada_at < v_fin
    order by a.orden_detalle_id, a.version desc
  ),
  items as (
    select a.orden_detalle_id, a.orden_id, a.subida_por, a.respuesta_registrada_at,
           (select count(*) from vis x
            where x.orden_detalle_id = a.orden_detalle_id and x.version <= a.version
              and (x.primer_envio_at is not null or x.respuesta_registrada_at is not null)) as rondas,
           (select min(x.subida_at) from vis x where x.orden_detalle_id = a.orden_detalle_id) as primera_subida
    from aprob a
  ),
  -- Respuestas del cliente registradas en el periodo (aprobadas o con cambios).
  resp as (
    select x.*, extract(epoch from x.respuesta_registrada_at - coalesce(x.primer_envio_at, x.subida_at)) / 3600.0 as horas
    from vis x
    where x.respuesta_registrada_at >= v_ini and x.respuesta_registrada_at < v_fin
  ),
  ord as (
    select o.id, o.folio, o.vendedor_id, o.cliente_id,
           coalesce(c.nombre_comercial, c.razon_social, 'Sin cliente') as cliente
    from public.ordenes o left join public.clientes c on c.id = o.cliente_id
    where o.id in (select orden_id from vis)
  ),
  esperando as (
    select x.id, x.version, x.enviada_at, x.orden_id, o.folio, o.cliente, u.nombre as vendedor,
           coalesce(d.descripcion, pr.nombre, 'Producto') as producto,
           extract(epoch from now() - x.enviada_at) / 3600.0 as horas
    from vis x
    join ord o on o.id = x.orden_id
    join public.orden_detalles d on d.id = x.orden_detalle_id
    left join public.productos pr on pr.id = d.producto_id
    left join public.usuarios u on u.id = o.vendedor_id
    left join public.ordenes oo on oo.id = x.orden_id
    left join public.estados_orden eo on eo.id = oo.estado_id
    where x.estado = 'enviada' and coalesce(eo.nombre, '') not in ('Cancelada', 'Entregada')
  )
  select jsonb_build_object(
    'resumen', jsonb_build_object(
      'aprobados', (select count(*) from items),
      'rondas_promedio', (select round(avg(rondas)::numeric, 2) from items),
      'primera_ronda_pct', (select round(100.0 * count(*) filter (where rondas <= 1) / nullif(count(*), 0), 1) from items),
      'dias_hasta_aprobacion', (select round(avg(extract(epoch from respuesta_registrada_at - primera_subida) / 86400.0)::numeric, 1) from items),
      'respuestas', (select count(*) from resp),
      'cambios_pedidos', (select count(*) from resp where estado = 'rechazada'),
      'horas_respuesta_cliente', (select round(avg(horas)::numeric, 1) from resp),
      'versiones_subidas', (select count(*) from vis where subida_at >= v_ini and subida_at < v_fin),
      'esperando', (select count(*) from esperando),
      'esperando_48h', (select count(*) from esperando where horas >= 48)
    ),
    'distribucion', (
      select jsonb_agg(jsonb_build_object('rondas', k, 'productos', n) order by k)
      from (select least(rondas, 4) as k, count(*) as n from items group by 1) t
    ),
    'por_disenador', (
      select jsonb_agg(t order by t.aprobados desc, t.nombre)
      from (
        select coalesce(u.nombre, 'Sin registro') as nombre,
               count(*) as aprobados,
               round(avg(i.rondas)::numeric, 2) as rondas_promedio,
               round(100.0 * count(*) filter (where i.rondas <= 1) / count(*), 1) as primera_ronda_pct,
               (select count(*) from vis x where x.subida_por is not distinct from i.subida_por
                  and x.subida_at >= v_ini and x.subida_at < v_fin) as versiones_subidas
        from items i left join public.usuarios u on u.id = i.subida_por
        group by i.subida_por, u.nombre
      ) t
    ),
    'por_vendedor', (
      select jsonb_agg(t order by t.horas_respuesta desc nulls last)
      from (
        select coalesce(u.nombre, 'Sin vendedor') as nombre,
               count(r.id) as respuestas,
               round(avg(r.horas)::numeric, 1) as horas_respuesta,
               (select count(*) from esperando e join ord o2 on o2.id = e.orden_id
                where o2.vendedor_id is not distinct from o.vendedor_id and e.horas >= 48) as esperando_48h
        from resp r join ord o on o.id = r.orden_id
        left join public.usuarios u on u.id = o.vendedor_id
        group by o.vendedor_id, u.nombre
      ) t
    ),
    'por_cliente', (
      select jsonb_agg(t order by t.rondas_promedio desc, t.aprobados desc)
      from (
        select o.cliente, count(*) as aprobados, round(avg(i.rondas)::numeric, 2) as rondas_promedio,
               max(i.rondas) as max_rondas
        from items i join ord o on o.id = i.orden_id
        group by o.cliente_id, o.cliente
        order by avg(i.rondas) desc, count(*) desc
        limit 10
      ) t
    ),
    'esperando', (
      select jsonb_agg(jsonb_build_object(
               'id', e.id, 'orden_id', e.orden_id, 'folio', e.folio, 'cliente', e.cliente,
               'producto', e.producto, 'version', e.version, 'vendedor', e.vendedor,
               'enviada_at', e.enviada_at, 'horas', round(e.horas::numeric, 0))
             order by e.horas desc)
      from esperando e
    ),
    'ultimos_cambios', (
      select jsonb_agg(t)
      from (
        select o.folio, o.cliente, r.version, r.respuesta_comentarios as cambios, r.respuesta_registrada_at as fecha
        from resp r join ord o on o.id = r.orden_id
        where r.estado = 'rechazada' and r.respuesta_comentarios is not null
        order by r.respuesta_registrada_at desc
        limit 8
      ) t
    )
  ) into v;
  return v;
end;
$$;
revoke execute on function public.estadisticas_diseno(date, date) from public, anon;
grant execute on function public.estadisticas_diseno(date, date) to authenticated;
