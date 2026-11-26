-- =============================================================================
-- proteger_avance_taller.sql — El avance de Sublimación, Corte, Costura y Bordado
-- solo cambia por la tableta del taller o por el administrador primario.
--
-- Desde sql/reporte_produccion.sql cada persona reporta sus piezas en /tableta y la BD
-- suma lo reportado en produccion_taller.piezas_hechas y mueve el estado. Los tableros
-- de esos talleres ya no muestran Iniciar / Completar salvo al admin primario, pero el
-- permiso de la tabla (RLS "edicion") sigue dejando que la cuenta del taller o quien
-- edita la orden cambie el estado o las piezas directamente por la API. Este trigger lo
-- impide en la propia BD:
--
--  - Columnas protegidas: estado, estado_id y piezas_hechas.
--  - Talleres protegidos: sublimacion, corte, costura y bordado (Diseño no cambia: la
--    diseñadora sigue moviendo sus tarjetas).
--  - Se permite el cambio cuando:
--      1. Viene del recálculo de la tableta (private.recalcular_piezas_taller marca la
--         transacción con la variable erp.avance_tableta; la app no puede ponerla: la
--         API solo expone funciones del esquema public).
--      2. Lo hace el administrador primario (corrección manual).
--      3. No hay usuario de la app (mantenimiento desde el editor SQL o scripts).
--  - Lo demás de la fila (responsable, observaciones, fechas) se sigue editando igual;
--    tampoco cambian el alta y la baja de trabajos al crear o editar una orden.
--
-- Depende de reporte_produccion.sql (columna piezas_hechas y la función de recálculo)
-- y de private.current_user_role() (rls_por_rol.sql). Se puede correr varias veces.
-- =============================================================================

-- ----------------------------------------------------------------- 1. el trigger
create or replace function private.proteger_avance_taller()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_taller text;
begin
  if new.estado is not distinct from old.estado
     and new.estado_id is not distinct from old.estado_id
     and new.piezas_hechas is not distinct from old.piezas_hechas then
    return new;
  end if;

  select t.nombre into v_taller from public.talleres t where t.id = new.taller_id;
  if v_taller is null or v_taller not in ('sublimacion', 'corte', 'costura', 'bordado') then
    return new;
  end if;

  if coalesce(current_setting('erp.avance_tableta', true), '') = 'on'
     or (select auth.uid()) is null
     or (select private.current_user_role()) = 'admin_primario' then
    return new;
  end if;

  raise exception 'El avance de % se registra en la tableta del taller; solo el administrador primario puede corregirlo a mano.',
    case v_taller when 'sublimacion' then 'Sublimación' when 'corte' then 'Corte'
                  when 'costura' then 'Costura' else 'Bordado' end
    using errcode = '42501', hint = 'avance_tableta';
end;
$$;

drop trigger if exists trg_proteger_avance_taller on public.produccion_taller;
create trigger trg_proteger_avance_taller
  before update of estado, estado_id, piezas_hechas on public.produccion_taller
  for each row execute function private.proteger_avance_taller();

-- ------------------------------------------- 2. el recálculo de la tableta se identifica
-- Igual que en reporte_produccion.sql, más la marca erp.avance_tableta alrededor del
-- update (solo dura ese update: se apaga enseguida para no abrir la puerta al resto de
-- la transacción).
create or replace function private.recalcular_piezas_taller(p_pt uuid)
returns void
language plpgsql security definer set search_path = ''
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

revoke execute on function private.proteger_avance_taller() from public, anon, authenticated;
