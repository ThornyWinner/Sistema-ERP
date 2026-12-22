-- =====================================================================
-- bitacora_auditoria.sql — Bitácora de auditoría inalterable, registro de sesiones y
-- avisos de seguridad. Idempotente: se puede ejecutar más de una vez.
-- =====================================================================
--  1. private.bitacora: un renglón por cada alta, cambio o baja en las tablas del
--     negocio (ventas, dinero, inventario, producción y personal), con quién, cuándo,
--     desde qué equipo e IP, por qué vía (app, base directa, sistema) y el valor de antes
--     y el de después. Vive en el esquema private: la app no la lee ni la escribe directo.
--     Nadie la modifica ni la borra (ni el administrador primario): un trigger lo rechaza.
--  2. Sesiones (auth.sessions): cada inicio de sesión, verificación en dos pasos y cierre
--     queda en la bitácora; lo registra el servidor, no la app, así que no se puede saltar.
--  3. Avisos a los administradores primarios:
--       - un administrador entra desde un equipo que no había usado;
--       - a un usuario le cambian el rol o lo activan/desactivan;
--       - alguien activa o quita su verificación en dos pasos.
--  4. RPC para la pantalla /bitacora (solo admin primario): consultar_bitacora y
--     estado_seguridad_usuarios. Para la verificación en dos pasos: requiere_mfa (la usa
--     el login) y restablecer_mfa (un primario quita la verificación de otro usuario que
--     perdió su teléfono).
--
-- La verificación en dos pasos OBLIGATORIA del primario va aparte, en
-- sql/mfa_obligatorio_primario.sql: se aplica cuando los dos primarios ya la activaron.
--
-- Límite: quien tenga acceso al panel de Supabase (SQL Editor) como dueño de la base
-- puede quitar los triggers. Por eso esas vías quedan marcadas como "base_directa" y el
-- acceso al panel de Supabase debe tenerlo solo el dueño del proyecto, con su propia
-- verificación en dos pasos.
-- Prueba: sql/probar_bitacora_auditoria.sql
-- =====================================================================

-- ================================================================== 1. TABLA
create table if not exists private.bitacora (
  id bigint generated always as identity primary key,
  ocurrido_at timestamptz not null default now(),
  -- Quién (copia del nombre y rol de ese momento: el renglón sobrevive a cambios o bajas
  -- del usuario; por eso no hay llave foránea).
  usuario_id uuid,
  usuario_nombre text,
  rol text,
  auth_user_id uuid,
  -- Desde dónde.
  sesion_id uuid,
  aal text,                       -- aal1 = solo contraseña; aal2 = con verificación en dos pasos
  origen text not null,           -- app | publico | servicio | auth | cron | base_directa
  db_usuario text not null,       -- usuario de Postgres (authenticator, postgres, …)
  ip text,
  equipo text,                    -- navegador / sistema (user-agent)
  -- Qué.
  accion text not null,           -- insert | update | delete | inicio_sesion | …
  tabla text not null,
  registro_id text,
  datos jsonb                     -- insert: fila nueva; delete: fila borrada;
                                  -- update: {"campo": {"antes": …, "despues": …}}
);
comment on table private.bitacora is
  'Bitácora de auditoría inalterable: altas, cambios, bajas y sesiones. Ver sql/bitacora_auditoria.sql.';

create index if not exists bitacora_fecha_idx on private.bitacora (ocurrido_at desc);
create index if not exists bitacora_usuario_idx on private.bitacora (usuario_id, id desc);
create index if not exists bitacora_registro_idx on private.bitacora (tabla, registro_id);
create index if not exists bitacora_sesiones_idx on private.bitacora (auth_user_id, equipo)
  where accion = 'inicio_sesion';

-- Nadie la toca desde la API.
revoke all on private.bitacora from public, anon, authenticated, service_role;

-- Inalterable: ni UPDATE, ni DELETE, ni TRUNCATE (aplica también al dueño de la tabla).
create or replace function private.bitacora_inmutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'La bitácora no se puede modificar ni borrar' using errcode = '42501';
end;
$$;
revoke execute on function private.bitacora_inmutable() from public, anon, authenticated;

drop trigger if exists trg_bitacora_inmutable on private.bitacora;
create trigger trg_bitacora_inmutable before update or delete on private.bitacora
  for each row execute function private.bitacora_inmutable();
drop trigger if exists trg_bitacora_sin_vaciar on private.bitacora;
create trigger trg_bitacora_sin_vaciar before truncate on private.bitacora
  for each statement execute function private.bitacora_inmutable();

-- ================================================================== 2. REGISTRO
-- Oculta lo sensible (PIN, tokens) y recorta textos largos. Lo oculto queda como una
-- huella corta: se ve QUE cambió sin revelar el valor.
create or replace function private.bitacora_limpiar(p jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(e.key,
    case
      when e.value = 'null'::jsonb then e.value
      when e.key ~* '(token|secret|password|contrasena|pin_hash|_hash$)'
        then to_jsonb('[oculto ' || left(md5(e.value::text), 8) || ']')
      when length(e.value::text) > 2000
        then to_jsonb('[dato de ' || length(e.value::text) || ' caracteres, ' || left(md5(e.value::text), 8) || ']')
      else e.value
    end), '{}'::jsonb)
  from jsonb_each(p) e
$$;
revoke execute on function private.bitacora_limpiar(jsonb) from public, anon, authenticated;

-- Escribe un renglón con el contexto de la petición (sesión, IP, equipo, vía).
-- Los parámetros p_* opcionales los usan los triggers de auth (sin petición de la app).
create or replace function private.bitacora_insertar(
  p_accion text,
  p_tabla text,
  p_registro text,
  p_datos jsonb,
  p_auth uuid default null,
  p_ip text default null,
  p_equipo text default null,
  p_sesion uuid default null,
  p_aal text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_claims jsonb;
  v_headers jsonb;
  v_auth uuid;
  v_origen text;
  v_usuario uuid;
  v_nombre text;
  v_rol text;
begin
  begin
    v_claims := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
  exception when others then v_claims := null;
  end;
  begin
    v_headers := nullif(current_setting('request.headers', true), '')::jsonb;
  exception when others then v_headers := null;
  end;

  v_auth := coalesce(p_auth, case when coalesce(v_claims->>'sub', '') ~* '^[0-9a-f-]{36}$'
                                  then (v_claims->>'sub')::uuid end);
  v_origen := case
    when session_user = 'supabase_auth_admin' then 'auth'
    when v_claims->>'role' = 'authenticated' then 'app'
    when v_claims->>'role' = 'anon' then 'publico'
    when v_claims->>'role' = 'service_role' then 'servicio'
    when current_setting('application_name', true) = 'pg_cron' then 'cron'
    else 'base_directa'
  end;

  if v_auth is not null then
    select u.id, u.nombre, r.nombre into v_usuario, v_nombre, v_rol
    from public.usuarios u
    left join public.roles r on r.id = u.rol_id
    where u.auth_user_id = v_auth;
  end if;

  insert into private.bitacora
    (usuario_id, usuario_nombre, rol, auth_user_id, sesion_id, aal, origen, db_usuario,
     ip, equipo, accion, tabla, registro_id, datos)
  values
    (v_usuario, v_nombre, v_rol, v_auth,
     coalesce(p_sesion, case when coalesce(v_claims->>'session_id', '') ~* '^[0-9a-f-]{36}$'
                             then (v_claims->>'session_id')::uuid end),
     coalesce(p_aal, v_claims->>'aal'),
     v_origen, session_user,
     left(coalesce(p_ip, nullif(btrim(split_part(v_headers->>'x-forwarded-for', ',', 1)), '')), 64),
     left(coalesce(p_equipo, v_headers->>'user-agent'), 300),
     p_accion, p_tabla, p_registro, p_datos);
end;
$$;
revoke execute on function private.bitacora_insertar(text, text, text, jsonb, uuid, text, text, uuid, text)
  from public, anon, authenticated;

-- Trigger genérico de las tablas del negocio.
create or replace function private.bitacora_registrar()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_antes jsonb;
  v_despues jsonb;
  v_datos jsonb;
  v_fila jsonb;
begin
  if tg_op in ('UPDATE', 'DELETE') then v_antes := private.bitacora_limpiar(to_jsonb(old)); end if;
  if tg_op in ('INSERT', 'UPDATE') then v_despues := private.bitacora_limpiar(to_jsonb(new)); end if;

  if tg_op = 'UPDATE' then
    -- Solo los campos que cambiaron; se ignoran las marcas de tiempo automáticas.
    select jsonb_object_agg(k.key, jsonb_build_object('antes', v_antes -> k.key, 'despues', v_despues -> k.key))
      into v_datos
    from jsonb_object_keys(v_despues) as k(key)
    where k.key not in ('updated_at', 'ultimo_acceso')
      and (v_antes -> k.key) is distinct from (v_despues -> k.key);
    if v_datos is null then
      return null;   -- nada relevante cambió
    end if;
  else
    v_datos := coalesce(v_despues, v_antes);
  end if;

  v_fila := coalesce(v_despues, v_antes);
  perform private.bitacora_insertar(lower(tg_op), tg_table_name,
    coalesce(v_fila ->> 'id', v_fila ->> 'uso', v_fila ->> 'empleado_id', v_fila ->> 'clave'), v_datos);
  return null;
end;
$$;
revoke execute on function private.bitacora_registrar() from public, anon, authenticated;

-- Tablas auditadas (las que no existan se saltan).
do $$
declare
  t text;
begin
  foreach t in array array[
    -- Ventas y dinero
    'ordenes', 'orden_detalles', 'personalizaciones', 'personalizacion_hilos',
    'pagos', 'comprobantes_pago', 'cotizaciones', 'cotizacion_partidas',
    'devoluciones', 'devolucion_partidas', 'autorizaciones_venta',
    'clientes', 'contactos_cliente', 'prospectos', 'precios_cliente', 'escalas_mayoreo',
    'politicas_venta', 'metas_vendedor', 'cuentas_deposito', 'empresa_fiscal',
    'cfdis', 'solicitudes_factura',
    -- Inventario y compras
    'materiales', 'movimientos_material', 'productos', 'variantes_producto',
    'movimientos_producto', 'proveedores', 'proveedores_cuentas', 'costos_compra',
    'costos_partida', 'activos',
    -- Producción
    'produccion_taller', 'reportes_produccion', 'reporte_produccion_partidas',
    'mermas_produccion', 'maquinas', 'servicios_maquina', 'consumos_bordado',
    'recepciones_prendas',
    -- Personal y accesos
    'usuarios', 'roles', 'empleados', 'empleado_pin', 'checadas', 'incidencias',
    'vacaciones', 'prenominas', 'horarios', 'horario_dias'
  ] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists trg_bitacora on public.%I', t);
      execute format(
        'create trigger trg_bitacora after insert or update or delete on public.%I '
        'for each row execute function private.bitacora_registrar()', t);
    else
      raise notice 'bitácora: la tabla public.% no existe, se omite', t;
    end if;
  end loop;
end
$$;

-- ================================================================== 3. AVISOS
-- Notificación del sistema a todos los administradores primarios activos.
create or replace function private.avisar_primarios(p_titulo text, p_mensaje text, p_enlace text)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.notificaciones
    (envio_id, destinatario_id, destinatario_nombre, remitente_id, remitente_nombre, titulo, mensaje, enlace)
  select e.envio, u.id, u.nombre, null, 'Seguridad del sistema', left(p_titulo, 200), left(p_mensaje, 2000), p_enlace
  from (select gen_random_uuid() as envio) e
  cross join public.usuarios u
  join public.roles r on r.id = u.rol_id
  where r.nombre = 'admin_primario' and u.estado = 'activo';
$$;
revoke execute on function private.avisar_primarios(text, text, text) from public, anon, authenticated;

-- Sesiones: inicio, verificación en dos pasos y cierre. Nunca impide iniciar sesión:
-- si algo falla, solo deja una advertencia en el log de Postgres.
create or replace function private.bitacora_sesion()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_accion text;
  v_id uuid;
  v_user uuid;
  v_ip text;
  v_equipo text;
  v_aal text;
  v_nombre text;
  v_rol text;
  v_usados int;
begin
  begin
    if tg_op = 'INSERT' then
      v_accion := 'inicio_sesion';
      v_id := new.id; v_user := new.user_id; v_ip := host(new.ip); v_equipo := new.user_agent; v_aal := new.aal::text;
    elsif tg_op = 'UPDATE' then
      if new.aal is not distinct from old.aal then
        return null;
      end if;
      v_accion := 'verificacion_2_pasos';
      v_id := new.id; v_user := new.user_id; v_ip := host(new.ip); v_equipo := new.user_agent; v_aal := new.aal::text;
    else
      v_accion := 'cierre_sesion';
      v_id := old.id; v_user := old.user_id; v_ip := host(old.ip); v_equipo := old.user_agent; v_aal := old.aal::text;
    end if;

    perform private.bitacora_insertar(v_accion, 'sesiones', v_id::text,
      jsonb_build_object('nivel', v_aal), v_user, v_ip, v_equipo, v_id, v_aal);

    -- Equipo nuevo de un administrador: avisar a los primarios.
    if tg_op = 'INSERT' then
      select u.nombre, r.nombre into v_nombre, v_rol
      from public.usuarios u join public.roles r on r.id = u.rol_id
      where u.auth_user_id = v_user;

      if v_rol in ('admin_primario', 'admin_secundario') then
        select count(*) into v_usados
        from private.bitacora b
        where b.accion = 'inicio_sesion' and b.auth_user_id = v_user
          and b.equipo is not distinct from left(v_equipo, 300);
        if v_usados <= 1 then
          perform private.avisar_primarios(
            format('%s entró desde un equipo nuevo', v_nombre),
            format(E'La cuenta de %s (%s) inició sesión desde un equipo o navegador que no había usado.\nIP: %s\nEquipo: %s\nSi no lo reconoces, revisa la bitácora.',
                   v_nombre, replace(v_rol, '_', ' '), coalesce(v_ip, 'desconocida'), coalesce(left(v_equipo, 200), 'desconocido')),
            '/bitacora?accion=inicio_sesion');
        end if;
      end if;
    end if;
  exception when others then
    raise warning 'bitacora_sesion: %', sqlerrm;
  end;
  return null;
end;
$$;
revoke execute on function private.bitacora_sesion() from public, anon, authenticated;

drop trigger if exists trg_bitacora_sesion on auth.sessions;
create trigger trg_bitacora_sesion after insert or delete or update of aal on auth.sessions
  for each row execute function private.bitacora_sesion();

-- Verificación en dos pasos: activada o quitada.
create or replace function private.bitacora_mfa()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := coalesce(new.user_id, old.user_id);
  v_nombre text;
  v_accion text;
begin
  begin
    if tg_op = 'UPDATE' and new.status::text = 'verified' and old.status::text <> 'verified' then
      v_accion := 'activo_2_pasos';
    elsif tg_op = 'DELETE' and old.status::text = 'verified' then
      v_accion := 'quito_2_pasos';
    else
      return null;   -- inscripciones a medias: no se registran
    end if;

    perform private.bitacora_insertar(v_accion, 'verificacion_2_pasos', coalesce(new.id, old.id)::text,
      jsonb_build_object('tipo', coalesce(new.factor_type, old.factor_type)::text,
                         'nombre', coalesce(new.friendly_name, old.friendly_name)),
      v_user);

    select u.nombre into v_nombre from public.usuarios u where u.auth_user_id = v_user;
    perform private.avisar_primarios(
      case v_accion when 'activo_2_pasos' then format('%s activó la verificación en dos pasos', coalesce(v_nombre, 'Un usuario'))
                    else format('Se quitó la verificación en dos pasos de %s', coalesce(v_nombre, 'un usuario')) end,
      case v_accion when 'activo_2_pasos' then 'Desde ahora su cuenta pide el código de la app de autenticación al entrar.'
                    else 'Su cuenta vuelve a entrar solo con contraseña hasta que la active de nuevo. Si no lo pediste, revisa la bitácora.' end,
      '/bitacora');
  exception when others then
    raise warning 'bitacora_mfa: %', sqlerrm;
  end;
  return null;
end;
$$;
revoke execute on function private.bitacora_mfa() from public, anon, authenticated;

drop trigger if exists trg_bitacora_mfa on auth.mfa_factors;
create trigger trg_bitacora_mfa after update of status or delete on auth.mfa_factors
  for each row execute function private.bitacora_mfa();

-- Cambio de rol o de estado de un usuario (p. ej. alguien pasa a administrador primario).
create or replace function private.avisar_cambio_rol()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_antes text;
  v_despues text;
  v_quien text;
begin
  select r.nombre into v_antes from public.roles r where r.id = old.rol_id;
  select r.nombre into v_despues from public.roles r where r.id = new.rol_id;
  select u.nombre into v_quien from public.usuarios u where u.auth_user_id = (select auth.uid());

  if new.rol_id is distinct from old.rol_id then
    perform private.avisar_primarios(
      format('Cambió el rol de %s', new.nombre),
      format('%s pasó de %s a %s. Lo cambió: %s.', new.nombre,
             coalesce(replace(v_antes, '_', ' '), 'sin rol'), coalesce(replace(v_despues, '_', ' '), 'sin rol'),
             coalesce(v_quien, 'la base de datos directamente')),
      '/bitacora?tabla=usuarios');
  elsif new.estado is distinct from old.estado and v_despues in ('admin_primario', 'admin_secundario') then
    perform private.avisar_primarios(
      format('%s quedó %s', new.nombre, new.estado),
      format('La cuenta de administrador de %s cambió de %s a %s. Lo cambió: %s.', new.nombre, old.estado, new.estado,
             coalesce(v_quien, 'la base de datos directamente')),
      '/bitacora?tabla=usuarios');
  end if;
  return null;
end;
$$;
revoke execute on function private.avisar_cambio_rol() from public, anon, authenticated;

drop trigger if exists trg_avisar_cambio_rol on public.usuarios;
create trigger trg_avisar_cambio_rol after update of rol_id, estado on public.usuarios
  for each row execute function private.avisar_cambio_rol();

-- ================================================================== 4. RPC
-- Consulta para la pantalla /bitacora (más recientes primero; paginación con p_antes_de).
create or replace function public.consultar_bitacora(
  p_desde timestamptz default now() - interval '7 days',
  p_hasta timestamptz default now() + interval '1 minute',
  p_usuario uuid default null,
  p_tabla text default null,
  p_accion text default null,
  p_registro text default null,
  p_origen text default null,
  p_limite int default 200,
  p_antes_de bigint default null
)
returns table (
  id bigint, ocurrido_at timestamptz, usuario_id uuid, usuario_nombre text, rol text,
  origen text, db_usuario text, accion text, tabla text, registro_id text, datos jsonb,
  ip text, equipo text, sesion_id uuid, aal text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if private.current_user_role() is distinct from 'admin_primario' then
    raise exception 'Solo el administrador primario consulta la bitácora' using errcode = '42501';
  end if;

  return query
  select b.id, b.ocurrido_at, b.usuario_id, b.usuario_nombre, b.rol, b.origen, b.db_usuario,
         b.accion, b.tabla, b.registro_id, b.datos, b.ip, b.equipo, b.sesion_id, b.aal
  from private.bitacora b
  where b.ocurrido_at >= p_desde and b.ocurrido_at < p_hasta
    and (p_usuario is null or b.usuario_id = p_usuario)
    and (p_tabla is null or b.tabla = p_tabla)
    and (p_accion is null or b.accion = p_accion)
    and (p_registro is null or b.registro_id = p_registro)
    and (p_origen is null or b.origen = p_origen)
    and (p_antes_de is null or b.id < p_antes_de)
  order by b.id desc
  limit least(greatest(coalesce(p_limite, 200), 1), 500);
end;
$$;
revoke execute on function public.consultar_bitacora(timestamptz, timestamptz, uuid, text, text, text, text, int, bigint)
  from public, anon;
grant execute on function public.consultar_bitacora(timestamptz, timestamptz, uuid, text, text, text, text, int, bigint)
  to authenticated;

-- Estado de seguridad de cada usuario: verificación en dos pasos, último acceso y
-- cuántos equipos distintos usó en los últimos 30 días.
create or replace function public.estado_seguridad_usuarios()
returns table (
  usuario_id uuid, nombre text, rol text, estado text, dos_pasos boolean,
  ultimo_inicio timestamptz, ultima_ip text, ultimo_equipo text, equipos_30_dias int
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if private.current_user_role() is distinct from 'admin_primario' then
    raise exception 'Solo el administrador primario consulta la seguridad de las cuentas' using errcode = '42501';
  end if;

  return query
  select u.id, u.nombre, r.nombre, u.estado,
         exists (select 1 from auth.mfa_factors f where f.user_id = u.auth_user_id and f.status::text = 'verified'),
         ult.ocurrido_at, ult.ip, ult.equipo,
         (select count(distinct b.equipo)::int from private.bitacora b
           where b.accion = 'inicio_sesion' and b.auth_user_id = u.auth_user_id
             and b.ocurrido_at > now() - interval '30 days')
  from public.usuarios u
  left join public.roles r on r.id = u.rol_id
  left join lateral (
    select b.ocurrido_at, b.ip, b.equipo from private.bitacora b
    where b.accion = 'inicio_sesion' and b.auth_user_id = u.auth_user_id
    order by b.id desc limit 1
  ) ult on true
  order by case r.nombre when 'admin_primario' then 0 when 'admin_secundario' then 1 else 2 end, u.nombre;
end;
$$;
revoke execute on function public.estado_seguridad_usuarios() from public, anon;
grant execute on function public.estado_seguridad_usuarios() to authenticated;

-- ¿La cuenta actual debe usar verificación en dos pasos? (su rol real es admin primario).
-- La usa el login antes de cargar el perfil: no depende de private.current_user_role(),
-- que con la verificación obligatoria no reconoce al primario hasta que pasa el código.
create or replace function public.requiere_mfa()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.usuarios u join public.roles r on r.id = u.rol_id
    where u.auth_user_id = (select auth.uid()) and u.estado = 'activo' and r.nombre = 'admin_primario')
$$;
revoke execute on function public.requiere_mfa() from public, anon;
grant execute on function public.requiere_mfa() to authenticated;

-- Un primario quita la verificación en dos pasos de OTRO usuario (perdió o cambió su
-- teléfono) y cierra sus sesiones. Queda en la bitácora y se avisa a los primarios.
create or replace function public.restablecer_mfa(p_usuario uuid, p_motivo text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_auth uuid;
  v_nombre text;
begin
  if private.current_user_role() is distinct from 'admin_primario' then
    raise exception 'Solo el administrador primario restablece la verificación en dos pasos' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_motivo, ''))) < 5 then
    raise exception 'Escribe el motivo (al menos 5 caracteres)';
  end if;

  select u.auth_user_id, u.nombre into v_auth, v_nombre from public.usuarios u where u.id = p_usuario;
  if v_auth is null then
    raise exception 'Usuario no encontrado';
  end if;
  if v_auth = (select auth.uid()) then
    raise exception 'No puedes quitar tu propia verificación: pídeselo a otro administrador primario';
  end if;

  perform private.bitacora_insertar('restablecer_2_pasos', 'verificacion_2_pasos', p_usuario::text,
    jsonb_build_object('usuario', v_nombre, 'motivo', btrim(p_motivo)));
  delete from auth.mfa_factors where user_id = v_auth;
  delete from auth.sessions where user_id = v_auth;
end;
$$;
revoke execute on function public.restablecer_mfa(uuid, text) from public, anon;
grant execute on function public.restablecer_mfa(uuid, text) to authenticated;
