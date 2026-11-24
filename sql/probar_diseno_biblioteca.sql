-- =====================================================================
-- probar_diseno_biblioteca.sql — Prueba de sql/diseno_biblioteca_fichas.sql (NO deja datos)
-- =====================================================================
-- Ejecútalo en el SQL Editor DESPUÉS de aplicar diseno_biblioteca_fichas.sql (elige
-- "Run without RLS": la tabla `resultados` es temporal). Usa un producto que pasa por
-- Diseño de una orden con cliente y vendedor activo. Termina SIEMPRE con el error
-- "PRUEBA TERMINADA (no se guardó nada)", que deshace todo. No sube archivos.
-- Ninguna línea debe decir "(mal)".
-- =====================================================================
begin;

create temp table resultados (n serial, prueba text, resultado text) on commit drop;
grant all on resultados to authenticated;
grant usage on sequence resultados_n_seq to authenticated;

select set_config('prueba.detalle', d.id::text, true),
       set_config('prueba.orden', o.id::text, true),
       set_config('prueba.cliente', o.cliente_id::text, true),
       set_config('prueba.vendedor', json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text, true)
from public.produccion_taller pt
join public.talleres t on t.id = pt.taller_id and t.nombre = 'diseno'
join public.orden_detalles d on d.id = pt.orden_detalle_id
join public.ordenes o on o.id = d.orden_id and o.cliente_id is not null
join public.usuarios u on u.id = o.vendedor_id and u.estado = 'activo' and u.auth_user_id is not null
join public.roles r on r.id = u.rol_id and r.nombre = 'vendedor'
order by o.folio limit 1;

select set_config('prueba.disenador', json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text, true)
from public.usuarios u join public.roles r on r.id = u.rol_id
where r.nombre = 'disenador' and u.estado = 'activo' and u.auth_user_id is not null
order by u.nombre limit 1;

select set_config('prueba.bordador', coalesce(
  (select json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text
   from public.usuarios u join public.roles r on r.id = u.rol_id
   where r.nombre = 'bordador' and u.estado = 'activo' and u.auth_user_id is not null
   order by u.nombre limit 1), ''), true);

set local role authenticated;

do $t$
declare
  v_det uuid := current_setting('prueba.detalle')::uuid;
  v_ord uuid := current_setting('prueba.orden')::uuid;
  v_cli uuid := current_setting('prueba.cliente')::uuid;
  v_logo uuid := gen_random_uuid();
  v_prop uuid;
  v_nueva uuid;
  cnt int;
  v jsonb;
begin
  ------------------------------------------------------------ 1. vendedor no da de alta logos
  perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
  begin
    insert into public.logos_cliente (id, cliente_id, nombre) values (gen_random_uuid(), v_cli, 'Prueba');
    insert into resultados (prueba, resultado) values ('1 vendedor crea logo', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('1 vendedor crea logo', 'bloqueado (bien)');
  end;

  ------------------------------------------------------------ 2. diseñador crea logo
  perform set_config('request.jwt.claims', current_setting('prueba.disenador'), true);
  insert into public.logos_cliente (id, cliente_id, nombre, tecnica, ubicacion, ancho_cm, alto_cm, hilos, puntadas,
                                    archivo_ponchado, archivo_ponchado_nombre)
  values (v_logo, v_cli, 'Logo pecho PRUEBA', 'bordado', 'pecho_izq', 9, 4.5, array['Madeira 1147'], 8500,
          v_cli || '/' || v_logo || '/ponchado-1.dst', 'logo.dst');
  select count(*) into cnt from public.logos_cliente where id = v_logo and creado_por is not null;
  insert into resultados (prueba, resultado) values ('2 diseñador crea logo', case when cnt = 1 then 'creado (bien)' else 'NO (mal)' end);

  begin
    update public.logos_cliente set archivo_vista = 'otra/carpeta/x.png' where id = v_logo;
    insert into resultados (prueba, resultado) values ('3 ruta fuera de la carpeta', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('3 ruta fuera de la carpeta', 'bloqueada (bien)');
  end;

  ------------------------------------------------------------ 4. ligar y ficha
  perform public.vincular_logo(v_det, v_logo);
  select count(*) into cnt from public.orden_detalle_logos where orden_detalle_id = v_det and logo_id = v_logo;
  insert into resultados (prueba, resultado) values ('4 diseñador liga logo', case when cnt = 1 then 'ligado (bien)' else 'NO (mal)' end);

  perform public.guardar_ficha_tecnica(v_det, 'Dry-fit 150 g', 'Cortar CH a XL', null, 'Respaldo tear-away', null);
  select count(*) into cnt from public.fichas_tecnicas where orden_detalle_id = v_det and tela = 'Dry-fit 150 g';
  insert into resultados (prueba, resultado) values ('5 diseñador guarda ficha', case when cnt = 1 then 'guardada (bien)' else 'NO (mal)' end);

  ------------------------------------------------------------ 6. vendedor ve, no edita ficha
  perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
  select count(*) into cnt from public.logos_cliente where id = v_logo;
  insert into resultados (prueba, resultado) values ('6 vendedor ve el logo', case when cnt = 1 then 'lo ve (bien)' else 'NO (mal)' end);
  begin
    perform public.guardar_ficha_tecnica(v_det, 'x', null, null, null, null);
    insert into resultados (prueba, resultado) values ('7 vendedor edita ficha', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('7 vendedor edita ficha', 'bloqueado (bien)');
  end;

  ------------------------------------------------------------ 8. repetir: copia logos
  insert into public.ordenes (folio, cliente_id, vendedor_id, fecha_creacion, fecha_entrega, subtotal, total, anticipo)
  select 'PRUEBA-REP', cliente_id, vendedor_id, current_date, current_date + 7, 0, 0, 0 from public.ordenes where id = v_ord
  returning id into v_nueva;
  insert into public.orden_detalles (orden_id, producto_id, variante_id, cantidad, precio_unitario, descripcion, color, talla)
  select v_nueva, producto_id, variante_id, 1, 0, descripcion, color, talla from public.orden_detalles where id = v_det;
  cnt := public.copiar_logos_orden(v_ord, v_nueva);
  insert into resultados (prueba, resultado) values ('8 repetir copia logos', format('%s logo(s) %s', cnt, case when cnt >= 1 then '(bien)' else '(mal)' end));

  ------------------------------------------------------------ 9. bordador ve el logo ligado (si hay bordador)
  if current_setting('prueba.bordador') <> '' then
    perform set_config('request.jwt.claims', current_setting('prueba.bordador'), true);
    select count(*) into cnt from public.logos_cliente where id = v_logo;
    insert into resultados (prueba, resultado) values ('9 bordador y el logo',
      case when cnt = 0 or exists (select 1 from public.orden_detalle_logos l where l.logo_id = v_logo and private.taller_ve_orden(l.orden_id))
           then format('ve %s: solo si la orden pasa por Bordado (bien)', cnt) else 've un logo ajeno (mal)' end);
  end if;

  ------------------------------------------------------------ 10. aviso de 48 h
  reset role;
  insert into public.propuestas_diseno (orden_id, orden_detalle_id, version, archivo_path, estado, enviada_at, subida_at)
  values (v_ord, v_det, 900, v_ord || '/' || v_det || '/prueba.png', 'enviada', now() - interval '50 hours', now() - interval '60 hours')
  returning id into v_prop;
  perform private.recordatorios_bocetos();
  select count(*) into cnt from public.avisos_boceto where propuesta_id = v_prop and tipo = '48h';
  insert into resultados (prueba, resultado) values ('10 aviso a las 48 h', case when cnt = 1 then 'avisado (bien)' else 'NO (mal)' end);
  perform private.recordatorios_bocetos();
  select count(*) into cnt from public.avisos_boceto where propuesta_id = v_prop;
  insert into resultados (prueba, resultado) values ('11 no repite el aviso', case when cnt = 1 then 'una vez (bien)' else 'repetido (mal)' end);

  ------------------------------------------------------------ 12. estadísticas
  set local role authenticated;
  perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
  v := public.estadisticas_diseno(current_date - 90, current_date);
  insert into resultados (prueba, resultado) values ('12 estadísticas', format('esperando %s, +48h %s %s',
    v->'resumen'->>'esperando', v->'resumen'->>'esperando_48h',
    case when (v->'resumen'->>'esperando_48h')::int >= 1 then '(bien)' else '(mal)' end));

  raise exception E'PRUEBA TERMINADA (no se guardó nada). Resultados:
%',
    (select string_agg(prueba || ' → ' || resultado, E'
' order by n) from resultados);
end
$t$;
