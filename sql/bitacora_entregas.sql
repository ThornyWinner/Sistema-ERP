-- =====================================================================
-- bitacora_entregas.sql — Bitácora de entregas (cadena de custodia del pedido terminado)
-- =====================================================================
-- El 22/12/2026 un pedido listo no apareció en el Establecimiento cuando llegó el
-- cliente, y no era la primera vez. Con esto cada vez que las prendas de una orden
-- cambian de manos queda un registro firmado:
--
--   taller → persona de la sede → otra persona / otra sede → cliente
--
--  - Cada movimiento guarda la sede (Establecimiento, Taller de Costura o Taller de
--    Bordado), quién entrega y quién recibe, las piezas por producto y talla, las dos
--    firmas (hechas en pantalla) y la hora del servidor.
--  - Quien entrega queda verificado por su sesión o, si es otra persona, por su PIN.
--    Quien recibe (si es empleado) siempre confirma con su PIN: así nadie firma por otro.
--    El cliente firma y escribe su nombre.
--  - Los movimientos NO se editan ni se borran (ni el administrador): si algo estuvo
--    mal se registra otro movimiento con una nota.
--  - La bitácora marca sola dos alertas neutrales, para revisar con los hechos:
--      · entregó alguien que no era quien tenía registrado el pedido;
--      · se recibieron menos piezas de las que se recibieron en el paso anterior.
--  - Cuando el cliente ya recibió todas las piezas, la orden pasa a Entregada.
--
-- Funciones (todas por RPC; las tablas no aceptan escritura directa):
--   public.empleados_para_firma()           personas que pueden entregar o recibir
--   public.registrar_movimiento_orden(json) registra un movimiento (PIN + firmas)
--   public.bitacora_orden(orden)            la bitácora completa con alertas
--   public.buscar_pedido_entrega(folio)     datos mínimos para entregar una orden ajena
--   public.pedidos_en_resguardo()           qué pedidos terminados hay y quién los tiene
--   public.cambiar_mi_pin(actual, nuevo)    cada quien pone o cambia su PIN
--
-- Correr una sola vez en el SQL Editor de Supabase (se puede volver a correr).
-- =====================================================================

-- ----- Tablas ----------------------------------------------------------------------
create table if not exists public.orden_movimientos (
  id uuid primary key default gen_random_uuid(),
  orden_id uuid not null references public.ordenes (id) on delete cascade,
  -- traspaso: pasa a otra persona (en la misma sede o en otra); entrega_cliente: sale del negocio.
  tipo text not null check (tipo in ('traspaso', 'entrega_cliente')),
  sede_id uuid not null references public.sedes (id) on delete restrict,
  entrega_empleado_id uuid not null references public.empleados (id) on delete restrict,
  entrega_verificacion text not null check (entrega_verificacion in ('sesion', 'pin')),
  recibe_empleado_id uuid references public.empleados (id) on delete restrict,
  recibe_verificacion text check (recibe_verificacion in ('sesion', 'pin')),
  recibe_cliente_nombre text check (char_length(recibe_cliente_nombre) between 3 and 120),
  recibe_cliente_identificacion text check (char_length(recibe_cliente_identificacion) <= 120),
  -- Firmas dibujadas en pantalla (PNG en base64; ~10-40 KB cada una).
  firma_entrega text not null check (firma_entrega ~ '^data:image/png;base64,[A-Za-z0-9+/=]+$' and char_length(firma_entrega) < 300000),
  firma_recibe text not null check (firma_recibe ~ '^data:image/png;base64,[A-Za-z0-9+/=]+$' and char_length(firma_recibe) < 300000),
  notas text check (char_length(notas) <= 1000),
  registrado_por uuid references public.usuarios (id) on delete set null,
  created_at timestamptz not null default clock_timestamp(),
  constraint orden_movimientos_receptor check (
    (tipo = 'traspaso' and recibe_empleado_id is not null and recibe_verificacion is not null
       and recibe_cliente_nombre is null and recibe_empleado_id <> entrega_empleado_id)
    or (tipo = 'entrega_cliente' and recibe_empleado_id is null and recibe_cliente_nombre is not null)
  )
);
comment on table public.orden_movimientos is
  'Bitácora de entregas: cada vez que las prendas de una orden cambian de manos (firmado por quien entrega y quien recibe). Solo se agrega; no se edita ni se borra.';
-- Orden de los movimientos: un consecutivo, no la hora (dentro de una misma transacción
-- now() es igual para todos y el orden quedaba al azar). Para quien ya corrió la versión
-- anterior del script, se agrega aquí.
alter table public.orden_movimientos add column if not exists secuencia bigint generated always as identity;
alter table public.orden_movimientos alter column created_at set default clock_timestamp();
drop index if exists public.orden_movimientos_orden_idx;
create index if not exists orden_movimientos_orden_sec_idx on public.orden_movimientos (orden_id, secuencia);
create index if not exists orden_movimientos_recibe_idx on public.orden_movimientos (recibe_empleado_id);

create table if not exists public.orden_movimiento_partidas (
  movimiento_id uuid not null references public.orden_movimientos (id) on delete cascade,
  orden_detalle_id uuid not null references public.orden_detalles (id) on delete restrict,
  cantidad integer not null check (cantidad > 0),
  primary key (movimiento_id, orden_detalle_id)
);
comment on table public.orden_movimiento_partidas is 'Piezas por producto y talla de cada movimiento de la bitácora de entregas.';
create index if not exists orden_movimiento_partidas_detalle_idx on public.orden_movimiento_partidas (orden_detalle_id);

-- Solo lectura por la API: se escribe únicamente con registrar_movimiento_orden.
alter table public.orden_movimientos enable row level security;
alter table public.orden_movimiento_partidas enable row level security;
revoke insert, update, delete, truncate on public.orden_movimientos from anon, authenticated;
revoke insert, update, delete, truncate on public.orden_movimiento_partidas from anon, authenticated;
revoke all on public.orden_movimientos from anon;
revoke all on public.orden_movimiento_partidas from anon;

-- ----- Ayudantes -------------------------------------------------------------------
-- Empleado (activo) del usuario con sesión.
create or replace function private.mi_empleado_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select e.id from public.empleados e
   where e.usuario_id = private.mi_usuario_id() and e.activo and e.fecha_baja is null
   order by e.created_at
   limit 1
$$;
revoke execute on function private.mi_empleado_id() from public, anon, authenticated;

-- ¿Puede ver la bitácora? Quien ve la orden, o quien firmó algún movimiento de ella.
create or replace function private.puede_ver_bitacora(p_orden uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.puede_ver_orden(p_orden)
      or exists (select 1 from public.orden_movimientos m
                  where m.orden_id = p_orden
                    and private.mi_empleado_id() in (m.entrega_empleado_id, m.recibe_empleado_id))
$$;
revoke execute on function private.puede_ver_bitacora(uuid) from public, anon, authenticated;

drop policy if exists lectura on public.orden_movimientos;
create policy lectura on public.orden_movimientos for select to authenticated
  using ((select private.puede_ver_bitacora(orden_id)));
drop policy if exists lectura on public.orden_movimiento_partidas;
create policy lectura on public.orden_movimiento_partidas for select to authenticated
  using (exists (select 1 from public.orden_movimientos m
                  where m.id = movimiento_id and (select private.puede_ver_bitacora(m.orden_id))));
grant select on public.orden_movimientos, public.orden_movimiento_partidas to authenticated;

-- Piezas que la orden debe entregar por partida (lo pedido menos lo devuelto).
create or replace function private.piezas_partida(p_detalle uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select greatest(d.cantidad - coalesce(d.cantidad_devuelta, 0), 0)
    from public.orden_detalles d where d.id = p_detalle
$$;
revoke execute on function private.piezas_partida(uuid) from public, anon, authenticated;

-- ¿Quién tiene ahora el pedido? (el último traspaso; null si nadie lo ha recibido aún)
create or replace function private.custodia_actual(p_orden uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
           'empleado_id', m.recibe_empleado_id,
           'empleado', e.nombre,
           'sede_id', m.sede_id,
           'sede', s.nombre,
           'desde', m.created_at,
           'piezas', (select coalesce(sum(p.cantidad), 0) from public.orden_movimiento_partidas p where p.movimiento_id = m.id))
    from public.orden_movimientos m
    join public.empleados e on e.id = m.recibe_empleado_id
    join public.sedes s on s.id = m.sede_id
   where m.orden_id = p_orden and m.tipo = 'traspaso'
   order by m.secuencia desc
   limit 1
$$;
revoke execute on function private.custodia_actual(uuid) from public, anon, authenticated;

-- Partidas de la orden con lo ya entregado al cliente (para el diálogo).
create or replace function private.partidas_entrega(p_orden uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'orden_detalle_id', d.id,
           'producto', coalesce(nullif(btrim(d.descripcion), ''), pr.nombre, 'Producto'),
           'talla', d.talla,
           'color', d.color,
           'piezas', private.piezas_partida(d.id),
           'entregadas_cliente', (select coalesce(sum(mp.cantidad), 0)
                                    from public.orden_movimiento_partidas mp
                                    join public.orden_movimientos m on m.id = mp.movimiento_id
                                   where mp.orden_detalle_id = d.id and m.tipo = 'entrega_cliente'),
           'en_ultimo_traspaso', (select mp.cantidad
                                    from public.orden_movimiento_partidas mp
                                    join public.orden_movimientos m on m.id = mp.movimiento_id
                                   where m.id = (select m2.id from public.orden_movimientos m2
                                                  where m2.orden_id = p_orden and m2.tipo = 'traspaso'
                                                  order by m2.secuencia desc limit 1)
                                     and mp.orden_detalle_id = d.id))
           order by d.created_at, d.id), '[]'::jsonb)
    from public.orden_detalles d
    left join public.productos pr on pr.id = d.producto_id
   where d.orden_id = p_orden
$$;
revoke execute on function private.partidas_entrega(uuid) from public, anon, authenticated;

-- ----- Personas que firman ---------------------------------------------------------------
create or replace function public.empleados_para_firma()
returns table (id uuid, nombre text, puesto text, tiene_pin boolean, soy_yo boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select e.id, e.nombre, coalesce(r.nombre, e.puesto),
         exists (select 1 from public.empleado_pin p where p.empleado_id = e.id),
         e.id = private.mi_empleado_id()
    from public.empleados e
    left join public.usuarios u on u.id = e.usuario_id
    left join public.roles r on r.id = u.rol_id
   where e.activo and e.fecha_baja is null
     and private.current_user_role() is not null
   order by e.nombre
$$;

-- Sedes donde se entrega (la tabla sedes solo la lee el administrador primario).
create or replace function public.sedes_entrega()
returns table (id uuid, nombre text)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, s.nombre from public.sedes s
   where s.activo and private.current_user_role() is not null
   order by s.nombre
$$;
revoke execute on function public.sedes_entrega() from public, anon;
grant execute on function public.sedes_entrega() to authenticated;

-- ----- Registrar un movimiento -------------------------------------------------------------
-- p: { orden_id, tipo, sede_id, entrega_empleado_id, entrega_pin?, recibe_empleado_id?,
--      recibe_pin?, recibe_cliente_nombre?, recibe_cliente_identificacion?,
--      partidas: [{ orden_detalle_id, cantidad }], firma_entrega, firma_recibe, notas? }
-- Los errores de PIN se devuelven como { ok:false, error } (sin lanzar) para que el
-- contador de intentos fallidos se guarde.
create or replace function public.registrar_movimiento_orden(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_yo uuid := private.mi_empleado_id();
  v_orden public.ordenes%rowtype;
  v_estado text;
  v_tipo text := p ->> 'tipo';
  v_sede uuid := nullif(p ->> 'sede_id', '')::uuid;
  v_entrega uuid := nullif(p ->> 'entrega_empleado_id', '')::uuid;
  v_recibe uuid := nullif(p ->> 'recibe_empleado_id', '')::uuid;
  v_cliente text := nullif(btrim(coalesce(p ->> 'recibe_cliente_nombre', '')), '');
  v_ident text := nullif(btrim(coalesce(p ->> 'recibe_cliente_identificacion', '')), '');
  v_notas text := nullif(btrim(coalesce(p ->> 'notas', '')), '');
  v_ver_entrega text;
  v_ver_recibe text;
  v_error text;
  v_id uuid;
  v_partida jsonb;
  v_detalle uuid;
  v_cant integer;
  v_max integer;
  v_ya integer;
  v_total integer := 0;
  v_pendientes integer;
  v_falta integer;
  v_entregada uuid;
  v_completa boolean := false;
  v_nombre_entrega text;
begin
  if private.current_user_role() is null then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  if v_tipo is null or v_tipo not in ('traspaso', 'entrega_cliente') then
    raise exception 'Tipo de movimiento no válido';
  end if;

  select * into v_orden from public.ordenes where id = nullif(p ->> 'orden_id', '')::uuid for update;
  if v_orden.id is null then
    raise exception 'La orden no existe';
  end if;
  select nombre into v_estado from public.estados_orden where id = v_orden.estado_id;
  if v_estado = 'Cancelada' then
    raise exception 'La orden % está cancelada: no se entrega', v_orden.folio;
  elsif v_estado = 'Entregada' then
    raise exception 'La orden % ya se entregó completa al cliente', v_orden.folio;
  end if;

  if not exists (select 1 from public.sedes where id = v_sede and activo) then
    raise exception 'Elige la sede donde se hace la entrega';
  end if;

  -- Quien entrega: la persona con sesión, o alguien más con su PIN.
  if not exists (select 1 from public.empleados where id = v_entrega and activo and fecha_baja is null) then
    raise exception 'Elige quién entrega';
  end if;
  if v_entrega = v_yo then
    v_ver_entrega := 'sesion';
  else
    v_error := private.revisar_pin(v_entrega, p ->> 'entrega_pin');
    if v_error is not null then
      return jsonb_build_object('ok', false, 'campo', 'entrega_pin', 'error', 'Quien entrega: ' || v_error);
    end if;
    v_ver_entrega := 'pin';
  end if;

  -- Quien recibe.
  if v_tipo = 'traspaso' then
    if not exists (select 1 from public.empleados where id = v_recibe and activo and fecha_baja is null) then
      raise exception 'Elige quién recibe';
    end if;
    if v_recibe = v_entrega then
      raise exception 'Quien entrega y quien recibe deben ser personas distintas';
    end if;
    if v_recibe = v_yo then
      v_ver_recibe := 'sesion';
    else
      v_error := private.revisar_pin(v_recibe, p ->> 'recibe_pin');
      if v_error is not null then
        return jsonb_build_object('ok', false, 'campo', 'recibe_pin', 'error', 'Quien recibe: ' || v_error);
      end if;
      v_ver_recibe := 'pin';
    end if;
    v_cliente := null;
    v_ident := null;
  else
    if v_cliente is null or char_length(v_cliente) < 3 then
      raise exception 'Escribe el nombre de quien recibe por parte del cliente';
    end if;
    select count(*) into v_pendientes
      from public.produccion_taller pt
      join public.orden_detalles d on d.id = pt.orden_detalle_id
     where d.orden_id = v_orden.id and coalesce(pt.estado, 'pending') <> 'completed';
    if v_pendientes > 0 then
      raise exception 'La orden % todavía tiene % paso(s) de producción sin terminar', v_orden.folio, v_pendientes;
    end if;
    v_recibe := null;
  end if;

  if coalesce(p ->> 'firma_entrega', '') !~ '^data:image/png;base64,[A-Za-z0-9+/=]+$'
     or coalesce(p ->> 'firma_recibe', '') !~ '^data:image/png;base64,[A-Za-z0-9+/=]+$' then
    raise exception 'Faltan las firmas de quien entrega y de quien recibe';
  end if;
  if jsonb_typeof(p -> 'partidas') is distinct from 'array' or jsonb_array_length(p -> 'partidas') = 0 then
    raise exception 'Indica cuántas piezas se entregan';
  end if;

  insert into public.orden_movimientos (
    orden_id, tipo, sede_id, entrega_empleado_id, entrega_verificacion, recibe_empleado_id,
    recibe_verificacion, recibe_cliente_nombre, recibe_cliente_identificacion,
    firma_entrega, firma_recibe, notas, registrado_por)
  values (
    v_orden.id, v_tipo, v_sede, v_entrega, v_ver_entrega, v_recibe,
    v_ver_recibe, v_cliente, v_ident,
    p ->> 'firma_entrega', p ->> 'firma_recibe', v_notas, private.mi_usuario_id())
  returning id into v_id;

  for v_partida in select * from jsonb_array_elements(p -> 'partidas') loop
    v_detalle := nullif(v_partida ->> 'orden_detalle_id', '')::uuid;
    v_cant := coalesce(nullif(v_partida ->> 'cantidad', '')::integer, 0);
    if v_cant = 0 then
      continue;
    end if;
    if v_cant < 0 then
      raise exception 'Las piezas no pueden ser negativas';
    end if;
    if not exists (select 1 from public.orden_detalles where id = v_detalle and orden_id = v_orden.id) then
      raise exception 'Una de las partidas no pertenece a la orden %', v_orden.folio;
    end if;
    v_max := private.piezas_partida(v_detalle);
    if v_tipo = 'entrega_cliente' then
      select coalesce(sum(mp.cantidad), 0) into v_ya
        from public.orden_movimiento_partidas mp
        join public.orden_movimientos m on m.id = mp.movimiento_id
       where mp.orden_detalle_id = v_detalle and m.tipo = 'entrega_cliente';
      v_max := v_max - v_ya;
    end if;
    if v_cant > v_max then
      raise exception 'Son más piezas de las que tiene la partida (máximo %)', v_max;
    end if;
    insert into public.orden_movimiento_partidas (movimiento_id, orden_detalle_id, cantidad)
    values (v_id, v_detalle, v_cant);
    v_total := v_total + v_cant;
  end loop;
  if v_total = 0 then
    raise exception 'Indica cuántas piezas se entregan';
  end if;

  -- ¿El cliente ya recibió todo? Entonces la orden queda Entregada.
  if v_tipo = 'entrega_cliente' then
    select count(*) into v_falta
      from public.orden_detalles d
     where d.orden_id = v_orden.id
       and private.piezas_partida(d.id) > (
             select coalesce(sum(mp.cantidad), 0)
               from public.orden_movimiento_partidas mp
               join public.orden_movimientos m on m.id = mp.movimiento_id
              where mp.orden_detalle_id = d.id and m.tipo = 'entrega_cliente');
    if v_falta = 0 then
      v_completa := true;
      select id into v_entregada from public.estados_orden where nombre = 'Entregada';
      update public.ordenes set estado_id = v_entregada where id = v_orden.id;
      select nombre into v_nombre_entrega from public.empleados where id = v_entrega;
      insert into public.historial_ordenes (orden_id, usuario_id, estado_anterior_id, estado_nuevo_id, comentario)
      values (v_orden.id, private.mi_usuario_id(), v_entregada, v_entregada,
              format('Entregada a %s por %s (bitácora de entregas)', v_cliente, v_nombre_entrega));
    end if;
  end if;

  return jsonb_build_object('ok', true, 'id', v_id, 'orden_entregada', v_completa);
end;
$$;

-- ----- Bitácora de una orden -----------------------------------------------------------------
create or replace function public.bitacora_orden(p_orden uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_folio text;
  v_cliente text;
  v_estado text;
  v_movs jsonb;
begin
  if not private.puede_ver_bitacora(p_orden) then
    raise exception 'Sin permiso para ver esta orden' using errcode = '42501';
  end if;
  select o.folio, coalesce(nullif(btrim(c.nombre_comercial), ''), c.razon_social, 'Sin cliente'), eo.nombre
    into v_folio, v_cliente, v_estado
    from public.ordenes o
    left join public.clientes c on c.id = o.cliente_id
    left join public.estados_orden eo on eo.id = o.estado_id
   where o.id = p_orden;

  with movs as (
    select m.*, row_number() over (order by m.secuencia) as numero
      from public.orden_movimientos m
     where m.orden_id = p_orden
  ), previos as (
    -- El traspaso anterior a cada movimiento (contra él se comparan piezas y persona).
    select mv.id,
           (select m2.id from public.orden_movimientos m2
             where m2.orden_id = p_orden and m2.tipo = 'traspaso'
               and m2.secuencia < mv.secuencia
             order by m2.secuencia desc limit 1) as anterior
      from movs mv
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', mv.id,
           'numero', mv.numero,
           'tipo', mv.tipo,
           'fecha', mv.created_at,
           'sede', s.nombre,
           'entrega', ee.nombre,
           'entrega_verificacion', mv.entrega_verificacion,
           'recibe', coalesce(er.nombre, mv.recibe_cliente_nombre),
           'recibe_es_cliente', mv.tipo = 'entrega_cliente',
           'recibe_verificacion', mv.recibe_verificacion,
           'recibe_identificacion', mv.recibe_cliente_identificacion,
           'firma_entrega', mv.firma_entrega,
           'firma_recibe', mv.firma_recibe,
           'notas', mv.notas,
           'registrado_por', u.nombre,
           'partidas', (select coalesce(jsonb_agg(jsonb_build_object(
                                 'producto', coalesce(nullif(btrim(d.descripcion), ''), pr.nombre, 'Producto'),
                                 'talla', d.talla, 'color', d.color, 'cantidad', mp.cantidad)
                                 order by d.created_at, d.id), '[]'::jsonb)
                          from public.orden_movimiento_partidas mp
                          join public.orden_detalles d on d.id = mp.orden_detalle_id
                          left join public.productos pr on pr.id = d.producto_id
                         where mp.movimiento_id = mv.id),
           'piezas', (select coalesce(sum(mp.cantidad), 0) from public.orden_movimiento_partidas mp where mp.movimiento_id = mv.id),
           -- Alertas (solo hechos; la explicación la da quien revisa).
           'alerta_no_lo_tenia', ant.id is not null and ant.recibe_empleado_id <> mv.entrega_empleado_id,
           'quien_lo_tenia', case when ant.id is not null and ant.recibe_empleado_id <> mv.entrega_empleado_id
                                  then (select e3.nombre from public.empleados e3 where e3.id = ant.recibe_empleado_id) end,
           'faltantes', (select coalesce(jsonb_agg(jsonb_build_object(
                                 'producto', coalesce(nullif(btrim(d.descripcion), ''), pr.nombre, 'Producto'),
                                 'talla', d.talla,
                                 'antes', pa.cantidad,
                                 'ahora', coalesce(pm.cantidad, 0))), '[]'::jsonb)
                           from public.orden_movimiento_partidas pa
                           join public.orden_detalles d on d.id = pa.orden_detalle_id
                           left join public.productos pr on pr.id = d.producto_id
                           left join public.orden_movimiento_partidas pm
                                  on pm.movimiento_id = mv.id and pm.orden_detalle_id = pa.orden_detalle_id
                          where pa.movimiento_id = ant.id
                            and mv.tipo = 'traspaso'
                            and coalesce(pm.cantidad, 0) < pa.cantidad)
         ) order by mv.numero), '[]'::jsonb)
    into v_movs
    from movs mv
    join previos pv on pv.id = mv.id
    left join public.orden_movimientos ant on ant.id = pv.anterior
    join public.sedes s on s.id = mv.sede_id
    join public.empleados ee on ee.id = mv.entrega_empleado_id
    left join public.empleados er on er.id = mv.recibe_empleado_id
    left join public.usuarios u on u.id = mv.registrado_por;

  return jsonb_build_object(
    'orden_id', p_orden,
    'folio', v_folio,
    'cliente', v_cliente,
    'estado', v_estado,
    'custodia', private.custodia_actual(p_orden),
    'partidas', private.partidas_entrega(p_orden),
    'movimientos', v_movs);
end;
$$;

-- ----- Buscar un pedido para entregarlo (aunque sea de otro vendedor) ----------------------------
-- En el local cualquiera puede entregar: devuelve lo mínimo (sin precios ni pagos).
create or replace function public.buscar_pedido_entrega(p_folio text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_texto text := upper(btrim(coalesce(p_folio, '')));
begin
  if private.current_user_role() is null then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  -- Acepta desde un número corto («16») hasta el folio completo.
  if v_texto = '' then
    return null;
  end if;
  -- Acepta el folio completo (ORD-2026-000061) o solo el número (61).
  select o.id into v_id
    from public.ordenes o
   where upper(o.folio) = v_texto
      or (v_texto ~ '^[0-9]+$' and o.folio ~ ('-0*' || v_texto || '$'))
   order by o.created_at desc
   limit 1;
  if v_id is null then
    return null;
  end if;
  return (
    select jsonb_build_object(
             'orden_id', o.id,
             'folio', o.folio,
             'cliente', coalesce(nullif(btrim(c.nombre_comercial), ''), c.razon_social, 'Sin cliente'),
             'vendedor', u.nombre,
             'estado', eo.nombre,
             'fecha_entrega', o.fecha_entrega,
             'custodia', private.custodia_actual(o.id),
             'partidas', private.partidas_entrega(o.id),
             'movimientos', (select count(*) from public.orden_movimientos m where m.orden_id = o.id))
      from public.ordenes o
      left join public.clientes c on c.id = o.cliente_id
      left join public.usuarios u on u.id = o.vendedor_id
      left join public.estados_orden eo on eo.id = o.estado_id
     where o.id = v_id);
end;
$$;

-- ----- Pedidos terminados y quién los tiene -----------------------------------------------------
-- Órdenes no entregadas ni canceladas que ya están listas o que ya tienen movimientos.
create or replace function public.pedidos_en_resguardo()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(x order by x ->> 'fecha_entrega' nulls last, x ->> 'folio'), '[]'::jsonb)
    from (
      select jsonb_build_object(
               'orden_id', o.id,
               'folio', o.folio,
               'cliente', coalesce(nullif(btrim(c.nombre_comercial), ''), c.razon_social, 'Sin cliente'),
               'vendedor', u.nombre,
               'estado', eo.nombre,
               'fecha_entrega', o.fecha_entrega,
               'piezas', (select coalesce(sum(private.piezas_partida(d.id)), 0) from public.orden_detalles d where d.orden_id = o.id),
               'entregadas_cliente', (select coalesce(sum(mp.cantidad), 0)
                                        from public.orden_movimiento_partidas mp
                                        join public.orden_movimientos m on m.id = mp.movimiento_id
                                       where m.orden_id = o.id and m.tipo = 'entrega_cliente'),
               'custodia', private.custodia_actual(o.id)) as x
        from public.ordenes o
        join public.estados_orden eo on eo.id = o.estado_id
        left join public.clientes c on c.id = o.cliente_id
        left join public.usuarios u on u.id = o.vendedor_id
       where private.current_user_role() is not null
         and eo.nombre not in ('Entregada', 'Cancelada')
         and (eo.nombre = 'Lista para Entrega'
              or exists (select 1 from public.orden_movimientos m where m.orden_id = o.id))
    ) t
$$;

-- ----- Mi PIN -----------------------------------------------------------------------------------
-- Cada quien pone su PIN (si no tiene) o lo cambia con el actual. Mismas reglas que el
-- PIN que asigna el administrador para la tableta.
create or replace function public.cambiar_mi_pin(p_actual text, p_nuevo text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_yo uuid := private.mi_empleado_id();
  v_error text;
begin
  if v_yo is null then
    return jsonb_build_object('ok', false, 'error', 'Tu usuario no está ligado a un empleado. Pídeselo al administrador.');
  end if;
  if exists (select 1 from public.empleado_pin where empleado_id = v_yo) then
    v_error := private.revisar_pin(v_yo, p_actual);
    if v_error is not null then
      return jsonb_build_object('ok', false, 'error', v_error);
    end if;
  end if;
  if p_nuevo is null or p_nuevo !~ '^[0-9]{4}$' then
    return jsonb_build_object('ok', false, 'error', 'El PIN debe ser de 4 números.');
  end if;
  if p_nuevo in ('0000', '1111', '2222', '3333', '4444', '5555', '6666', '7777', '8888', '9999', '1234', '4321') then
    return jsonb_build_object('ok', false, 'error', 'Ese PIN es muy fácil de adivinar; elige otro.');
  end if;
  insert into public.empleado_pin (empleado_id, pin_hash)
  values (v_yo, extensions.crypt(p_nuevo, extensions.gen_salt('bf', 8)))
  on conflict (empleado_id) do update
    set pin_hash = excluded.pin_hash, intentos = 0, bloqueado_hasta = null, actualizado = now();
  return jsonb_build_object('ok', true);
end;
$$;

-- ¿Tengo PIN? (para avisar en pantalla)
create or replace function public.tengo_pin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.empleado_pin where empleado_id = private.mi_empleado_id())
$$;

-- ----- Permisos de ejecución -------------------------------------------------------------------
revoke execute on function public.empleados_para_firma() from public, anon;
revoke execute on function public.registrar_movimiento_orden(jsonb) from public, anon;
revoke execute on function public.bitacora_orden(uuid) from public, anon;
revoke execute on function public.buscar_pedido_entrega(text) from public, anon;
revoke execute on function public.pedidos_en_resguardo() from public, anon;
revoke execute on function public.cambiar_mi_pin(text, text) from public, anon;
revoke execute on function public.tengo_pin() from public, anon;
grant execute on function public.empleados_para_firma() to authenticated;
grant execute on function public.registrar_movimiento_orden(jsonb) to authenticated;
grant execute on function public.bitacora_orden(uuid) to authenticated;
grant execute on function public.buscar_pedido_entrega(text) to authenticated;
grant execute on function public.pedidos_en_resguardo() to authenticated;
grant execute on function public.cambiar_mi_pin(text, text) to authenticated;
grant execute on function public.tengo_pin() to authenticated;

-- ----- La entrega al cliente pasa solo por la bitácora --------------------------------------------
-- Antes la app marcaba la orden como Entregada con marcar_orden_entregada (sin firmas).
-- Ahora la orden pasa a Entregada sola cuando el cliente firma de recibido todas las
-- piezas; la función vieja se deja sin acceso para que nadie la salte desde la API.
revoke execute on function public.marcar_orden_entregada(uuid, text) from authenticated;
