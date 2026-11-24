-- =====================================================================
-- diseno_organizacion.sql — Catálogo de hilos, solicitud de diseño, cargo único de
-- desarrollo, diseñador asignado, kit de marca y muestra física de bordado
-- =====================================================================
-- Requiere sql/aprobacion_disenos.sql, sql/diseno_biblioteca_fichas.sql y
-- sql/aprobacion_enlace_revision.sql.
--
--  A. Catálogo de hilos (hilos_catalogo): marca, código, nombre y muestra de color, ligado
--     opcionalmente a un material de inventario. Logos y órdenes guardan el texto
--     estandarizado ("Madeira 1147 Rojo"); catalogo_hilos() da la existencia a Diseño
--     y Bordado (que no leen el inventario).
--  B. Solicitud de diseño (solicitudes_diseno + referencias_diseno): lo que pidió el
--     cliente, cómo viene su logo, colores y los archivos que mandó. "faltantes" marca lo
--     que aún no manda; mientras haya faltantes el producto está "Esperando archivos del
--     cliente". Referencias: disenos/<orden>/<detalle>/ref-<archivo>.
--  C. Cargo único de desarrollo (vectorizado / ponchado) en el logo. Se agrega una sola
--     vez a una orden como partida de servicio; al repetir el pedido ya no se cobra.
--  D. Diseñador asignado: produccion_taller.usuario_id del renglón de Diseño.
--  E. Kit de marca del cliente (kits_marca + archivos_marca): colores corporativos,
--     tipografías, reglas y archivos (manual, fuentes). logos_clientes/<cliente>/marca/.
--  F. Muestra física de bordado (muestras_bordado): con 50 piezas o más del mismo
--     producto y color, Bordado sube la foto de la muestra cosida, el vendedor registra
--     el visto bueno del cliente y Bordado no se completa sin él (el admin primario puede
--     saltarlo). Fotos: disenos/<orden>/<detalle>/muestra-<archivo>.
-- =====================================================================

-- =================================================================== A. hilos
create table if not exists public.hilos_catalogo (
  id uuid primary key default gen_random_uuid(),
  marca text not null check (char_length(btrim(marca)) between 1 and 60),
  codigo text not null check (char_length(btrim(codigo)) between 1 and 30),
  nombre text not null check (char_length(btrim(nombre)) between 1 and 80),
  hex text check (hex is null or hex ~* '^#[0-9a-f]{6}$'),
  material_id uuid references public.materiales(id) on delete set null,
  activo boolean not null default true,
  created_at timestamptz not null default now()
);
comment on table public.hilos_catalogo is
  'Catálogo de hilos de bordado (marca, código, color) ligado opcionalmente al inventario de materiales.';
create unique index if not exists hilos_catalogo_unico on public.hilos_catalogo (lower(btrim(marca)), lower(btrim(codigo)));
create index if not exists hilos_catalogo_material_idx on public.hilos_catalogo (material_id);

alter table public.hilos_catalogo enable row level security;
drop policy if exists hilos_lectura on public.hilos_catalogo;
create policy hilos_lectura on public.hilos_catalogo for select to authenticated
  using ((select private.current_user_role()) is not null);
drop policy if exists hilos_alta on public.hilos_catalogo;
create policy hilos_alta on public.hilos_catalogo for insert to authenticated
  with check ((select private.edita_logos()));
drop policy if exists hilos_edicion on public.hilos_catalogo;
create policy hilos_edicion on public.hilos_catalogo for update to authenticated
  using ((select private.edita_logos())) with check ((select private.edita_logos()));
drop policy if exists hilos_baja on public.hilos_catalogo;
create policy hilos_baja on public.hilos_catalogo for delete to authenticated
  using ((select private.current_user_role()) = 'admin_primario');
revoke all on public.hilos_catalogo from anon, authenticated;
grant select, insert, update, delete on public.hilos_catalogo to authenticated;

-- Catálogo con existencia del inventario (estado: sin_inventario / agotado / bajo / ok).
create or replace function public.catalogo_hilos()
returns table (id uuid, marca text, codigo text, nombre text, hex text, activo boolean,
               material_id uuid, material text, stock numeric, stock_minimo numeric, unidad text, estado text)
language sql
stable
security definer
set search_path = ''
as $$
  select h.id, h.marca, h.codigo, h.nombre, h.hex, h.activo, h.material_id, m.nombre,
         m.stock_actual, m.stock_minimo, m.unidad,
         case when m.id is null then 'sin_inventario'
              when coalesce(m.stock_actual, 0) <= 0 then 'agotado'
              when m.stock_minimo is not null and m.stock_actual <= m.stock_minimo then 'bajo'
              else 'ok' end
  from public.hilos_catalogo h
  left join public.materiales m on m.id = h.material_id
  where private.current_user_role() is not null
  order by h.marca, h.codigo
$$;
revoke execute on function public.catalogo_hilos() from public, anon;
grant execute on function public.catalogo_hilos() to authenticated;

-- Materiales tipo hilo, para ligarlos al catálogo (Diseño no lee el inventario completo).
create or replace function public.materiales_hilo()
returns table (id uuid, nombre text, stock numeric, unidad text)
language sql
stable
security definer
set search_path = ''
as $$
  select m.id, m.nombre, m.stock_actual, m.unidad
  from public.materiales m
  where private.edita_logos() and (m.tipo = 'hilo' or m.nombre ilike '%hilo%')
  order by m.nombre
$$;
revoke execute on function public.materiales_hilo() from public, anon;
grant execute on function public.materiales_hilo() to authenticated;

-- =================================================================== B. solicitud de diseño
create table if not exists public.solicitudes_diseno (
  orden_detalle_id uuid primary key references public.orden_detalles(id) on delete cascade,
  orden_id uuid not null references public.ordenes(id) on delete cascade,
  descripcion text check (descripcion is null or char_length(descripcion) <= 2000),
  calidad_logo text check (calidad_logo is null or calidad_logo in ('vector', 'alta', 'baja', 'sin_logo', 'biblioteca')),
  colores text check (colores is null or char_length(colores) <= 500),
  faltantes text[] not null default '{}'
    check (faltantes <@ array['logo', 'colores', 'textos', 'ubicacion', 'referencia', 'tallas']::text[]),
  esperando_desde timestamptz,
  creado_por uuid references public.usuarios(id) on delete set null,
  created_at timestamptz not null default now(),
  actualizado_por uuid references public.usuarios(id) on delete set null,
  updated_at timestamptz not null default now()
);
comment on table public.solicitudes_diseno is
  'Solicitud de diseño por producto: lo que pide el cliente, calidad de su logo y lo que falta que mande.';
create index if not exists solicitudes_diseno_orden_idx on public.solicitudes_diseno (orden_id);

create table if not exists public.referencias_diseno (
  id uuid primary key default gen_random_uuid(),
  orden_detalle_id uuid not null references public.orden_detalles(id) on delete cascade,
  orden_id uuid not null references public.ordenes(id) on delete cascade,
  archivo_path text not null unique,
  nombre text not null check (char_length(nombre) between 1 and 200),
  tamano bigint check (tamano is null or tamano >= 0),
  subido_por uuid references public.usuarios(id) on delete set null,
  created_at timestamptz not null default now()
);
comment on table public.referencias_diseno is
  'Archivos que mandó el cliente para su diseño (logo, fotos, muestras), por producto de la orden.';
create index if not exists referencias_diseno_detalle_idx on public.referencias_diseno (orden_detalle_id);
create index if not exists referencias_diseno_orden_idx on public.referencias_diseno (orden_id);

alter table public.solicitudes_diseno enable row level security;
alter table public.referencias_diseno enable row level security;
drop policy if exists solicitudes_lectura on public.solicitudes_diseno;
create policy solicitudes_lectura on public.solicitudes_diseno for select to authenticated
  using ((select private.puede_ver_orden(orden_id)));
drop policy if exists referencias_lectura on public.referencias_diseno;
create policy referencias_lectura on public.referencias_diseno for select to authenticated
  using ((select private.puede_ver_orden(orden_id)));
revoke all on public.solicitudes_diseno, public.referencias_diseno from anon, authenticated;
grant select on public.solicitudes_diseno, public.referencias_diseno to authenticated;

-- Bucket de diseños: ahora también recibe referencias del cliente (.ai, .cdr, .eps, .svg,
-- .zip…) y fotos de muestras. La extensión se valida en las políticas.
update storage.buckets set allowed_mime_types = null, file_size_limit = 52428800 where id = 'disenos';

-- Tipo de archivo por el nombre: ref-… = referencia del cliente; muestra-… = muestra; otro = boceto.
create or replace function private.tipo_archivo_diseno(p_nombre text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when split_part(p_nombre, '/', 3) like 'ref-%' then 'referencia'
              when split_part(p_nombre, '/', 3) like 'muestra-%' then 'muestra'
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
    end);

-- Las referencias las borra quien las puede subir (el resto, solo el admin primario).
drop policy if exists disenos_baja_referencias on storage.objects;
create policy disenos_baja_referencias on storage.objects for delete to authenticated
  using (bucket_id = 'disenos'
         and private.tipo_archivo_diseno(name) = 'referencia'
         and (select private.puede_ligar_logos(private.orden_de_ruta_diseno(name))));

-- puede_ligar_logos se usa ahora en políticas: debe poder ejecutarlo authenticated.
grant execute on function private.puede_ligar_logos(uuid) to authenticated;

create or replace function public.guardar_solicitud_diseno(
  p_detalle uuid,
  p_descripcion text,
  p_calidad text,
  p_colores text,
  p_faltantes text[]
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_orden public.ordenes%rowtype;
  v_ant text[];
  v_nuevos text[] := coalesce(p_faltantes, '{}');
  v_agregados text[];
  v_existia boolean;
  v_rol text := private.current_user_role();
  v_producto text;
  v_textos constant jsonb := '{"logo":"logo en vectores o alta resolución","colores":"colores definidos","textos":"textos / nombres / números","ubicacion":"ubicación y tamaño","referencia":"foto o muestra de referencia","tallas":"tallas confirmadas"}';
begin
  select o.* into v_orden from public.ordenes o join public.orden_detalles d on d.orden_id = o.id where d.id = p_detalle;
  if not found then
    raise exception 'El producto de la orden no existe';
  end if;
  if not private.puede_ligar_logos(v_orden.id) then
    raise exception 'Sin permiso para esta orden' using errcode = '42501';
  end if;
  if not exists (select 1 from public.produccion_taller pt join public.talleres t on t.id = pt.taller_id
                 where pt.orden_detalle_id = p_detalle and t.nombre = 'diseno') then
    raise exception 'Este producto no pasa por Diseño';
  end if;
  select array_agg(distinct x) into v_nuevos from unnest(v_nuevos) x where nullif(btrim(x), '') is not null;
  v_nuevos := coalesce(v_nuevos, '{}');

  select faltantes, true into v_ant, v_existia from public.solicitudes_diseno where orden_detalle_id = p_detalle;
  v_ant := coalesce(v_ant, '{}');
  v_existia := coalesce(v_existia, false);

  insert into public.solicitudes_diseno as s
    (orden_detalle_id, orden_id, descripcion, calidad_logo, colores, faltantes, esperando_desde, creado_por, actualizado_por)
  values (p_detalle, v_orden.id,
          left(nullif(btrim(coalesce(p_descripcion, '')), ''), 2000),
          nullif(btrim(coalesce(p_calidad, '')), ''),
          left(nullif(btrim(coalesce(p_colores, '')), ''), 500),
          v_nuevos,
          case when cardinality(v_nuevos) > 0 then now() end,
          private.mi_usuario_id(), private.mi_usuario_id())
  on conflict (orden_detalle_id) do update
    set descripcion = excluded.descripcion,
        calidad_logo = excluded.calidad_logo,
        colores = excluded.colores,
        faltantes = excluded.faltantes,
        esperando_desde = case when cardinality(excluded.faltantes) = 0 then null
                               else coalesce(s.esperando_desde, now()) end,
        actualizado_por = excluded.actualizado_por,
        updated_at = now();

  select coalesce(d.descripcion, p.nombre, 'Producto') into v_producto
  from public.orden_detalles d left join public.productos p on p.id = d.producto_id where d.id = p_detalle;

  -- Diseño pide algo nuevo al cliente → avisa al vendedor.
  select array_agg(x) into v_agregados from unnest(v_nuevos) x where not (x = any(v_ant));
  if v_rol = 'disenador' and cardinality(coalesce(v_agregados, '{}')) > 0 then
    perform private.avisar_diseno(array[v_orden.vendedor_id], '{}',
      format('Diseño necesita archivos del cliente: %s', v_orden.folio),
      format('Para "%s" falta: %s. Pídeselo al cliente y márcalo como recibido en la solicitud de diseño.',
             v_producto, (select string_agg(v_textos ->> x, ', ') from unnest(v_agregados) x)),
      '/ordenes/' || v_orden.id);
  end if;
  -- Ya no falta nada (o es una solicitud nueva completa) → avisa a Diseño.
  if cardinality(v_nuevos) = 0 and (cardinality(v_ant) > 0 or not v_existia) and v_rol <> 'disenador' then
    perform private.avisar_diseno(null, array['disenador'],
      case when v_existia then format('Ya están los archivos del cliente: %s', v_orden.folio)
           else format('Solicitud de diseño: %s', v_orden.folio) end,
      format('"%s" de %s ya tiene todo lo necesario para diseñar.', v_producto, v_orden.folio),
      '/talleres/diseno');
  end if;
end;
$$;
revoke execute on function public.guardar_solicitud_diseno(uuid, text, text, text, text[]) from public, anon;
grant execute on function public.guardar_solicitud_diseno(uuid, text, text, text, text[]) to authenticated;

create or replace function public.registrar_referencia_diseno(p_detalle uuid, p_archivo text, p_nombre text, p_tamano bigint)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_orden uuid;
  v_id uuid;
begin
  select orden_id into v_orden from public.orden_detalles where id = p_detalle;
  if v_orden is null then
    raise exception 'El producto de la orden no existe';
  end if;
  if not private.puede_ligar_logos(v_orden) then
    raise exception 'Sin permiso para esta orden' using errcode = '42501';
  end if;
  if p_archivo is null or p_archivo not like v_orden::text || '/' || p_detalle::text || '/ref-%' then
    raise exception 'Ruta de archivo inválida';
  end if;
  if (select count(*) from public.referencias_diseno where orden_detalle_id = p_detalle) >= 30 then
    raise exception 'Máximo 30 archivos de referencia por producto';
  end if;
  insert into public.referencias_diseno (orden_detalle_id, orden_id, archivo_path, nombre, tamano, subido_por)
  values (p_detalle, v_orden, p_archivo, left(coalesce(nullif(btrim(p_nombre), ''), 'archivo'), 200), p_tamano, private.mi_usuario_id())
  returning id into v_id;
  return v_id;
end;
$$;

-- Devuelve la ruta para que el cliente borre el archivo del bucket.
create or replace function public.borrar_referencia_diseno(p_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.referencias_diseno%rowtype;
begin
  select * into r from public.referencias_diseno where id = p_id;
  if not found then
    raise exception 'El archivo no existe';
  end if;
  if not private.puede_ligar_logos(r.orden_id) then
    raise exception 'Sin permiso para esta orden' using errcode = '42501';
  end if;
  delete from public.referencias_diseno where id = p_id;
  return r.archivo_path;
end;
$$;
revoke execute on function public.registrar_referencia_diseno(uuid, text, text, bigint) from public, anon;
revoke execute on function public.borrar_referencia_diseno(uuid) from public, anon;
grant execute on function public.registrar_referencia_diseno(uuid, text, text, bigint) to authenticated;
grant execute on function public.borrar_referencia_diseno(uuid) to authenticated;

-- =================================================================== C. cargo de desarrollo
alter table public.logos_cliente add column if not exists cargo_desarrollo numeric(10, 2)
  check (cargo_desarrollo is null or (cargo_desarrollo >= 0 and cargo_desarrollo <= 100000));
alter table public.logos_cliente add column if not exists concepto_desarrollo text
  check (concepto_desarrollo is null or concepto_desarrollo in ('vectorizado', 'ponchado', 'ambos'));
alter table public.logos_cliente add column if not exists cargo_orden_id uuid references public.ordenes(id) on delete set null;
alter table public.logos_cliente add column if not exists cargo_detalle_id uuid references public.orden_detalles(id) on delete set null;
alter table public.logos_cliente add column if not exists cargo_at timestamptz;
alter table public.logos_cliente add column if not exists cargo_exento boolean not null default false;
alter table public.logos_cliente add column if not exists cargo_nota text check (cargo_nota is null or char_length(cargo_nota) <= 300);
create index if not exists logos_cliente_cargo_orden_idx on public.logos_cliente (cargo_orden_id);
create index if not exists logos_cliente_cargo_detalle_idx on public.logos_cliente (cargo_detalle_id);

-- Si se borra la partida del cargo (p. ej. al editar la orden), el cargo vuelve a quedar pendiente.
create or replace function private.logo_cargo_liberado()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.cargo_detalle_id is null and old.cargo_detalle_id is not null then
    new.cargo_orden_id := null;
    new.cargo_at := null;
  end if;
  return new;
end;
$$;
revoke execute on function private.logo_cargo_liberado() from public, anon, authenticated;
drop trigger if exists trg_logo_cargo_liberado on public.logos_cliente;
create trigger trg_logo_cargo_liberado
  before update of cargo_detalle_id on public.logos_cliente
  for each row execute function private.logo_cargo_liberado();

-- Los campos de cobro solo los cambian las funciones de abajo.
create or replace function private.logo_cargo_protegido()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Se borró la partida del cargo (ON DELETE SET NULL + trg_logo_cargo_liberado): permitido.
  if new.cargo_detalle_id is null and old.cargo_detalle_id is not null
     and new.cargo_orden_id is null and new.cargo_exento is not distinct from old.cargo_exento
     and not exists (select 1 from public.orden_detalles d where d.id = old.cargo_detalle_id) then
    return new;
  end if;
  if current_setting('erp.cargo_logo', true) is distinct from 'si'
     and (new.cargo_orden_id is distinct from old.cargo_orden_id
          or new.cargo_at is distinct from old.cargo_at
          or new.cargo_exento is distinct from old.cargo_exento
          or (new.cargo_detalle_id is distinct from old.cargo_detalle_id and new.cargo_detalle_id is not null)) then
    raise exception 'El cobro del logo se registra desde la orden';
  end if;
  return new;
end;
$$;
revoke execute on function private.logo_cargo_protegido() from public, anon, authenticated;
drop trigger if exists trg_logo_cargo_protegido on public.logos_cliente;
create trigger trg_logo_cargo_protegido
  before update on public.logos_cliente
  for each row execute function private.logo_cargo_protegido();

create or replace function public.agregar_cargo_desarrollo(p_logo uuid, p_orden uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  l public.logos_cliente%rowtype;
  v_orden public.ordenes%rowtype;
  v_estado text;
  v_detalle uuid;
  v_concepto text;
begin
  if not private.puede_editar_orden(p_orden) then
    raise exception 'Sin permiso para esta orden' using errcode = '42501';
  end if;
  select * into l from public.logos_cliente where id = p_logo for update;
  if not found then
    raise exception 'El logo no existe';
  end if;
  select * into v_orden from public.ordenes where id = p_orden for update;
  select nombre into v_estado from public.estados_orden where id = v_orden.estado_id;
  if v_estado in ('Entregada', 'Cancelada') then
    raise exception 'La orden ya está %', lower(v_estado);
  end if;
  if l.cliente_id is distinct from v_orden.cliente_id then
    raise exception 'El logo es de otro cliente';
  end if;
  if not exists (select 1 from public.orden_detalle_logos x where x.logo_id = p_logo and x.orden_id = p_orden) then
    raise exception 'El logo no está ligado a esta orden';
  end if;
  if coalesce(l.cargo_desarrollo, 0) <= 0 or l.cargo_exento then
    raise exception 'Este logo no tiene cargo de desarrollo';
  end if;
  if l.cargo_detalle_id is not null then
    raise exception 'El cargo de este logo ya se cobró en otra orden';
  end if;
  if exists (select 1 from public.cfdis c where c.orden_id = p_orden and c.estado in ('vigente', 'en_proceso')) then
    raise exception 'La orden ya está facturada; agrega el cargo en una orden nueva o en otra factura';
  end if;

  v_concepto := case l.concepto_desarrollo when 'vectorizado' then 'Vectorizado'
                                           when 'ponchado' then 'Ponchado'
                                           else 'Vectorizado y ponchado' end;
  insert into public.orden_detalles (orden_id, cantidad, precio_unitario, tipo_produccion, descripcion, tipo_prenda, notas)
  values (p_orden, 1, l.cargo_desarrollo, 'directa', left(format('%s de logo "%s" (cargo único)', v_concepto, l.nombre), 200),
          'servicio_diseno', 'Cargo único de desarrollo: no se vuelve a cobrar al repetir el pedido.')
  returning id into v_detalle;

  perform set_config('erp.cargo_logo', 'si', true);
  update public.logos_cliente
  set cargo_detalle_id = v_detalle, cargo_orden_id = p_orden, cargo_at = now()
  where id = p_logo;
  perform set_config('erp.cargo_logo', '', true);

  insert into public.historial_ordenes (orden_id, usuario_id, estado_anterior_id, estado_nuevo_id, comentario)
  values (p_orden, private.mi_usuario_id(), v_orden.estado_id, v_orden.estado_id,
          format('Se agregó el cargo único de %s del logo "%s": $%s + IVA', lower(v_concepto), l.nombre,
                 to_char(l.cargo_desarrollo, 'FM999,999,990.00')));
  return v_detalle;
end;
$$;

-- El admin primario decide no cobrarlo (o deja de bonificarlo).
create or replace function public.bonificar_cargo_desarrollo(p_logo uuid, p_bonificar boolean, p_nota text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_filas int;
begin
  if coalesce(private.current_user_role(), '') <> 'admin_primario' then
    raise exception 'Solo el administrador primario bonifica cargos' using errcode = '42501';
  end if;
  if p_bonificar and nullif(btrim(coalesce(p_nota, '')), '') is null then
    raise exception 'Escribe el motivo de la bonificación';
  end if;
  perform set_config('erp.cargo_logo', 'si', true);
  update public.logos_cliente
  set cargo_exento = p_bonificar,
      cargo_nota = case when p_bonificar then left(btrim(p_nota), 300) else null end
  where id = p_logo and cargo_detalle_id is null;
  get diagnostics v_filas = row_count;
  perform set_config('erp.cargo_logo', '', true);
  if v_filas = 0 then
    raise exception 'El logo no existe o su cargo ya se cobró';
  end if;
end;
$$;
revoke execute on function public.agregar_cargo_desarrollo(uuid, uuid) from public, anon;
revoke execute on function public.bonificar_cargo_desarrollo(uuid, boolean, text) from public, anon;
grant execute on function public.agregar_cargo_desarrollo(uuid, uuid) to authenticated;
grant execute on function public.bonificar_cargo_desarrollo(uuid, boolean, text) to authenticated;

-- La biblioteca ahora incluye el estado del cargo (cambia el tipo de resultado).
drop function if exists public.biblioteca_logos(uuid);
create function public.biblioteca_logos(p_cliente uuid default null)
returns table (
  id uuid, cliente_id uuid, cliente text, nombre text, tecnica text, ubicacion text,
  ancho_cm numeric, alto_cm numeric, posicion text, colores text[], hilos text[], puntadas integer,
  programa text, notas text, archivo_vista text, archivo_fuente text, archivo_fuente_nombre text,
  archivo_ponchado text, archivo_ponchado_nombre text, activo boolean, updated_at timestamptz,
  veces_usado bigint, ultima_orden text, ultima_fecha date,
  cargo_desarrollo numeric, concepto_desarrollo text, cargo_orden_id uuid, cargo_orden text,
  cargo_at timestamptz, cargo_exento boolean, cargo_nota text
)
language sql
stable
security definer
set search_path = ''
as $$
  select l.id, l.cliente_id, coalesce(c.nombre_comercial, c.razon_social), l.nombre, l.tecnica, l.ubicacion,
         l.ancho_cm, l.alto_cm, l.posicion, l.colores, l.hilos, l.puntadas, l.programa, l.notas,
         l.archivo_vista, l.archivo_fuente, l.archivo_fuente_nombre, l.archivo_ponchado, l.archivo_ponchado_nombre,
         l.activo, l.updated_at, u.veces, u.folio, u.fecha,
         l.cargo_desarrollo, l.concepto_desarrollo, l.cargo_orden_id, oc.folio, l.cargo_at, l.cargo_exento, l.cargo_nota
  from public.logos_cliente l
  join public.clientes c on c.id = l.cliente_id
  left join public.ordenes oc on oc.id = l.cargo_orden_id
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

-- =================================================================== D. diseñador asignado
create index if not exists produccion_taller_usuario_idx on public.produccion_taller (usuario_id);

create or replace function public.asignar_disenador(p_detalle uuid, p_usuario uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rol text := private.current_user_role();
  v_orden public.ordenes%rowtype;
  v_producto text;
  v_anterior uuid;
begin
  select o.* into v_orden from public.ordenes o join public.orden_detalles d on d.orden_id = o.id where d.id = p_detalle;
  if not found then
    raise exception 'El producto de la orden no existe';
  end if;
  if not (v_rol = 'admin_primario' or (v_rol = 'disenador' and private.taller_ve_orden(v_orden.id))) then
    raise exception 'Solo Diseño o el administrador primario asignan diseños' using errcode = '42501';
  end if;
  if p_usuario is not null and not exists (
       select 1 from public.usuarios u join public.roles r on r.id = u.rol_id
       where u.id = p_usuario and u.estado = 'activo' and r.nombre = 'disenador') then
    raise exception 'Solo se asigna a un diseñador activo';
  end if;

  select pt.usuario_id into v_anterior
  from public.produccion_taller pt join public.talleres t on t.id = pt.taller_id
  where pt.orden_detalle_id = p_detalle and t.nombre = 'diseno';
  if not found then
    raise exception 'Este producto no pasa por Diseño';
  end if;

  update public.produccion_taller pt set usuario_id = p_usuario
  from public.talleres t
  where t.id = pt.taller_id and t.nombre = 'diseno' and pt.orden_detalle_id = p_detalle;

  if p_usuario is not null and p_usuario is distinct from v_anterior and p_usuario is distinct from private.mi_usuario_id() then
    select coalesce(d.descripcion, p.nombre, 'Producto') into v_producto
    from public.orden_detalles d left join public.productos p on p.id = d.producto_id where d.id = p_detalle;
    perform private.avisar_diseno(array[p_usuario], '{}',
      format('Te asignaron un diseño: %s', v_orden.folio),
      format('"%s" — entrega %s.', v_producto, coalesce(to_char(v_orden.fecha_entrega, 'DD/MM/YYYY'), 'sin fecha')),
      '/talleres/diseno');
  end if;
end;
$$;
revoke execute on function public.asignar_disenador(uuid, uuid) from public, anon;
grant execute on function public.asignar_disenador(uuid, uuid) to authenticated;

-- Diseñadores activos (para asignar y para la carga de trabajo).
create or replace function public.disenadores_activos()
returns table (id uuid, nombre text)
language sql
stable
security definer
set search_path = ''
as $$
  select u.id, u.nombre
  from public.usuarios u join public.roles r on r.id = u.rol_id
  where u.estado = 'activo' and r.nombre = 'disenador'
    and private.current_user_role() in ('admin_primario', 'admin_secundario', 'vendedor', 'disenador')
  order by u.nombre
$$;
revoke execute on function public.disenadores_activos() from public, anon;
grant execute on function public.disenadores_activos() to authenticated;

-- =================================================================== E. kit de marca
create table if not exists public.kits_marca (
  cliente_id uuid primary key references public.clientes(id) on delete cascade,
  -- [{"nombre":"Azul corporativo","pantone":"286 C","hex":"#0033A0"}]
  colores jsonb not null default '[]' check (jsonb_typeof(colores) = 'array' and jsonb_array_length(colores) <= 30),
  tipografias text[] not null default '{}' check (cardinality(tipografias) <= 20),
  notas text check (notas is null or char_length(notas) <= 3000),
  actualizado_por uuid references public.usuarios(id) on delete set null,
  updated_at timestamptz not null default now()
);
comment on table public.kits_marca is 'Kit de marca del cliente: colores corporativos, tipografías y reglas de uso.';

create table if not exists public.archivos_marca (
  id uuid primary key default gen_random_uuid(),
  cliente_id uuid not null references public.clientes(id) on delete cascade,
  tipo text not null check (tipo in ('manual', 'fuente', 'logo', 'otro')),
  archivo_path text not null unique check (archivo_path like cliente_id::text || '/marca/%'),
  nombre text not null check (char_length(nombre) between 1 and 200),
  tamano bigint,
  subido_por uuid references public.usuarios(id) on delete set null,
  created_at timestamptz not null default now()
);
comment on table public.archivos_marca is 'Archivos del kit de marca del cliente (manual, fuentes, logotipos oficiales).';
create index if not exists archivos_marca_cliente_idx on public.archivos_marca (cliente_id);

create or replace function private.ve_marca()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$ select coalesce(private.current_user_role() in ('admin_primario', 'admin_secundario', 'vendedor', 'disenador'), false) $$;
revoke execute on function private.ve_marca() from public, anon;
grant execute on function private.ve_marca() to authenticated;

create or replace function private.kits_marca_auditoria()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.actualizado_por := private.mi_usuario_id();
  new.updated_at := now();
  return new;
end;
$$;
revoke execute on function private.kits_marca_auditoria() from public, anon, authenticated;
drop trigger if exists trg_kits_marca_auditoria on public.kits_marca;
create trigger trg_kits_marca_auditoria before insert or update on public.kits_marca
  for each row execute function private.kits_marca_auditoria();

create or replace function private.archivos_marca_autor()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.subido_por := private.mi_usuario_id();
  new.created_at := now();
  return new;
end;
$$;
revoke execute on function private.archivos_marca_autor() from public, anon, authenticated;
drop trigger if exists trg_archivos_marca_autor on public.archivos_marca;
create trigger trg_archivos_marca_autor before insert on public.archivos_marca
  for each row execute function private.archivos_marca_autor();

alter table public.kits_marca enable row level security;
alter table public.archivos_marca enable row level security;
drop policy if exists kits_lectura on public.kits_marca;
create policy kits_lectura on public.kits_marca for select to authenticated using ((select private.ve_marca()));
drop policy if exists kits_alta on public.kits_marca;
create policy kits_alta on public.kits_marca for insert to authenticated with check ((select private.edita_logos()));
drop policy if exists kits_edicion on public.kits_marca;
create policy kits_edicion on public.kits_marca for update to authenticated
  using ((select private.edita_logos())) with check ((select private.edita_logos()));
drop policy if exists archivos_marca_lectura on public.archivos_marca;
create policy archivos_marca_lectura on public.archivos_marca for select to authenticated using ((select private.ve_marca()));
drop policy if exists archivos_marca_alta on public.archivos_marca;
create policy archivos_marca_alta on public.archivos_marca for insert to authenticated with check ((select private.edita_logos()));
drop policy if exists archivos_marca_baja on public.archivos_marca;
create policy archivos_marca_baja on public.archivos_marca for delete to authenticated using ((select private.edita_logos()));
revoke all on public.kits_marca, public.archivos_marca from anon, authenticated;
grant select, insert, update on public.kits_marca to authenticated;
grant select, insert, delete on public.archivos_marca to authenticated;

-- Archivos: logos_clientes/<cliente_id>/marca/<archivo>.
drop policy if exists logos_marca_lectura on storage.objects;
create policy logos_marca_lectura on storage.objects for select to authenticated
  using (bucket_id = 'logos_clientes'
         and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/marca/[^/]+$'
         and (select private.ve_marca()));
drop policy if exists logos_marca_alta on storage.objects;
create policy logos_marca_alta on storage.objects for insert to authenticated
  with check (bucket_id = 'logos_clientes'
              and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/marca/[^/]+$'
              and name ~* '\.(pdf|ttf|otf|woff2?|zip|png|jpe?g|webp|svg|ai|cdr|eps)$'
              and (select private.edita_logos()));
-- Borrado: lo cubre logos_clientes_baja (diseño / admin primario en todo el bucket).

-- =================================================================== F. muestra de bordado
-- Piezas a partir de las cuales se pide muestra física (mismo producto y color).
create or replace function private.piezas_muestra_bordado()
returns integer
language sql
immutable
set search_path = ''
as $$ select 50 $$;
grant execute on function private.piezas_muestra_bordado() to authenticated;

create or replace function private.requiere_muestra(p_detalle uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  with d as (
    select d.orden_id, lower(btrim(coalesce(d.descripcion, p.nombre, ''))) as nombre,
           lower(btrim(coalesce(v.color, d.color, ''))) as color
    from public.orden_detalles d
    left join public.productos p on p.id = d.producto_id
    left join public.variantes_producto v on v.id = d.variante_id
    where d.id = p_detalle
  )
  select exists (select 1 from public.produccion_taller pt join public.talleres t on t.id = pt.taller_id
                 where pt.orden_detalle_id = p_detalle and t.nombre = 'bordado')
     and coalesce((
       select sum(x.cantidad - coalesce(x.cantidad_devuelta, 0))
       from public.orden_detalles x
       left join public.productos p on p.id = x.producto_id
       left join public.variantes_producto v on v.id = x.variante_id
       cross join d
       where x.orden_id = d.orden_id
         and lower(btrim(coalesce(x.descripcion, p.nombre, ''))) = d.nombre
         and lower(btrim(coalesce(v.color, x.color, ''))) = d.color), 0) >= private.piezas_muestra_bordado()
$$;
revoke execute on function private.requiere_muestra(uuid) from public, anon;
grant execute on function private.requiere_muestra(uuid) to authenticated;

create table if not exists public.muestras_bordado (
  orden_detalle_id uuid primary key references public.orden_detalles(id) on delete cascade,
  orden_id uuid not null references public.ordenes(id) on delete cascade,
  version integer not null default 1,
  foto_path text not null,
  notas text check (notas is null or char_length(notas) <= 1000),
  estado text not null default 'por_aprobar' check (estado in ('por_aprobar', 'aprobada', 'rechazada')),
  subida_por uuid references public.usuarios(id) on delete set null,
  subida_at timestamptz not null default now(),
  respuesta_quien text check (respuesta_quien is null or char_length(respuesta_quien) <= 120),
  respuesta_canal text check (respuesta_canal is null or respuesta_canal in ('whatsapp', 'correo', 'telefono', 'presencial', 'otro')),
  respuesta_comentarios text check (respuesta_comentarios is null or char_length(respuesta_comentarios) <= 2000),
  respuesta_registrada_por uuid references public.usuarios(id) on delete set null,
  respuesta_at timestamptz
);
comment on table public.muestras_bordado is
  'Foto de la muestra física de bordado y visto bueno del cliente antes de bordar toda la serie.';
create index if not exists muestras_bordado_orden_idx on public.muestras_bordado (orden_id);

alter table public.muestras_bordado enable row level security;
drop policy if exists muestras_lectura on public.muestras_bordado;
create policy muestras_lectura on public.muestras_bordado for select to authenticated
  using ((select private.puede_ver_orden(orden_id)));
revoke all on public.muestras_bordado from anon, authenticated;
grant select on public.muestras_bordado to authenticated;

-- ¿Qué productos necesitan muestra? (para las tarjetas de Bordado y la orden)
create or replace function public.productos_con_muestra(p_orden uuid default null)
returns table (orden_detalle_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select pt.orden_detalle_id
  from public.produccion_taller pt
  join public.talleres t on t.id = pt.taller_id and t.nombre = 'bordado'
  join public.orden_detalles d on d.id = pt.orden_detalle_id
  where (p_orden is null or d.orden_id = p_orden)
    and private.puede_ver_orden(d.orden_id)
    and coalesce(pt.estado, 'pending') <> 'completed'
    and private.requiere_muestra(pt.orden_detalle_id)
$$;
revoke execute on function public.productos_con_muestra(uuid) from public, anon;
grant execute on function public.productos_con_muestra(uuid) to authenticated;

create or replace function public.subir_muestra_bordado(p_detalle uuid, p_archivo text, p_notas text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rol text := private.current_user_role();
  v_orden public.ordenes%rowtype;
  v_producto text;
begin
  select o.* into v_orden from public.ordenes o join public.orden_detalles d on d.orden_id = o.id where d.id = p_detalle;
  if not found then
    raise exception 'El producto de la orden no existe';
  end if;
  if not (v_rol = 'admin_primario' or (v_rol in ('bordador', 'disenador') and private.taller_ve_orden(v_orden.id))) then
    raise exception 'Solo Bordado, Diseño o el administrador primario suben muestras' using errcode = '42501';
  end if;
  if not exists (select 1 from public.produccion_taller pt join public.talleres t on t.id = pt.taller_id
                 where pt.orden_detalle_id = p_detalle and t.nombre = 'bordado') then
    raise exception 'Este producto no pasa por Bordado';
  end if;
  if p_archivo is null or p_archivo not like v_orden.id::text || '/' || p_detalle::text || '/muestra-%' then
    raise exception 'Ruta de archivo inválida';
  end if;

  insert into public.muestras_bordado as m (orden_detalle_id, orden_id, foto_path, notas, subida_por)
  values (p_detalle, v_orden.id, p_archivo, left(nullif(btrim(coalesce(p_notas, '')), ''), 1000), private.mi_usuario_id())
  on conflict (orden_detalle_id) do update
    set version = m.version + 1, foto_path = excluded.foto_path, notas = excluded.notas, estado = 'por_aprobar',
        subida_por = excluded.subida_por, subida_at = now(),
        respuesta_quien = null, respuesta_canal = null, respuesta_comentarios = null,
        respuesta_registrada_por = null, respuesta_at = null;

  select coalesce(d.descripcion, p.nombre, 'Producto') into v_producto
  from public.orden_detalles d left join public.productos p on p.id = d.producto_id where d.id = p_detalle;
  perform private.avisar_diseno(array[v_orden.vendedor_id], '{}',
    format('Muestra de bordado lista: %s', v_orden.folio),
    format('Bordado subió la foto de la muestra de "%s". Mándala al cliente y registra su visto bueno desde la orden: sin él no se borda la serie.', v_producto),
    '/ordenes/' || v_orden.id);
end;
$$;

create or replace function public.responder_muestra_bordado(
  p_detalle uuid, p_aprobada boolean, p_quien text, p_canal text, p_comentarios text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  m public.muestras_bordado%rowtype;
  v_folio text;
begin
  select * into m from public.muestras_bordado where orden_detalle_id = p_detalle for update;
  if not found then
    raise exception 'Bordado aún no sube la muestra';
  end if;
  if not private.puede_editar_orden(m.orden_id) then
    raise exception 'Sin permiso para esta orden' using errcode = '42501';
  end if;
  if m.estado <> 'por_aprobar' then
    raise exception 'Esta muestra ya tiene respuesta';
  end if;
  if p_aprobada and nullif(btrim(coalesce(p_quien, '')), '') is null then
    raise exception 'Indica quién aprobó la muestra por parte del cliente';
  end if;
  if not p_aprobada and nullif(btrim(coalesce(p_comentarios, '')), '') is null then
    raise exception 'Indica qué cambios pidió el cliente';
  end if;
  update public.muestras_bordado
  set estado = case when p_aprobada then 'aprobada' else 'rechazada' end,
      respuesta_quien = left(nullif(btrim(coalesce(p_quien, '')), ''), 120),
      respuesta_canal = nullif(btrim(coalesce(p_canal, '')), ''),
      respuesta_comentarios = left(nullif(btrim(coalesce(p_comentarios, '')), ''), 2000),
      respuesta_registrada_por = private.mi_usuario_id(),
      respuesta_at = now()
  where orden_detalle_id = p_detalle;

  select folio into v_folio from public.ordenes where id = m.orden_id;
  perform private.avisar_diseno(array[m.subida_por], array['bordador'],
    case when p_aprobada then format('Muestra aprobada: %s', v_folio) else format('El cliente pidió cambios a la muestra: %s', v_folio) end,
    case when p_aprobada then format('Aprobada por %s. Ya puedes bordar la serie completa.', btrim(p_quien))
         else 'Cambios pedidos: ' || btrim(p_comentarios) end,
    '/talleres/bordado');
end;
$$;
revoke execute on function public.subir_muestra_bordado(uuid, text, text) from public, anon;
revoke execute on function public.responder_muestra_bordado(uuid, boolean, text, text, text) from public, anon;
grant execute on function public.subir_muestra_bordado(uuid, text, text) to authenticated;
grant execute on function public.responder_muestra_bordado(uuid, boolean, text, text, text) to authenticated;

-- Bordado no se completa sin muestra aprobada cuando se requiere.
create or replace function private.exigir_muestra_bordado()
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
     and exists (select 1 from public.talleres t where t.id = new.taller_id and t.nombre = 'bordado')
     and private.requiere_muestra(new.orden_detalle_id)
     and not exists (select 1 from public.muestras_bordado m
                     where m.orden_detalle_id = new.orden_detalle_id and m.estado = 'aprobada') then
    raise exception 'Este pedido requiere muestra de bordado aprobada por el cliente (% piezas o más): sube la foto y que el vendedor registre su visto bueno',
      private.piezas_muestra_bordado()
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
revoke execute on function private.exigir_muestra_bordado() from public, anon;

drop trigger if exists trg_produccion_exigir_muestra_bordado on public.produccion_taller;
create trigger trg_produccion_exigir_muestra_bordado
  before update of estado on public.produccion_taller
  for each row execute function private.exigir_muestra_bordado();
