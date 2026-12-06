-- =============================================================================
-- diseno_marcas_errores_tiempos.sql — Tres mejoras del área de Diseño:
--
--  1. Marcas sobre el boceto. Desde el enlace de aprobación el cliente toca la imagen
--     para poner puntos numerados con lo que quiere cambiar. Se guardan en
--     propuestas_diseno.respuesta_marcas ([{x, y, texto}], x/y de 0 a 1) y el texto
--     numerado se agrega a los comentarios (como antes).
--
--  2. Error de diseño reportado desde el taller. Sublimación, Corte o Bordado lo marcan
--     en la tableta (con el PIN de la persona). El producto regresa a Diseño
--     («en proceso»), se avisa al diseñador asignado (o a todos los diseñadores) y al
--     vendedor, y Diseño no se puede completar otra vez hasta resolverlo. Cuenta como
--     retrabajo del diseñador en las estadísticas (salvo que se descarte: «no era del
--     diseño»).
--
--  3. Cronómetro por diseño. El diseñador inicia y pausa el tiempo de cada producto
--     (uno abierto a la vez por persona: iniciar otro pausa el anterior). Un tramo
--     olvidado se corta a las 10 h. Al completar Diseño se pausan los que sigan abiertos.
--     Las estadísticas comparan las horas reales contra el cargo de desarrollo cobrado.
--
-- Depende de aprobacion_disenos.sql, aprobacion_enlace_revision.sql, reporte_produccion.sql,
-- diseno_organizacion.sql (cargo de desarrollo, asignación) y rls_por_rol.sql.
-- Se puede correr varias veces.
-- =============================================================================

-- =================================================================== 1. marcas del cliente
alter table public.propuestas_diseno add column if not exists respuesta_marcas jsonb
  check (respuesta_marcas is null or case when jsonb_typeof(respuesta_marcas) = 'array' then jsonb_array_length(respuesta_marcas) <= 15 else false end);
comment on column public.propuestas_diseno.respuesta_marcas is
  'Puntos que marcó el cliente sobre el boceto al pedir cambios: [{x, y, texto}] con x/y de 0 a 1.';

-- Limpia y valida las marcas: máximo 15, coordenadas de 0 a 1, texto de 1 a 300 letras.
create or replace function private.limpiar_marcas(p_marcas jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_m jsonb;
  v_x numeric;
  v_y numeric;
  v_texto text;
  v_res jsonb := '[]'::jsonb;
begin
  if p_marcas is null or jsonb_typeof(p_marcas) = 'null' then
    return null;
  end if;
  if jsonb_typeof(p_marcas) <> 'array' then
    raise exception 'Las marcas no son válidas';
  end if;
  if jsonb_array_length(p_marcas) > 15 then
    raise exception 'Máximo 15 marcas sobre el diseño';
  end if;
  for v_m in select * from jsonb_array_elements(p_marcas) loop
    if jsonb_typeof(v_m) <> 'object' or coalesce(jsonb_typeof(v_m -> 'x'), '') <> 'number'
       or coalesce(jsonb_typeof(v_m -> 'y'), '') <> 'number' then
      raise exception 'Las marcas no son válidas';
    end if;
    v_x := (v_m ->> 'x')::numeric;
    v_y := (v_m ->> 'y')::numeric;
    v_texto := regexp_replace(btrim(coalesce(v_m ->> 'texto', '')), '\s+', ' ', 'g');
    if v_x < 0 or v_x > 1 or v_y < 0 or v_y > 1 then
      raise exception 'Una marca quedó fuera de la imagen';
    end if;
    if char_length(v_texto) < 1 then
      raise exception 'Escribe qué cambiar en cada marca';
    end if;
    if char_length(v_texto) > 300 then
      raise exception 'El texto de una marca es muy largo (máximo 300 letras)';
    end if;
    v_res := v_res || jsonb_build_array(jsonb_build_object('x', round(v_x, 4), 'y', round(v_y, 4), 'texto', v_texto));
  end loop;
  return nullif(v_res, '[]'::jsonb);
end;
$$;
revoke execute on function private.limpiar_marcas(jsonb) from public, anon, authenticated;

-- La respuesta pública ahora acepta las marcas (parámetro opcional al final). Se quita la
-- versión de 4 parámetros para que PostgREST no tenga dos funciones con el mismo nombre.
drop function if exists public.responder_propuesta_publica(uuid, boolean, text, text);

create or replace function public.responder_propuesta_publica(
  p_token uuid,
  p_aprobada boolean,
  p_nombre text,
  p_comentarios text default null,
  p_marcas jsonb default null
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
  v_marcas jsonb;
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
  -- Las marcas solo acompañan una petición de cambios.
  v_marcas := case when p_aprobada then null else private.limpiar_marcas(p_marcas) end;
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
      respuesta_marcas = v_marcas,
      respuesta_registrada_por = null,
      respuesta_registrada_at = now()
  where id = p.id;

  perform private.avisar_diseno(array[v_orden.vendedor_id, p.subida_por], array['disenador'],
    case when p_aprobada then format('El cliente aprobó el diseño: %s (v%s)', v_orden.folio, p.version)
         else format('El cliente pidió cambios: %s (v%s)', v_orden.folio, p.version) end,
    case when p_aprobada then format('%s lo aprobó desde el enlace. Ya puede terminarse en Diseño (tras la revisión técnica).', v_nombre)
         else format('%s pidió desde el enlace%s: %s', v_nombre,
                     case when v_marcas is not null then format(' (%s marca(s) sobre el boceto)', jsonb_array_length(v_marcas)) else '' end,
                     v_coment) end,
    '/ordenes/' || p.orden_id);

  return jsonb_build_object('estado', case when p_aprobada then 'aprobada' else 'rechazada' end, 'nombre', v_nombre);
end;
$$;
revoke execute on function public.responder_propuesta_publica(uuid, boolean, text, text, jsonb) from public;
grant execute on function public.responder_propuesta_publica(uuid, boolean, text, text, jsonb) to anon, authenticated;

-- =================================================================== 2. errores de diseño
create table if not exists public.errores_diseno (
  id uuid primary key default gen_random_uuid(),
  orden_detalle_id uuid not null references public.orden_detalles(id) on delete cascade,
  orden_id uuid not null references public.ordenes(id) on delete cascade,
  produccion_taller_id uuid references public.produccion_taller(id) on delete set null,
  taller text not null check (taller in ('sublimacion', 'corte', 'bordado')),
  tipo text not null check (tipo in ('ponchado', 'medidas', 'espejo', 'colores', 'ortografia', 'archivo', 'otro')),
  descripcion text check (descripcion is null or char_length(descripcion) <= 500),
  empleado_id uuid references public.empleados(id) on delete set null,
  reportado_por uuid references public.usuarios(id) on delete set null,
  reportado_at timestamptz not null default now(),
  -- Diseñador asignado al momento del reporte (para el retrabajo por diseñador).
  disenador_id uuid references public.usuarios(id) on delete set null,
  estado text not null default 'abierto' check (estado in ('abierto', 'resuelto', 'descartado')),
  solucion text check (solucion is null or char_length(solucion) <= 1000),
  resuelto_por uuid references public.usuarios(id) on delete set null,
  resuelto_at timestamptz,
  check (tipo <> 'otro' or descripcion is not null)
);
comment on table public.errores_diseno is
  'Errores del archivo de diseño que reporta un taller desde la tableta; regresan el producto a Diseño.';

-- Un mismo error (producto, taller y tipo) no se abre dos veces: el segundo toque no duplica.
create unique index if not exists errores_diseno_abierto_unico
  on public.errores_diseno (orden_detalle_id, taller, tipo) where estado = 'abierto';
create index if not exists errores_diseno_detalle_idx on public.errores_diseno (orden_detalle_id);
create index if not exists errores_diseno_orden_idx on public.errores_diseno (orden_id);
create index if not exists errores_diseno_disenador_idx on public.errores_diseno (disenador_id, reportado_at);
create index if not exists errores_diseno_pt_idx on public.errores_diseno (produccion_taller_id);
create index if not exists errores_diseno_empleado_idx on public.errores_diseno (empleado_id);
create index if not exists errores_diseno_reportado_por_idx on public.errores_diseno (reportado_por);
create index if not exists errores_diseno_resuelto_por_idx on public.errores_diseno (resuelto_por);

alter table public.errores_diseno enable row level security;
drop policy if exists errores_diseno_ver on public.errores_diseno;
create policy errores_diseno_ver on public.errores_diseno
  for select to authenticated
  using ((select private.puede_ver_orden(orden_id)));
-- Altas y cambios solo por las funciones de abajo.
revoke all on public.errores_diseno from anon;
revoke insert, update, delete on public.errores_diseno from authenticated;
grant select on public.errores_diseno to authenticated;

create or replace function private.texto_tipo_error(p_tipo text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_tipo
    when 'ponchado' then 'ponchado / puntadas'
    when 'medidas' then 'medidas o tamaño'
    when 'espejo' then 'sin espejo / al revés'
    when 'colores' then 'colores'
    when 'ortografia' then 'ortografía o texto'
    when 'archivo' then 'archivo dañado o incompleto'
    else 'otro' end
$$;
revoke execute on function private.texto_tipo_error(text) from public, anon, authenticated;

-- La persona del taller (con su PIN, como el reporte de piezas) marca el error.
create or replace function public.reportar_error_diseno(
  p_taller text,
  p_empleado uuid,
  p_pin text,
  p_trabajo uuid,
  p_tipo text,
  p_descripcion text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_t public.talleres%rowtype := private.taller_tableta(p_taller);
  v_e public.empleados%rowtype;
  v_pt public.produccion_taller%rowtype;
  v_diseno public.produccion_taller%rowtype;
  v_error text;
  v_desc text := nullif(regexp_replace(btrim(coalesce(p_descripcion, '')), '\s+', ' ', 'g'), '');
  v_orden record;
  v_id uuid;
  v_captura boolean := p_pin is null and private.current_user_role() = 'admin_primario';
  v_nombre_taller text;
begin
  if v_t.nombre not in ('sublimacion', 'corte', 'bordado') then
    raise exception 'Los errores de diseño se reportan desde Sublimación, Corte o Bordado.';
  end if;
  v_nombre_taller := case v_t.nombre when 'sublimacion' then 'Sublimación' when 'corte' then 'Corte' else 'Bordado' end;

  select * into v_e from public.empleados
   where id = p_empleado and taller_id = v_t.id and activo and fecha_baja is null;
  if v_e.id is null then
    raise exception 'Esta persona no está dada de alta en este taller.';
  end if;
  if not v_captura then
    v_error := private.revisar_pin(v_e.id, p_pin);
    if v_error is not null then
      return jsonb_build_object('ok', false, 'error', v_error);
    end if;
  end if;

  if p_tipo is null or p_tipo not in ('ponchado', 'medidas', 'espejo', 'colores', 'ortografia', 'archivo', 'otro') then
    raise exception 'Elige qué está mal en el diseño.';
  end if;
  if p_tipo = 'otro' and v_desc is null then
    raise exception 'Escribe qué está mal.';
  end if;
  if char_length(coalesce(v_desc, '')) > 500 then
    raise exception 'La nota es muy larga (máximo 500 letras).';
  end if;

  select * into v_pt from public.produccion_taller where id = p_trabajo and taller_id = v_t.id;
  if v_pt.id is null then
    raise exception 'Este trabajo no es de este taller.';
  end if;
  select pt.* into v_diseno
  from public.produccion_taller pt join public.talleres t on t.id = pt.taller_id
  where pt.orden_detalle_id = v_pt.orden_detalle_id and t.nombre = 'diseno';
  if v_diseno.id is null then
    raise exception 'Este producto no pasa por Diseño: avísale al encargado.';
  end if;

  select o.id, o.folio, o.vendedor_id, eo.nombre as estado,
         coalesce(d.descripcion, pr.nombre, 'Producto') as producto
    into v_orden
  from public.orden_detalles d
  join public.ordenes o on o.id = d.orden_id
  left join public.estados_orden eo on eo.id = o.estado_id
  left join public.productos pr on pr.id = d.producto_id
  where d.id = v_pt.orden_detalle_id;
  if coalesce(v_orden.estado, '') in ('Cancelada', 'Entregada') then
    raise exception 'El pedido ya está %.', lower(v_orden.estado);
  end if;

  insert into public.errores_diseno
    (orden_detalle_id, orden_id, produccion_taller_id, taller, tipo, descripcion, empleado_id, reportado_por, disenador_id)
  values (v_pt.orden_detalle_id, v_orden.id, v_pt.id, v_t.nombre, p_tipo, v_desc, v_e.id, private.mi_usuario_id(), v_diseno.usuario_id)
  on conflict (orden_detalle_id, taller, tipo) where estado = 'abierto' do nothing
  returning id into v_id;

  if v_id is null then
    -- Ya estaba reportado (doble toque o lo reportó un compañero): no se duplica.
    select id into v_id from public.errores_diseno
     where orden_detalle_id = v_pt.orden_detalle_id and taller = v_t.nombre and tipo = p_tipo and estado = 'abierto';
    return jsonb_build_object('ok', true, 'id', v_id, 'repetido', true);
  end if;

  -- El producto regresa a Diseño.
  if v_diseno.estado = 'completed' then
    update public.produccion_taller
       set estado = 'in-progress',
           estado_id = coalesce((select id from public.estados_produccion where nombre = 'En proceso'), estado_id),
           fecha_fin = null
     where id = v_diseno.id;
  end if;

  perform private.avisar_diseno(
    array[v_diseno.usuario_id, v_orden.vendedor_id],
    case when v_diseno.usuario_id is null then array['disenador'] else '{}'::text[] end,
    format('Error en el diseño: %s', v_orden.folio),
    format('%s (%s) reporta en "%s": %s%s. El producto regresó a Diseño; corrígelo y márcalo como resuelto en su tarjeta.',
           v_nombre_taller, v_e.nombre, v_orden.producto, private.texto_tipo_error(p_tipo),
           case when v_desc is not null then ' — ' || v_desc else '' end),
    '/talleres/diseno');

  return jsonb_build_object('ok', true, 'id', v_id, 'repetido', false);
end;
$$;
revoke execute on function public.reportar_error_diseno(text, uuid, text, uuid, text, text) from public, anon;
grant execute on function public.reportar_error_diseno(text, uuid, text, uuid, text, text) to authenticated;

-- El diseñador lo corrige y lo marca como resuelto. El admin primario además puede
-- descartarlo (no era error del diseño): no cuenta como retrabajo.
create or replace function public.resolver_error_diseno(p_id uuid, p_solucion text, p_descartar boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rol text := private.current_user_role();
  v_err public.errores_diseno%rowtype;
  v_sol text := nullif(regexp_replace(btrim(coalesce(p_solucion, '')), '\s+', ' ', 'g'), '');
  v_orden record;
begin
  select * into v_err from public.errores_diseno where id = p_id for update;
  if v_err.id is null then
    raise exception 'El reporte de error no existe';
  end if;
  if not (v_rol = 'admin_primario' or (v_rol = 'disenador' and private.taller_ve_orden(v_err.orden_id))) then
    raise exception 'Solo Diseño o el administrador primario resuelven errores de diseño' using errcode = '42501';
  end if;
  if coalesce(p_descartar, false) and v_rol <> 'admin_primario' then
    raise exception 'Solo el administrador primario descarta un reporte' using errcode = '42501';
  end if;
  if v_err.estado <> 'abierto' then
    raise exception 'Este error ya se había cerrado';
  end if;
  if v_sol is null or char_length(v_sol) < 3 then
    raise exception 'Escribe qué se corrigió (o por qué se descarta)';
  end if;
  if char_length(v_sol) > 1000 then
    raise exception 'El texto es muy largo (máximo 1000 letras)';
  end if;

  update public.errores_diseno
     set estado = case when coalesce(p_descartar, false) then 'descartado' else 'resuelto' end,
         solucion = v_sol, resuelto_por = private.mi_usuario_id(), resuelto_at = now()
   where id = p_id;

  select o.folio, o.vendedor_id, coalesce(d.descripcion, pr.nombre, 'Producto') as producto into v_orden
  from public.orden_detalles d join public.ordenes o on o.id = d.orden_id
  left join public.productos pr on pr.id = d.producto_id
  where d.id = v_err.orden_detalle_id;

  perform private.avisar_diseno(array[v_err.reportado_por, v_orden.vendedor_id], '{}',
    format('Error de diseño %s: %s', case when coalesce(p_descartar, false) then 'descartado' else 'corregido' end, v_orden.folio),
    format('"%s" (%s): %s', v_orden.producto, private.texto_tipo_error(v_err.tipo), v_sol),
    '/ordenes/' || v_err.orden_id);
end;
$$;
revoke execute on function public.resolver_error_diseno(uuid, text, boolean) from public, anon;
grant execute on function public.resolver_error_diseno(uuid, text, boolean) to authenticated;

-- Diseño no se completa con errores abiertos (el admin primario puede saltarlo).
-- El nombre del trigger lo pone antes de los de aprobación, archivo final y muestra
-- (los triggers corren en orden alfabético): es lo primero que hay que atender.
create or replace function private.exigir_errores_resueltos()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rol text := private.current_user_role();
  v_n integer;
begin
  if new.estado = 'completed'
     and old.estado is distinct from 'completed'
     and v_rol is not null
     and v_rol <> 'admin_primario'
     and exists (select 1 from public.talleres t where t.id = new.taller_id and t.nombre = 'diseno') then
    select count(*) into v_n from public.errores_diseno
     where orden_detalle_id = new.orden_detalle_id and estado = 'abierto';
    if v_n > 0 then
      raise exception 'Hay % error(es) reportado(s) por el taller sin resolver: corrígelos y márcalos como resueltos en la tarjeta', v_n
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function private.exigir_errores_resueltos() from public, anon, authenticated;

drop trigger if exists trg_produccion_exigir_correccion_errores on public.produccion_taller;
create trigger trg_produccion_exigir_correccion_errores
  before update of estado on public.produccion_taller
  for each row execute function private.exigir_errores_resueltos();

-- =================================================================== 3. cronómetro
create table if not exists public.tiempos_diseno (
  id uuid primary key default gen_random_uuid(),
  orden_detalle_id uuid not null references public.orden_detalles(id) on delete cascade,
  orden_id uuid not null references public.ordenes(id) on delete cascade,
  usuario_id uuid not null references public.usuarios(id) on delete cascade,
  inicio timestamptz not null default now(),
  fin timestamptz,
  -- Se cortó solo (olvidado más de 10 h o al completar Diseño).
  cerrado_auto boolean not null default false,
  check (fin is null or fin >= inicio)
);
comment on table public.tiempos_diseno is
  'Tramos de tiempo que un diseñador trabajó en un producto (cronómetro iniciar/pausar).';

create unique index if not exists tiempos_diseno_uno_abierto on public.tiempos_diseno (usuario_id) where fin is null;
create index if not exists tiempos_diseno_detalle_idx on public.tiempos_diseno (orden_detalle_id);
create index if not exists tiempos_diseno_orden_idx on public.tiempos_diseno (orden_id);
create index if not exists tiempos_diseno_usuario_idx on public.tiempos_diseno (usuario_id, inicio);

alter table public.tiempos_diseno enable row level security;
drop policy if exists tiempos_diseno_ver on public.tiempos_diseno;
create policy tiempos_diseno_ver on public.tiempos_diseno
  for select to authenticated
  using (
    usuario_id = (select private.mi_usuario_id())
    or ((select private.current_user_role()) in ('admin_primario', 'admin_secundario', 'disenador')
        and (select private.puede_ver_orden(orden_id)))
  );
revoke all on public.tiempos_diseno from anon;
revoke insert, update, delete on public.tiempos_diseno from authenticated;
grant select on public.tiempos_diseno to authenticated;

-- Cierra el tramo abierto de un usuario (máximo 10 h por tramo).
create or replace function private.cerrar_tiempo_diseno(p_usuario uuid, p_auto boolean default false)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_t public.tiempos_diseno%rowtype;
  v_fin timestamptz;
begin
  select * into v_t from public.tiempos_diseno where usuario_id = p_usuario and fin is null for update;
  if v_t.id is null then
    return 0;
  end if;
  v_fin := least(now(), v_t.inicio + interval '10 hours');
  update public.tiempos_diseno
     set fin = v_fin, cerrado_auto = p_auto or now() > v_t.inicio + interval '10 hours'
   where id = v_t.id;
  return round(extract(epoch from (v_fin - v_t.inicio)) / 60)::integer;
end;
$$;
revoke execute on function private.cerrar_tiempo_diseno(uuid, boolean) from public, anon, authenticated;

create or replace function public.iniciar_tiempo_diseno(p_detalle uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rol text := private.current_user_role();
  v_yo uuid := private.mi_usuario_id();
  v_orden uuid;
  v_estado text;
  v_id uuid;
  v_inicio timestamptz;
begin
  if v_rol not in ('admin_primario', 'disenador') or v_yo is null then
    raise exception 'Solo Diseño o el administrador primario usan el cronómetro' using errcode = '42501';
  end if;
  select d.orden_id, pt.estado into v_orden, v_estado
  from public.orden_detalles d
  join public.produccion_taller pt on pt.orden_detalle_id = d.id
  join public.talleres t on t.id = pt.taller_id and t.nombre = 'diseno'
  where d.id = p_detalle;
  if v_orden is null then
    raise exception 'Este producto no pasa por Diseño';
  end if;
  if not private.puede_ver_orden(v_orden) then
    raise exception 'No tienes acceso a esta orden' using errcode = '42501';
  end if;
  if v_estado = 'completed' then
    raise exception 'El diseño de este producto ya está terminado';
  end if;

  perform private.cerrar_tiempo_diseno(v_yo);
  insert into public.tiempos_diseno (orden_detalle_id, orden_id, usuario_id)
  values (p_detalle, v_orden, v_yo)
  returning id, inicio into v_id, v_inicio;
  return jsonb_build_object('id', v_id, 'inicio', v_inicio);
end;
$$;
revoke execute on function public.iniciar_tiempo_diseno(uuid) from public, anon;
grant execute on function public.iniciar_tiempo_diseno(uuid) to authenticated;

create or replace function public.pausar_tiempo_diseno()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_yo uuid := private.mi_usuario_id();
begin
  if v_yo is null then
    raise exception 'Sin sesión' using errcode = '42501';
  end if;
  return private.cerrar_tiempo_diseno(v_yo);
end;
$$;
revoke execute on function public.pausar_tiempo_diseno() from public, anon;
grant execute on function public.pausar_tiempo_diseno() to authenticated;

-- Minutos acumulados por producto y quién tiene el cronómetro corriendo.
create or replace function public.resumen_tiempos_diseno(p_detalles uuid[])
returns table (orden_detalle_id uuid, minutos integer, abierto_usuario uuid, abierto_inicio timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select t.orden_detalle_id,
         round(sum(extract(epoch from (least(coalesce(t.fin, now()), t.inicio + interval '10 hours') - t.inicio))) / 60)::integer,
         (array_agg(t.usuario_id) filter (where t.fin is null))[1],
         min(t.inicio) filter (where t.fin is null)
  from public.tiempos_diseno t
  where t.orden_detalle_id = any(coalesce(p_detalles, '{}'))
    and private.current_user_role() in ('admin_primario', 'admin_secundario', 'disenador')
    and private.puede_ver_orden(t.orden_id)
  group by t.orden_detalle_id
$$;
revoke execute on function public.resumen_tiempos_diseno(uuid[]) from public, anon;
grant execute on function public.resumen_tiempos_diseno(uuid[]) to authenticated;

-- Al completar Diseño se pausan los cronómetros abiertos de ese producto.
create or replace function private.cerrar_tiempos_al_completar()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.estado = 'completed' and old.estado is distinct from 'completed'
     and exists (select 1 from public.talleres t where t.id = new.taller_id and t.nombre = 'diseno') then
    update public.tiempos_diseno
       set fin = least(now(), inicio + interval '10 hours'), cerrado_auto = true
     where orden_detalle_id = new.orden_detalle_id and fin is null;
  end if;
  return null;
end;
$$;
revoke execute on function private.cerrar_tiempos_al_completar() from public, anon, authenticated;

drop trigger if exists trg_produccion_cerrar_tiempos_diseno on public.produccion_taller;
create trigger trg_produccion_cerrar_tiempos_diseno
  after update of estado on public.produccion_taller
  for each row execute function private.cerrar_tiempos_al_completar();

-- =================================================================== 4. estadísticas
-- Retrabajo (errores reportados por el taller) y horas de diseño del periodo, de las
-- órdenes que el usuario puede ver.
create or replace function public.estadisticas_retrabajo_tiempo(p_desde date, p_hasta date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_rol text := private.current_user_role();
  v_ve_tiempo boolean := v_rol in ('admin_primario', 'admin_secundario', 'disenador');
  v_errores jsonb;
  v_tiempo jsonb;
begin
  if v_rol is null or v_rol not in ('admin_primario', 'admin_secundario', 'disenador', 'vendedor') then
    raise exception 'Sin permiso para ver las estadísticas de diseño' using errcode = '42501';
  end if;
  if p_desde is null or p_hasta is null or p_hasta < p_desde then
    raise exception 'Periodo no válido';
  end if;

  with e as (
    select x.*, coalesce(u.nombre, 'Sin asignar') as disenador
    from public.errores_diseno x
    left join public.usuarios u on u.id = x.disenador_id
    where (x.reportado_at at time zone 'America/Monterrey')::date between p_desde and p_hasta
      and x.estado <> 'descartado'
      and private.puede_ver_orden(x.orden_id)
  )
  select jsonb_build_object(
    'total', (select count(*) from e),
    'abiertos', (select count(*) from e where estado = 'abierto'),
    'horas_resolver', (select round(avg(extract(epoch from (resuelto_at - reportado_at)) / 3600)::numeric, 1)
                       from e where estado = 'resuelto'),
    'por_disenador', coalesce((select jsonb_agg(jsonb_build_object('nombre', disenador, 'errores', n, 'abiertos', a) order by n desc)
                               from (select disenador, count(*) n, count(*) filter (where estado = 'abierto') a
                                     from e group by disenador) s), '[]'::jsonb),
    'por_tipo', coalesce((select jsonb_agg(jsonb_build_object('tipo', tipo, 'errores', n) order by n desc)
                          from (select tipo, count(*) n from e group by tipo) s), '[]'::jsonb),
    'por_taller', coalesce((select jsonb_agg(jsonb_build_object('taller', taller, 'errores', n) order by n desc)
                            from (select taller, count(*) n from e group by taller) s), '[]'::jsonb),
    'recientes', coalesce((select jsonb_agg(x.r order by x.fecha desc) from (
                   select jsonb_build_object(
                            'id', e.id, 'orden_id', e.orden_id, 'folio', o.folio,
                            'producto', coalesce(d.descripcion, pr.nombre, 'Producto'),
                            'taller', e.taller, 'tipo', e.tipo, 'descripcion', e.descripcion, 'estado', e.estado,
                            'solucion', e.solucion, 'disenador', e.disenador, 'fecha', e.reportado_at) as r,
                          e.reportado_at as fecha
                   from e join public.ordenes o on o.id = e.orden_id
                   join public.orden_detalles d on d.id = e.orden_detalle_id
                   left join public.productos pr on pr.id = d.producto_id
                   order by e.reportado_at desc limit 12) x), '[]'::jsonb)
  ) into v_errores;

  if v_ve_tiempo then
    with t as (
      select x.*, extract(epoch from (least(coalesce(x.fin, now()), x.inicio + interval '10 hours') - x.inicio)) / 3600 as horas
      from public.tiempos_diseno x
      where (x.inicio at time zone 'America/Monterrey')::date between p_desde and p_hasta
        and private.puede_ver_orden(x.orden_id)
    ),
    -- Horas totales de cada producto trabajado en el periodo (todas sus sesiones) y el
    -- cargo de desarrollo que se cobró ligado a ese producto.
    p as (
      select x.orden_detalle_id, x.orden_id,
             sum(extract(epoch from (least(coalesce(x.fin, now()), x.inicio + interval '10 hours') - x.inicio)) / 3600) as horas,
             string_agg(distinct u.nombre, ', ') as disenadores
      from public.tiempos_diseno x
      join public.usuarios u on u.id = x.usuario_id
      where x.orden_detalle_id in (select distinct orden_detalle_id from t)
      group by x.orden_detalle_id, x.orden_id
    )
    select jsonb_build_object(
      'horas', (select round(coalesce(sum(horas), 0)::numeric, 1) from t),
      'por_disenador', coalesce((select jsonb_agg(jsonb_build_object('nombre', nombre, 'horas', round(h::numeric, 1), 'disenos', n,
                                                                      'promedio', round((h / nullif(n, 0))::numeric, 1)) order by h desc)
                                 from (select u.nombre, sum(t.horas) h, count(distinct t.orden_detalle_id) n
                                       from t join public.usuarios u on u.id = t.usuario_id group by u.nombre) s), '[]'::jsonb),
      'por_diseno', coalesce((select jsonb_agg(x.r order by x.r_h desc) from (
                      select jsonb_build_object(
                               'orden_id', p.orden_id, 'folio', o.folio,
                               'cliente', coalesce(c.nombre_comercial, c.razon_social),
                               'producto', coalesce(d.descripcion, pr.nombre, 'Producto'),
                               'disenadores', p.disenadores,
                               'horas', round(p.horas::numeric, 1),
                               'cargo', cg.cargo,
                               'por_hora', case when cg.cargo is not null and p.horas >= 0.1 then round((cg.cargo / p.horas)::numeric, 0) end
                             ) as r, p.horas as r_h
                      from p
                      join public.ordenes o on o.id = p.orden_id
                      join public.orden_detalles d on d.id = p.orden_detalle_id
                      left join public.productos pr on pr.id = d.producto_id
                      left join public.clientes c on c.id = o.cliente_id
                      left join lateral (select sum(l.cargo_desarrollo) as cargo from public.logos_cliente l
                                         where l.cargo_detalle_id = p.orden_detalle_id and not l.cargo_exento
                                           and l.cargo_desarrollo is not null) cg on true
                      order by p.horas desc limit 15) x), '[]'::jsonb)
    ) into v_tiempo;
  end if;

  return jsonb_build_object('errores', v_errores, 'tiempo', v_tiempo);
end;
$$;
revoke execute on function public.estadisticas_retrabajo_tiempo(date, date) from public, anon;
grant execute on function public.estadisticas_retrabajo_tiempo(date, date) to authenticated;

-- =================================================================== 5. en vivo
do $$
declare
  t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['errores_diseno', 'tiempos_diseno'] loop
      if not exists (select 1 from pg_publication_tables
                     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end;
$$;
