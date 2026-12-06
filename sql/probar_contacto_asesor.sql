-- =====================================================================
-- probar_contacto_asesor.sql — Prueba de sql/contacto_asesor.sql (NO deja datos)
-- =====================================================================
-- Ejecútalo en el SQL Editor DESPUÉS de aplicar el script (elige "Run without RLS").
-- Sin sesión (como el cliente): cada tipo de enlace devuelve al vendedor que lo atiende,
-- un token inventado o un tipo inválido no devuelve nada, un vendedor inactivo no se
-- muestra y el teléfono solo acepta 10 dígitos.
-- Termina SIEMPRE con el error "PRUEBA TERMINADA (no se guardó nada)".
-- Ninguna línea debe decir "(mal)".
-- =====================================================================
begin;

create temp table resultados (n serial, prueba text, resultado text) on commit drop;
grant all on resultados to authenticated, anon;
grant usage on sequence resultados_n_seq to authenticated, anon;

-- Una orden con vendedor activo; el teléfono de prueba se pone solo dentro de la transacción.
select set_config('prueba.orden', o.id::text, true),
       set_config('prueba.token', o.token_seguimiento::text, true),
       set_config('prueba.vendedor', o.vendedor_id::text, true),
       set_config('prueba.nombre', btrim(u.nombre), true)
from public.ordenes o join public.usuarios u on u.id = o.vendedor_id
where u.estado = 'activo' and o.token_seguimiento is not null
order by o.created_at desc limit 1;

update public.usuarios set telefono = '8440000000' where id = current_setting('prueba.vendedor')::uuid;

do $t$
begin
  begin
    update public.usuarios set telefono = '844-000' where id = current_setting('prueba.vendedor')::uuid;
    insert into resultados (prueba, resultado) values ('01 teléfono con formato inválido', 'NO BLOQUEÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('01 teléfono con formato inválido', 'bloqueado (bien)');
  end;
end
$t$;

-- Cotización, lista de tallas y catálogo del mismo vendedor, si existen.
select set_config('prueba.cot', coalesce((select token_publico::text from public.cotizaciones
  where vendedor_id = current_setting('prueba.vendedor')::uuid limit 1), ''), true);
select set_config('prueba.tallas', coalesce((select token::text from public.listas_tallas
  where vendedor_id = current_setting('prueba.vendedor')::uuid limit 1), ''), true);

set local role anon;
select set_config('request.jwt.claims', '{"role": "anon"}', true);

do $t$
declare
  v jsonb;
begin
  v := public.contacto_asesor('pedido', current_setting('prueba.token')::uuid);
  insert into resultados (prueba, resultado) values ('02 enlace de pedido',
    coalesce(v ->> 'nombre', 'null') || ' / ' || coalesce(v ->> 'telefono', 'null')
    || case when v ->> 'nombre' = current_setting('prueba.nombre') and v ->> 'telefono' = '8440000000' then ' (bien)' else ' (mal)' end);

  if current_setting('prueba.cot') <> '' then
    v := public.contacto_asesor('cotizacion', current_setting('prueba.cot')::uuid);
    insert into resultados (prueba, resultado) values ('03 enlace de cotización',
      coalesce(v ->> 'nombre', 'null') || case when v ->> 'nombre' = current_setting('prueba.nombre') then ' (bien)' else ' (mal)' end);
  else
    insert into resultados (prueba, resultado) values ('03 enlace de cotización', 'el vendedor no tiene cotizaciones (omitida)');
  end if;

  if current_setting('prueba.tallas') <> '' then
    v := public.contacto_asesor('tallas', current_setting('prueba.tallas')::uuid);
    insert into resultados (prueba, resultado) values ('04 enlace de tallas',
      coalesce(v ->> 'nombre', 'null') || case when v ->> 'nombre' = current_setting('prueba.nombre') then ' (bien)' else ' (mal)' end);
  else
    insert into resultados (prueba, resultado) values ('04 enlace de tallas', 'el vendedor no tiene listas (omitida)');
  end if;

  v := public.contacto_asesor('pedido', gen_random_uuid());
  insert into resultados (prueba, resultado) values ('05 token inventado',
    coalesce(v::text, 'nada') || case when v is null then ' (bien)' else ' (mal)' end);

  v := public.contacto_asesor('usuarios', current_setting('prueba.token')::uuid);
  insert into resultados (prueba, resultado) values ('06 tipo inválido',
    coalesce(v::text, 'nada') || case when v is null then ' (bien)' else ' (mal)' end);

  begin
    perform telefono from public.usuarios limit 1;
    insert into resultados (prueba, resultado) values ('07 sin sesión no lee la tabla de usuarios', 'LEYÓ (mal)');
  exception when others then
    insert into resultados (prueba, resultado) values ('07 sin sesión no lee la tabla de usuarios', 'sin permiso (bien)');
  end;
end
$t$;

reset role;
update public.usuarios set estado = 'inactivo' where id = current_setting('prueba.vendedor')::uuid;
set local role anon;
select set_config('request.jwt.claims', '{"role": "anon"}', true);
do $t$
declare
  v jsonb := public.contacto_asesor('pedido', current_setting('prueba.token')::uuid);
begin
  insert into resultados (prueba, resultado) values ('08 vendedor inactivo no se muestra',
    coalesce(v::text, 'nada') || case when v is null then ' (bien)' else ' (mal)' end);
end
$t$;

reset role;
do $t$
begin
  raise exception E'PRUEBA TERMINADA (no se guardó nada). Resultados:\n%',
    (select string_agg(prueba || ' → ' || resultado, E'\n' order by n) from resultados);
end
$t$;
