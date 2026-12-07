-- diseno_agrupar_tallas.sql — Las tallas de una misma prenda se diseñan una sola vez.
--
-- Una orden trae una partida por talla (o por corte: Dama / Caballero) de la misma prenda
-- y color. Para Diseño es UN solo trabajo. Este script define el «grupo de diseño»:
-- las partidas de la misma orden que pasan por Diseño y comparten prenda + color
-- (misma limpieza que src/app/lib/grupoDiseno.ts). La app guarda el trabajo (boceto,
-- logos, revisión, archivos finales) en una partida del grupo y aquí las reglas lo
-- buscan en todo el grupo:
--   - Diseño se completa si alguna partida del grupo tiene el boceto aprobado y la
--     revisión técnica completa, y no hay errores de taller abiertos en ninguna.
--   - El archivo final para Sublimación / Corte / Bordado vale para todo el grupo.
--   - Un error reportado desde la tableta en cualquier talla regresa a Diseño todo el grupo.
--   - El cronómetro se cierra al completar cualquier partida del grupo.
--   - Las puntadas (Bordado, carga de talleres, bono) salen de los logos del grupo.
-- Una partida sin hermanas se comporta igual que antes.
--
-- Requiere: aprobacion_disenos.sql, aprobacion_enlace_revision.sql,
-- diseno_archivos_estampado.sql, diseno_marcas_errores_tiempos.sql y bordado_mejoras.sql.
-- Se puede ejecutar más de una vez.

-- ------------------------------------------------------------------ 1. grupo de diseño
-- Clave de la prenda: nombre capturado (o del catálogo) + color de la variante (o el
-- capturado), sin espacios de sobra y en minúsculas.
create or replace function private.clave_prenda_diseno(p_descripcion text, p_producto text, p_color_variante text, p_color text)
returns text
language sql
immutable
set search_path = ''
as $$
  select lower(regexp_replace(btrim(coalesce(nullif(p_descripcion, ''), p_producto, 'Producto')), '\s+', ' ', 'g'))
         || '|' ||
         lower(regexp_replace(btrim(coalesce(nullif(p_color_variante, ''), nullif(p_color, ''), '')), '\s+', ' ', 'g'))
$$;

-- Partidas del mismo grupo de diseño que p_detalle, con ella primero. Si la partida no
-- pasa por Diseño, solo ella. Null si la partida no existe.
create or replace function private.grupo_diseno(p_detalle uuid)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  with partidas as (
    select d.id, d.created_at,
           private.clave_prenda_diseno(d.descripcion, p.nombre, v.color, d.color) as clave,
           exists (select 1 from public.produccion_taller pt
                   join public.talleres t on t.id = pt.taller_id
                   where pt.orden_detalle_id = d.id and t.nombre = 'diseno') as en_diseno
    from public.orden_detalles d
    left join public.productos p on p.id = d.producto_id
    left join public.variantes_producto v on v.id = d.variante_id
    where d.orden_id = (select x.orden_id from public.orden_detalles x where x.id = p_detalle)
  ),
  yo as (select clave, en_diseno from partidas where id = p_detalle)
  select array_agg(pr.id order by (pr.id = p_detalle) desc, pr.created_at, pr.id)
  from partidas pr, yo
  where pr.id = p_detalle
     or (yo.en_diseno and pr.en_diseno and pr.clave = yo.clave)
$$;

-- ------------------------------------------------------------------ 2. reglas por grupo
-- Boceto aprobado y revisión técnica: basta con que estén en alguna partida del grupo.
create or replace function private.exigir_diseno_aprobado()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rol text := private.current_user_role();
  v_grupo uuid[];
begin
  if new.estado = 'completed'
     and old.estado is distinct from 'completed'
     and v_rol is not null
     and v_rol <> 'admin_primario'
     and exists (select 1 from public.talleres t where t.id = new.taller_id and t.nombre = 'diseno') then
    v_grupo := coalesce(private.grupo_diseno(new.orden_detalle_id), array[new.orden_detalle_id]);
    if not exists (select 1 from public.propuestas_diseno p
                   where p.orden_detalle_id = any(v_grupo) and p.estado = 'aprobada') then
      raise exception 'El cliente aún no aprueba el diseño: sube el boceto y que el vendedor registre su aprobación'
        using errcode = 'check_violation';
    end if;
    if not exists (select 1 from unnest(v_grupo) g(id) where private.revision_completa(g.id)) then
      raise exception 'Falta la revisión técnica del archivo final (curvas, escala, espejo, ponchado…): ábrela en la tarjeta de Diseño'
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$$;

-- Errores de taller abiertos en cualquier talla del grupo.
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
     where orden_detalle_id = any(coalesce(private.grupo_diseno(new.orden_detalle_id), array[new.orden_detalle_id]))
       and estado = 'abierto';
    if v_n > 0 then
      raise exception 'Hay % error(es) reportado(s) por el taller sin resolver: corrígelos y márcalos como resueltos en la tarjeta', v_n
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$$;

-- Talleres (de esta partida) sin archivo final en ninguna partida del grupo.
create or replace function private.talleres_sin_archivo_final(p_detalle uuid)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  with g as (select unnest(coalesce(private.grupo_diseno(p_detalle), array[p_detalle])) as id)
  select coalesce(array_agg(t.nombre order by array_position(array['sublimacion', 'corte', 'bordado'], t.nombre)), '{}')
  from public.produccion_taller pt
  join public.talleres t on t.id = pt.taller_id
  where pt.orden_detalle_id = p_detalle
    and t.nombre in ('sublimacion', 'corte', 'bordado')
    and not exists (select 1 from public.archivos_produccion a
                    where a.orden_detalle_id in (select id from g) and t.nombre = any(a.talleres))
    and not (t.nombre = 'bordado' and exists (
               select 1 from public.orden_detalle_logos ol
               join public.logos_cliente l on l.id = ol.logo_id
               where ol.orden_detalle_id in (select id from g) and l.archivo_ponchado is not null))
$$;

-- Cronómetros abiertos de cualquier partida del grupo se cierran al completar.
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
     where orden_detalle_id = any(coalesce(private.grupo_diseno(new.orden_detalle_id), array[new.orden_detalle_id]))
       and fin is null;
  end if;
  return null;
end;
$$;

-- Puntadas de la partida: las de los logos de bordado ligados a la primera partida del
-- grupo que los tenga (la propia primero).
create or replace function private.puntadas_detalle(p_detalle uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select (select nullif(sum(l.puntadas), 0)::integer
          from public.orden_detalle_logos x
          join public.logos_cliente l on l.id = x.logo_id
          where x.orden_detalle_id = g.id and l.tecnica = 'bordado' and l.puntadas > 0)
  from unnest(coalesce(private.grupo_diseno(p_detalle), array[p_detalle])) with ordinality g(id, n)
  where exists (select 1 from public.orden_detalle_logos x
                join public.logos_cliente l on l.id = x.logo_id
                where x.orden_detalle_id = g.id and l.tecnica = 'bordado' and l.puntadas > 0)
  order by g.n
  limit 1
$$;

-- ------------------------------------------------------------------ 3. error de taller
-- reportar_error_diseno() regresa a Diseño la partida del reporte; esto regresa también
-- las demás tallas del grupo que ya estaban terminadas.
create or replace function private.reabrir_grupo_por_error()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.estado = 'abierto' then
    update public.produccion_taller pt
       set estado = 'in-progress',
           estado_id = coalesce((select e.id from public.estados_produccion e where e.nombre = 'En proceso'), pt.estado_id),
           fecha_fin = null
      from public.talleres t
     where t.id = pt.taller_id and t.nombre = 'diseno'
       and pt.orden_detalle_id = any(coalesce(private.grupo_diseno(new.orden_detalle_id), array[new.orden_detalle_id]))
       and pt.orden_detalle_id <> new.orden_detalle_id
       and pt.estado = 'completed';
  end if;
  return null;
end;
$$;

drop trigger if exists trg_errores_diseno_reabrir_grupo on public.errores_diseno;
create trigger trg_errores_diseno_reabrir_grupo
  after insert on public.errores_diseno
  for each row execute function private.reabrir_grupo_por_error();

-- ------------------------------------------------------------------ 4. permisos
revoke all on function private.clave_prenda_diseno(text, text, text, text) from public, anon;
revoke all on function private.grupo_diseno(uuid) from public, anon;
grant execute on function private.clave_prenda_diseno(text, text, text, text) to authenticated;
grant execute on function private.grupo_diseno(uuid) to authenticated;
