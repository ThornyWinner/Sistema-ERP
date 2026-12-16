-- =============================================================================
-- horarios_por_dia.sql — Sede y hora de comida por día en los horarios.
-- =============================================================================
-- Antes, cada horario tenía una sola sede para toda la semana y no guardaba la comida.
-- Hay personal con horario mixto (p. ej. de lunes a viernes en el Taller de Costura y el
-- sábado en el Establecimiento), así que ahora cada día puede tener:
--
--   · sede_id        Sede donde trabaja ese día. Vacía = la sede del horario.
--   · comida_inicio  Hora de comida (dentro de la jornada). No se checa: es
--   · comida_fin     informativa y no cuenta como tiempo trabajado.
--
-- Se actualizan:
--   · public.mi_asistencia_hoy: el horario de hoy trae la sede del día y la comida
--     (la pantalla /checar avisa si se escaneó el QR de otra sede).
--   · public.registrar_checada_manual: la checada queda en la sede de ese día.
--
-- Y se crean los horarios de ventas (diciembre 2026):
--   · Fernanda Vanegas: L-J 8:00-17:00 y viernes 8:00-16:00 en Taller de Costura
--                       (comida 13-14) y sábado 8:00-12:00 en Establecimiento.
--   · Karla Flores:     L-V 9:00-18:30 en Establecimiento (comida 14-15).
--   · Ángel Salas:      L-V 9:00-17:00 (comida 13-14) y sábado 10:00-14:00, en Establecimiento.
--
-- Requiere sql/asistencia.sql. Se puede correr más de una vez.
-- Correr en Supabase → SQL Editor.
-- =============================================================================

-- 1. Columnas nuevas -----------------------------------------------------------
alter table public.horario_dias
  add column if not exists sede_id uuid references public.sedes (id) on delete restrict,
  add column if not exists comida_inicio time,
  add column if not exists comida_fin time;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'horario_dias_comida_chk') then
    alter table public.horario_dias add constraint horario_dias_comida_chk check (
      (comida_inicio is null) = (comida_fin is null)
      and (comida_inicio is null
           or (hora_entrada < comida_inicio and comida_inicio < comida_fin and comida_fin <= hora_salida))
    );
  end if;
end;
$$;

create index if not exists idx_horario_dias_sede on public.horario_dias (sede_id);

comment on column public.horario_dias.sede_id is
  'Sede donde se trabaja ese día; vacía = la sede del horario (horarios.sede_id).';
comment on column public.horario_dias.comida_inicio is
  'Inicio de la hora de comida (no se checa; no cuenta como tiempo trabajado).';
comment on column public.horario_dias.comida_fin is
  'Fin de la hora de comida.';

-- 2. /checar: horario de hoy con sede del día y comida ---------------------------
create or replace function public.mi_asistencia_hoy(p_token text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_e public.empleados%rowtype;
  v_sede public.sedes%rowtype;
  v_hoy date := private.ahora_local()::date;
  v_horario jsonb;
begin
  select * into v_e from public.empleados
   where usuario_id = private.mi_usuario_id() and activo and fecha_baja is null
   limit 1;
  if p_token is not null then
    select * into v_sede from public.sedes where token_qr = p_token and activo;
  end if;
  if v_e.id is not null then
    select jsonb_build_object('nombre', h.nombre, 'tolerancia_min', h.tolerancia_min,
                              'entrada', to_char(hd.hora_entrada, 'HH24:MI'),
                              'salida', to_char(hd.hora_salida, 'HH24:MI'),
                              'comida_inicio', to_char(hd.comida_inicio, 'HH24:MI'),
                              'comida_fin', to_char(hd.comida_fin, 'HH24:MI'),
                              -- Sede de hoy: la del día o, si no tiene, la del horario.
                              'sede', case when hd.horario_id is null then null else sd.nombre end)
      into v_horario
    from public.horarios h
    left join public.horario_dias hd on hd.horario_id = h.id and hd.dia_semana = extract(isodow from v_hoy)
    left join public.sedes sd on sd.id = coalesce(hd.sede_id, h.sede_id)
    where h.id = v_e.horario_id;
  end if;
  return jsonb_build_object(
    'empleado', case when v_e.id is null then null
                     else jsonb_build_object('id', v_e.id, 'nombre', v_e.nombre, 'puesto', v_e.puesto) end,
    'sede', case when v_sede.id is null then null
                 else jsonb_build_object('nombre', v_sede.nombre,
                                         'configurada', v_sede.latitud is not null and v_sede.longitud is not null,
                                         'radio_m', v_sede.radio_m) end,
    'hoy', v_hoy,
    'inhabil', (select descripcion from public.dias_inhabiles where fecha = v_hoy),
    'horario', v_horario,
    'checadas', coalesce((select jsonb_agg(jsonb_build_object(
                            'tipo', c.tipo,
                            'hora', to_char(c.fecha_hora at time zone 'America/Monterrey', 'HH24:MI'),
                            'sede', s.nombre) order by c.fecha_hora)
                          from public.checadas c left join public.sedes s on s.id = c.sede_id
                          where c.empleado_id = v_e.id and c.fecha = v_hoy), '[]'::jsonb)
  );
end;
$$;

-- 3. Checada manual: en la sede que le toca ese día ------------------------------
create or replace function public.registrar_checada_manual(
  p_empleado uuid, p_fecha_hora timestamptz, p_tipo text, p_notas text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_e public.empleados%rowtype;
  v_sede uuid;
begin
  if private.current_user_role() is distinct from 'admin_primario' then
    raise exception 'Solo el administrador primario puede capturar checadas manuales' using errcode = '42501';
  end if;
  if p_tipo not in ('entrada', 'salida') then
    raise exception 'Tipo de checada no válido';
  end if;
  if p_fecha_hora > now() + interval '5 minutes' then
    raise exception 'No se pueden registrar checadas en el futuro';
  end if;
  if coalesce(trim(p_notas), '') = '' then
    raise exception 'Escribe el motivo de la checada manual';
  end if;
  select * into v_e from public.empleados where id = p_empleado;
  if v_e.id is null then
    raise exception 'El empleado no existe';
  end if;
  select coalesce(hd.sede_id, h.sede_id) into v_sede
    from public.horarios h
    left join public.horario_dias hd
      on hd.horario_id = h.id
     and hd.dia_semana = extract(isodow from (p_fecha_hora at time zone 'America/Monterrey'))
   where h.id = v_e.horario_id;
  return private.insertar_checada(v_e.id, v_sede, p_fecha_hora, p_tipo, null, null, null, null,
                                  null, 'manual', p_notas);
end;
$$;

-- 4. Horarios del personal de ventas ---------------------------------------------
-- Se crean (o se corrigen si ya existen) y se asignan. No cambia la fecha desde la que
-- cada quien tiene control de asistencia.
do $$
declare
  v_est uuid;
  v_cos uuid;
  v_h uuid;
  r record;
begin
  select id into v_est from public.sedes where nombre = 'Establecimiento';
  select id into v_cos from public.sedes where nombre = 'Taller de Costura';
  if v_est is null or v_cos is null then
    raise notice 'Faltan las sedes Establecimiento / Taller de Costura: no se crearon los horarios de ventas.';
    return;
  end if;

  for r in
    select * from (values
      -- horario, sede principal, empleado (inicio del nombre)
      ('Ventas – Fernanda Vanegas', v_cos, 'Fernanda Yosselin Vanegas'),
      ('Ventas – Karla Flores', v_est, 'Karla Guadalupe Flores'),
      ('Ventas – Ángel Salas', v_est, 'Miguel Ángel Salas Torres')
    ) x (nombre, sede, empleado)
  loop
    insert into public.horarios (nombre, sede_id, tolerancia_min)
    select r.nombre, r.sede, 15
     where not exists (select 1 from public.horarios where nombre = r.nombre);
    select id into v_h from public.horarios where nombre = r.nombre;
    update public.horarios set sede_id = r.sede, activo = true where id = v_h;

    -- Días: se reemplazan completos para que el horario quede exactamente así.
    delete from public.horario_dias where horario_id = v_h;
    if r.nombre = 'Ventas – Fernanda Vanegas' then
      insert into public.horario_dias (horario_id, dia_semana, hora_entrada, hora_salida, sede_id, comida_inicio, comida_fin)
      select v_h, d, '08:00'::time, '17:00'::time, null::uuid, '13:00'::time, '14:00'::time from generate_series(1, 4) d
      union all
      select v_h, 5, '08:00'::time, '16:00'::time, null::uuid, '13:00'::time, '14:00'::time
      union all
      select v_h, 6, '08:00'::time, '12:00'::time, v_est, null, null;
    elsif r.nombre = 'Ventas – Karla Flores' then
      insert into public.horario_dias (horario_id, dia_semana, hora_entrada, hora_salida, sede_id, comida_inicio, comida_fin)
      select v_h, d, '09:00'::time, '18:30'::time, null::uuid, '14:00'::time, '15:00'::time from generate_series(1, 5) d;
    else
      insert into public.horario_dias (horario_id, dia_semana, hora_entrada, hora_salida, sede_id, comida_inicio, comida_fin)
      select v_h, d, '09:00'::time, '17:00'::time, null::uuid, '13:00'::time, '14:00'::time from generate_series(1, 5) d
      union all
      select v_h, 6, '10:00'::time, '14:00'::time, null::uuid, null, null;
    end if;

    update public.empleados set horario_id = v_h
     where nombre ilike r.empleado || '%' and activo and fecha_baja is null;
    if not found then
      raise notice 'No se encontró al empleado "%": el horario "%" quedó sin asignar.', r.empleado, r.nombre;
    end if;
  end loop;
end;
$$;
