-- =====================================================================
-- diseno_estampado_confirmacion.sql — Nombres y números por persona, segunda parte
-- (plan de Diseño del 7 de diciembre de 2026, mejora #1).
-- =====================================================================
-- Sobre lo que ya hace sql/diseno_archivos_estampado.sql (cada persona escribe su nombre
-- y número al capturar su talla; Diseño baja el CSV) agrega:
--
--   1. Datos del estampado por prenda de la lista: técnica, fuente, alto en cm, posición,
--      color y notas. Los define Diseño (o el admin primario) una vez y salen en la hoja
--      de bordado por persona y en la Hoja de diseño. Tabla estampado_prendas.
--
--   2. Confirmación de ortografía. El cliente revisa los nombres y números en
--      /revisar-nombres/<token> (el mismo token del seguimiento del pedido) y marca
--      «Todo está correcto» o «Hay un error» con lo que hay que corregir. Se avisa al
--      vendedor y a Diseño.
--      La confirmación guarda una huella de la lista: si después alguien cambia un
--      nombre, número o talla, la prenda vuelve a quedar «por confirmar».
--      El vendedor de la orden o el admin primario pueden registrar que el cliente lo
--      confirmó por otro medio (WhatsApp, llamada).
--
--   3. ordenes_estampado_sin_confirmar(): las órdenes visibles con nombres pendientes de
--      confirmar, para el aviso del tablero de Diseño.
--
-- Requiere: listas_tallas.sql, herramientas_vendedor.sql, aprobacion_disenos.sql y
-- diseno_archivos_estampado.sql. Se puede ejecutar más de una vez.
-- Prueba: sql/probar_diseno_estampado_confirmacion.sql
-- =====================================================================
begin;

-- =================================================================== 1. tabla
create table if not exists public.estampado_prendas (
  lista_id uuid not null references public.listas_tallas (id) on delete cascade,
  clave text not null,
  tecnica text,
  fuente text,
  alto_cm numeric(4, 1),
  posicion text,
  color text,
  notas text,
  actualizado_por uuid references public.usuarios (id) on delete set null,
  updated_at timestamptz not null default now(),
  confirmado_huella text,
  confirmado_at timestamptz,
  confirmado_por text,
  observacion text,
  observacion_at timestamptz,
  primary key (lista_id, clave),
  constraint estampado_prendas_clave_check check (length(clave) between 1 and 40),
  constraint estampado_prendas_tecnica_check
    check (tecnica is null or tecnica in ('bordado', 'vinil', 'sublimacion', 'serigrafia', 'dtf')),
  constraint estampado_prendas_fuente_check check (fuente is null or length(fuente) <= 60),
  constraint estampado_prendas_alto_check check (alto_cm is null or alto_cm between 0.5 and 40),
  constraint estampado_prendas_posicion_check check (posicion is null or length(posicion) <= 80),
  constraint estampado_prendas_color_check check (color is null or length(color) <= 60),
  constraint estampado_prendas_notas_check check (notas is null or length(notas) <= 300),
  constraint estampado_prendas_confirmado_por_check check (confirmado_por is null or length(confirmado_por) <= 200),
  constraint estampado_prendas_observacion_check check (observacion is null or length(observacion) <= 1200)
);

comment on table public.estampado_prendas is
  'Por prenda de una lista de tallas con nombre/número: cómo se estampa y si el cliente confirmó la ortografía (sql/diseno_estampado_confirmacion.sql).';
comment on column public.estampado_prendas.confirmado_huella is
  'Huella (md5) de personas, tallas, nombres y números al confirmar; si la lista cambia deja de coincidir.';

-- Solo se lee y escribe con las funciones de abajo.
alter table public.estampado_prendas enable row level security;
revoke all on public.estampado_prendas from anon, authenticated;

-- =================================================================== 2. auxiliares
-- Huella de lo que se va a estampar en una prenda de la lista.
create or replace function private.huella_estampado(p_lista uuid, p_clave text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select md5(coalesce(string_agg(
           lower(btrim(r.nombre)) || '|' || (r.tallas ->> p_clave) || '|' ||
           coalesce(r.estampado -> p_clave ->> 'nombre', '') || '|' ||
           coalesce(r.estampado -> p_clave ->> 'numero', ''),
           E'\n' order by lower(btrim(r.nombre))), ''))
  from public.listas_tallas_respuestas r
  where r.lista_id = p_lista and nullif(r.tallas ->> p_clave, '') is not null
$$;
revoke execute on function private.huella_estampado(uuid, text) from public, anon, authenticated;

-- La prenda existe en la lista y pide nombre o número.
create or replace function private.prenda_pide_estampado(p_lista uuid, p_clave text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.listas_tallas l, jsonb_array_elements(l.productos) p
    where l.id = p_lista and p ->> 'clave' = p_clave
      and (coalesce((p ->> 'estampaNombre')::boolean, false) or coalesce((p ->> 'estampaNumero')::boolean, false)))
$$;
revoke execute on function private.prenda_pide_estampado(uuid, text) from public, anon, authenticated;

-- Estado y datos de una prenda:
--   sin_personas · pendiente · confirmado · cambio (se confirmó y luego cambió) · observado
create or replace function private.estampado_prenda_json(p_lista uuid, p_clave text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  e public.estampado_prendas%rowtype;
  v_personas integer;
  v_estado text;
begin
  select * into e from public.estampado_prendas where lista_id = p_lista and clave = p_clave;
  select count(*) into v_personas from public.listas_tallas_respuestas r
  where r.lista_id = p_lista and nullif(r.tallas ->> p_clave, '') is not null;

  v_estado := case
    when v_personas = 0 then 'sin_personas'
    when e.observacion is not null then 'observado'
    when e.confirmado_huella is not null and e.confirmado_huella = private.huella_estampado(p_lista, p_clave) then 'confirmado'
    when e.confirmado_huella is not null then 'cambio'
    else 'pendiente' end;

  return jsonb_build_object(
    'tecnica', e.tecnica,
    'fuente', e.fuente,
    'alto_cm', e.alto_cm,
    'posicion', e.posicion,
    'color', e.color,
    'notas', e.notas,
    'estado', v_estado,
    'personas', v_personas,
    'confirmado_at', e.confirmado_at,
    'confirmado_por', e.confirmado_por,
    'observacion', e.observacion,
    'observacion_at', e.observacion_at);
end;
$$;
revoke execute on function private.estampado_prenda_json(uuid, text) from public, anon, authenticated;

-- Avisos de la orden: el vendedor la abre en /ordenes; Diseño, en su Hoja de diseño.
create or replace function private.avisar_estampado(p_orden uuid, p_titulo text, p_mensaje text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_vendedor uuid;
  v_disenadores uuid[];
begin
  select o.vendedor_id into v_vendedor from public.ordenes o where o.id = p_orden;
  select coalesce(array_agg(distinct pt.usuario_id) filter (where pt.usuario_id is not null), '{}')
    into v_disenadores
  from public.orden_detalles d
  join public.produccion_taller pt on pt.orden_detalle_id = d.id
  join public.talleres t on t.id = pt.taller_id and t.nombre = 'diseno'
  where d.orden_id = p_orden;

  if v_vendedor is not null then
    perform private.avisar_diseno(array[v_vendedor], '{}', p_titulo, p_mensaje, '/ordenes/' || p_orden);
  end if;
  perform private.avisar_diseno(
    array_remove(v_disenadores, v_vendedor),
    case when cardinality(v_disenadores) = 0 then array['disenador'] else '{}' end,
    p_titulo, p_mensaje, '/talleres/diseno/orden/' || p_orden);
end;
$$;
revoke execute on function private.avisar_estampado(uuid, text, text) from public, anon, authenticated;

-- =================================================================== 3. consulta interna
-- Igual que en diseno_archivos_estampado.sql, más los datos y el estado de cada prenda.
create or replace function public.estampado_orden(p_orden uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.puede_ver_orden(p_orden) then
    raise exception 'Sin permiso para esta orden' using errcode = '42501';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
             'lista_id', l.id,
             'titulo', l.titulo,
             'productos', (select coalesce(jsonb_agg(p - 'precioUnitario'), '[]'::jsonb)
                           from jsonb_array_elements(l.productos) p),
             'personas', (select coalesce(jsonb_agg(jsonb_build_object(
                                   'nombre', r.nombre, 'area', r.area, 'tallas', r.tallas, 'estampado', r.estampado)
                                   order by r.nombre), '[]'::jsonb)
                          from public.listas_tallas_respuestas r where r.lista_id = l.id),
             'config', (select coalesce(jsonb_object_agg(p ->> 'clave', private.estampado_prenda_json(l.id, p ->> 'clave')), '{}'::jsonb)
                        from jsonb_array_elements(l.productos) p
                        where coalesce((p ->> 'estampaNombre')::boolean, false)
                           or coalesce((p ->> 'estampaNumero')::boolean, false)))
           order by l.created_at), '[]'::jsonb)
    from public.listas_tallas l
    where l.orden_id = p_orden
      and exists (select 1 from jsonb_array_elements(l.productos) p
                  where coalesce((p ->> 'estampaNombre')::boolean, false)
                     or coalesce((p ->> 'estampaNumero')::boolean, false)));
end;
$$;
revoke execute on function public.estampado_orden(uuid) from public, anon;
grant execute on function public.estampado_orden(uuid) to authenticated;

-- Órdenes visibles con alguna prenda con personas y sin confirmar (aviso del tablero).
create or replace function public.ordenes_estampado_sin_confirmar()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select distinct l.orden_id
  from public.listas_tallas l
  cross join lateral jsonb_array_elements(l.productos) p
  where l.orden_id is not null
    and (coalesce((p ->> 'estampaNombre')::boolean, false) or coalesce((p ->> 'estampaNumero')::boolean, false))
    and private.puede_ver_orden(l.orden_id)
    and private.estampado_prenda_json(l.id, p ->> 'clave') ->> 'estado' in ('pendiente', 'cambio', 'observado')
$$;
revoke execute on function public.ordenes_estampado_sin_confirmar() from public, anon;
grant execute on function public.ordenes_estampado_sin_confirmar() to authenticated;

-- =================================================================== 4. datos del estampado
-- Diseño (o el admin primario) guarda técnica, fuente, alto, posición, color y notas.
create or replace function public.guardar_estampado_prenda(p_lista uuid, p_clave text, p_datos jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_orden uuid;
  v_alto numeric;
  v_texto text;
begin
  if private.current_user_role() not in ('disenador', 'admin_primario') then
    raise exception 'Solo Diseño o el administrador definen cómo se estampa' using errcode = '42501';
  end if;
  select l.orden_id into v_orden from public.listas_tallas l where l.id = p_lista;
  if v_orden is null or not private.puede_ver_orden(v_orden) then
    raise exception 'La lista no está ligada a una orden que puedas ver' using errcode = '42501';
  end if;
  if not private.prenda_pide_estampado(p_lista, p_clave) then
    raise exception 'Esa prenda no lleva nombre ni número';
  end if;
  if p_datos is null or jsonb_typeof(p_datos) <> 'object' then
    raise exception 'Datos no válidos';
  end if;

  v_texto := nullif(btrim(coalesce(p_datos ->> 'alto_cm', '')), '');
  if v_texto is not null then
    if v_texto !~ '^[0-9]{1,2}([.,][0-9])?$' then
      raise exception 'El alto debe ser un número en cm, con un decimal como máximo';
    end if;
    v_alto := replace(v_texto, ',', '.')::numeric;
    if v_alto < 0.5 or v_alto > 40 then
      raise exception 'El alto debe estar entre 0.5 y 40 cm';
    end if;
  end if;

  insert into public.estampado_prendas as e (lista_id, clave, tecnica, fuente, alto_cm, posicion, color, notas, actualizado_por, updated_at)
  values (
    p_lista, p_clave,
    nullif(btrim(coalesce(p_datos ->> 'tecnica', '')), ''),
    left(nullif(btrim(coalesce(p_datos ->> 'fuente', '')), ''), 60),
    v_alto,
    left(nullif(btrim(coalesce(p_datos ->> 'posicion', '')), ''), 80),
    left(nullif(btrim(coalesce(p_datos ->> 'color', '')), ''), 60),
    left(nullif(btrim(coalesce(p_datos ->> 'notas', '')), ''), 300),
    private.mi_usuario_id(), now())
  on conflict (lista_id, clave) do update
    set tecnica = excluded.tecnica, fuente = excluded.fuente, alto_cm = excluded.alto_cm,
        posicion = excluded.posicion, color = excluded.color, notas = excluded.notas,
        actualizado_por = excluded.actualizado_por, updated_at = now();

  return private.estampado_prenda_json(p_lista, p_clave);
end;
$$;
revoke execute on function public.guardar_estampado_prenda(uuid, text, jsonb) from public, anon;
grant execute on function public.guardar_estampado_prenda(uuid, text, jsonb) to authenticated;

-- El vendedor de la orden (o el admin primario) registra que el cliente confirmó por otro medio.
create or replace function public.confirmar_estampado_interno(p_lista uuid, p_clave text, p_nota text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_orden uuid;
  v_quien text;
begin
  select l.orden_id into v_orden from public.listas_tallas l where l.id = p_lista;
  if v_orden is null or not private.puede_editar_orden(v_orden) then
    raise exception 'Solo el vendedor de la orden o el administrador pueden registrar la confirmación' using errcode = '42501';
  end if;
  if not private.prenda_pide_estampado(p_lista, p_clave) then
    raise exception 'Esa prenda no lleva nombre ni número';
  end if;
  if not exists (select 1 from public.listas_tallas_respuestas r
                 where r.lista_id = p_lista and nullif(r.tallas ->> p_clave, '') is not null) then
    raise exception 'Nadie ha capturado esa prenda todavía';
  end if;

  select u.nombre into v_quien from public.usuarios u where u.id = private.mi_usuario_id();
  v_quien := left(concat_ws(' — ', 'Registrado por ' || coalesce(v_quien, 'el vendedor'),
                            nullif(btrim(coalesce(p_nota, '')), '')), 200);

  insert into public.estampado_prendas as e (lista_id, clave, confirmado_huella, confirmado_at, confirmado_por)
  values (p_lista, p_clave, private.huella_estampado(p_lista, p_clave), now(), v_quien)
  on conflict (lista_id, clave) do update
    set confirmado_huella = excluded.confirmado_huella, confirmado_at = excluded.confirmado_at,
        confirmado_por = excluded.confirmado_por, observacion = null, observacion_at = null;

  return private.estampado_prenda_json(p_lista, p_clave);
end;
$$;
revoke execute on function public.confirmar_estampado_interno(uuid, text, text) from public, anon;
grant execute on function public.confirmar_estampado_interno(uuid, text, text) to authenticated;

-- =================================================================== 5. enlace del cliente
-- Lo que ve el cliente en /revisar-nombres/<token>.
create or replace function public.estampado_publico(p_token uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_orden uuid;
  o record;
begin
  if p_token is null then
    return null;
  end if;
  v_orden := private.orden_de_token_abierta(p_token);
  if v_orden is null then
    return null;
  end if;
  select ord.folio, coalesce(c.nombre_comercial, c.razon_social) as cliente,
         split_part(trim(coalesce(u.nombre, '')), ' ', 1) as vendedor
    into o
  from public.ordenes ord
  left join public.clientes c on c.id = ord.cliente_id
  left join public.usuarios u on u.id = ord.vendedor_id
  where ord.id = v_orden;

  return jsonb_build_object(
    'empresa', (select coalesce(f.nombre_comercial, f.razon_social) from public.empresa_fiscal f limit 1),
    'folio', o.folio,
    'cliente', o.cliente,
    'vendedor', nullif(o.vendedor, ''),
    'prendas', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'lista_id', l.id,
               'clave', p ->> 'clave',
               'nombre', p ->> 'nombre',
               'color', p ->> 'color',
               'tallas', coalesce(p -> 'tallas', '[]'::jsonb),
               'estampaNombre', coalesce((p ->> 'estampaNombre')::boolean, false),
               'estampaNumero', coalesce((p ->> 'estampaNumero')::boolean, false),
               'estado', private.estampado_prenda_json(l.id, p ->> 'clave'),
               'personas', (select coalesce(jsonb_agg(jsonb_build_object(
                                     'persona', r.nombre,
                                     'talla', r.tallas ->> (p ->> 'clave'),
                                     'nombre', r.estampado -> (p ->> 'clave') ->> 'nombre',
                                     'numero', r.estampado -> (p ->> 'clave') ->> 'numero')
                                     order by r.nombre), '[]'::jsonb)
                            from public.listas_tallas_respuestas r
                            where r.lista_id = l.id and nullif(r.tallas ->> (p ->> 'clave'), '') is not null))
             order by l.created_at, p ->> 'nombre'), '[]'::jsonb)
      from public.listas_tallas l
      cross join lateral jsonb_array_elements(l.productos) p
      where l.orden_id = v_orden
        and (coalesce((p ->> 'estampaNombre')::boolean, false) or coalesce((p ->> 'estampaNumero')::boolean, false)))
  );
end;
$$;
revoke execute on function public.estampado_publico(uuid) from public;
grant execute on function public.estampado_publico(uuid) to anon, authenticated;

-- El cliente confirma («correcto») o dice qué hay que corregir. Avisa al vendedor y a Diseño.
create or replace function public.confirmar_estampado_publico(
  p_token uuid, p_lista uuid, p_clave text, p_correcto boolean, p_quien text, p_observacion text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_orden uuid;
  v_folio text;
  v_prenda text;
  v_quien text := regexp_replace(btrim(coalesce(p_quien, '')), '\s+', ' ', 'g');
  v_obs text := left(nullif(btrim(coalesce(p_observacion, '')), ''), 1000);
begin
  v_orden := private.orden_de_token_abierta(p_token);
  if v_orden is null then
    raise exception 'El enlace no es válido o el pedido ya se cerró';
  end if;
  if not exists (select 1 from public.listas_tallas l where l.id = p_lista and l.orden_id = v_orden) then
    raise exception 'Esa lista no es de este pedido';
  end if;
  if not private.prenda_pide_estampado(p_lista, p_clave) then
    raise exception 'Esa prenda no lleva nombre ni número';
  end if;
  if not exists (select 1 from public.listas_tallas_respuestas r
                 where r.lista_id = p_lista and nullif(r.tallas ->> p_clave, '') is not null) then
    raise exception 'Todavía no hay nombres capturados para esta prenda';
  end if;
  if length(v_quien) < 2 or length(v_quien) > 120 then
    raise exception 'Escribe tu nombre';
  end if;
  if p_correcto is null then
    raise exception 'Indica si los nombres están correctos';
  end if;
  if not p_correcto and (v_obs is null or length(v_obs) < 3) then
    raise exception 'Escribe qué hay que corregir';
  end if;

  select o.folio into v_folio from public.ordenes o where o.id = v_orden;
  select p ->> 'nombre' || coalesce(' ' || nullif(p ->> 'color', ''), '') into v_prenda
  from public.listas_tallas l, jsonb_array_elements(l.productos) p
  where l.id = p_lista and p ->> 'clave' = p_clave;

  if p_correcto then
    insert into public.estampado_prendas as e (lista_id, clave, confirmado_huella, confirmado_at, confirmado_por)
    values (p_lista, p_clave, private.huella_estampado(p_lista, p_clave), now(), left('Cliente: ' || v_quien, 200))
    on conflict (lista_id, clave) do update
      set confirmado_huella = excluded.confirmado_huella, confirmado_at = excluded.confirmado_at,
          confirmado_por = excluded.confirmado_por, observacion = null, observacion_at = null;
    perform private.avisar_estampado(v_orden,
      format('Nombres confirmados: %s', v_folio),
      format('%s confirmó la ortografía de los nombres y números de "%s".', v_quien, v_prenda));
  else
    insert into public.estampado_prendas as e (lista_id, clave, observacion, observacion_at)
    values (p_lista, p_clave, format('%s: %s', v_quien, v_obs), now())
    on conflict (lista_id, clave) do update
      set observacion = excluded.observacion, observacion_at = excluded.observacion_at,
          confirmado_huella = null, confirmado_at = null, confirmado_por = null;
    perform private.avisar_estampado(v_orden,
      format('Corregir nombres: %s', v_folio),
      format('%s pide corregir los nombres de "%s": %s', v_quien, v_prenda, v_obs));
  end if;

  return private.estampado_prenda_json(p_lista, p_clave);
end;
$$;
revoke execute on function public.confirmar_estampado_publico(uuid, uuid, text, boolean, text, text) from public;
grant execute on function public.confirmar_estampado_publico(uuid, uuid, text, boolean, text, text) to anon, authenticated;

commit;
