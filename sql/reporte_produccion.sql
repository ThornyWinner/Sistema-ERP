-- =============================================================================
-- reporte_produccion.sql — Reporte diario por persona desde una tableta compartida.
--
-- Por qué: el personal de Sublimación, Corte y Costura (50 años o más) no va a usar
-- usuario y contraseña; Bordado manda hoy su reporte por WhatsApp ("NORTH HILL /
-- 5-chalecos con personalizado"). Con esto cada taller tiene UNA tableta con sesión
-- abierta (con la cuenta del rol del taller) y, al final del día, cada persona:
--   1. toca su nombre, 2. escribe su PIN de 4 dígitos, 3. pone cuántas piezas terminó
--   de cada trabajo que hay en su taller, 4. envía.
--
--  A. Máquinas por taller (maquinas): catálogo con cabezas (bordado) para saber en qué
--     máquina se hizo cada trabajo.
--  B. Personal del taller: empleados.taller_id y PIN (empleado_pin, con hash bcrypt y
--     bloqueo de 5 minutos tras 5 intentos fallidos). Los empleados NO necesitan usuario
--     del ERP.
--  C. Modo de la tableta por taller (talleres.modo_reporte):
--       sencillo  → solo cantidades, botones grandes (Sublimación, Corte, Costura).
--       detallado → además máquina por trabajo, digitalizaciones y notas (Bordado).
--  D. Reporte (reportes_produccion + reporte_produccion_partidas) y avance parcial:
--     produccion_taller.piezas_hechas es la suma de lo reportado. Con la primera pieza
--     el paso pasa a "en proceso" y al llegar a la cantidad de la partida, a
--     "completado" (el trigger de avance_produccion.sql mueve el estado de la orden).
--     Si el admin borra una partida y la suma ya no alcanza, el paso regresa a "en proceso".
--  E. Funciones de la tableta: tableta_taller, tableta_entrar, tableta_enviar_reporte;
--     y del admin primario: asignar_pin_empleado.
--
-- Reglas que respeta: Bordado no puede reportar una serie que requiere muestra física
-- sin visto bueno (sql/diseno_organizacion.sql); nadie reporta más piezas de las que
-- faltan; un reporte reenviado por mala señal no se duplica (clave única).
--
-- Requiere: rls_por_rol.sql, asistencia.sql (private.ahora_local), avance_produccion.sql,
-- diseno_organizacion.sql, devoluciones.sql. Idempotente.
-- =============================================================================

-- ----- A. Máquinas -------------------------------------------------------------------
create table if not exists public.maquinas (
  id uuid primary key default gen_random_uuid(),
  taller_id uuid not null references public.talleres (id) on delete restrict,
  nombre text not null check (btrim(nombre) <> ''),
  marca text,
  modelo text,
  cabezas smallint check (cabezas between 1 and 50),
  orden smallint not null default 0,
  activo boolean not null default true,
  notas text,
  created_at timestamptz not null default now(),
  unique (taller_id, nombre)
);
create index if not exists idx_maquinas_taller on public.maquinas (taller_id);
comment on table public.maquinas is
  'Máquinas y equipos de cada taller (bordadoras con su número de cabezas, calandra, plancha, pulpo, cortadora, máquinas de coser). Se eligen en el reporte diario de la tableta.';

insert into public.maquinas (taller_id, nombre, marca, modelo, cabezas, orden)
select t.id, m.nombre, m.marca, m.modelo, m.cabezas, m.orden
from (values
  ('bordado',     'Tajima 6 cabezas',             'Tajima', null,           6::smallint, 1::smallint),
  ('bordado',     'Tajima 4 cabezas',             'Tajima', null,           4, 2),
  ('bordado',     'Tajima 1 cabeza',              'Tajima', null,           1, 3),
  ('sublimacion', 'Calandra',                     'TPI',    'HP701',        null, 1),
  ('sublimacion', 'Plancha térmica',              'Cayman', 'Serie PRO 2.0', null, 2),
  ('sublimacion', 'Pulpo de serigrafía',          null,     null,           null, 3),
  ('corte',       'Máquina de corte',             null,     null,           null, 1),
  ('costura',     'Máquina de coser 1',           null,     null,           null, 1),
  ('costura',     'Máquina de coser 2',           null,     null,           null, 2),
  ('costura',     'Máquina de coser 3',           null,     null,           null, 3),
  ('costura',     'Máquina de coser 4',           null,     null,           null, 4),
  ('costura',     'Máquina de coser 5',           null,     null,           null, 5)
) m (taller, nombre, marca, modelo, cabezas, orden)
join public.talleres t on t.nombre = m.taller
on conflict (taller_id, nombre) do nothing;

-- ----- B. Personal del taller y PIN ----------------------------------------------------
alter table public.empleados
  add column if not exists taller_id uuid references public.talleres (id) on delete set null;
create index if not exists idx_empleados_taller on public.empleados (taller_id);
comment on column public.empleados.taller_id is
  'Taller donde la persona reporta su producción diaria (aparece en la tableta de ese taller).';

-- Taller inicial según el rol del usuario vinculado (los que no tienen usuario se asignan
-- desde la pantalla Producción por persona).
update public.empleados e
   set taller_id = t.id
  from public.usuarios u
  join public.roles r on r.id = u.rol_id
  join public.talleres t on t.nombre = case r.nombre
         when 'sublimador' then 'sublimacion' when 'cortador' then 'corte'
         when 'costurera' then 'costura' when 'bordador' then 'bordado' end
 where e.usuario_id = u.id and e.taller_id is null;

-- PIN en tabla aparte, sin acceso por la API: solo lo leen las funciones de abajo.
create table if not exists public.empleado_pin (
  empleado_id uuid primary key references public.empleados (id) on delete cascade,
  pin_hash text not null,
  intentos smallint not null default 0,
  bloqueado_hasta timestamptz,
  actualizado timestamptz not null default now()
);
comment on table public.empleado_pin is
  'PIN de 4 dígitos (hash bcrypt) con el que cada persona firma su reporte en la tableta del taller. Sin acceso directo: solo por funciones.';
alter table public.empleado_pin enable row level security;
revoke all on public.empleado_pin from anon, authenticated;

-- ----- C. Modo de la tableta ----------------------------------------------------------
-- Bordado (personal joven) arranca en detallado; solo al crear la columna, para no pisar
-- lo que después cambie el administrador.
do $$
begin
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'talleres' and column_name = 'modo_reporte') then
    alter table public.talleres
      add column modo_reporte text not null default 'sencillo' check (modo_reporte in ('sencillo', 'detallado'));
    update public.talleres set modo_reporte = 'detallado' where nombre = 'bordado';
  end if;
end
$$;
comment on column public.talleres.modo_reporte is
  'Pantalla de la tableta: sencillo (solo cantidades, letra grande) o detallado (máquina, digitalizaciones y notas).';

-- ----- D. Reporte y avance parcial ----------------------------------------------------
alter table public.produccion_taller
  add column if not exists piezas_hechas integer not null default 0 check (piezas_hechas >= 0);
comment on column public.produccion_taller.piezas_hechas is
  'Piezas terminadas en este taller según los reportes diarios (suma de reporte_produccion_partidas).';

create table if not exists public.reportes_produccion (
  id uuid primary key default gen_random_uuid(),
  clave uuid not null unique,                         -- evita duplicar un reenvío
  empleado_id uuid not null references public.empleados (id) on delete restrict,
  taller_id uuid not null references public.talleres (id) on delete restrict,
  fecha date not null,                                -- día local (America/Monterrey)
  origen text not null default 'tableta' check (origen in ('tableta', 'captura')),
  registrado_por uuid references public.usuarios (id) on delete set null,
  notas text,
  created_at timestamptz not null default now()
);
create index if not exists idx_reportes_produccion_fecha on public.reportes_produccion (fecha);
create index if not exists idx_reportes_produccion_empleado on public.reportes_produccion (empleado_id, fecha);
create index if not exists idx_reportes_produccion_taller on public.reportes_produccion (taller_id);
create index if not exists idx_reportes_produccion_registrado on public.reportes_produccion (registrado_por);
comment on table public.reportes_produccion is
  'Reporte de lo trabajado por una persona en su taller (tableta del taller o captura del administrador).';

create table if not exists public.reporte_produccion_partidas (
  id uuid primary key default gen_random_uuid(),
  reporte_id uuid not null references public.reportes_produccion (id) on delete cascade,
  tipo text not null default 'piezas' check (tipo in ('piezas', 'digitalizacion')),
  produccion_taller_id uuid references public.produccion_taller (id) on delete set null,
  orden_id uuid references public.ordenes (id) on delete set null,
  maquina_id uuid references public.maquinas (id) on delete set null,
  cantidad integer not null check (cantidad between 1 and 10000),
  cliente text,                                       -- copia: el historial sobrevive a cambios de la orden
  descripcion text not null,
  created_at timestamptz not null default now(),
  check (tipo = 'digitalizacion' or produccion_taller_id is not null or orden_id is not null)
);
create index if not exists idx_rpp_reporte on public.reporte_produccion_partidas (reporte_id);
create index if not exists idx_rpp_produccion on public.reporte_produccion_partidas (produccion_taller_id);
create index if not exists idx_rpp_orden on public.reporte_produccion_partidas (orden_id);
create index if not exists idx_rpp_maquina on public.reporte_produccion_partidas (maquina_id);
comment on table public.reporte_produccion_partidas is
  'Renglones del reporte diario: piezas terminadas de un producto en el taller (con máquina) o logos digitalizados.';

-- Recalcula piezas_hechas y el estado de un paso de producción.
create or replace function private.recalcular_piezas_taller(p_pt uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pt public.produccion_taller%rowtype;
  v_suma integer;
  v_cant integer;
  v_estado text;
begin
  select * into v_pt from public.produccion_taller where id = p_pt for update;
  if not found then return; end if;

  select coalesce(sum(cantidad), 0) into v_suma
  from public.reporte_produccion_partidas where produccion_taller_id = p_pt and tipo = 'piezas';
  select d.cantidad - coalesce(d.cantidad_devuelta, 0) into v_cant
  from public.orden_detalles d where d.id = v_pt.orden_detalle_id;

  v_estado := coalesce(v_pt.estado, 'pending');
  if v_cant > 0 and v_suma >= v_cant then
    v_estado := 'completed';
  elsif v_suma > 0 and v_estado = 'pending' then
    v_estado := 'in-progress';
  elsif v_estado = 'completed' and v_suma < coalesce(v_cant, 0) and v_pt.piezas_hechas >= coalesce(v_cant, 0) then
    -- Lo habían completado los reportes y se corrigió uno: vuelve a "en proceso".
    v_estado := 'in-progress';
  end if;

  -- Marca para sql/proteger_avance_taller.sql: este cambio viene de la tableta.
  perform set_config('erp.avance_tableta', 'on', true);
  update public.produccion_taller
     set piezas_hechas = v_suma,
         estado = v_estado,
         estado_id = coalesce((select id from public.estados_produccion
                                where nombre = case v_estado when 'completed' then 'Finalizado'
                                                             when 'in-progress' then 'En proceso'
                                                             else 'Pendiente' end), estado_id),
         fecha_inicio = case when v_suma > 0 then coalesce(fecha_inicio, now()) else fecha_inicio end,
         fecha_fin = case when v_estado = 'completed' then coalesce(fecha_fin, now())
                          when v_estado <> 'completed' and coalesce(v_pt.estado, '') = 'completed' then null
                          else fecha_fin end
   where id = p_pt;
  perform set_config('erp.avance_tableta', 'off', true);
end;
$$;
revoke execute on function private.recalcular_piezas_taller(uuid) from public, anon, authenticated;

create or replace function private.trg_partida_reporte()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op in ('UPDATE', 'DELETE') and old.produccion_taller_id is not null then
    perform private.recalcular_piezas_taller(old.produccion_taller_id);
  end if;
  if tg_op in ('INSERT', 'UPDATE') and new.produccion_taller_id is not null
     and (tg_op = 'INSERT' or new.produccion_taller_id is distinct from old.produccion_taller_id
          or new.cantidad <> old.cantidad or new.tipo <> old.tipo) then
    perform private.recalcular_piezas_taller(new.produccion_taller_id);
  end if;
  return null;
end;
$$;
revoke execute on function private.trg_partida_reporte() from public, anon, authenticated;

drop trigger if exists trg_reporte_partida_piezas on public.reporte_produccion_partidas;
create trigger trg_reporte_partida_piezas
  after insert or update or delete on public.reporte_produccion_partidas
  for each row execute function private.trg_partida_reporte();

-- ----- E. Funciones -------------------------------------------------------------------

-- Taller con el que trabaja la tableta: el del rol de la cuenta; el admin primario elige.
create or replace function private.taller_tableta(p_taller text)
returns public.talleres
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_rol text := private.current_user_role();
  v_t public.talleres%rowtype;
begin
  if v_rol = 'admin_primario' then
    select * into v_t from public.talleres where nombre = p_taller;
  elsif v_rol in ('sublimador', 'cortador', 'costurera', 'bordador') then
    select * into v_t from public.talleres where id = private.mi_taller_id();
    if p_taller is not null and v_t.nombre is distinct from p_taller then
      raise exception 'Esta tableta es del taller de %', v_t.nombre using errcode = '42501';
    end if;
  else
    raise exception 'La tableta se abre con la cuenta de un taller (sublimación, corte, costura o bordado)'
      using errcode = '42501';
  end if;
  if v_t.id is null or v_t.nombre not in ('sublimacion', 'corte', 'costura', 'bordado') then
    raise exception 'Taller no válido para la tableta';
  end if;
  return v_t;
end;
$$;
revoke execute on function private.taller_tableta(text) from public, anon, authenticated;

-- Revisa el PIN. Devuelve null si es correcto o el mensaje para la pantalla.
-- No lanza error para que el contador de intentos se guarde.
create or replace function private.revisar_pin(p_empleado uuid, p_pin text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_p public.empleado_pin%rowtype;
  c_max constant integer := 5;
begin
  select * into v_p from public.empleado_pin where empleado_id = p_empleado for update;
  if not found then
    return 'Todavía no tienes PIN. Pídeselo al encargado.';
  end if;
  if v_p.bloqueado_hasta is not null and v_p.bloqueado_hasta > now() then
    return format('Demasiados intentos. Espera %s minuto(s) y vuelve a intentar.',
                  ceil(extract(epoch from (v_p.bloqueado_hasta - now())) / 60)::integer);
  end if;
  if p_pin is not null and v_p.pin_hash = extensions.crypt(p_pin, v_p.pin_hash) then
    update public.empleado_pin set intentos = 0, bloqueado_hasta = null where empleado_id = p_empleado;
    return null;
  end if;
  if v_p.intentos + 1 >= c_max then
    update public.empleado_pin set intentos = 0, bloqueado_hasta = now() + interval '5 minutes'
     where empleado_id = p_empleado;
    return 'PIN incorrecto. Por seguridad, espera 5 minutos.';
  end if;
  update public.empleado_pin set intentos = v_p.intentos + 1 where empleado_id = p_empleado;
  return format('PIN incorrecto. Te quedan %s intento(s).', c_max - v_p.intentos - 1);
end;
$$;
revoke execute on function private.revisar_pin(uuid, text) from public, anon, authenticated;

-- Trabajos de un taller que faltan por terminar (para la tableta).
create or replace function private.trabajos_tableta(p_taller uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with flujo as (select array['diseno', 'sublimacion', 'corte', 'costura', 'bordado'] as f),
  base as (
    select pt.id, pt.orden_detalle_id, pt.piezas_hechas, coalesce(pt.estado, 'pending') as estado,
           o.id as orden_id, o.folio, o.fecha_entrega,
           coalesce(nullif(btrim(c.nombre_comercial), ''), c.razon_social, 'Sin cliente') as cliente,
           coalesce(nullif(btrim(d.descripcion), ''), p.nombre, 'Producto') as producto,
           coalesce(d.tipo_prenda, p.tipo_prenda) as tipo_prenda,
           coalesce(v.talla, d.talla) as talla, coalesce(v.color, d.color) as color,
           d.cantidad - coalesce(d.cantidad_devuelta, 0) as cantidad,
           p.imagen_url, t.nombre as taller
    from public.produccion_taller pt
    join public.talleres t on t.id = pt.taller_id
    join public.orden_detalles d on d.id = pt.orden_detalle_id
    join public.ordenes o on o.id = d.orden_id
    left join public.estados_orden eo on eo.id = o.estado_id
    left join public.clientes c on c.id = o.cliente_id
    left join public.productos p on p.id = d.producto_id
    left join public.variantes_producto v on v.id = d.variante_id
    where pt.taller_id = p_taller
      and coalesce(pt.estado, 'pending') <> 'completed'
      and coalesce(eo.nombre, '') not in ('Entregada', 'Cancelada')
      and d.cantidad - coalesce(d.cantidad_devuelta, 0) > pt.piezas_hechas
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', b.id, 'orden_id', b.orden_id, 'folio', b.folio, 'cliente', b.cliente,
           'producto', b.producto, 'tipo_prenda', b.tipo_prenda, 'talla', b.talla, 'color', b.color,
           'cantidad', b.cantidad, 'hechas', b.piezas_hechas, 'estado', b.estado,
           'fecha_entrega', b.fecha_entrega, 'imagen_url', b.imagen_url,
           'aplicacion', (select string_agg(nullif(concat_ws(' ', nullif(btrim(pe.lugar_bordado), ''),
                                                             nullif(btrim(pe.notas), '')), ''), ' · ')
                          from public.personalizaciones pe where pe.orden_detalle_id = b.orden_detalle_id),
           -- Paso anterior del flujo (para saber si ya llegó el trabajo).
           'anterior', (select jsonb_build_object('taller', t2.nombre, 'estado', coalesce(p2.estado, 'pending'),
                                                  'hechas', p2.piezas_hechas)
                        from public.produccion_taller p2
                        join public.talleres t2 on t2.id = p2.taller_id
                        cross join flujo
                        where p2.orden_detalle_id = b.orden_detalle_id
                          and array_position(flujo.f, t2.nombre) < array_position(flujo.f, b.taller)
                        order by array_position(flujo.f, t2.nombre) desc
                        limit 1),
           'requiere_muestra', b.taller = 'bordado'
                               and private.requiere_muestra(b.orden_detalle_id)
                               and not exists (select 1 from public.muestras_bordado m
                                               where m.orden_detalle_id = b.orden_detalle_id
                                                 and m.estado = 'aprobada'))
         order by b.fecha_entrega nulls last, b.folio, b.producto), '[]'::jsonb)
  from base b
$$;
revoke execute on function private.trabajos_tableta(uuid) from public, anon, authenticated;

-- Lo que la persona ya reportó hoy y su total de la semana (lunes a hoy).
create or replace function private.resumen_persona(p_empleado uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'hoy', coalesce((select jsonb_agg(jsonb_build_object(
                       'cliente', x.cliente, 'descripcion', x.descripcion, 'cantidad', x.cantidad,
                       'tipo', x.tipo, 'hora', to_char(r.created_at at time zone 'America/Monterrey', 'HH24:MI'))
                       order by r.created_at, x.created_at)
                     from public.reportes_produccion r
                     join public.reporte_produccion_partidas x on x.reporte_id = r.id
                     where r.empleado_id = p_empleado and r.fecha = private.ahora_local()::date), '[]'::jsonb),
    'piezas_semana', coalesce((select sum(x.cantidad)
                               from public.reportes_produccion r
                               join public.reporte_produccion_partidas x on x.reporte_id = r.id
                               where r.empleado_id = p_empleado and x.tipo = 'piezas'
                                 and r.fecha >= date_trunc('week', private.ahora_local())::date), 0))
$$;
revoke execute on function private.resumen_persona(uuid) from public, anon, authenticated;

-- 1) Pantalla inicial de la tableta: taller, personas y máquinas.
create or replace function public.tableta_taller(p_taller text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_t public.talleres%rowtype := private.taller_tableta(p_taller);
begin
  return jsonb_build_object(
    'taller', jsonb_build_object('id', v_t.id, 'nombre', v_t.nombre, 'modo', v_t.modo_reporte),
    'hoy', private.ahora_local()::date,
    'puede_capturar', private.current_user_role() = 'admin_primario',
    'personas', coalesce((select jsonb_agg(jsonb_build_object(
                            'id', e.id, 'nombre', e.nombre, 'puesto', e.puesto,
                            'tiene_pin', exists (select 1 from public.empleado_pin p where p.empleado_id = e.id),
                            'reporto_hoy', exists (select 1 from public.reportes_produccion r
                                                   where r.empleado_id = e.id
                                                     and r.fecha = private.ahora_local()::date))
                            order by e.nombre)
                          from public.empleados e
                          where e.taller_id = v_t.id and e.activo and e.fecha_baja is null), '[]'::jsonb),
    'maquinas', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'nombre', m.nombre, 'cabezas', m.cabezas)
                            order by m.orden, m.nombre)
                          from public.maquinas m where m.taller_id = v_t.id and m.activo), '[]'::jsonb)
  );
end;
$$;

-- 2) La persona escribe su PIN: devuelve sus trabajos pendientes y lo que lleva hoy.
--    p_pin null solo lo acepta el admin primario (captura en nombre de alguien).
create or replace function public.tableta_entrar(p_taller text, p_empleado uuid, p_pin text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_t public.talleres%rowtype := private.taller_tableta(p_taller);
  v_e public.empleados%rowtype;
  v_error text;
begin
  select * into v_e from public.empleados
   where id = p_empleado and taller_id = v_t.id and activo and fecha_baja is null;
  if v_e.id is null then
    return jsonb_build_object('ok', false, 'error', 'Esta persona no está dada de alta en este taller.');
  end if;
  if not (p_pin is null and private.current_user_role() = 'admin_primario') then
    v_error := private.revisar_pin(v_e.id, p_pin);
    if v_error is not null then
      return jsonb_build_object('ok', false, 'error', v_error);
    end if;
  end if;
  return jsonb_build_object('ok', true, 'empleado', jsonb_build_object('id', v_e.id, 'nombre', v_e.nombre),
                            'trabajos', private.trabajos_tableta(v_t.id))
         || private.resumen_persona(v_e.id);
end;
$$;

-- 3) Envía el reporte. p_partidas: [{ "produccion_taller_id": uuid, "cantidad": n,
--    "maquina_id": uuid|null }] y, en modo detallado, [{ "tipo": "digitalizacion",
--    "cantidad": n, "descripcion": "Logo de ...", "cliente": "..." }].
create or replace function public.tableta_enviar_reporte(
  p_taller text, p_empleado uuid, p_pin text, p_clave uuid, p_partidas jsonb, p_notas text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_t public.talleres%rowtype := private.taller_tableta(p_taller);
  v_e public.empleados%rowtype;
  v_error text;
  v_reporte uuid;
  v_p jsonb;
  v_tipo text;
  v_cant integer;
  v_maquina uuid;
  v_info record;
  v_total integer := 0;
  v_captura boolean := p_pin is null and private.current_user_role() = 'admin_primario';
begin
  if p_clave is null then
    raise exception 'Falta la clave del reporte';
  end if;
  -- Reenvío del mismo reporte (se cortó la señal): se responde como si fuera nuevo.
  select id into v_reporte from public.reportes_produccion where clave = p_clave;
  if v_reporte is not null then
    return jsonb_build_object('ok', true, 'reporte_id', v_reporte, 'repetido', true)
           || private.resumen_persona(p_empleado);
  end if;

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
  if jsonb_typeof(p_partidas) <> 'array' or jsonb_array_length(p_partidas) = 0 then
    raise exception 'El reporte no tiene trabajos.';
  end if;
  if jsonb_array_length(p_partidas) > 100 then
    raise exception 'Demasiados renglones en un solo reporte.';
  end if;

  insert into public.reportes_produccion (clave, empleado_id, taller_id, fecha, origen, registrado_por, notas)
  values (p_clave, v_e.id, v_t.id, private.ahora_local()::date,
          case when v_captura then 'captura' else 'tableta' end,
          private.mi_usuario_id(), nullif(btrim(left(p_notas, 500)), ''))
  returning id into v_reporte;

  for v_p in select * from jsonb_array_elements(p_partidas) loop
    v_tipo := coalesce(v_p ->> 'tipo', 'piezas');
    v_cant := (v_p ->> 'cantidad')::integer;
    if v_cant is null or v_cant < 1 then
      raise exception 'Cantidad no válida.';
    end if;
    v_maquina := nullif(v_p ->> 'maquina_id', '')::uuid;
    if v_maquina is not null and not exists (select 1 from public.maquinas
                                             where id = v_maquina and taller_id = v_t.id) then
      raise exception 'La máquina no es de este taller.';
    end if;
    -- Si el taller tiene una sola máquina, se usa esa.
    if v_maquina is null then
      select (array_agg(id))[1] into v_maquina from public.maquinas
       where taller_id = v_t.id and activo having count(*) = 1;
    end if;

    if v_tipo = 'digitalizacion' then
      if v_t.nombre <> 'bordado' then
        raise exception 'Las digitalizaciones se reportan en Bordado.';
      end if;
      if coalesce(btrim(v_p ->> 'descripcion'), '') = '' then
        raise exception 'Escribe qué logo digitalizaste.';
      end if;
      insert into public.reporte_produccion_partidas (reporte_id, tipo, cantidad, cliente, descripcion)
      values (v_reporte, 'digitalizacion', v_cant, nullif(btrim(left(v_p ->> 'cliente', 200)), ''),
              btrim(left(v_p ->> 'descripcion', 300)));
      continue;
    elsif v_tipo <> 'piezas' then
      raise exception 'Tipo de renglón no válido.';
    end if;

    select pt.id, pt.piezas_hechas, coalesce(pt.estado, 'pending') as estado, o.id as orden_id, o.folio,
           d.id as detalle_id, d.cantidad - coalesce(d.cantidad_devuelta, 0) as cantidad,
           coalesce(nullif(btrim(c.nombre_comercial), ''), c.razon_social) as cliente,
           coalesce(nullif(btrim(d.descripcion), ''), p.nombre, 'Producto') as producto
      into v_info
    from public.produccion_taller pt
    join public.orden_detalles d on d.id = pt.orden_detalle_id
    join public.ordenes o on o.id = d.orden_id
    left join public.clientes c on c.id = o.cliente_id
    left join public.productos p on p.id = d.producto_id
    where pt.id = (v_p ->> 'produccion_taller_id')::uuid and pt.taller_id = v_t.id
    for update of pt;
    if not found then
      raise exception 'Uno de los trabajos ya no está en este taller. Vuelve a entrar.';
    end if;
    if v_info.estado = 'completed' or v_cant > v_info.cantidad - v_info.piezas_hechas then
      raise exception '% (%): solo faltan % pieza(s). Vuelve a entrar para ver lo actualizado.',
        v_info.cliente, v_info.producto, greatest(v_info.cantidad - v_info.piezas_hechas, 0);
    end if;
    if v_t.nombre = 'bordado' and private.requiere_muestra(v_info.detalle_id)
       and not exists (select 1 from public.muestras_bordado m
                       where m.orden_detalle_id = v_info.detalle_id and m.estado = 'aprobada') then
      raise exception '% (%): falta que el cliente apruebe la muestra de bordado.', v_info.cliente, v_info.producto;
    end if;

    insert into public.reporte_produccion_partidas
      (reporte_id, tipo, produccion_taller_id, orden_id, maquina_id, cantidad, cliente, descripcion)
    values (v_reporte, 'piezas', v_info.id, v_info.orden_id, v_maquina, v_cant, v_info.cliente,
            format('%s · %s', v_info.folio, v_info.producto));
    v_total := v_total + v_cant;
  end loop;

  return jsonb_build_object('ok', true, 'reporte_id', v_reporte, 'piezas', v_total)
         || private.resumen_persona(v_e.id);
end;
$$;

-- 4) PIN de una persona (admin primario). p_pin null lo quita.
create or replace function public.asignar_pin_empleado(p_empleado uuid, p_pin text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if private.current_user_role() is distinct from 'admin_primario' then
    raise exception 'Solo el administrador primario asigna PIN' using errcode = '42501';
  end if;
  if not exists (select 1 from public.empleados where id = p_empleado) then
    raise exception 'El empleado no existe';
  end if;
  if p_pin is null then
    delete from public.empleado_pin where empleado_id = p_empleado;
    return;
  end if;
  if p_pin !~ '^[0-9]{4}$' then
    raise exception 'El PIN debe ser de 4 números';
  end if;
  if p_pin in ('0000', '1111', '2222', '3333', '4444', '5555', '6666', '7777', '8888', '9999', '1234', '4321') then
    raise exception 'Ese PIN es muy fácil de adivinar; elige otro';
  end if;
  insert into public.empleado_pin (empleado_id, pin_hash)
  values (p_empleado, extensions.crypt(p_pin, extensions.gen_salt('bf', 8)))
  on conflict (empleado_id) do update
    set pin_hash = excluded.pin_hash, intentos = 0, bloqueado_hasta = null, actualizado = now();
end;
$$;

-- ¿Qué personas tienen PIN? (pantalla del admin; nunca devuelve el hash)
create or replace function public.empleados_con_pin()
returns table (empleado_id uuid, bloqueado boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select p.empleado_id, coalesce(p.bloqueado_hasta > now(), false)
  from public.empleado_pin p
  where private.current_user_role() in ('admin_primario', 'admin_secundario')
$$;

revoke execute on function public.tableta_taller(text) from public, anon;
revoke execute on function public.tableta_entrar(text, uuid, text) from public, anon;
revoke execute on function public.tableta_enviar_reporte(text, uuid, text, uuid, jsonb, text) from public, anon;
revoke execute on function public.asignar_pin_empleado(uuid, text) from public, anon;
revoke execute on function public.empleados_con_pin() from public, anon;
grant execute on function public.tableta_taller(text) to authenticated;
grant execute on function public.tableta_entrar(text, uuid, text) to authenticated;
grant execute on function public.tableta_enviar_reporte(text, uuid, text, uuid, jsonb, text) to authenticated;
grant execute on function public.asignar_pin_empleado(uuid, text) to authenticated;
grant execute on function public.empleados_con_pin() to authenticated;

-- ----- RLS -------------------------------------------------------------------------
alter table public.maquinas enable row level security;
alter table public.reportes_produccion enable row level security;
alter table public.reporte_produccion_partidas enable row level security;

-- Máquinas: todos los usuarios activos las consultan; el admin primario las administra.
drop policy if exists lectura on public.maquinas;
drop policy if exists admin_todo on public.maquinas;
create policy lectura on public.maquinas for select to authenticated
  using ((select private.current_user_role()) is not null);
create policy admin_todo on public.maquinas for all to authenticated
  using ((select private.current_user_role()) = 'admin_primario')
  with check ((select private.current_user_role()) = 'admin_primario');

-- Reportes: los admins los consultan; solo el primario corrige o borra. Se crean
-- únicamente con tableta_enviar_reporte.
drop policy if exists lectura_admin on public.reportes_produccion;
drop policy if exists edicion_admin on public.reportes_produccion;
drop policy if exists baja_admin on public.reportes_produccion;
create policy lectura_admin on public.reportes_produccion for select to authenticated
  using ((select private.current_user_role()) in ('admin_primario', 'admin_secundario'));
create policy edicion_admin on public.reportes_produccion for update to authenticated
  using ((select private.current_user_role()) = 'admin_primario')
  with check ((select private.current_user_role()) = 'admin_primario');
create policy baja_admin on public.reportes_produccion for delete to authenticated
  using ((select private.current_user_role()) = 'admin_primario');

drop policy if exists lectura_admin on public.reporte_produccion_partidas;
drop policy if exists edicion_admin on public.reporte_produccion_partidas;
drop policy if exists baja_admin on public.reporte_produccion_partidas;
create policy lectura_admin on public.reporte_produccion_partidas for select to authenticated
  using ((select private.current_user_role()) in ('admin_primario', 'admin_secundario'));
create policy edicion_admin on public.reporte_produccion_partidas for update to authenticated
  using ((select private.current_user_role()) = 'admin_primario')
  with check ((select private.current_user_role()) = 'admin_primario');
create policy baja_admin on public.reporte_produccion_partidas for delete to authenticated
  using ((select private.current_user_role()) = 'admin_primario');

revoke all on public.reportes_produccion, public.reporte_produccion_partidas from anon;
revoke insert on public.reportes_produccion, public.reporte_produccion_partidas from authenticated;
