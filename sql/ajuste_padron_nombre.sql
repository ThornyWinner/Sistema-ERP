-- =====================================================================
-- ajuste_padron_nombre.sql — El padrón conserva el nombre como se capturó la primera vez
-- =====================================================================
-- Antes, cada respuesta reemplazaba el nombre guardado en padron_tallas: si alguien
-- escribía su nombre en minúsculas en una lista nueva, el padrón se veía
-- así. Ahora solo se actualizan el área y las tallas. (El cambio ya está también en
-- sql/herramientas_vendedor.sql.) Se puede correr las veces que sea.
-- =====================================================================
create or replace function private.padron_desde_respuesta(r public.listas_tallas_respuestas)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  l public.listas_tallas%rowtype;
  p jsonb;
  v_talla text;
  v_clave text;
  v_mapa jsonb := '{}'::jsonb;
begin
  if r.precargada then
    return;
  end if;
  select * into l from public.listas_tallas where id = r.lista_id;
  if not found or l.cliente_id is null then
    return;
  end if;
  for p in select * from jsonb_array_elements(l.productos) loop
    v_talla := nullif(btrim(r.tallas ->> (p ->> 'clave')), '');
    if v_talla is not null then
      foreach v_clave in array private.claves_prenda(p) loop
        v_mapa := v_mapa || jsonb_build_object(v_clave, v_talla);
      end loop;
    end if;
  end loop;
  if v_mapa = '{}'::jsonb then
    return;
  end if;

  insert into public.padron_tallas as pt (cliente_id, nombre, area, tallas, lista_id, actualizado_at)
  values (l.cliente_id, regexp_replace(btrim(r.nombre), '\s+', ' ', 'g'), nullif(btrim(r.area), ''), v_mapa, l.id, now())
  on conflict (cliente_id, lower(btrim(nombre))) do update
    -- El nombre se queda como se capturó la primera vez (si alguien lo escribe después en
    -- minúsculas, el padrón no cambia); solo se actualizan área y tallas.
    set area = coalesce(excluded.area, pt.area),
        -- Lo nuevo reemplaza lo anterior de esas prendas y conserva el resto.
        tallas = pt.tallas || excluded.tallas,
        lista_id = excluded.lista_id,
        actualizado_at = now();
end;
$$;
revoke execute on function private.padron_desde_respuesta(public.listas_tallas_respuestas) from public, anon, authenticated;
