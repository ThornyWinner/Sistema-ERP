-- =============================================================================
-- pruebas_horarios_por_dia.sql — Pruebas de sql/horarios_por_dia.sql (commit 2e0b639)
-- =============================================================================
-- Revisa: columnas nuevas de horario_dias, la regla de la hora de comida, los horarios
-- de ventas (Fernanda, Karla, Ángel), la sede de cada día en las checadas manuales y
-- en /checar (mi_asistencia_hoy).
--
-- NO deja cambios: cada escenario corre dentro de un bloque que se deshace al final.
-- Correr en Supabase → SQL Editor. El resultado es la tabla final (✅ / ❌).
-- =============================================================================

create temp table if not exists resultado_pruebas (
  n serial, prueba text, resultado text, detalle text);
truncate resultado_pruebas restart identity;

create or replace function pg_temp.registrar(p_prueba text, p_ok boolean, p_detalle text default null)
returns void language sql as $$
  insert into resultado_pruebas (prueba, resultado, detalle)
  values (p_prueba, case when p_ok then '✅ OK' else '❌ FALLA' end, p_detalle);
$$;

-- Actúa como un usuario (por rol, o uno en particular): auth.uid() lo devuelve.
create or replace function pg_temp.como(p_rol text, p_usuario uuid default null)
returns uuid language plpgsql as $$
declare v_id uuid; v_auth uuid;
begin
  select u.id, u.auth_user_id into v_id, v_auth
    from public.usuarios u join public.roles r on r.id = u.rol_id
   where u.estado = 'activo' and u.auth_user_id is not null
     and (u.id = p_usuario or (p_usuario is null and r.nombre = p_rol))
   order by u.created_at limit 1;
  perform set_config('request.jwt.claims',
                     coalesce(json_build_object('sub', v_auth, 'role', 'authenticated')::text, ''), false);
  return v_id;
end;
$$;

create or replace function pg_temp.como_nadie()
returns void language sql as $$ select set_config('request.jwt.claims', '', false); $$;

do $$
declare
  v_est uuid := (select id from public.sedes where nombre = 'Establecimiento');
  v_cos uuid := (select id from public.sedes where nombre = 'Taller de Costura');
  v_h uuid;
  v_emp uuid;
  v_usr uuid;
  v_res jsonb;
  v_sede text;
  v_ok boolean;
  v_det text;
  v_n integer;
  v_fecha date;
  v_hoy date := private.ahora_local()::date;
  v_esperada text;
  r record;
begin
  -- H1. Columnas nuevas -----------------------------------------------------------
  select count(*) into v_n from information_schema.columns
   where table_schema = 'public' and table_name = 'horario_dias'
     and column_name in ('sede_id', 'comida_inicio', 'comida_fin');
  perform pg_temp.registrar('H1. horario_dias tiene sede_id, comida_inicio y comida_fin', v_n = 3,
                            format('%s de 3 columnas', v_n));

  -- H2. Regla de la comida (se deshace) -------------------------------------------
  for r in select * from (values
      ('H2a. Rechaza comida con inicio pero sin fin', '13:00'::time, null::time, false),
      ('H2b. Rechaza comida fuera del horario (07:00–08:00 con entrada 09:00)', '07:00', '08:00', false),
      ('H2c. Rechaza comida que termina antes de empezar (14:00–13:00)', '14:00', '13:00', false),
      ('H2d. Acepta comida dentro del horario (13:00–14:00)', '13:00', '14:00', true),
      ('H2e. Acepta día sin comida', null, null, true)
    ) x (prueba, ini, fin, debe_pasar)
  loop
    v_det := null;
    begin
      insert into public.horarios (nombre, sede_id) values ('PRUEBA horario temporal', v_est) returning id into v_h;
      insert into public.horario_dias (horario_id, dia_semana, hora_entrada, hora_salida, comida_inicio, comida_fin)
      values (v_h, 1, '09:00', '18:00', r.ini, r.fin);
      v_ok := r.debe_pasar;
      v_det := 'se guardó';
      raise exception using errcode = 'P0099';
    exception
      when sqlstate 'P0099' then null;
      when check_violation then
        v_ok := not r.debe_pasar;
        v_det := 'la BD lo rechazó (' || sqlerrm || ')';
    end;
    perform pg_temp.registrar(r.prueba, v_ok, v_det);
  end loop;

  -- H3–H5. Horarios de ventas: días, horas, comida y sede efectiva de cada día -----
  for r in select * from (values
      ('H3. Fernanda: L–V 08–17 en Costura (comida 13–14), sábado 10–14 en Establecimiento',
       'Fernanda Yosselin Vanegas',
       '1 08:00-17:00 comida 13:00-14:00 Taller de Costura|2 08:00-17:00 comida 13:00-14:00 Taller de Costura|3 08:00-17:00 comida 13:00-14:00 Taller de Costura|4 08:00-17:00 comida 13:00-14:00 Taller de Costura|5 08:00-17:00 comida 13:00-14:00 Taller de Costura|6 10:00-14:00 sin comida Establecimiento'),
      ('H4. Karla: L–V 09:00–18:30 en Establecimiento (comida 14–15), sin sábado',
       'Karla Guadalupe Flores',
       '1 09:00-18:30 comida 14:00-15:00 Establecimiento|2 09:00-18:30 comida 14:00-15:00 Establecimiento|3 09:00-18:30 comida 14:00-15:00 Establecimiento|4 09:00-18:30 comida 14:00-15:00 Establecimiento|5 09:00-18:30 comida 14:00-15:00 Establecimiento'),
      ('H5. Ángel: L–V 09–17 (comida 13–14) y sábado 10–14, todo en Establecimiento',
       'Miguel Ángel Salas Torres',
       '1 09:00-17:00 comida 13:00-14:00 Establecimiento|2 09:00-17:00 comida 13:00-14:00 Establecimiento|3 09:00-17:00 comida 13:00-14:00 Establecimiento|4 09:00-17:00 comida 13:00-14:00 Establecimiento|5 09:00-17:00 comida 13:00-14:00 Establecimiento|6 10:00-14:00 sin comida Establecimiento')
    ) x (prueba, prefijo, esperado)
  loop
    select string_agg(format('%s %s-%s %s %s', hd.dia_semana,
                             to_char(hd.hora_entrada, 'HH24:MI'), to_char(hd.hora_salida, 'HH24:MI'),
                             case when hd.comida_inicio is null then 'sin comida'
                                  else 'comida ' || to_char(hd.comida_inicio, 'HH24:MI') || '-' || to_char(hd.comida_fin, 'HH24:MI') end,
                             s.nombre), '|' order by hd.dia_semana)
      into v_det
      from public.empleados e
      join public.horarios h on h.id = e.horario_id
      join public.horario_dias hd on hd.horario_id = h.id
      join public.sedes s on s.id = coalesce(hd.sede_id, h.sede_id)
     where e.nombre like r.prefijo || '%' and e.activo;
    perform pg_temp.registrar(r.prueba, v_det is not distinct from r.esperado,
                              coalesce(v_det, 'sin horario asignado'));
  end loop;

  -- H6. Horas efectivas por semana (sin la comida) -------------------------------
  for r in select * from (values
      ('Fernanda Yosselin Vanegas', 44.0), ('Karla Guadalupe Flores', 42.5), ('Miguel Ángel Salas Torres', 39.0)
    ) x (prefijo, horas)
  loop
    select round(sum(extract(epoch from (hd.hora_salida - hd.hora_entrada)
                       - coalesce(hd.comida_fin - hd.comida_inicio, interval '0'))) / 3600, 1)
      into v_det
      from public.empleados e join public.horario_dias hd on hd.horario_id = e.horario_id
     where e.nombre like r.prefijo || '%' and e.activo;
    perform pg_temp.registrar(format('H6. %s: %s h efectivas a la semana', r.prefijo, r.horas),
                              v_det::numeric = r.horas, v_det || ' h');
  end loop;

  -- H7. Checada manual: queda en la sede que le toca ese día (se deshace) --------
  select id, usuario_id into v_emp, v_usr from public.empleados
   where nombre like 'Fernanda Yosselin Vanegas%' and activo limit 1;
  for r in select * from (values
      ('H7a. Checada manual de Fernanda en sábado → Establecimiento', 6, '10:05'::time, 'Establecimiento'),
      ('H7b. Checada manual de Fernanda en lunes → Taller de Costura', 1, '08:05'::time, 'Taller de Costura')
    ) x (prueba, isodow, hora, esperada)
  loop
    -- El último día de ese tipo antes de hoy.
    v_fecha := v_hoy - (((extract(isodow from v_hoy)::int - r.isodow + 7 - 1) % 7) + 1);
    v_sede := null;
    begin
      perform pg_temp.como('admin_primario');
      v_res := public.registrar_checada_manual(
        v_emp, (v_fecha + r.hora) at time zone 'America/Monterrey', 'entrada', 'Prueba automatizada');
      select s.nombre into v_sede from public.checadas c join public.sedes s on s.id = c.sede_id
       where c.id = (v_res ->> 'id')::uuid;
      raise exception using errcode = 'P0099';
    exception
      when sqlstate 'P0099' then null;
      when others then v_sede := 'ERROR: ' || sqlerrm;
    end;
    perform pg_temp.registrar(r.prueba, v_sede is not distinct from r.esperada,
                              format('%s → %s', to_char(v_fecha, 'DD/MM/YYYY'), coalesce(v_sede, 'sin sede')));
  end loop;

  -- H8. Un vendedor no puede capturar checadas manuales --------------------------
  v_det := null;
  begin
    perform pg_temp.como('vendedor');
    perform public.registrar_checada_manual(v_emp, now() - interval '1 hour', 'entrada', 'Prueba');
    v_ok := false;
    v_det := 'se guardó (no debía)';
    raise exception using errcode = 'P0099';
  exception
    when sqlstate 'P0099' then null;
    when insufficient_privilege then v_ok := true; v_det := sqlerrm;
    when others then v_ok := false; v_det := 'otro error: ' || sqlerrm;
  end;
  perform pg_temp.registrar('H8. Vendedor no captura checadas manuales', v_ok, v_det);

  -- H9. /checar de hoy: horario con sede del día y comida ------------------------
  perform pg_temp.como(null, v_usr);
  v_res := public.mi_asistencia_hoy(null);
  v_esperada := case when extract(isodow from v_hoy) = 6 then 'Establecimiento'
                     when extract(isodow from v_hoy) = 7 then null
                     else 'Taller de Costura' end;
  if v_esperada is null then
    perform pg_temp.registrar('H9. /checar de Fernanda hoy (domingo: sin horario)',
                              v_res -> 'horario' ->> 'entrada' is null, coalesce((v_res -> 'horario')::text, 'null'));
  else
    perform pg_temp.registrar(format('H9. /checar de Fernanda hoy: sede %s y datos de comida', v_esperada),
                              v_res -> 'horario' ->> 'sede' = v_esperada
                              and (v_res -> 'horario') ? 'comida_inicio' and (v_res -> 'horario') ? 'comida_fin',
                              (v_res -> 'horario')::text);
  end if;
  perform pg_temp.como_nadie();
end;
$$;

select pg_temp.como_nadie();
select prueba, resultado, detalle from resultado_pruebas order by n;
