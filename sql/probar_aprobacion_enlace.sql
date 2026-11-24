-- =====================================================================
-- probar_aprobacion_enlace.sql — Prueba de sql/aprobacion_enlace_revision.sql (NO deja datos)
-- =====================================================================
-- Ejecútalo en el SQL Editor DESPUÉS de aplicar aprobacion_enlace_revision.sql (elige
-- "Run without RLS": la tabla `resultados` es temporal). Recorre: el vendedor crea el
-- enlace, el cliente (sin sesión) lo abre, valida campos y aprueba; Diseño no puede
-- terminar sin la revisión técnica; una versión nueva invalida la revisión y el enlace
-- viejo avisa que hay versión nueva. Termina SIEMPRE con el error
-- "PRUEBA TERMINADA (no se guardó nada)", que deshace todo. No sube archivos.
-- Ninguna línea debe decir "(mal)".
-- =====================================================================
begin;

create temp table resultados (n serial, prueba text, resultado text) on commit drop;
grant all on resultados to authenticated, anon;
grant usage on sequence resultados_n_seq to authenticated, anon;

-- Producto que pasa por Diseño (sin terminar) de una orden de un vendedor activo.
select set_config('prueba.detalle', d.id::text, true),
       set_config('prueba.orden', o.id::text, true),
       set_config('prueba.vendedor', json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text, true)
from public.produccion_taller pt
join public.talleres t on t.id = pt.taller_id and t.nombre = 'diseno'
join public.orden_detalles d on d.id = pt.orden_detalle_id
join public.ordenes o on o.id = d.orden_id
join public.usuarios u on u.id = o.vendedor_id and u.estado = 'activo' and u.auth_user_id is not null
join public.roles r on r.id = u.rol_id and r.nombre = 'vendedor'
left join public.estados_orden eo on eo.id = o.estado_id
where pt.estado <> 'completed' and coalesce(eo.nombre, '') not in ('Cancelada', 'Entregada')
order by o.folio limit 1;

select set_config('prueba.disenador', json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text, true)
from public.usuarios u join public.roles r on r.id = u.rol_id
where r.nombre = 'disenador' and u.estado = 'activo' and u.auth_user_id is not null
order by u.nombre limit 1;

set local role authenticated;

do $t$
declare
  v_det uuid := current_setting('prueba.detalle')::uuid;
  v_ruta text := current_setting('prueba.orden') || '/' || current_setting('prueba.detalle') || '/prueba-enlace.png';
  v_url text;
  v jsonb;
  v_prop uuid;
  v_token uuid;
  v_token2 uuid;
  cnt int;
  st text;
  marcados text[];
begin
  ------------------------------------------------------------ diseñador sube v1, la marca en proceso
  perform set_config('request.jwt.claims', current_setting('prueba.disenador'), true);
  v := public.subir_propuesta_diseno(v_det, v_ruta, 'Prueba de enlace');
  v_prop := (v->>'id')::uuid;
  v_url := 'https://x.supabase.co/storage/v1/object/sign/disenos/' || v_ruta || '?token=abc';
  update public.produccion_taller pt set estado = 'in-progress'
  from public.talleres t where t.id = pt.taller_id and t.nombre = 'diseno' and pt.orden_detalle_id = v_det;

  ------------------------------------------------------------ 1. el diseñador no crea enlaces
  begin
    perform public.preparar_enlace_aprobacion(v_prop, v_url, 30 * 86400);
    insert into resultados (prueba, resultado) values ('1 diseñador crea enlace', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('1 diseñador crea enlace', 'bloqueado (bien)');
  end;

  ------------------------------------------------------------ 2-3. vendedor
  perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
  begin
    perform public.preparar_enlace_aprobacion(v_prop, 'https://otro.sitio/imagen.png', 30 * 86400);
    insert into resultados (prueba, resultado) values ('2 enlace de otro archivo', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('2 enlace de otro archivo', 'bloqueado (bien)');
  end;
  v_token := public.preparar_enlace_aprobacion(v_prop, v_url, 30 * 86400);
  perform public.marcar_propuesta_enviada(v_prop, 'mensaje');
  v_token2 := public.preparar_enlace_aprobacion(v_prop, v_url, 30 * 86400);
  insert into resultados (prueba, resultado) values ('3 vendedor crea y reenvía enlace',
    case when v_token is not null and v_token = v_token2 then 'mismo token al reenviar (bien)' else 'token distinto o nulo (mal)' end);
  perform set_config('prueba.token', v_token::text, true);
  perform set_config('prueba.prop', v_prop::text, true);
end;
$t$;

-- ------------------------------------------------------------ el cliente, sin sesión
reset role;
select set_config('request.jwt.claims', '', true);
set local role anon;

do $t$
declare
  v_token uuid := current_setting('prueba.token')::uuid;
  v jsonb;
begin
  v := public.propuesta_publica(v_token);
  insert into resultados (prueba, resultado) values ('4 cliente abre el enlace',
    case when v->>'pendiente' = 'true' and v->>'url' is not null then format('ve %s v%s (bien)', v->>'folio', v->>'version') else 'no lo ve (mal)' end);

  begin
    perform public.responder_propuesta_publica(v_token, true, ' ', null);
    insert into resultados (prueba, resultado) values ('5 aprobar sin nombre', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('5 aprobar sin nombre', 'bloqueado (bien)');
  end;
  begin
    perform public.responder_propuesta_publica(v_token, false, 'Ana López', '  ');
    insert into resultados (prueba, resultado) values ('6 cambios sin comentario', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('6 cambios sin comentario', 'bloqueado (bien)');
  end;
  begin
    perform public.responder_propuesta_publica(gen_random_uuid(), true, 'Ana López', null);
    insert into resultados (prueba, resultado) values ('7 token inventado', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('7 token inventado', 'bloqueado (bien)');
  end;

  v := public.responder_propuesta_publica(v_token, true, 'Ana López', 'Me gusta');
  insert into resultados (prueba, resultado) values ('8 cliente aprueba', coalesce(v->>'estado', '?') ||
    case when v->>'estado' = 'aprobada' then ' (bien)' else ' (mal)' end);

  begin
    perform public.responder_propuesta_publica(v_token, false, 'Ana López', 'Otro cambio');
    insert into resultados (prueba, resultado) values ('9 responder dos veces', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('9 responder dos veces', 'bloqueado (bien)');
  end;
end;
$t$;

reset role;

do $t$
declare
  v_prop uuid := current_setting('prueba.prop')::uuid;
  p public.propuestas_diseno%rowtype;
  cnt int;
begin
  select * into p from public.propuestas_diseno where id = v_prop;
  insert into resultados (prueba, resultado) values ('10 queda registrada',
    case when p.estado = 'aprobada' and p.respuesta_canal = 'enlace' and p.respuesta_quien = 'Ana López'
         then 'aprobada por enlace (bien)' else format('%s / %s (mal)', p.estado, p.respuesta_canal) end);
  select count(*) into cnt from public.enlaces_aprobacion where propuesta_id = v_prop and abierto_at is not null;
  insert into resultados (prueba, resultado) values ('11 registra que lo abrió', case when cnt = 1 then 'sí (bien)' else 'no (mal)' end);
  select count(*) into cnt from public.notificaciones
  where titulo like 'El cliente aprobó el diseño:%' and created_at >= now() - interval '1 minute';
  insert into resultados (prueba, resultado) values ('12 avisa al vendedor y a Diseño', format('%s aviso(s) %s', cnt, case when cnt >= 1 then '(bien)' else '(mal)' end));
end;
$t$;

-- ------------------------------------------------------------ revisión técnica (diseñador)
set local role authenticated;

do $t$
declare
  v_det uuid := current_setting('prueba.detalle')::uuid;
  v_token uuid := current_setting('prueba.token')::uuid;
  v_ruta text := current_setting('prueba.orden') || '/' || current_setting('prueba.detalle') || '/prueba-enlace-v2.png';
  v jsonb;
  cnt int;
  todos text[];
begin
  perform set_config('request.jwt.claims', current_setting('prueba.disenador'), true);

  -- 13. sin revisión no termina
  begin
    update public.produccion_taller pt set estado = 'completed'
    from public.talleres t where t.id = pt.taller_id and t.nombre = 'diseno' and pt.orden_detalle_id = v_det;
    get diagnostics cnt = row_count;
    insert into resultados (prueba, resultado) values ('13 completar sin revisión', case when cnt = 0 then 'no cambió (bien)' else 'NO BLOQUEÓ (mal)' end);
  exception when others then
    insert into resultados (prueba, resultado) values ('13 completar sin revisión', 'bloqueado (bien)');
  end;

  -- 14. revisión a medias
  v := public.revision_diseno(v_det);
  select array_agg(i->>'clave') into todos from jsonb_array_elements(v->'items') i;
  v := public.guardar_revision_diseno(v_det, todos[1:1], null);
  insert into resultados (prueba, resultado) values ('14 revisión a medias', format('faltan %s %s', v->>'faltan',
    case when (v->>'completa')::boolean = false and (v->>'faltan')::int = cardinality(todos) - 1 then '(bien)' else '(mal)' end));

  -- 15. claves inventadas no cuentan
  v := public.guardar_revision_diseno(v_det, array['inventada'], null);
  insert into resultados (prueba, resultado) values ('15 clave inventada', case when (v->>'faltan')::int = cardinality(todos) then 'ignorada (bien)' else 'la aceptó (mal)' end);

  -- 16. completa y termina
  v := public.guardar_revision_diseno(v_det, todos, 'Todo en orden');
  update public.produccion_taller pt set estado = 'completed'
  from public.talleres t where t.id = pt.taller_id and t.nombre = 'diseno' and pt.orden_detalle_id = v_det;
  get diagnostics cnt = row_count;
  insert into resultados (prueba, resultado) values ('16 completar con revisión',
    format('%s ítems, %s fila(s) %s', cardinality(todos), cnt, case when cnt = 1 and (v->>'completa')::boolean then '(bien)' else '(mal)' end));

  -- 17. una versión nueva invalida la revisión
  update public.produccion_taller pt set estado = 'in-progress'
  from public.talleres t where t.id = pt.taller_id and t.nombre = 'diseno' and pt.orden_detalle_id = v_det;
  perform public.subir_propuesta_diseno(v_det, v_ruta, 'Cambio');
  v := public.revision_diseno(v_det);
  insert into resultados (prueba, resultado) values ('17 versión nueva invalida revisión',
    case when (v->>'completa')::boolean = false and (v->>'aprobada')::boolean = false then 'hay que revisar otra vez (bien)' else 'sigue válida (mal)' end);
end;
$t$;

reset role;
select set_config('request.jwt.claims', '', true);
set local role anon;

do $t$
declare
  v jsonb := public.propuesta_publica(current_setting('prueba.token')::uuid);
begin
  insert into resultados (prueba, resultado) values ('18 enlace viejo avisa versión nueva',
    case when (v->>'hay_nueva')::boolean and v->>'url' is null then 'avisa y oculta la imagen (bien)' else 'no avisa (mal)' end);

  raise exception E'PRUEBA TERMINADA (no se guardó nada). Resultados:\n%',
    (select string_agg(prueba || ' → ' || resultado, E'\n' order by n) from resultados);
end;
$t$;
