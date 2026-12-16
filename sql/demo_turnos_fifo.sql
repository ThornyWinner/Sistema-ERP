-- =============================================================================
-- demo_turnos_fifo.sql — Reprograma el avance de las órdenes abiertas de prueba para
-- que respete el turno FIFO: cada taller atiende las órdenes en el orden en que se
-- crearon (la más antigua primero), con un número fijo de lugares por taller y un
-- tiempo por paso según la cantidad de piezas.
--
-- Con lo que simula, deja al día de hoy:
--   * produccion_taller: estado, fechas de inicio/fin y piezas hechas de cada paso;
--   * reportes de producción por día (tableta) de las piezas de cada paso;
--   * estado de cada orden y su historial de cambios de estado;
--   * cronómetro de diseño dentro de los días que estuvo en Diseño;
--   * fecha de las piezas dañadas dentro de los días del paso.
-- No toca órdenes Entregadas ni Canceladas.
--
-- Uso (Supabase → SQL Editor):
--   select * from private.demo_turnos_fifo();        -- vista previa, no cambia nada
--   select * from private.demo_turnos_fifo(true);    -- aplica
-- Capacidad ajustable sin recrear la función (lugares por taller, piezas por día):
--   select * from private.demo_turnos_fifo(false, '{"diseno":1,"sublimacion":1,"corte":1,"costura":4,"bordado":2}');
-- Un paso que ya empezó no se interrumpe: si el taller se libera cuando la orden más
-- antigua aún no termina su paso anterior, entra la siguiente que sí esté lista.
-- Conviene correrlo también después de sql/demo_fechas_al_dia.sql, para que el
-- avance corresponda al nuevo "hoy".
-- =============================================================================

drop function if exists private.demo_turnos_fifo(boolean);
drop function if exists private.demo_turnos_fifo(boolean, jsonb, jsonb, integer);
create or replace function private.demo_turnos_fifo(
  p_aplicar boolean default false,
  -- Lugares simultáneos por taller (personas/máquinas) y piezas por día de cada lugar.
  c_lugares jsonb default '{"diseno": 1, "sublimacion": 1, "corte": 1, "costura": 3, "bordado": 2}',
  c_ritmo jsonb default '{"sublimacion": 40, "corte": 25, "costura": 12, "bordado": 15}',
  c_dias_diseno integer default 2,
  -- Folios con prioridad autorizada: entran antes que las más antiguas (excepción al FIFO).
  p_urgentes text[] default '{}')
returns table (turno integer, folio text, taller text, piezas integer, inicio date, fin date, estado text, entrega date)
language plpgsql
set search_path = public, private
as $$
declare
  c_flujo constant text[] := array['diseno', 'sublimacion', 'corte', 'costura', 'bordado'];
  v_hoy date := private.hoy_local();
  d date; f date; t text; v_libres integer; v_k integer; r record; v_rep uuid; v_ant text; v_nuevo text;
begin
  -- Órdenes del mismo día: el turno sigue el folio (el folio se asigna al crearla).
  if p_aplicar then
    alter table public.ordenes disable trigger user;
    with x as (
      select o.id, (o.created_at at time zone 'America/Monterrey')::date as dia,
             row_number() over (partition by (o.created_at at time zone 'America/Monterrey')::date order by o.folio) as n,
             count(*) over (partition by (o.created_at at time zone 'America/Monterrey')::date) as total
      from public.ordenes o)
    update public.ordenes o
       set created_at = ((x.dia + time '09:00') at time zone 'America/Monterrey') + make_interval(mins => ((x.n - 1) * 40)::int)
      from x
     where x.id = o.id and x.total > 1;
    update public.historial_ordenes h set created_at = o.created_at
      from public.ordenes o where o.id = h.orden_id and h.estado_anterior_id is null;
    alter table public.ordenes enable trigger user;
  end if;

  -- Pasos de las órdenes abiertas.
  create temp table if not exists fifo_pasos (
    pt_id uuid primary key, orden_id uuid, folio text, o_created timestamptz, o_dia date, det_id uuid, det_created timestamptz,
    taller_id uuid, taller text, seq integer, cant integer, dur integer, ini date, fin date
  ) on commit drop;
  truncate fifo_pasos;
  insert into fifo_pasos
  select pt.id, o.id, o.folio, o.created_at, (o.created_at at time zone 'America/Monterrey')::date, d.id, d.created_at,
         t.id, t.nombre, array_position(c_flujo, t.nombre), d.cantidad - coalesce(d.cantidad_devuelta, 0),
         case when t.nombre = 'diseno' then c_dias_diseno
              else greatest(1, ceil((d.cantidad - coalesce(d.cantidad_devuelta, 0)) / (c_ritmo->>t.nombre)::numeric))::int end,
         null, null
  from public.ordenes o
  join public.estados_orden e on e.id = o.estado_id and e.nombre not in ('Entregada', 'Cancelada')
  join public.orden_detalles d on d.orden_id = o.id
  join public.produccion_taller pt on pt.orden_detalle_id = d.id
  join public.talleres t on t.id = pt.taller_id;

  -- Simulación día por día (lunes a sábado, sin días inhábiles): cada taller llena sus
  -- lugares libres con los pasos listos (paso anterior terminado), de la orden más
  -- antigua a la más reciente.
  d := (select min(o_dia) from fifo_pasos);
  while exists (select 1 from fifo_pasos where ini is null) and d < v_hoy + 400 loop
    if extract(isodow from d) <> 7 and not exists (select 1 from public.dias_inhabiles di where di.fecha = d) then
      foreach t in array c_flujo loop
        v_libres := (c_lugares->>t)::int - (select count(*) from fifo_pasos p where p.taller = t and p.ini <= d and p.fin >= d);
        for r in select p.* from fifo_pasos p
                  where p.taller = t and p.ini is null and p.o_dia <= d
                    and not exists (select 1 from fifo_pasos q where q.det_id = p.det_id and q.seq < p.seq and (q.fin is null or q.fin >= d))
                  order by (p.folio = any(p_urgentes)) desc, p.o_dia, p.folio, p.det_created
                  limit greatest(v_libres, 0) loop
          f := d; v_k := 1;
          while v_k < r.dur loop
            f := f + 1;
            if extract(isodow from f) <> 7 and not exists (select 1 from public.dias_inhabiles di where di.fecha = f) then v_k := v_k + 1; end if;
          end loop;
          update fifo_pasos p set ini = d, fin = f where p.pt_id = r.pt_id;
        end loop;
      end loop;
    end if;
    d := d + 1;
  end loop;

  if p_aplicar then
    alter table public.produccion_taller disable trigger user;
    alter table public.reporte_produccion_partidas disable trigger user;
    alter table public.ordenes disable trigger user;

    -- Estado y fechas de cada paso.
    update public.produccion_taller pt set
      estado = case when p.fin < v_hoy then 'completed' when p.ini <= v_hoy then 'in-progress' else 'pending' end,
      estado_id = (select ep.id from public.estados_produccion ep
                    where ep.nombre = case when p.fin < v_hoy then 'Finalizado' when p.ini <= v_hoy then 'En proceso' else 'Pendiente' end),
      fecha_inicio = case when p.ini <= v_hoy then ((p.ini + time '08:30') at time zone 'America/Monterrey') end,
      fecha_fin = case when p.fin < v_hoy then ((p.fin + time '17:00') at time zone 'America/Monterrey') end
    from fifo_pasos p where p.pt_id = pt.id;

    -- Piezas por día de los pasos (no Diseño): terminados, todas; en proceso, lo de los
    -- días ya trabajados (hoy todavía no se reporta).
    delete from public.reporte_produccion_partidas rp using fifo_pasos p where rp.produccion_taller_id = p.pt_id;
    create temp table if not exists fifo_piezas (pt_id uuid, orden_id uuid, taller_id uuid, taller text, fecha date, piezas integer,
                                                empleado_id uuid, maquina_id uuid, cliente text, descripcion text) on commit drop;
    truncate fifo_piezas;
    insert into fifo_piezas (pt_id, orden_id, taller_id, taller, fecha, piezas, cliente, descripcion)
    select x.pt_id, x.orden_id, x.taller_id, x.taller, x.fecha,
           (floor(x.cant::numeric * x.k / x.dur) - floor(x.cant::numeric * (x.k - 1) / x.dur))::int,
           upper(left(coalesce(c.nombre_comercial, c.razon_social, ''), 40)), x.folio || ' · ' || coalesce(od.descripcion, 'Producto')
    from (
      select p.*, g::date as fecha, row_number() over (partition by p.pt_id order by g) as k
      from fifo_pasos p
      cross join generate_series(p.ini, p.fin, interval '1 day') g
      where p.taller <> 'diseno' and p.ini < v_hoy
        and extract(isodow from g) <> 7 and not exists (select 1 from public.dias_inhabiles di where di.fecha = g::date)
    ) x
    join public.orden_detalles od on od.id = x.det_id
    join public.ordenes o on o.id = x.orden_id
    left join public.clientes c on c.id = o.cliente_id
    where x.fecha < v_hoy;
    delete from fifo_piezas fp where fp.piezas <= 0;
    update fifo_piezas s set
      empleado_id = case s.taller
        when 'corte' then (select id from public.empleados where nombre like 'Ramón%' limit 1)
        when 'sublimacion' then (select id from public.empleados where nombre like 'Felipe%' limit 1)
        when 'bordado' then (select id from public.empleados e where e.activo and e.taller_id = s.taller_id
                              order by abs(hashtext(e.id::text || s.pt_id::text)) limit 1)
        else (select id from public.empleados e where e.activo and e.taller_id = s.taller_id
               order by abs(hashtext(e.id::text || s.pt_id::text || s.fecha::text)) limit 1) end,
      maquina_id = (select m.id from public.maquinas m where m.taller_id = s.taller_id and m.activo
                     order by abs(hashtext(m.id::text || s.pt_id::text)) limit 1);
    for r in select distinct s.empleado_id, s.taller_id, s.fecha from fifo_piezas s where s.empleado_id is not null loop
      select rp.id into v_rep from public.reportes_produccion rp
       where rp.empleado_id = r.empleado_id and rp.taller_id = r.taller_id and rp.fecha = r.fecha limit 1;
      if v_rep is null then
        insert into public.reportes_produccion (clave, empleado_id, taller_id, fecha, origen, created_at)
        values (gen_random_uuid(), r.empleado_id, r.taller_id, r.fecha, 'tableta', ((r.fecha + time '17:30') at time zone 'America/Monterrey'))
        returning id into v_rep;
      end if;
      insert into public.reporte_produccion_partidas (reporte_id, tipo, produccion_taller_id, orden_id, maquina_id, cantidad, cliente, descripcion, created_at)
      select v_rep, 'piezas', s.pt_id, s.orden_id, s.maquina_id, s.piezas, s.cliente, s.descripcion, ((r.fecha + time '17:30') at time zone 'America/Monterrey')
      from fifo_piezas s where s.empleado_id = r.empleado_id and s.taller_id = r.taller_id and s.fecha = r.fecha;
      v_rep := null;
    end loop;
    delete from public.reportes_produccion rp
     where not exists (select 1 from public.reporte_produccion_partidas x where x.reporte_id = rp.id);
    update public.produccion_taller pt set piezas_hechas = coalesce((
      select sum(x.cantidad) from public.reporte_produccion_partidas x where x.produccion_taller_id = pt.id and x.tipo = 'piezas'), 0)
    from fifo_pasos p where p.pt_id = pt.id;

    -- Piezas dañadas: dentro de los días en que se trabajó el paso.
    update public.mermas_produccion m set fecha = greatest(p.ini, least(m.fecha, p.fin, v_hoy)),
           created_at = ((greatest(p.ini, least(m.fecha, p.fin, v_hoy)) + time '16:00') at time zone 'America/Monterrey')
    from fifo_pasos p where p.pt_id = m.produccion_taller_id and p.ini <= v_hoy;
    delete from public.mermas_produccion m using fifo_pasos p where p.pt_id = m.produccion_taller_id and p.ini > v_hoy;

    -- Cronómetro de Diseño: una sesión por día hábil en Diseño (hoy queda abierta).
    delete from public.tiempos_diseno td using fifo_pasos p where p.taller = 'diseno' and td.orden_detalle_id = p.det_id;
    insert into public.tiempos_diseno (orden_detalle_id, orden_id, usuario_id, inicio, fin, cerrado_auto)
    select p.det_id, p.orden_id, (select id from public.usuarios where username = 'Rosy'),
           ((g::date + time '09:10') at time zone 'America/Monterrey') + make_interval(mins => abs(hashtext(p.pt_id::text || g::text)) % 40),
           case when g::date < v_hoy then ((g::date + time '12:30') at time zone 'America/Monterrey') + make_interval(mins => abs(hashtext(g::text || p.pt_id::text)) % 150) end,
           false
    from fifo_pasos p
    cross join generate_series(p.ini, least(p.fin, v_hoy), interval '1 day') g
    where p.taller = 'diseno' and p.ini <= v_hoy
      and extract(isodow from g) <> 7 and not exists (select 1 from public.dias_inhabiles di where di.fecha = g::date);

    -- Estado de cada orden e historial, reconstruidos día por día con la misma regla que
    -- private.sincronizar_estado_orden.
    delete from public.historial_ordenes h using (select distinct orden_id from fifo_pasos) o
     where h.orden_id = o.orden_id and h.estado_anterior_id is not null;
    for r in select distinct p.orden_id, o.created_at, o.vendedor_id from fifo_pasos p join public.ordenes o on o.id = p.orden_id loop
      v_ant := 'Pendiente';
      d := (r.created_at at time zone 'America/Monterrey')::date;
      while d <= v_hoy loop
        -- Los cambios se registran en días hábiles (al arrancar el siguiente paso).
        if extract(isodow from d) = 7 or exists (select 1 from public.dias_inhabiles di where di.fecha = d) then
          d := d + 1;
          continue;
        end if;
        select case
                 when bool_and(p.fin < d) then 'Lista para Entrega'
                 when bool_and(p.ini > d) then 'Pendiente'
                 else 'En ' || private.etiqueta_taller((array_agg(p.taller order by p.seq) filter (where not p.fin < d))[1]) end
          into v_nuevo
        from fifo_pasos p where p.orden_id = r.orden_id;
        if v_nuevo is distinct from v_ant then
          insert into public.historial_ordenes (orden_id, usuario_id, estado_anterior_id, estado_nuevo_id, comentario, created_at)
          values (r.orden_id, r.vendedor_id, (select id from public.estados_orden where nombre = v_ant),
                  (select id from public.estados_orden where nombre = v_nuevo),
                  format('Estado cambiado de %s a %s', v_ant, v_nuevo),
                  greatest((d + time '08:35') at time zone 'America/Monterrey', r.created_at + interval '25 minutes'));
          v_ant := v_nuevo;
        end if;
        d := d + 1;
      end loop;
      update public.ordenes set estado_id = (select id from public.estados_orden where nombre = v_ant) where id = r.orden_id;
    end loop;

    -- La que terminó más recientemente pasa a Control de Calidad antes de entregarse.
    select p.orden_id, max(p.fin) as fin into r from fifo_pasos p
     group by p.orden_id having bool_and(p.fin < v_hoy) order by max(p.fin) desc limit 1;
    if r.orden_id is not null then
      insert into public.historial_ordenes (orden_id, usuario_id, estado_anterior_id, estado_nuevo_id, comentario, created_at)
      values (r.orden_id, (select id from public.usuarios where username = 'Miguel'),
              (select id from public.estados_orden where nombre = 'Lista para Entrega'),
              (select id from public.estados_orden where nombre = 'Control de Calidad'),
              'Revisión de costuras y bordado antes de entregar', ((least(r.fin + 1, v_hoy) + time '10:00') at time zone 'America/Monterrey'));
      update public.ordenes set estado_id = (select id from public.estados_orden where nombre = 'Control de Calidad') where id = r.orden_id;
    end if;

    alter table public.produccion_taller enable trigger user;
    alter table public.reporte_produccion_partidas enable trigger user;
    alter table public.ordenes enable trigger user;
  end if;

  return query
  select (dense_rank() over (order by p.o_dia, p.folio))::int, p.folio, p.taller, p.cant, p.ini, p.fin,
         case when p.fin < v_hoy then 'terminado' when p.ini <= v_hoy then 'en proceso' else 'en espera' end,
         o.fecha_entrega
  from fifo_pasos p join public.ordenes o on o.id = p.orden_id
  order by p.o_dia, p.folio, p.det_created, p.seq;
end $$;

revoke all on function private.demo_turnos_fifo(boolean, jsonb, jsonb, integer, text[]) from public, anon, authenticated;
