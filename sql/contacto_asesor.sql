-- =====================================================================
-- contacto_asesor.sql — Teléfono del personal y datos de contacto del asesor en los
-- enlaces que abre el cliente (seguimiento, cotización, aprobación de diseño, archivos
-- de diseño, catálogo y captura de tallas).
-- =====================================================================
--   1. usuarios.telefono: 10 dígitos (también es su WhatsApp). Lo edita el administrador
--      primario en Gestión de usuarios (misma política de edición de usuarios).
--      Los números reales NO van en este archivo (el repositorio es público).
--   2. public.contacto_asesor(p_tipo, p_token): con el token del enlace devuelve
--      { nombre, telefono, email } del vendedor que lo atiende, solo si está activo.
--      p_tipo: 'pedido' (seguimiento y archivos de diseño), 'cotizacion', 'diseno'
--      (aprobación de propuesta), 'catalogo' (solo activo) y 'tallas'.
--      Sin token válido devuelve null: no sirve para listar al personal.
-- Prueba: sql/probar_contacto_asesor.sql
-- =====================================================================

alter table public.usuarios add column if not exists telefono text;
alter table public.usuarios drop constraint if exists usuarios_telefono_chk;
alter table public.usuarios add constraint usuarios_telefono_chk
  check (telefono is null or telefono ~ '^[0-9]{10}$');
comment on column public.usuarios.telefono is
  'Teléfono / WhatsApp a 10 dígitos. Lo ve el cliente en los enlaces que atiende este usuario.';

create or replace function public.contacto_asesor(p_tipo text, p_token uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_vendedor uuid;
  v jsonb;
begin
  if p_token is null then
    return null;
  end if;

  v_vendedor := case p_tipo
    when 'pedido' then
      (select o.vendedor_id from public.ordenes o where o.token_seguimiento = p_token)
    when 'cotizacion' then
      (select c.vendedor_id from public.cotizaciones c where c.token_publico = p_token)
    when 'diseno' then
      (select o.vendedor_id
         from public.enlaces_aprobacion e
         join public.propuestas_diseno p on p.id = e.propuesta_id
         join public.orden_detalles d on d.id = p.orden_detalle_id
         join public.ordenes o on o.id = d.orden_id
        where e.token = p_token)
    when 'catalogo' then
      (select k.vendedor_id from public.catalogos_compartidos k where k.token = p_token and k.activo)
    when 'tallas' then
      (select l.vendedor_id from public.listas_tallas l where l.token = p_token)
  end;
  if v_vendedor is null then
    return null;
  end if;

  select jsonb_build_object(
           'nombre', btrim(u.nombre),
           'telefono', u.telefono,
           'email', nullif(btrim(u.email), ''))
    into v
  from public.usuarios u
  where u.id = v_vendedor and u.estado = 'activo';
  return v;
end;
$$;
revoke execute on function public.contacto_asesor(text, uuid) from public;
grant execute on function public.contacto_asesor(text, uuid) to anon, authenticated;
