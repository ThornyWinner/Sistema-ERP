-- =============================================================================
-- diseno_estampado_confirmacion_nota.sql
-- Confirmación de nombres y números "por otro medio": la nota es obligatoria.
--
-- Cuando el vendedor (o el admin primario) registra que el cliente confirmó la
-- ortografía por WhatsApp, teléfono, en persona…, debe anotar cómo y con quién:
-- queda como constancia si después hay un reclamo por un nombre mal escrito.
-- Antes la nota era opcional.
--
-- Requiere sql/diseno_estampado_confirmacion.sql. Se puede ejecutar más de una vez.
-- =============================================================================

create or replace function public.confirmar_estampado_interno(p_lista uuid, p_clave text, p_nota text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_orden uuid;
  v_quien text;
  v_nota text := btrim(coalesce(p_nota, ''));
begin
  select l.orden_id into v_orden from public.listas_tallas l where l.id = p_lista;
  if v_orden is null or not private.puede_editar_orden(v_orden) then
    raise exception 'Solo el vendedor de la orden o el administrador pueden registrar la confirmación' using errcode = '42501';
  end if;
  if char_length(v_nota) < 3 then
    raise exception 'Escribe cómo y con quién confirmó el cliente' using errcode = '22023';
  end if;
  if not private.prenda_pide_estampado(p_lista, p_clave) then
    raise exception 'Esa prenda no lleva nombre ni número';
  end if;
  if not exists (select 1 from public.listas_tallas_respuestas r
                 where r.lista_id = p_lista and nullif(r.tallas ->> p_clave, '') is not null) then
    raise exception 'Nadie ha capturado esa prenda todavía';
  end if;

  select u.nombre into v_quien from public.usuarios u where u.id = private.mi_usuario_id();
  v_quien := left(concat_ws(' — ', 'Registrado por ' || coalesce(v_quien, 'el vendedor'), v_nota), 200);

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
