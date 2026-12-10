-- =====================================================================
-- diseno_galeria.sql — Galería de trabajos aprobados
-- (plan de Diseño del 7 de diciembre de 2026, mejora #8).
-- =====================================================================
-- Buscador de los bocetos que el cliente aprobó, por giro del cliente, técnica y prenda,
-- para que el vendedor enseñe ejemplos y el diseñador parta de uno anterior.
--
--   1. clientes.giro (industria) y clientes.permiso_galeria:
--        'permitido' → se puede enseñar a otros clientes y usar como base para cualquiera;
--        'privado'   → solo lo ven administración, Diseño y el vendedor de esa orden, y solo
--                      sirve de base para el mismo cliente;
--        null        → aún no se le pregunta: todos lo ven con la marca «pregunta antes de
--                      enseñarlo» y solo sirve de base para el mismo cliente.
--      propuestas_diseno.oculta_galeria: Diseño o el primario quitan un trabajo de la galería.
--   2. galeria_disenos(): la última versión aprobada de cada producto (sin órdenes canceladas).
--   3. Lectura del archivo en el bucket «disenos» para quien lo ve en la galería.
--   4. guardar_galeria_cliente(): giro y permiso (administración y vendedores).
--      ocultar_en_galeria(): Diseño y el primario.
--   5. registrar_diseno_base(): «Usar como base» revisa el permiso y deja constancia; el
--      archivo se copia como referencia del producto nuevo (ref-…, registrar_referencia_diseno).
--
-- Requiere: aprobacion_disenos.sql y diseno_organizacion.sql. Se puede ejecutar más de una vez.
-- Prueba: sql/probar_diseno_galeria.sql
-- =====================================================================
begin;

-- =================================================================== 1. columnas
alter table public.clientes
  add column if not exists giro text check (giro is null or char_length(giro) <= 60),
  add column if not exists permiso_galeria text check (permiso_galeria in ('permitido', 'privado'));
comment on column public.clientes.giro is 'Giro o industria del cliente (galería de diseños).';
comment on column public.clientes.permiso_galeria is
  'permitido: sus diseños aprobados se enseñan y sirven de base para otros; privado: no; null: sin preguntar.';

alter table public.propuestas_diseno
  add column if not exists oculta_galeria boolean not null default false;

create table if not exists public.disenos_base (
  id uuid primary key default gen_random_uuid(),
  orden_detalle_id uuid not null references public.orden_detalles (id) on delete cascade,
  propuesta_base_id uuid not null references public.propuestas_diseno (id) on delete cascade,
  usado_por uuid references public.usuarios (id) on delete set null,
  usado_at timestamptz not null default now(),
  unique (orden_detalle_id, propuesta_base_id)
);
create index if not exists disenos_base_propuesta_idx on public.disenos_base (propuesta_base_id);
alter table public.disenos_base enable row level security;
revoke all on public.disenos_base from public, anon, authenticated;

-- =================================================================== 2. galería
-- ¿El usuario actual ve este trabajo en la galería?
create or replace function private.ve_en_galeria(p_propuesta uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select p.estado = 'aprobada'
       and coalesce(eo.nombre, '') <> 'Cancelada'
       and (not p.oculta_galeria or private.current_user_role() in ('admin_primario', 'disenador'))
       and case
             when private.current_user_role() in ('admin_primario', 'admin_secundario', 'disenador') then true
             when private.current_user_role() = 'vendedor'
               then coalesce(c.permiso_galeria, '') <> 'privado' or o.vendedor_id = private.mi_usuario_id()
             else false
           end
    from public.propuestas_diseno p
    join public.ordenes o on o.id = p.orden_id
    left join public.estados_orden eo on eo.id = o.estado_id
    left join public.clientes c on c.id = o.cliente_id
    where p.id = p_propuesta), false)
$$;
revoke execute on function private.ve_en_galeria(uuid) from public, anon, authenticated;

create or replace function public.galeria_disenos()
returns table (
  propuesta_id uuid, orden_id uuid, folio text, orden_detalle_id uuid, version integer,
  archivo_path text, notas text, aprobada_at timestamptz,
  cliente_id uuid, cliente text, giro text, permiso_galeria text,
  prenda text, producto text, color text, cantidad integer, tecnicas text[],
  disenador text, oculta boolean, usos integer, es_mi_orden boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if coalesce(private.current_user_role(), '') not in ('admin_primario', 'admin_secundario', 'vendedor', 'disenador') then
    raise exception 'Sin permiso para la galería de diseños' using errcode = '42501';
  end if;
  return query
    select p.id, o.id, o.folio, d.id, p.version, p.archivo_path, p.notas,
           coalesce(p.respuesta_registrada_at, p.respuesta_fecha::timestamptz, p.subida_at),
           c.id, coalesce(nullif(btrim(c.nombre_comercial), ''), c.razon_social), c.giro, c.permiso_galeria,
           d.tipo_prenda,
           left(coalesce(nullif(btrim(pr.nombre), ''), nullif(btrim(d.descripcion), ''), d.tipo_prenda, 'Producto'), 80),
           d.color, d.cantidad,
           coalesce((select array_agg(distinct t.nombre order by t.nombre)
                     from public.produccion_taller pt join public.talleres t on t.id = pt.taller_id
                     where pt.orden_detalle_id = d.id and t.nombre in ('sublimacion', 'bordado')), '{}'),
           u.nombre, p.oculta_galeria,
           (select count(*)::integer from public.disenos_base b where b.propuesta_base_id = p.id),
           o.vendedor_id = private.mi_usuario_id()
    from public.propuestas_diseno p
    join public.orden_detalles d on d.id = p.orden_detalle_id
    join public.ordenes o on o.id = p.orden_id
    left join public.clientes c on c.id = o.cliente_id
    left join public.productos pr on pr.id = d.producto_id
    left join public.usuarios u on u.id = p.subida_por
    where p.estado = 'aprobada'
      -- la última aprobada de cada producto
      and not exists (select 1 from public.propuestas_diseno p2
                      where p2.orden_detalle_id = p.orden_detalle_id and p2.estado = 'aprobada'
                        and p2.version > p.version)
      and private.ve_en_galeria(p.id)
    order by 8 desc
    limit 1000;
end;
$$;
revoke execute on function public.galeria_disenos() from public, anon;
grant execute on function public.galeria_disenos() to authenticated;

-- =================================================================== 3. archivo
-- Quien ve el trabajo en la galería puede abrir su archivo aunque no vea la orden.
create or replace function private.archivo_en_galeria(p_nombre text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.propuestas_diseno p
                 where p.archivo_path = p_nombre and private.ve_en_galeria(p.id))
$$;
revoke execute on function private.archivo_en_galeria(text) from public, anon;
-- La política de Storage se evalúa con el rol del usuario.
grant execute on function private.archivo_en_galeria(text) to authenticated;

drop policy if exists disenos_lectura_galeria on storage.objects;
create policy disenos_lectura_galeria on storage.objects for select to authenticated
  using (bucket_id = 'disenos' and private.tipo_archivo_diseno(name) = 'boceto'
         and (select private.current_user_role()) in ('admin_primario', 'admin_secundario', 'vendedor', 'disenador')
         and private.archivo_en_galeria(name));

-- =================================================================== 4. permisos y ocultar
create or replace function public.guardar_galeria_cliente(p_cliente uuid, p_giro text, p_permiso text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(private.current_user_role(), '') not in ('admin_primario', 'admin_secundario', 'vendedor') then
    raise exception 'Solo administración y ventas definen el giro y el permiso del cliente' using errcode = '42501';
  end if;
  if p_permiso is not null and p_permiso not in ('permitido', 'privado') then
    raise exception 'Permiso no válido';
  end if;
  update public.clientes
     set giro = left(nullif(btrim(coalesce(p_giro, '')), ''), 60),
         permiso_galeria = p_permiso
   where id = p_cliente;
  if not found then
    raise exception 'El cliente no existe';
  end if;
end;
$$;
revoke execute on function public.guardar_galeria_cliente(uuid, text, text) from public, anon;
grant execute on function public.guardar_galeria_cliente(uuid, text, text) to authenticated;

create or replace function public.ocultar_en_galeria(p_propuesta uuid, p_oculta boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(private.current_user_role(), '') not in ('admin_primario', 'disenador') then
    raise exception 'Solo Diseño y el administrador principal quitan trabajos de la galería' using errcode = '42501';
  end if;
  update public.propuestas_diseno set oculta_galeria = coalesce(p_oculta, false)
   where id = p_propuesta and estado = 'aprobada';
  if not found then
    raise exception 'Ese diseño no está aprobado';
  end if;
end;
$$;
revoke execute on function public.ocultar_en_galeria(uuid, boolean) from public, anon;
grant execute on function public.ocultar_en_galeria(uuid, boolean) to authenticated;

-- =================================================================== 5. usar como base
create or replace function public.registrar_diseno_base(p_detalle uuid, p_propuesta uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_orden uuid;
  v_cliente uuid;
  v_cliente_base uuid;
  v_permiso text;
begin
  select d.orden_id, o.cliente_id into v_orden, v_cliente
  from public.orden_detalles d join public.ordenes o on o.id = d.orden_id
  where d.id = p_detalle;
  if v_orden is null then
    raise exception 'El producto de la orden no existe';
  end if;
  if not private.puede_ligar_logos(v_orden) then
    raise exception 'Sin permiso para esta orden' using errcode = '42501';
  end if;
  if not private.ve_en_galeria(p_propuesta) then
    raise exception 'Ese diseño no está en la galería' using errcode = '42501';
  end if;
  select o.cliente_id, c.permiso_galeria into v_cliente_base, v_permiso
  from public.propuestas_diseno p
  join public.ordenes o on o.id = p.orden_id
  left join public.clientes c on c.id = o.cliente_id
  where p.id = p_propuesta;
  if v_cliente_base is distinct from v_cliente and coalesce(v_permiso, '') <> 'permitido' then
    raise exception 'El cliente de ese diseño no dio permiso para usarlo en otros clientes';
  end if;
  insert into public.disenos_base (orden_detalle_id, propuesta_base_id, usado_por)
  values (p_detalle, p_propuesta, private.mi_usuario_id())
  on conflict (orden_detalle_id, propuesta_base_id) do update set usado_at = now(), usado_por = excluded.usado_por;
end;
$$;
revoke execute on function public.registrar_diseno_base(uuid, uuid) from public, anon;
grant execute on function public.registrar_diseno_base(uuid, uuid) to authenticated;

commit;
