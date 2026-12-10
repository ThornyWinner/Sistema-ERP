-- =====================================================================
-- probar_diseno_calificacion_cliente.sql — Prueba de sql/diseno_calificacion_cliente.sql
-- (NO deja datos)
-- =====================================================================
-- Ejecútalo en el SQL Editor DESPUÉS de aplicar diseno_calificacion_cliente.sql (elige
-- "Run without RLS": la tabla `resultados` es temporal). Toma un boceto enviado con su
-- enlace vigente y, como el cliente (sin sesión):
--   1   antes de aprobar no se puede calificar;
--   2   aprueba desde el enlace y ya se puede calificar;
--   3   no acepta 6 estrellas;
--   4   califica con 2 estrellas y un comentario;
--   5   no puede calificar dos veces;
--   6   llegan los avisos al vendedor y al administrador principal (por ser 2 estrellas);
--   7   el vendedor ve la calificación en la estadística; un taller no;
--   8   un diseño aprobado hace más de 30 días ya no se califica.
-- Termina SIEMPRE con el error "PRUEBA TERMINADA (no se guardó nada)", que deshace todo.
-- Ninguna línea debe decir "(mal)".
-- =====================================================================
begin;

create temp table resultados (n serial, prueba text, resultado text) on commit drop;
grant all on resultados to authenticated, anon;
grant usage on sequence resultados_n_seq to authenticated, anon;

-- Boceto pendiente de respuesta con enlace vigente (orden no cancelada).
select set_config('prueba.token', e.token::text, true),
       set_config('prueba.propuesta', p.id::text, true),
       set_config('prueba.folio', o.folio, true),
       set_config('prueba.vendedor', case when u.auth_user_id is null then ''
                                          else json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text end, true),
       set_config('prueba.vendedor_id', coalesce(o.vendedor_id::text, ''), true)
from public.enlaces_aprobacion e
join public.propuestas_diseno p on p.id = e.propuesta_id
join public.ordenes o on o.id = p.orden_id
left join public.estados_orden eo on eo.id = o.estado_id
left join public.usuarios u on u.id = o.vendedor_id and u.estado = 'activo' and u.auth_user_id is not null
where p.estado in ('por_enviar', 'enviada') and e.url_expira > now() and coalesce(eo.nombre, '') <> 'Cancelada'
order by u.auth_user_id is null, p.subida_at desc
limit 1;

-- Otro diseño aprobado con enlace: se hace «viejo» para la prueba 8.
select set_config('prueba.token_viejo', e.token::text, true)
from public.enlaces_aprobacion e join public.propuestas_diseno p on p.id = e.propuesta_id
where p.estado = 'aprobada' and p.id::text <> current_setting('prueba.propuesta', true)
limit 1;
update public.propuestas_diseno p
set respuesta_registrada_at = now() - interval '31 days', calificacion = null
from public.enlaces_aprobacion e
where e.propuesta_id = p.id and e.token::text = current_setting('prueba.token_viejo', true);

select set_config('prueba.taller', json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text, true)
from public.usuarios u join public.roles r on r.id = u.rol_id
where r.nombre in ('bordador', 'sublimador', 'costurera', 'cortador') and u.estado = 'activo' and u.auth_user_id is not null limit 1;

do $p$
begin
  if coalesce(current_setting('prueba.token', true), '') = '' then
    raise exception 'No hay un boceto enviado con enlace vigente para probar (envía uno desde la orden)';
  end if;
end;
$p$;

-- ===================================================================== el cliente
set local role anon;
do $t$
declare
  v_token uuid := current_setting('prueba.token')::uuid;
  c jsonb;
begin
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);

  -- 1
  c := public.calificacion_diseno_publica(v_token);
  begin
    perform public.calificar_diseno_publico(v_token, 5, null);
    insert into resultados (prueba, resultado) values ('1 calificar antes de aprobar', '(mal) se permitió');
  exception when others then
    insert into resultados (prueba, resultado) values ('1 calificar antes de aprobar',
      case when (c ->> 'puede')::boolean is false then 'ok (' || sqlerrm || ')' else '(mal) decía que sí se puede' end);
  end;

  -- 2
  perform public.responder_propuesta_publica(v_token, true, 'Cliente de Prueba', null);
  c := public.calificacion_diseno_publica(v_token);
  insert into resultados (prueba, resultado) values ('2 aprobado, ya se puede calificar',
    case when (c ->> 'puede')::boolean then 'ok' else '(mal) ' || c::text end);

  -- 3
  begin
    perform public.calificar_diseno_publico(v_token, 6, null);
    insert into resultados (prueba, resultado) values ('3 seis estrellas', '(mal) se permitió');
  exception when others then
    insert into resultados (prueba, resultado) values ('3 seis estrellas', 'ok (' || sqlerrm || ')');
  end;

  -- 4
  perform public.calificar_diseno_publico(v_token, 2, 'El logo quedó pequeño en la versión final.');
  c := public.calificacion_diseno_publica(v_token);
  insert into resultados (prueba, resultado) values ('4 califica con 2 estrellas',
    case when (c ->> 'estrellas')::int = 2 and not (c ->> 'puede')::boolean then 'ok' else '(mal) ' || c::text end);

  -- 5
  begin
    perform public.calificar_diseno_publico(v_token, 5, null);
    insert into resultados (prueba, resultado) values ('5 calificar dos veces', '(mal) se permitió');
  exception when others then
    insert into resultados (prueba, resultado) values ('5 calificar dos veces', 'ok (' || sqlerrm || ')');
  end;

  -- 8
  if coalesce(current_setting('prueba.token_viejo', true), '') = '' then
    insert into resultados (prueba, resultado) values ('8 aprobado hace más de 30 días', 'ok (no hay otro aprobado con enlace; se omite)');
  else
    c := public.calificacion_diseno_publica(current_setting('prueba.token_viejo')::uuid);
    insert into resultados (prueba, resultado) values ('8 aprobado hace más de 30 días',
      case when not (c ->> 'puede')::boolean then 'ok (ya no se califica)' else '(mal) ' || c::text end);
  end if;
end;
$t$;
reset role;

-- ===================================================================== 6 avisos
insert into resultados (prueba, resultado)
select '6 avisos de la calificación',
       case when (bool_or(n.destinatario_id::text = current_setting('prueba.vendedor_id'))
                  or current_setting('prueba.vendedor') = '')
             and bool_or(r.nombre = 'admin_primario')
            then 'ok (' || count(*) || ' avisos: ' || min(n.titulo) || ')' else '(mal) ' || count(*) || ' avisos' end
from public.notificaciones n
join public.usuarios u on u.id = n.destinatario_id
join public.roles r on r.id = u.rol_id
where n.titulo like 'El cliente calificó el diseño: ' || current_setting('prueba.folio') || '%'
  and n.created_at = now();

-- ===================================================================== 7 estadística
set local role authenticated;
do $t$
declare
  c jsonb;
begin
  if current_setting('prueba.vendedor') = '' then
    insert into resultados (prueba, resultado) values ('7a el vendedor ve la calificación', 'ok (la orden no tiene vendedor activo; se omite)');
  else
    perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
    c := public.calificaciones_diseno(current_date - 1, current_date + 1);
    insert into resultados (prueba, resultado) values ('7a el vendedor ve la calificación',
      case when exists (select 1 from jsonb_array_elements(c -> 'ultimas') x
                        where x ->> 'folio' = current_setting('prueba.folio') and (x ->> 'estrellas')::int = 2)
           then 'ok (promedio ' || (c ->> 'promedio') || ', ' || (c ->> 'calificadas') || ' calificados)' else '(mal) ' || c::text end);
  end if;

  if coalesce(current_setting('prueba.taller', true), '') <> '' then
    perform set_config('request.jwt.claims', current_setting('prueba.taller'), true);
    begin
      perform public.calificaciones_diseno(current_date - 1, current_date + 1);
      insert into resultados (prueba, resultado) values ('7b un taller ve la estadística', '(mal) se permitió');
    exception when insufficient_privilege then
      insert into resultados (prueba, resultado) values ('7b un taller ve la estadística', 'ok (sin permiso)');
    end;
  end if;
end;
$t$;
reset role;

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
