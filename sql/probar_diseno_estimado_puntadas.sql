-- =====================================================================
-- probar_diseno_estimado_puntadas.sql — Prueba de sql/diseno_estimado_puntadas.sql
-- (NO deja datos)
-- =====================================================================
-- Ejecútalo en el SQL Editor DESPUÉS de aplicar diseno_estimado_puntadas.sql (elige
-- "Run without RLS": la tabla `resultados` es temporal). Crea cinco logos de bordado de
-- prueba con puntadas reales y cobertura (400 puntadas por cm² cubierto) y uno solo con
-- estimado, y revisa:
--   1   la tabla no acepta una cobertura mayor a 1;
--   2   Diseño ve la base ajustada (400 si hay pocas muestras reales además de las de prueba);
--   3   Diseño ve la comparación estimado vs. real con su diferencia;
--   4   el vendedor ve la base, pero no la comparación;
--   5   sin sesión no se puede consultar;
--   6   un producto con un logo solo estimado: la planeación usa el estimado, el contador
--       de máquinas y el bono (puntadas reales) no;
--   7   la carga de talleres y la mano de obra usan la planeación; el bono y el contador no.
-- Termina SIEMPRE con el error "PRUEBA TERMINADA (no se guardó nada)", que deshace todo.
-- Ninguna línea debe decir "(mal)".
-- =====================================================================
begin;

create temp table resultados (n serial, prueba text, resultado text) on commit drop;
grant all on resultados to authenticated, anon;
grant usage on sequence resultados_n_seq to authenticated, anon;

-- Un producto sin logos (ni en sus tallas agrupadas) de una orden con vendedor activo.
select set_config('prueba.detalle', d.id::text, true),
       set_config('prueba.orden', o.id::text, true),
       set_config('prueba.cliente', o.cliente_id::text, true),
       set_config('prueba.vendedor', json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text, true)
from public.orden_detalles d
join public.ordenes o on o.id = d.orden_id and o.cliente_id is not null
join public.usuarios u on u.id = o.vendedor_id and u.estado = 'activo' and u.auth_user_id is not null
-- grupo_diseno da el producto solo o con sus tallas agrupadas: ninguno debe tener logos.
where not exists (select 1 from public.orden_detalle_logos x
                  where x.orden_detalle_id = any(coalesce(private.grupo_diseno(d.id), array[d.id])))
order by o.fecha_creacion desc
limit 1;

select set_config('prueba.disenador', json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text, true)
from public.usuarios u join public.roles r on r.id = u.rol_id
where r.nombre = 'disenador' and u.estado = 'activo' and u.auth_user_id is not null
limit 1;

select set_config('prueba.muestras_previas', count(*)::text, true)
from public.logos_cliente l
where l.tecnica = 'bordado' and l.puntadas >= 500 and l.cobertura is not null and l.ancho_cm > 0 and l.alto_cm > 0;

do $p$
begin
  if coalesce(current_setting('prueba.detalle', true), '') = '' then
    raise exception 'No hay un producto sin logos de una orden con vendedor activo para probar';
  end if;
  if coalesce(current_setting('prueba.disenador', true), '') = '' then
    raise exception 'No hay un diseñador activo para probar';
  end if;
end;
$p$;

-- Cinco logos con ponchado real: 10 × 5 cm, cobertura 0.5 → 25 cm² × 400 = 10,000.
-- El primero tenía un estimado de 9,000 (−10 %).
insert into public.logos_cliente (cliente_id, nombre, tecnica, ancho_cm, alto_cm, puntadas, cobertura,
                                  puntadas_estimadas, estimado_base, estimado_at)
select current_setting('prueba.cliente')::uuid, '[Prueba estimado] Logo ' || g, 'bordado', 10, 5, 10000, 0.5,
       case when g = 1 then 9000 end, case when g = 1 then 360 end, case when g = 1 then now() end
from generate_series(1, 5) g;

-- Uno sin ponchado, solo con estimado, ligado al producto.
with l as (
  insert into public.logos_cliente (cliente_id, nombre, tecnica, ancho_cm, alto_cm, cobertura,
                                    puntadas_estimadas, estimado_base, estimado_at)
  values (current_setting('prueba.cliente')::uuid, '[Prueba estimado] Sin ponchado', 'bordado', 8, 5, 0.6, 9600, 400, now())
  returning id
)
insert into public.orden_detalle_logos (orden_detalle_id, logo_id, orden_id)
select current_setting('prueba.detalle')::uuid, l.id, current_setting('prueba.orden')::uuid from l;

-- 1
do $t$
begin
  begin
    update public.logos_cliente set cobertura = 1.5 where nombre = '[Prueba estimado] Logo 1';
    insert into resultados (prueba, resultado) values ('1 cobertura mayor a 1', '(mal) se permitió');
  exception when check_violation then
    insert into resultados (prueba, resultado) values ('1 cobertura mayor a 1', 'ok (rechazada)');
  end;
end;
$t$;

set local role authenticated;
do $t$
declare
  v jsonb;
  v_previas integer := current_setting('prueba.muestras_previas')::integer;
  v_fila jsonb;
begin
  -- 2 y 3
  perform set_config('request.jwt.claims', current_setting('prueba.disenador'), true);
  v := public.calibracion_puntadas();
  insert into resultados (prueba, resultado) values ('2 Diseño ve la base ajustada',
    case when (v ->> 'muestras')::int >= 5
              and (v_previas > 4 or (v ->> 'base')::numeric = 400)
         then 'ok (base ' || (v ->> 'base') || ' con ' || (v ->> 'muestras') || ' muestras; ' || v_previas || ' eran previas)'
         else '(mal) ' || v::text end);

  select x into v_fila from jsonb_array_elements(v -> 'comparaciones') x where x ->> 'nombre' = '[Prueba estimado] Logo 1';
  insert into resultados (prueba, resultado) values ('3 Diseño ve estimado vs. real',
    case when (v_fila ->> 'estimado')::int = 9000 and (v_fila ->> 'real')::int = 10000 and (v_fila ->> 'diferencia_pct')::int = -10
         then 'ok (' || v_fila::text || ')' else '(mal) ' || coalesce(v_fila::text, 'no aparece') end);

  -- 4
  perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
  v := public.calibracion_puntadas();
  insert into resultados (prueba, resultado) values ('4 el vendedor ve la base pero no la comparación',
    case when (v ->> 'base') is not null and jsonb_array_length(v -> 'comparaciones') = 0
         then 'ok (base ' || (v ->> 'base') || ')' else '(mal) ' || v::text end);
end;
$t$;
reset role;

-- 5
set local role anon;
do $t$
begin
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  begin
    perform public.calibracion_puntadas();
    insert into resultados (prueba, resultado) values ('5 sin sesión', '(mal) se permitió');
  exception when insufficient_privilege then
    insert into resultados (prueba, resultado) values ('5 sin sesión', 'ok (sin permiso)');
  end;
end;
$t$;
reset role;
select set_config('request.jwt.claims', '{}', true);

-- 6
insert into resultados (prueba, resultado)
select '6 planeación con el estimado; reales sin él',
       case when private.puntadas_planeacion(current_setting('prueba.detalle')::uuid) = 9600
                 and private.puntadas_detalle(current_setting('prueba.detalle')::uuid) is null
            then 'ok (planeación 9,600; reales ninguna)'
            else '(mal) planeación ' || coalesce(private.puntadas_planeacion(current_setting('prueba.detalle')::uuid)::text, 'null')
                 || ', reales ' || coalesce(private.puntadas_detalle(current_setting('prueba.detalle')::uuid)::text, 'null') end;

-- 7
insert into resultados (prueba, resultado)
select '7 quién usa el estimado',
       case when position('puntadas_planeacion' in pg_get_functiondef('private.carga_talleres()'::regprocedure)) > 0
                 and position('puntadas_planeacion' in pg_get_functiondef('private.mano_obra_partidas(uuid[])'::regprocedure)) > 0
                 and position('puntadas_planeacion' in pg_get_functiondef('public.produccion_puntadas_empleados(date, date)'::regprocedure)) = 0
                 and position('puntadas_planeacion' in pg_get_functiondef('public.estado_maquinas_bordado()'::regprocedure)) = 0
            then 'ok (carga y mano de obra sí; bono y máquinas no)'
            else '(mal) revisar las definiciones' end;

-- ===================================================================== resultado
do $t$
declare
  r record;
  txt text := '';
begin
  for r in select * from resultados order by n loop
    txt := txt || E'\n' || r.prueba || ': ' || r.resultado;
  end loop;
  raise exception E'PRUEBA TERMINADA (no se guardó nada)%', txt;
end;
$t$;
