-- =====================================================================
-- diseno_rondas_bordado_plantillas.sql — Mejoras 4, 10 y 13 del plan de Diseño
-- =====================================================================
-- 1. Parámetros de Diseño (una fila, los cambia el admin primario):
--      · rondas de cambios incluidas y precio de cada ronda extra;
--      · calculadora de bordado: puntadas por minuto, minutos de manejo por pieza
--        (aro, recorte), cabezas, precio por millar de puntadas, precio mínimo por
--        pieza, descuentos por volumen y costo por minuto de máquina (este último
--        solo lo ven los administradores).
-- 2. Límite de rondas de corrección: cada versión con cambios pedidos por el cliente
--    («rechazada») es una ronda. Desde la ronda N+1 (N = incluidas) se puede cobrar la
--    ronda extra: el vendedor la agrega a la orden como partida (igual que el cargo de
--    desarrollo) o el admin primario la bonifica. Al pasar del límite se avisa al
--    vendedor. El enlace de aprobación le dice al cliente cuántas rondas incluye.
-- 3. Biblioteca de plantillas de prenda (CDR, AI, PDF… por tipo de prenda y talla):
--    bucket privado `plantillas_prenda`; Diseño y el admin primario suben y reemplazan
--    (se guarda la versión anterior); Diseño, admins y talleres descargan.
--
-- Se puede ejecutar más de una vez. Requiere: aprobacion_disenos.sql,
-- aprobacion_enlace_revision.sql, diseno_organizacion.sql.
-- =====================================================================

-- =================================================================== 1. parámetros
create table if not exists public.parametros_diseno (
  id boolean primary key default true check (id),
  rondas_incluidas smallint not null default 2 check (rondas_incluidas between 0 and 10),
  precio_ronda_extra numeric(10, 2) not null default 250 check (precio_ronda_extra between 0 and 100000),
  bordado_ppm integer not null default 700 check (bordado_ppm between 100 and 2000),
  bordado_minutos_manejo numeric(5, 2) not null default 1.5 check (bordado_minutos_manejo between 0 and 60),
  bordado_cabezas smallint not null default 1 check (bordado_cabezas between 1 and 30),
  bordado_precio_millar numeric(8, 2) not null default 3 check (bordado_precio_millar between 0 and 1000),
  bordado_precio_minimo numeric(8, 2) not null default 20 check (bordado_precio_minimo between 0 and 10000),
  bordado_descuentos jsonb not null default '[{"desde": 12, "pct": 5}, {"desde": 50, "pct": 10}, {"desde": 100, "pct": 15}]'::jsonb
    check (jsonb_typeof(bordado_descuentos) = 'array' and jsonb_array_length(bordado_descuentos) <= 10),
  bordado_costo_minuto numeric(8, 2) not null default 3.5 check (bordado_costo_minuto between 0 and 10000),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.usuarios(id) on delete set null
);
comment on table public.parametros_diseno is
  'Parámetros de Diseño (una fila): rondas de cambios incluidas y precio de la extra; datos de la calculadora de bordado.';
insert into public.parametros_diseno (id) values (true) on conflict do nothing;

-- Solo por funciones (el costo por minuto no lo ven vendedores ni talleres).
alter table public.parametros_diseno enable row level security;
revoke all on public.parametros_diseno from anon, authenticated;

create or replace function public.parametros_diseno_actuales()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_rol text := private.current_user_role();
  p public.parametros_diseno%rowtype;
begin
  if v_rol is null then
    raise exception 'Sin sesión' using errcode = '42501';
  end if;
  select * into p from public.parametros_diseno where id;
  return jsonb_build_object(
    'rondas_incluidas', p.rondas_incluidas,
    'precio_ronda_extra', p.precio_ronda_extra,
    'bordado_ppm', p.bordado_ppm,
    'bordado_minutos_manejo', p.bordado_minutos_manejo,
    'bordado_cabezas', p.bordado_cabezas,
    'bordado_precio_millar', p.bordado_precio_millar,
    'bordado_precio_minimo', p.bordado_precio_minimo,
    'bordado_descuentos', p.bordado_descuentos,
    'bordado_costo_minuto', case when v_rol in ('admin_primario', 'admin_secundario') then p.bordado_costo_minuto end,
    'updated_at', p.updated_at);
end;
$$;
revoke execute on function public.parametros_diseno_actuales() from public, anon;
grant execute on function public.parametros_diseno_actuales() to authenticated;

create or replace function public.guardar_parametros_diseno(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_desc jsonb;
begin
  if private.current_user_role() is distinct from 'admin_primario' then
    raise exception 'Solo el administrador primario cambia los parámetros de Diseño' using errcode = '42501';
  end if;
  -- Descuentos: [{desde ≥ 2, pct 0–90}], sin repetir «desde», ordenados.
  if p ? 'bordado_descuentos' then
    if jsonb_typeof(p -> 'bordado_descuentos') <> 'array' then
      raise exception 'Los descuentos deben ser una lista';
    end if;
    if exists (select 1 from jsonb_array_elements(p -> 'bordado_descuentos') x
               where jsonb_typeof(x) <> 'object'
                  or (x ->> 'desde') !~ '^[0-9]{1,6}$' or (x ->> 'desde')::int < 2
                  or (x ->> 'pct') !~ '^[0-9]{1,2}(\.[0-9]{1,2})?$' or (x ->> 'pct')::numeric > 90) then
      raise exception 'Cada descuento necesita «desde» (2 piezas o más) y un porcentaje de 0 a 90';
    end if;
    select coalesce(jsonb_agg(jsonb_build_object('desde', (x ->> 'desde')::int, 'pct', (x ->> 'pct')::numeric)
                              order by (x ->> 'desde')::int), '[]'::jsonb)
      into v_desc
    from jsonb_array_elements(p -> 'bordado_descuentos') x;
    if (select count(distinct d ->> 'desde') from jsonb_array_elements(v_desc) d) <> jsonb_array_length(v_desc) then
      raise exception 'Hay dos descuentos con la misma cantidad mínima';
    end if;
  end if;

  update public.parametros_diseno set
    rondas_incluidas = coalesce((p ->> 'rondas_incluidas')::smallint, rondas_incluidas),
    precio_ronda_extra = coalesce((p ->> 'precio_ronda_extra')::numeric, precio_ronda_extra),
    bordado_ppm = coalesce((p ->> 'bordado_ppm')::integer, bordado_ppm),
    bordado_minutos_manejo = coalesce((p ->> 'bordado_minutos_manejo')::numeric, bordado_minutos_manejo),
    bordado_cabezas = coalesce((p ->> 'bordado_cabezas')::smallint, bordado_cabezas),
    bordado_precio_millar = coalesce((p ->> 'bordado_precio_millar')::numeric, bordado_precio_millar),
    bordado_precio_minimo = coalesce((p ->> 'bordado_precio_minimo')::numeric, bordado_precio_minimo),
    bordado_descuentos = coalesce(v_desc, bordado_descuentos),
    bordado_costo_minuto = coalesce((p ->> 'bordado_costo_minuto')::numeric, bordado_costo_minuto),
    updated_at = now(),
    updated_by = private.mi_usuario_id()
  where id;
  return public.parametros_diseno_actuales();
end;
$$;
revoke execute on function public.guardar_parametros_diseno(jsonb) from public, anon;
grant execute on function public.guardar_parametros_diseno(jsonb) to authenticated;

-- =================================================================== 2. rondas de corrección
create table if not exists public.cargos_rondas_diseno (
  id uuid primary key default gen_random_uuid(),
  orden_detalle_id uuid not null references public.orden_detalles(id) on delete cascade,
  orden_id uuid not null references public.ordenes(id) on delete cascade,
  rondas smallint not null check (rondas between 1 and 50),
  estado text not null check (estado in ('cobrado', 'bonificado')),
  monto numeric(10, 2) not null default 0 check (monto >= 0),
  -- Partida del cargo; si se borra (p. ej. al editar la orden), la ronda vuelve a quedar pendiente.
  cargo_detalle_id uuid references public.orden_detalles(id) on delete cascade,
  nota text check (nota is null or char_length(nota) <= 300),
  registrado_por uuid references public.usuarios(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint cargos_rondas_cobrado_con_partida check ((estado = 'cobrado') = (cargo_detalle_id is not null))
);
comment on table public.cargos_rondas_diseno is
  'Rondas extra de cambios de diseño ya cobradas (con su partida) o bonificadas, por producto de la orden.';
create index if not exists cargos_rondas_detalle_idx on public.cargos_rondas_diseno (orden_detalle_id);
create index if not exists cargos_rondas_orden_idx on public.cargos_rondas_diseno (orden_id);
create index if not exists cargos_rondas_partida_idx on public.cargos_rondas_diseno (cargo_detalle_id);

alter table public.cargos_rondas_diseno enable row level security;
drop policy if exists cargos_rondas_lectura on public.cargos_rondas_diseno;
create policy cargos_rondas_lectura on public.cargos_rondas_diseno for select to authenticated
  using ((select private.puede_ver_orden(orden_id)));
revoke insert, update, delete on public.cargos_rondas_diseno from anon, authenticated;

-- Rondas de un producto: cambios pedidos, incluidas, extra, ya cubiertas y pendientes de cobro.
create or replace function private.rondas_diseno(p_detalle uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with c as (select count(*)::int as n from public.propuestas_diseno
             where orden_detalle_id = p_detalle and estado = 'rechazada'),
       k as (select coalesce(sum(rondas), 0)::int as n from public.cargos_rondas_diseno where orden_detalle_id = p_detalle),
       pd as (select rondas_incluidas, precio_ronda_extra from public.parametros_diseno where id)
  select jsonb_build_object(
    'cambios', c.n,
    'incluidas', pd.rondas_incluidas,
    'extra', greatest(c.n - pd.rondas_incluidas, 0),
    'cubiertas', k.n,
    'pendientes', greatest(greatest(c.n - pd.rondas_incluidas, 0) - k.n, 0),
    'precio', pd.precio_ronda_extra)
  from c, k, pd
$$;
revoke execute on function private.rondas_diseno(uuid) from public, anon, authenticated;

-- El vendedor (o quien edite la orden) agrega las rondas extra pendientes como partida.
create or replace function public.agregar_cargo_rondas(p_detalle uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_orden public.ordenes%rowtype;
  v_estado text;
  v_producto text;
  r jsonb;
  v_pend int;
  v_desde int;
  v_partida uuid;
begin
  select o.* into v_orden from public.ordenes o join public.orden_detalles d on d.orden_id = o.id where d.id = p_detalle;
  if not found then
    raise exception 'El producto de la orden no existe';
  end if;
  if not private.puede_editar_orden(v_orden.id) then
    raise exception 'Sin permiso para esta orden' using errcode = '42501';
  end if;
  perform 1 from public.ordenes where id = v_orden.id for update;
  select nombre into v_estado from public.estados_orden where id = v_orden.estado_id;
  if v_estado in ('Entregada', 'Cancelada') then
    raise exception 'La orden ya está %', lower(v_estado);
  end if;
  if exists (select 1 from public.cfdis c where c.orden_id = v_orden.id and c.estado in ('vigente', 'en_proceso')) then
    raise exception 'La orden ya está facturada; agrega el cargo en una orden nueva o en otra factura';
  end if;

  r := private.rondas_diseno(p_detalle);
  v_pend := (r ->> 'pendientes')::int;
  if v_pend <= 0 then
    raise exception 'Este producto no tiene rondas extra pendientes de cobro';
  end if;
  if (r ->> 'precio')::numeric <= 0 then
    raise exception 'El precio de la ronda extra está en $0; pide al administrador que lo configure';
  end if;
  v_desde := (r ->> 'incluidas')::int + (r ->> 'cubiertas')::int + 1;

  select coalesce(d.descripcion, pr.nombre, 'producto') into v_producto
  from public.orden_detalles d left join public.productos pr on pr.id = d.producto_id where d.id = p_detalle;

  insert into public.orden_detalles (orden_id, cantidad, precio_unitario, tipo_produccion, descripcion, tipo_prenda, notas)
  values (v_orden.id, v_pend, (r ->> 'precio')::numeric, 'directa',
          left(format('Ronda extra de cambios de diseño (%s, ronda %s)', v_producto,
                      case when v_pend = 1 then v_desde::text else format('%s a %s', v_desde, v_desde + v_pend - 1) end), 200),
          'servicio_diseno',
          format('Incluye %s ronda(s) de cambios; desde la %s.ª se cobra cada ronda.', r ->> 'incluidas', (r ->> 'incluidas')::int + 1))
  returning id into v_partida;

  insert into public.cargos_rondas_diseno (orden_detalle_id, orden_id, rondas, estado, monto, cargo_detalle_id, registrado_por)
  values (p_detalle, v_orden.id, v_pend, 'cobrado', v_pend * (r ->> 'precio')::numeric, v_partida, private.mi_usuario_id());

  insert into public.historial_ordenes (orden_id, usuario_id, estado_anterior_id, estado_nuevo_id, comentario)
  values (v_orden.id, private.mi_usuario_id(), v_orden.estado_id, v_orden.estado_id,
          format('Se agregó el cargo de %s ronda(s) extra de cambios de diseño (%s): $%s + IVA', v_pend, v_producto,
                 to_char(v_pend * (r ->> 'precio')::numeric, 'FM999,999,990.00')));
  return v_partida;
end;
$$;
revoke execute on function public.agregar_cargo_rondas(uuid) from public, anon;
grant execute on function public.agregar_cargo_rondas(uuid) to authenticated;

-- El admin primario decide no cobrar las rondas extra pendientes (con motivo).
create or replace function public.bonificar_rondas(p_detalle uuid, p_nota text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_orden uuid;
  v_pend int;
begin
  if private.current_user_role() is distinct from 'admin_primario' then
    raise exception 'Solo el administrador primario bonifica rondas extra' using errcode = '42501';
  end if;
  if nullif(btrim(coalesce(p_nota, '')), '') is null then
    raise exception 'Escribe el motivo de la bonificación';
  end if;
  select orden_id into v_orden from public.orden_detalles where id = p_detalle;
  if v_orden is null then
    raise exception 'El producto de la orden no existe';
  end if;
  v_pend := (private.rondas_diseno(p_detalle) ->> 'pendientes')::int;
  if v_pend <= 0 then
    raise exception 'Este producto no tiene rondas extra pendientes';
  end if;
  insert into public.cargos_rondas_diseno (orden_detalle_id, orden_id, rondas, estado, monto, nota, registrado_por)
  values (p_detalle, v_orden, v_pend, 'bonificado', 0, left(btrim(p_nota), 300), private.mi_usuario_id());
end;
$$;
revoke execute on function public.bonificar_rondas(uuid, text) from public, anon;
grant execute on function public.bonificar_rondas(uuid, text) to authenticated;

-- Al registrarse una ronda que pasa del límite, se avisa al vendedor de la orden.
create or replace function private.avisar_ronda_extra()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r jsonb;
  v_folio text;
  v_vendedor uuid;
begin
  if new.estado = 'rechazada' and old.estado is distinct from 'rechazada' then
    r := private.rondas_diseno(new.orden_detalle_id);
    if (r ->> 'pendientes')::int > 0 and (r ->> 'precio')::numeric > 0 then
      select folio, vendedor_id into v_folio, v_vendedor from public.ordenes where id = new.orden_id;
      perform private.avisar_diseno(
        array[v_vendedor], null,
        format('Ronda extra de cambios en %s', v_folio),
        format('El cliente pidió la ronda %s de cambios (incluye %s). Puedes agregar el cargo de $%s + IVA por ronda desde la orden.',
               r ->> 'cambios', r ->> 'incluidas', to_char((r ->> 'precio')::numeric, 'FM999,999,990.00')),
        '/ordenes/' || new.orden_id);
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function private.avisar_ronda_extra() from public, anon, authenticated;
drop trigger if exists trg_propuestas_ronda_extra on public.propuestas_diseno;
create trigger trg_propuestas_ronda_extra
  after update of estado on public.propuestas_diseno
  for each row execute function private.avisar_ronda_extra();

-- Para el enlace de aprobación (sin sesión): cuántas rondas incluye y si la siguiente se cobra.
create or replace function public.rondas_propuesta_publica(p_token uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_detalle uuid;
  r jsonb;
begin
  select p.orden_detalle_id into v_detalle
  from public.enlaces_aprobacion e join public.propuestas_diseno p on p.id = e.propuesta_id
  where e.token = p_token;
  if v_detalle is null then
    return null;
  end if;
  r := private.rondas_diseno(v_detalle);
  return jsonb_build_object(
    'incluidas', (r ->> 'incluidas')::int,
    'cambios', (r ->> 'cambios')::int,
    'precio', (r ->> 'precio')::numeric,
    'siguiente_con_cargo', (r ->> 'cambios')::int + 1 > (r ->> 'incluidas')::int and (r ->> 'precio')::numeric > 0);
end;
$$;
revoke execute on function public.rondas_propuesta_publica(uuid) from public;
grant execute on function public.rondas_propuesta_publica(uuid) to anon, authenticated;

-- =================================================================== 3. plantillas de prenda
insert into storage.buckets (id, name, public, file_size_limit)
values ('plantillas_prenda', 'plantillas_prenda', false, 52428800)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;

create or replace function private.ve_plantillas()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(private.current_user_role() in
    ('admin_primario', 'admin_secundario', 'disenador', 'cortador', 'sublimador', 'bordador', 'costurera'), false)
$$;
create or replace function private.edita_plantillas()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(private.current_user_role() in ('admin_primario', 'disenador'), false)
$$;
revoke execute on function private.ve_plantillas() from public, anon;
revoke execute on function private.edita_plantillas() from public, anon;
grant execute on function private.ve_plantillas() to authenticated;
grant execute on function private.edita_plantillas() to authenticated;

create table if not exists public.plantillas_prenda (
  id uuid primary key default gen_random_uuid(),
  nombre text not null check (char_length(btrim(nombre)) between 1 and 120),
  tipo_prenda text not null check (char_length(tipo_prenda) between 1 and 40),
  tallas text check (tallas is null or char_length(tallas) <= 80),
  formato text not null check (formato ~ '^[a-z0-9]{1,10}$'),
  archivo_path text not null unique,
  nombre_archivo text not null check (char_length(nombre_archivo) between 1 and 200),
  tamano bigint check (tamano is null or tamano >= 0),
  notas text check (notas is null or char_length(notas) <= 300),
  version smallint not null default 1 check (version >= 1),
  anterior_id uuid references public.plantillas_prenda(id) on delete set null,
  activa boolean not null default true,
  subido_por uuid references public.usuarios(id) on delete set null default private.mi_usuario_id(),
  created_at timestamptz not null default now()
);
comment on table public.plantillas_prenda is
  'Plantillas oficiales de prenda (CDR, AI, PDF…) por tipo de prenda y tallas; activa = versión vigente.';
create index if not exists plantillas_prenda_tipo_idx on public.plantillas_prenda (tipo_prenda, activa);
create index if not exists plantillas_prenda_anterior_idx on public.plantillas_prenda (anterior_id);

alter table public.plantillas_prenda enable row level security;
drop policy if exists plantillas_lectura on public.plantillas_prenda;
create policy plantillas_lectura on public.plantillas_prenda for select to authenticated
  using ((select private.ve_plantillas()));
drop policy if exists plantillas_alta on public.plantillas_prenda;
create policy plantillas_alta on public.plantillas_prenda for insert to authenticated
  with check ((select private.edita_plantillas()) and archivo_path like 'plantillas/%' and version = 1 and anterior_id is null);
drop policy if exists plantillas_cambio on public.plantillas_prenda;
create policy plantillas_cambio on public.plantillas_prenda for update to authenticated
  using ((select private.edita_plantillas()))
  with check ((select private.edita_plantillas()));
drop policy if exists plantillas_baja on public.plantillas_prenda;
create policy plantillas_baja on public.plantillas_prenda for delete to authenticated
  using ((select private.edita_plantillas()));
grant select, insert, update, delete on public.plantillas_prenda to authenticated;

-- El archivo y la versión no se editan: para cambiar el archivo se sube una versión nueva.
create or replace function private.plantilla_inmutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.archivo_path is distinct from old.archivo_path or new.version is distinct from old.version
     or new.anterior_id is distinct from old.anterior_id or new.formato is distinct from old.formato then
    raise exception 'El archivo de la plantilla no se cambia: sube una versión nueva';
  end if;
  return new;
end;
$$;
revoke execute on function private.plantilla_inmutable() from public, anon, authenticated;
drop trigger if exists trg_plantilla_inmutable on public.plantillas_prenda;
create trigger trg_plantilla_inmutable
  before update on public.plantillas_prenda
  for each row execute function private.plantilla_inmutable();

-- Versión nueva: hereda nombre, prenda y tallas; la anterior queda archivada.
create or replace function public.reemplazar_plantilla(
  p_anterior uuid, p_archivo text, p_nombre_archivo text, p_tamano bigint, p_notas text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  a public.plantillas_prenda%rowtype;
  v_id uuid;
begin
  if not private.edita_plantillas() then
    raise exception 'Solo Diseño o el administrador primario cambian plantillas' using errcode = '42501';
  end if;
  select * into a from public.plantillas_prenda where id = p_anterior for update;
  if not found then
    raise exception 'La plantilla no existe';
  end if;
  if not a.activa then
    raise exception 'Esa versión ya fue reemplazada; actualiza la vigente';
  end if;
  if p_archivo is null or p_archivo not like 'plantillas/%'
     or not exists (select 1 from storage.objects o where o.bucket_id = 'plantillas_prenda' and o.name = p_archivo) then
    raise exception 'El archivo no se subió';
  end if;
  insert into public.plantillas_prenda (nombre, tipo_prenda, tallas, formato, archivo_path, nombre_archivo, tamano, notas,
                                        version, anterior_id, subido_por)
  values (a.nombre, a.tipo_prenda, a.tallas, lower(regexp_replace(p_archivo, '^.*\.', '')), p_archivo,
          left(p_nombre_archivo, 200), p_tamano, coalesce(nullif(btrim(coalesce(p_notas, '')), ''), a.notas),
          a.version + 1, a.id, private.mi_usuario_id())
  returning id into v_id;
  update public.plantillas_prenda set activa = false where id = a.id;
  return v_id;
end;
$$;
revoke execute on function public.reemplazar_plantilla(uuid, text, text, bigint, text) from public, anon;
grant execute on function public.reemplazar_plantilla(uuid, text, text, bigint, text) to authenticated;

drop policy if exists plantillas_prenda_lectura on storage.objects;
create policy plantillas_prenda_lectura on storage.objects for select to authenticated
  using (bucket_id = 'plantillas_prenda' and (select private.ve_plantillas()));
drop policy if exists plantillas_prenda_alta on storage.objects;
create policy plantillas_prenda_alta on storage.objects for insert to authenticated
  with check (bucket_id = 'plantillas_prenda' and name like 'plantillas/%' and (select private.edita_plantillas()));
drop policy if exists plantillas_prenda_baja on storage.objects;
create policy plantillas_prenda_baja on storage.objects for delete to authenticated
  using (bucket_id = 'plantillas_prenda' and (select private.edita_plantillas()));
