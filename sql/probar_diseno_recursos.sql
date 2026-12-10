-- =====================================================================
-- probar_diseno_recursos.sql — Prueba de sql/diseno_recursos.sql (NO deja datos)
-- =====================================================================
-- Ejecútalo en el SQL Editor DESPUÉS de aplicar diseno_recursos.sql (elige "Run without
-- RLS": la tabla `resultados` es temporal). Simula los archivos en el bucket y revisa:
--   1   Diseño da de alta una fuente y un elemento (queda como quien lo subió);
--   2   no se registra un recurso cuyo archivo no se subió;
--   3   un elemento no lleva licencia y una fuente no lleva tipo de elemento;
--   4   Diseño edita y archiva, pero no cambia el archivo ni borra;
--   5   el admin secundario consulta pero no da de alta;
--   6   un vendedor no ve nada;
--   7   el bucket rechaza un .exe y a un vendedor;
--   8   el admin primario borra.
-- Termina SIEMPRE con el error "PRUEBA TERMINADA (no se guardó nada)", que deshace todo.
-- Ninguna línea debe decir "(mal)".
-- =====================================================================
begin;

create temp table resultados (n serial, prueba text, resultado text) on commit drop;
grant all on resultados to authenticated, anon;
grant usage on sequence resultados_n_seq to authenticated, anon;

-- Archivos «subidos» (solo el registro en storage; se deshace al final).
insert into storage.objects (bucket_id, name) values
  ('recursos_diseno', 'recursos/prueba-fuente.ttf'),
  ('recursos_diseno', 'recursos/prueba-casco.svg'),
  ('recursos_diseno', 'recursos/prueba-otra.ttf');

select set_config('prueba.' || r.nombre, json_build_object('sub', u.auth_user_id, 'role', 'authenticated')::text, true)
from (select distinct on (r.nombre) u.auth_user_id, r.nombre
      from public.usuarios u join public.roles r on r.id = u.rol_id
      where r.nombre in ('disenador', 'admin_secundario', 'vendedor', 'admin_primario')
        and u.estado = 'activo' and u.auth_user_id is not null
      order by r.nombre, u.created_at) u
join public.roles r on r.nombre = u.nombre;

do $p$
begin
  if coalesce(current_setting('prueba.disenador', true), '') = '' or coalesce(current_setting('prueba.admin_primario', true), '') = '' then
    raise exception 'Se necesitan un diseñador y un administrador principal activos para probar';
  end if;
end;
$p$;

set local role authenticated;
do $t$
declare
  v_fuente uuid;
  v_elem uuid;
  n integer;
begin
  -- 1
  perform set_config('request.jwt.claims', current_setting('prueba.disenador'), true);
  insert into public.recursos_diseno (categoria, nombre, licencia, formato, archivo_path, nombre_archivo, tamano)
  values ('fuente', 'Prueba Sans', 'libre', 'ttf', 'recursos/prueba-fuente.ttf', 'PruebaSans.ttf', 1000)
  returning id into v_fuente;
  insert into public.recursos_diseno (categoria, subcategoria, nombre, etiquetas, formato, archivo_path, nombre_archivo)
  values ('elemento', 'seguridad', 'Uso obligatorio de casco', array['casco', 'epp'], 'svg', 'recursos/prueba-casco.svg', 'casco.svg')
  returning id into v_elem;
  insert into resultados (prueba, resultado)
  select '1 Diseño da de alta fuente y elemento',
         case when count(*) = 2 and bool_and(r.subido_por = private.mi_usuario_id()) then 'ok' else '(mal)' end
  from public.recursos_diseno r where r.id in (v_fuente, v_elem);

  -- 2
  begin
    insert into public.recursos_diseno (categoria, nombre, licencia, formato, archivo_path, nombre_archivo)
    values ('fuente', 'Fantasma', 'libre', 'otf', 'recursos/no-existe.otf', 'x.otf');
    insert into resultados (prueba, resultado) values ('2 archivo que no se subió', '(mal) se permitió');
  exception when others then
    insert into resultados (prueba, resultado) values ('2 archivo que no se subió', 'ok (' || sqlerrm || ')');
  end;

  -- 3
  begin
    update public.recursos_diseno set licencia = 'libre' where id = v_elem;
    insert into resultados (prueba, resultado) values ('3a elemento con licencia', '(mal) se permitió');
  exception when check_violation then
    insert into resultados (prueba, resultado) values ('3a elemento con licencia', 'ok (rechazado)');
  end;
  begin
    update public.recursos_diseno set subcategoria = 'icono' where id = v_fuente;
    insert into resultados (prueba, resultado) values ('3b fuente con tipo de elemento', '(mal) se permitió');
  exception when check_violation then
    insert into resultados (prueba, resultado) values ('3b fuente con tipo de elemento', 'ok (rechazado)');
  end;

  -- 4
  update public.recursos_diseno set nombre = 'Prueba Sans Bold', notas = 'Para nombres de espalda' where id = v_fuente;
  update public.recursos_diseno set activo = false where id = v_elem;
  insert into resultados (prueba, resultado)
  select '4a Diseño edita y archiva',
         case when bool_or(r.id = v_fuente and r.nombre = 'Prueba Sans Bold') and bool_or(r.id = v_elem and not r.activo) then 'ok' else '(mal)' end
  from public.recursos_diseno r where r.id in (v_fuente, v_elem);
  begin
    update public.recursos_diseno set archivo_path = 'recursos/prueba-casco.svg' where id = v_fuente;
    insert into resultados (prueba, resultado) values ('4b cambiar el archivo', '(mal) se permitió');
  exception when others then
    insert into resultados (prueba, resultado) values ('4b cambiar el archivo', 'ok (rechazado)');
  end;
  delete from public.recursos_diseno where id = v_fuente;
  get diagnostics n = row_count;
  insert into resultados (prueba, resultado) values ('4c Diseño no borra', case when n = 0 then 'ok' else '(mal) borró' end);

  -- 5
  if coalesce(current_setting('prueba.admin_secundario', true), '') <> '' then
    perform set_config('request.jwt.claims', current_setting('prueba.admin_secundario'), true);
    select count(*) into n from public.recursos_diseno where id in (v_fuente, v_elem);
    begin
      insert into public.recursos_diseno (categoria, nombre, licencia, formato, archivo_path, nombre_archivo)
      values ('fuente', 'Otra', 'libre', 'ttf', 'recursos/prueba-otra.ttf', 'x.ttf');
      insert into resultados (prueba, resultado) values ('5 admin secundario', '(mal) pudo dar de alta');
    exception when insufficient_privilege then
      insert into resultados (prueba, resultado) values ('5 admin secundario', case when n = 2 then 'ok (consulta, no da de alta)' else '(mal) ve ' || n end);
    end;
  end if;

  -- 6
  if coalesce(current_setting('prueba.vendedor', true), '') <> '' then
    perform set_config('request.jwt.claims', current_setting('prueba.vendedor'), true);
    select count(*) into n from public.recursos_diseno;
    insert into resultados (prueba, resultado) values ('6 un vendedor no ve nada', case when n = 0 then 'ok' else '(mal) ve ' || n end);

    -- 7a
    begin
      insert into storage.objects (bucket_id, name) values ('recursos_diseno', 'recursos/vendedor.png');
      insert into resultados (prueba, resultado) values ('7a el vendedor sube al bucket', '(mal) se permitió');
    exception when insufficient_privilege then
      insert into resultados (prueba, resultado) values ('7a el vendedor sube al bucket', 'ok (sin permiso)');
    end;
  end if;

  -- 7b
  perform set_config('request.jwt.claims', current_setting('prueba.disenador'), true);
  begin
    insert into storage.objects (bucket_id, name) values ('recursos_diseno', 'recursos/programa.exe');
    insert into resultados (prueba, resultado) values ('7b subir un .exe', '(mal) se permitió');
  exception when insufficient_privilege then
    insert into resultados (prueba, resultado) values ('7b subir un .exe', 'ok (rechazado)');
  end;

  -- 8
  perform set_config('request.jwt.claims', current_setting('prueba.admin_primario'), true);
  delete from public.recursos_diseno where id = v_fuente;
  get diagnostics n = row_count;
  insert into resultados (prueba, resultado) values ('8 el admin primario borra', case when n = 1 then 'ok' else '(mal) ' || n end);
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
