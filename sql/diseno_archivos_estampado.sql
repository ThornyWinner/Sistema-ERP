-- diseno_archivos_estampado.sql — Mejoras del área de Diseño (plan del 2 de diciembre de 2026):
--
--   #1 Archivos finales de producción por producto.
--      Diseño sube el archivo listo para producir (impresión de sublimación, trazos de
--      corte, ponchado…) a disenos/<orden>/<detalle>/final-<…> y marca para qué taller es.
--      Los tableros de esos talleres lo descargan. Tabla archivos_produccion.
--      Diseño no se completa sin el archivo de Sublimación, Corte y Bordado (para Bordado
--      también vale un logo ligado con ponchado); el admin primario puede saltarlo.
--
--   #2 El cliente manda sus archivos desde un enlace (sin iniciar sesión).
--      Usa el mismo token del enlace de seguimiento del pedido (ordenes.token_seguimiento):
--      /archivos-diseno/<token>. El cliente ve qué falta por producto, sube archivos y/o
--      escribe lo que se le pide; lo que marca como enviado se quita de los faltantes de
--      la solicitud y se avisa al vendedor y a Diseño. Los archivos quedan como
--      referencias del producto (disenos/<orden>/<detalle>/cli-<token>-<…>).
--
--   #3 Nombre y número a estampar por persona en las listas de tallas.
--      Cada prenda de la lista puede pedir «nombre a estampar» y/o «número». La persona
--      los escribe al capturar su talla. Diseño los consulta desde la orden
--      (estampado_orden) y descarga el CSV para la combinación de correspondencia.
--
-- Requiere: aprobacion_disenos.sql, diseno_organizacion.sql, diseno_marca_agua_vivo.sql,
-- seguimiento_publico.sql, listas_tallas.sql y herramientas_vendedor.sql.
-- Se puede ejecutar más de una vez.

-- =================================================================== 0. tipos de archivo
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
              else 'boceto' end
$$;
grant execute on function private.tipo_archivo_diseno(text) to authenticated;

drop policy if exists disenos_alta on storage.objects;
create policy disenos_alta on storage.objects for insert to authenticated
  with check (
    bucket_id = 'disenos'
    and private.orden_de_ruta_diseno(name) is not null
    and case private.tipo_archivo_diseno(name)
      when 'boceto' then
        name ~* '\.(png|jpe?g|webp|pdf)$'
        and ((select private.current_user_role()) = 'admin_primario'
             or ((select private.current_user_role()) = 'disenador'
                 and (select private.taller_ve_orden(private.orden_de_ruta_diseno(name)))))
      when 'referencia' then
        name ~* '\.(png|jpe?g|webp|gif|heic|pdf|ai|cdr|eps|svg|psd|zip|dst|pes|emb)$'
        and (select private.puede_ligar_logos(private.orden_de_ruta_diseno(name)))
      when 'muestra' then
        name ~* '\.(png|jpe?g|webp|heic)$'
        and ((select private.current_user_role()) = 'admin_primario'
             or ((select private.current_user_role()) in ('bordador', 'disenador')
                 and (select private.taller_ve_orden(private.orden_de_ruta_diseno(name)))))
      when 'vista_cliente' then
        name ~* '\.jpe?g$'
        and ((select private.puede_editar_orden(private.orden_de_ruta_diseno(name)))
             or ((select private.current_user_role()) = 'disenador'
                 and (select private.taller_ve_orden(private.orden_de_ruta_diseno(name)))))
      when 'final' then
        name ~* '\.(pdf|png|jpe?g|tiff?|webp|ai|cdr|eps|svg|psd|dxf|plt|hpgl|zip|rar|dst|pes|emb|exp|jef)$'
        and ((select private.current_user_role()) = 'admin_primario'
             or ((select private.current_user_role()) = 'disenador'
                 and (select private.taller_ve_orden(private.orden_de_ruta_diseno(name)))))
    end);

-- =================================================================== 1. archivos finales
create table if not exists public.archivos_produccion (
  id uuid primary key default gen_random_uuid(),
  orden_detalle_id uuid not null references public.orden_detalles(id) on delete cascade,
  orden_id uuid not null references public.ordenes(id) on delete cascade,
  archivo_path text not null unique,
  nombre text not null check (char_length(nombre) between 1 and 200),
  tamano bigint check (tamano is null or tamano >= 0),
  talleres text[] not null default '{}'
    check (talleres <@ array['sublimacion', 'corte', 'costura', 'bordado']::text[]),
  notas text check (notas is null or char_length(notas) <= 300),
  subido_por uuid references public.usuarios(id) on delete set null,
  created_at timestamptz not null default now()
);
comment on table public.archivos_produccion is
  'Archivos finales de Diseño listos para producir (impresión, trazos, ponchado), por producto y taller destino.';
create index if not exists archivos_produccion_detalle_idx on public.archivos_produccion (orden_detalle_id);
create index if not exists archivos_produccion_orden_idx on public.archivos_produccion (orden_id);

alter table public.archivos_produccion enable row level security;
drop policy if exists archivos_produccion_lectura on public.archivos_produccion;
create policy archivos_produccion_lectura on public.archivos_produccion for select to authenticated
  using ((select private.puede_ver_orden(orden_id)));
revoke all on public.archivos_produccion from anon, authenticated;
grant select on public.archivos_produccion to authenticated;

-- Borrado en el bucket: quien puede subirlos.
drop policy if exists disenos_baja_finales on storage.objects;
create policy disenos_baja_finales on storage.objects for delete to authenticated
  using (bucket_id = 'disenos'
         and private.tipo_archivo_diseno(name) = 'final'
         and ((select private.current_user_role()) = 'admin_primario'
              or ((select private.current_user_role()) = 'disenador'
                  and (select private.taller_ve_orden(private.orden_de_ruta_diseno(name))))));

create or replace function public.registrar_archivo_produccion(
  p_detalle uuid, p_archivo text, p_nombre text, p_tamano bigint, p_talleres text[], p_notas text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_orden uuid;
  v_talleres text[];
  v_id uuid;
begin
  select orden_id into v_orden from public.orden_detalles where id = p_detalle;
  if v_orden is null then
    raise exception 'El producto de la orden no existe';
  end if;
  if not (private.current_user_role() = 'admin_primario'
          or (private.current_user_role() = 'disenador' and private.taller_ve_orden(v_orden))) then
    raise exception 'Solo Diseño sube los archivos finales' using errcode = '42501';
  end if;
  if p_archivo is null or p_archivo not like v_orden::text || '/' || p_detalle::text || '/final-%' then
    raise exception 'Ruta de archivo inválida';
  end if;
  -- Solo talleres por los que pasa el producto.
  select coalesce(array_agg(distinct x), '{}') into v_talleres
  from unnest(coalesce(p_talleres, '{}')) x
  where exists (select 1 from public.produccion_taller pt join public.talleres t on t.id = pt.taller_id
                where pt.orden_detalle_id = p_detalle and t.nombre = x and x <> 'diseno');
  if cardinality(v_talleres) = 0 then
    raise exception 'Indica para qué taller es el archivo';
  end if;
  if (select count(*) from public.archivos_produccion where orden_detalle_id = p_detalle) >= 30 then
    raise exception 'Máximo 30 archivos finales por producto';
  end if;
  insert into public.archivos_produccion (orden_detalle_id, orden_id, archivo_path, nombre, tamano, talleres, notas, subido_por)
  values (p_detalle, v_orden, p_archivo, left(coalesce(nullif(btrim(p_nombre), ''), 'archivo'), 200), p_tamano,
          v_talleres, left(nullif(btrim(coalesce(p_notas, '')), ''), 300), private.mi_usuario_id())
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.borrar_archivo_produccion(p_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.archivos_produccion%rowtype;
begin
  select * into r from public.archivos_produccion where id = p_id;
  if not found then
    raise exception 'El archivo no existe';
  end if;
  if not (private.current_user_role() = 'admin_primario'
          or (private.current_user_role() = 'disenador' and private.taller_ve_orden(r.orden_id))) then
    raise exception 'Solo Diseño borra los archivos finales' using errcode = '42501';
  end if;
  delete from public.archivos_produccion where id = p_id;
  return r.archivo_path;
end;
$$;
revoke execute on function public.registrar_archivo_produccion(uuid, text, text, bigint, text[], text) from public, anon;
revoke execute on function public.borrar_archivo_produccion(uuid) from public, anon;
grant execute on function public.registrar_archivo_produccion(uuid, text, text, bigint, text[], text) to authenticated;
grant execute on function public.borrar_archivo_produccion(uuid) to authenticated;

-- Talleres del producto (Sublimación, Corte, Bordado) que aún no tienen archivo final.
-- Para Bordado también cuenta un logo de la biblioteca ligado al producto con su ponchado.
create or replace function private.talleres_sin_archivo_final(p_detalle uuid)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(t.nombre order by array_position(array['sublimacion', 'corte', 'bordado'], t.nombre)), '{}')
  from public.produccion_taller pt
  join public.talleres t on t.id = pt.taller_id
  where pt.orden_detalle_id = p_detalle
    and t.nombre in ('sublimacion', 'corte', 'bordado')
    and not exists (select 1 from public.archivos_produccion a
                    where a.orden_detalle_id = p_detalle and t.nombre = any(a.talleres))
    and not (t.nombre = 'bordado' and exists (
               select 1 from public.orden_detalle_logos ol
               join public.logos_cliente l on l.id = ol.logo_id
               where ol.orden_detalle_id = p_detalle and l.archivo_ponchado is not null))
$$;
revoke execute on function private.talleres_sin_archivo_final(uuid) from public, anon;
grant execute on function private.talleres_sin_archivo_final(uuid) to authenticated;

-- Diseño no se completa sin el archivo final de cada taller que lo necesita (como la
-- revisión técnica). El admin primario puede saltarlo. El nombre del trigger hace que
-- corra después de trg_produccion_exigir_diseno_aprobado (aprobación y revisión primero).
create or replace function private.exigir_archivo_final()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rol text := private.current_user_role();
  v_faltan text[];
begin
  if new.estado = 'completed'
     and old.estado is distinct from 'completed'
     and v_rol is not null
     and v_rol <> 'admin_primario'
     and exists (select 1 from public.talleres t where t.id = new.taller_id and t.nombre = 'diseno') then
    v_faltan := private.talleres_sin_archivo_final(new.orden_detalle_id);
    if cardinality(v_faltan) > 0 then
      raise exception 'Falta subir el archivo final para %: ábrelo en «Archivos finales» de la tarjeta de Diseño',
        (select string_agg(case x when 'sublimacion' then 'Sublimación' when 'corte' then 'Corte' else 'Bordado' end, ', ')
         from unnest(v_faltan) x)
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function private.exigir_archivo_final() from public, anon, authenticated;

drop trigger if exists trg_produccion_exigir_final_diseno on public.produccion_taller;
create trigger trg_produccion_exigir_final_diseno
  before update of estado on public.produccion_taller
  for each row execute function private.exigir_archivo_final();

-- =================================================================== 2. archivos del cliente
-- Orden abierta del enlace (no cancelada ni entregada).
create or replace function private.orden_de_token_abierta(p_token uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select o.id
  from public.ordenes o
  left join public.estados_orden eo on eo.id = o.estado_id
  where o.token_seguimiento = p_token
    and coalesce(eo.nombre, '') not in ('Cancelada', 'Entregada')
$$;
revoke execute on function private.orden_de_token_abierta(uuid) from public, anon, authenticated;

-- ¿El producto sigue en Diseño (sin terminar)?
create or replace function private.detalle_en_diseno(p_orden uuid, p_detalle uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.orden_detalles d
    join public.produccion_taller pt on pt.orden_detalle_id = d.id
    join public.talleres t on t.id = pt.taller_id
    where d.id = p_detalle and d.orden_id = p_orden and t.nombre = 'diseno'
      and coalesce(pt.estado, 'pending') <> 'completed')
$$;
revoke execute on function private.detalle_en_diseno(uuid, uuid) from public, anon, authenticated;

-- Política de subida sin sesión: <orden>/<detalle>/cli-<token>-<aleatorio>.<ext>
create or replace function public.ruta_archivo_cliente_valida(p_nombre text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uuid constant text := '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
  v_partes text[];
  v_orden uuid;
begin
  v_partes := regexp_match(p_nombre,
    '^(' || v_uuid || ')/(' || v_uuid || ')/cli-(' || v_uuid || ')-[a-z0-9]{4,16}\.(png|jpe?g|webp|gif|heic|pdf|ai|cdr|eps|svg|psd|zip)$', 'i');
  if v_partes is null then
    return false;
  end if;
  v_orden := private.orden_de_token_abierta(lower(v_partes[3])::uuid);
  if v_orden is null or v_orden <> lower(v_partes[1])::uuid then
    return false;
  end if;
  if not private.detalle_en_diseno(v_orden, lower(v_partes[2])::uuid) then
    return false;
  end if;
  return (select count(*) from storage.objects
          where bucket_id = 'disenos' and name like v_partes[1] || '/' || v_partes[2] || '/cli-%') < 40;
end;
$$;
revoke execute on function public.ruta_archivo_cliente_valida(text) from public;
grant execute on function public.ruta_archivo_cliente_valida(text) to anon, authenticated;

drop policy if exists disenos_alta_cliente on storage.objects;
create policy disenos_alta_cliente on storage.objects for insert to anon
  with check (bucket_id = 'disenos' and public.ruta_archivo_cliente_valida(name));

-- Lo que ve el cliente en /archivos-diseno/<token>.
create or replace function public.archivos_cliente_publico(p_token uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  o record;
begin
  if p_token is null then
    return null;
  end if;
  select ord.id, ord.folio, coalesce(c.nombre_comercial, c.razon_social) as cliente,
         split_part(trim(coalesce(u.nombre, '')), ' ', 1) as vendedor, coalesce(eo.nombre, '') as estado
    into o
  from public.ordenes ord
  left join public.clientes c on c.id = ord.cliente_id
  left join public.usuarios u on u.id = ord.vendedor_id
  left join public.estados_orden eo on eo.id = ord.estado_id
  where ord.token_seguimiento = p_token;
  if not found then
    return null;
  end if;

  return jsonb_build_object(
    'empresa', (select coalesce(f.nombre_comercial, f.razon_social) from public.empresa_fiscal f limit 1),
    'orden_id', o.id,
    'folio', o.folio,
    'cliente', o.cliente,
    'vendedor', nullif(o.vendedor, ''),
    'abierta', o.estado not in ('Cancelada', 'Entregada'),
    'productos', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'detalle_id', d.id,
               'producto', coalesce(d.descripcion, pr.nombre, 'Producto'),
               'color', coalesce(v.color, d.color),
               'talla', coalesce(v.talla, d.talla),
               'piezas', d.cantidad,
               'faltantes', coalesce(s.faltantes, '{}'),
               'archivos', (select coalesce(jsonb_agg(jsonb_build_object('nombre', r.nombre, 'fecha', r.created_at) order by r.created_at), '[]'::jsonb)
                            from public.referencias_diseno r where r.orden_detalle_id = d.id))
             order by d.created_at), '[]'::jsonb)
      from public.orden_detalles d
      join public.produccion_taller pt on pt.orden_detalle_id = d.id
      join public.talleres t on t.id = pt.taller_id and t.nombre = 'diseno'
      left join public.productos pr on pr.id = d.producto_id
      left join public.variantes_producto v on v.id = d.variante_id
      left join public.solicitudes_diseno s on s.orden_detalle_id = d.id
      where d.orden_id = o.id and coalesce(pt.estado, 'pending') <> 'completed')
  );
end;
$$;
revoke execute on function public.archivos_cliente_publico(uuid) from public;
grant execute on function public.archivos_cliente_publico(uuid) to anon, authenticated;

-- El cliente registra lo que mandó para un producto: archivos ya subidos y/o texto, y
-- qué pendientes cubre. Devuelve los que siguen faltando.
create or replace function public.entregar_archivos_cliente(
  p_token uuid, p_detalle uuid, p_cubre text[], p_texto text, p_archivos jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_orden public.ordenes%rowtype;
  v_orden_id uuid;
  v_producto text;
  v_ant text[];
  v_cubre text[];
  v_rest text[];
  v_texto text := left(nullif(btrim(coalesce(p_texto, '')), ''), 1000);
  a jsonb;
  v_ruta text;
  v_n integer := 0;
  v_disenador uuid;
  v_textos constant jsonb := '{"logo":"logo","colores":"colores","textos":"textos / nombres / números","ubicacion":"ubicación y tamaño","referencia":"foto o muestra de referencia","tallas":"tallas"}';
begin
  v_orden_id := private.orden_de_token_abierta(p_token);
  if v_orden_id is null then
    raise exception 'El enlace no es válido o el pedido ya se cerró';
  end if;
  if not private.detalle_en_diseno(v_orden_id, p_detalle) then
    raise exception 'Este producto ya no está en diseño';
  end if;
  select * into v_orden from public.ordenes where id = v_orden_id;

  -- Archivos: deben estar ya en el bucket, en la carpeta del producto y con este enlace.
  if p_archivos is not null and jsonb_typeof(p_archivos) = 'array' then
    if jsonb_array_length(p_archivos) > 20 then
      raise exception 'Máximo 20 archivos por envío';
    end if;
    for a in select * from jsonb_array_elements(p_archivos) loop
      v_ruta := a ->> 'ruta';
      if v_ruta is null or v_ruta not like v_orden_id::text || '/' || p_detalle::text || '/cli-' || p_token::text || '-%'
         or not exists (select 1 from storage.objects ob where ob.bucket_id = 'disenos' and ob.name = v_ruta) then
        raise exception 'Uno de los archivos no se subió bien; vuelve a intentarlo';
      end if;
      if (select count(*) from public.referencias_diseno where orden_detalle_id = p_detalle) >= 30 then
        raise exception 'Este producto ya tiene el máximo de 30 archivos';
      end if;
      insert into public.referencias_diseno (orden_detalle_id, orden_id, archivo_path, nombre, tamano, subido_por)
      values (p_detalle, v_orden_id, v_ruta,
              left(coalesce(nullif(btrim(a ->> 'nombre'), ''), 'archivo'), 200),
              nullif(a ->> 'tamano', '')::bigint, null)
      on conflict (archivo_path) do nothing;
      v_n := v_n + 1;
    end loop;
  end if;
  if v_n = 0 and v_texto is null then
    raise exception 'Sube un archivo o escribe la información que te pedimos';
  end if;

  select coalesce(d.descripcion, pr.nombre, 'Producto') into v_producto
  from public.orden_detalles d left join public.productos pr on pr.id = d.producto_id where d.id = p_detalle;

  -- Faltantes: se quitan los que el cliente marcó (solo de los que había).
  select faltantes into v_ant from public.solicitudes_diseno where orden_detalle_id = p_detalle for update;
  v_ant := coalesce(v_ant, '{}');
  select coalesce(array_agg(x), '{}') into v_cubre from unnest(coalesce(p_cubre, '{}')) x where x = any(v_ant);
  select coalesce(array_agg(x), '{}') into v_rest from unnest(v_ant) x where not (x = any(v_cubre));

  insert into public.solicitudes_diseno as s (orden_detalle_id, orden_id, descripcion, faltantes)
  values (p_detalle, v_orden_id,
          case when v_texto is not null then format('Del cliente (%s): %s', to_char(private.ahora_local(), 'DD/MM'), v_texto) end,
          '{}')
  on conflict (orden_detalle_id) do update
    set faltantes = v_rest,
        esperando_desde = case when cardinality(v_rest) = 0 then null else s.esperando_desde end,
        descripcion = case when v_texto is null then s.descripcion
                           else left(concat_ws(E'\n\n', s.descripcion,
                                       format('Del cliente (%s): %s', to_char(private.ahora_local(), 'DD/MM'), v_texto)), 2000) end,
        actualizado_por = null,
        updated_at = now();

  -- Avisos: vendedor y diseñador asignado (o todo Diseño si nadie lo tiene).
  select pt.usuario_id into v_disenador
  from public.produccion_taller pt join public.talleres t on t.id = pt.taller_id
  where pt.orden_detalle_id = p_detalle and t.nombre = 'diseno';
  perform private.avisar_diseno(
    array_remove(array[v_orden.vendedor_id, v_disenador], null),
    case when v_disenador is null then array['disenador'] else '{}' end,
    case when cardinality(v_ant) > 0 and cardinality(v_rest) = 0
         then format('Ya están los archivos del cliente: %s', v_orden.folio)
         else format('El cliente mandó información: %s', v_orden.folio) end,
    format('"%s": %s%s%s', v_producto,
           case when v_n > 0 then format('%s archivo(s)', v_n) else 'un mensaje' end,
           case when cardinality(v_cubre) > 0
                then ' (' || (select string_agg(v_textos ->> x, ', ') from unnest(v_cubre) x) || ')' else '' end,
           case when cardinality(v_rest) > 0
                then '. Aún falta: ' || (select string_agg(v_textos ->> x, ', ') from unnest(v_rest) x) else '.' end),
    '/ordenes/' || v_orden_id);

  return jsonb_build_object('faltantes', v_rest, 'archivos', v_n);
end;
$$;
revoke execute on function public.entregar_archivos_cliente(uuid, uuid, text[], text, jsonb) from public;
grant execute on function public.entregar_archivos_cliente(uuid, uuid, text[], text, jsonb) to anon, authenticated;

-- =================================================================== 3. nombre y número
alter table public.listas_tallas_respuestas
  add column if not exists estampado jsonb not null default '{}'::jsonb;
alter table public.listas_tallas_respuestas drop constraint if exists listas_tallas_respuestas_estampado_check;
alter table public.listas_tallas_respuestas
  add constraint listas_tallas_respuestas_estampado_check check (jsonb_typeof(estampado) = 'object');
comment on column public.listas_tallas_respuestas.estampado is
  'Por prenda: {clave: {nombre, numero}} — lo que se estampa en la prenda de la persona.';

-- Valida y limpia el estampado contra las prendas de la lista (solo prendas que lo piden
-- y a las que la persona eligió talla).
create or replace function private.limpiar_estampado(p_productos jsonb, p_tallas jsonb, p_estampado jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  p jsonb;
  v_clave text;
  v_nombre text;
  v_numero text;
  v_item jsonb;
  v_res jsonb := '{}'::jsonb;
begin
  if p_estampado is null or jsonb_typeof(p_estampado) <> 'object' then
    return '{}'::jsonb;
  end if;
  for p in select * from jsonb_array_elements(p_productos) loop
    v_clave := p ->> 'clave';
    continue when nullif(p_tallas ->> v_clave, '') is null;
    v_item := '{}'::jsonb;
    if coalesce((p ->> 'estampaNombre')::boolean, false) then
      v_nombre := nullif(regexp_replace(btrim(coalesce(p_estampado -> v_clave ->> 'nombre', '')), '\s+', ' ', 'g'), '');
      if v_nombre is not null then
        if char_length(v_nombre) > 20 then
          raise exception 'El nombre a estampar en % puede tener hasta 20 letras', p ->> 'nombre';
        end if;
        v_item := v_item || jsonb_build_object('nombre', v_nombre);
      end if;
    end if;
    if coalesce((p ->> 'estampaNumero')::boolean, false) then
      v_numero := nullif(btrim(coalesce(p_estampado -> v_clave ->> 'numero', '')), '');
      if v_numero is not null then
        if v_numero !~ '^[0-9]{1,3}$' then
          raise exception 'El número de % debe ser de 1 a 3 dígitos', p ->> 'nombre';
        end if;
        v_item := v_item || jsonb_build_object('numero', v_numero);
      end if;
    end if;
    if v_item <> '{}'::jsonb then
      v_res := v_res || jsonb_build_object(v_clave, v_item);
    end if;
  end loop;
  return v_res;
end;
$$;
revoke execute on function private.limpiar_estampado(jsonb, jsonb, jsonb) from public, anon;
grant execute on function private.limpiar_estampado(jsonb, jsonb, jsonb) to authenticated;

-- Enlace público: las prendas indican si piden nombre / número; los precargados traen el suyo.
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
               'tallas', coalesce(p -> 'tallas', '[]'::jsonb),
               'estampaNombre', coalesce((p ->> 'estampaNombre')::boolean, false),
               'estampaNumero', coalesce((p ->> 'estampaNumero')::boolean, false))), '[]'::jsonb)
      from jsonb_array_elements(l.productos) p),
    'capturados', (
      select coalesce(jsonb_agg(r.nombre order by r.nombre), '[]'::jsonb)
      from public.listas_tallas_respuestas r where r.lista_id = l.id and not r.precargada),
    'por_confirmar', (
      select coalesce(jsonb_agg(jsonb_build_object('nombre', r.nombre, 'area', r.area, 'tallas', r.tallas,
                                                   'estampado', r.estampado) order by r.nombre), '[]'::jsonb)
      from public.listas_tallas_respuestas r where r.lista_id = l.id and r.precargada)
  );
end;
$$;
revoke execute on function public.lista_tallas_publica(uuid) from public;
grant execute on function public.lista_tallas_publica(uuid) to anon, authenticated;

-- Igual que en herramientas_vendedor.sql, más el estampado (parámetro nuevo opcional).
drop function if exists public.registrar_tallas_publica(uuid, text, text, jsonb, text);
create or replace function public.registrar_tallas_publica(
  p_token uuid,
  p_nombre text,
  p_area text,
  p_tallas jsonb,
  p_notas text default null,
  p_estampado jsonb default null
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
  v_estampado jsonb;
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
  v_estampado := private.limpiar_estampado(l.productos, v_tallas, p_estampado);

  v_existia := exists (select 1 from public.listas_tallas_respuestas r
                       where r.lista_id = l.id and lower(trim(r.nombre)) = lower(v_nombre) and not r.precargada);
  if not exists (select 1 from public.listas_tallas_respuestas r
                 where r.lista_id = l.id and lower(trim(r.nombre)) = lower(v_nombre))
     and (select count(*) from public.listas_tallas_respuestas r where r.lista_id = l.id) >= 1000 then
    raise exception 'La lista ya está llena. Comunícate con tu contacto.';
  end if;

  insert into public.listas_tallas_respuestas (lista_id, nombre, area, tallas, notas, precargada, estampado)
  values (l.id, v_nombre, left(nullif(trim(p_area), ''), 120), v_tallas, left(nullif(trim(p_notas), ''), 300), false, v_estampado)
  on conflict (lista_id, lower(trim(nombre))) do update
    set area = excluded.area, tallas = excluded.tallas, notas = excluded.notas, precargada = false,
        estampado = excluded.estampado, updated_at = now();

  return jsonb_build_object('actualizado', v_existia, 'nombre', v_nombre);
end;
$$;
revoke execute on function public.registrar_tallas_publica(uuid, text, text, jsonb, text, jsonb) from public;
grant execute on function public.registrar_tallas_publica(uuid, text, text, jsonb, text, jsonb) to anon, authenticated;

-- Diseño (y quien ve la orden) consulta nombres y números de las listas ligadas a la orden.
create or replace function public.estampado_orden(p_orden uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.puede_ver_orden(p_orden) then
    raise exception 'Sin permiso para esta orden' using errcode = '42501';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
             'lista_id', l.id,
             'titulo', l.titulo,
             'productos', (select coalesce(jsonb_agg(p - 'precioUnitario'), '[]'::jsonb)
                           from jsonb_array_elements(l.productos) p),
             'personas', (select coalesce(jsonb_agg(jsonb_build_object(
                                   'nombre', r.nombre, 'area', r.area, 'tallas', r.tallas, 'estampado', r.estampado)
                                   order by r.nombre), '[]'::jsonb)
                          from public.listas_tallas_respuestas r where r.lista_id = l.id))
           order by l.created_at), '[]'::jsonb)
    from public.listas_tallas l
    where l.orden_id = p_orden
      and exists (select 1 from jsonb_array_elements(l.productos) p
                  where coalesce((p ->> 'estampaNombre')::boolean, false)
                     or coalesce((p ->> 'estampaNumero')::boolean, false)));
end;
$$;
revoke execute on function public.estampado_orden(uuid) from public, anon;
grant execute on function public.estampado_orden(uuid) to authenticated;

-- Órdenes visibles que tienen una lista de tallas con nombre o número (para mostrar el botón).
create or replace function public.ordenes_con_estampado()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select distinct l.orden_id
  from public.listas_tallas l
  where l.orden_id is not null
    and exists (select 1 from jsonb_array_elements(l.productos) p
                where coalesce((p ->> 'estampaNombre')::boolean, false)
                   or coalesce((p ->> 'estampaNumero')::boolean, false))
    and private.puede_ver_orden(l.orden_id)
$$;
revoke execute on function public.ordenes_con_estampado() from public, anon;
grant execute on function public.ordenes_con_estampado() to authenticated;

-- =================================================================== 4. tiempo real
do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'archivos_produccion') then
    alter publication supabase_realtime add table public.archivos_produccion;
  end if;
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'referencias_diseno') then
    alter publication supabase_realtime add table public.referencias_diseno;
  end if;
end;
$$;
