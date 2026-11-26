-- =============================================================================
-- cambiar_email_usuario.sql — Cambia el correo de un usuario en su perfil (`usuarios`)
-- Y en su cuenta de acceso (auth.users), para que pueda iniciar sesión con el nuevo.
--
-- Antes, Gestión de Usuarios solo actualizaba `usuarios.email`: el perfil mostraba el
-- correo nuevo, pero el inicio de sesión seguía pidiendo el anterior. El navegador no
-- puede modificar auth.users (requiere la service role key), por eso es una RPC
-- SECURITY DEFINER. Reglas:
--  - Solo la puede ejecutar un administrador primario activo.
--  - El correo se guarda en minúsculas y sin espacios, con formato válido.
--  - No puede repetirse en otra cuenta de acceso ni en otro perfil.
--  - El correo nuevo queda confirmado (lo cambia el administrador; no se envía correo).
--  - Todo en una transacción: o cambian perfil y acceso, o no cambia nada.
--
-- Depende de private.current_user_role() (rls_por_rol.sql). La usa AuthContext.updateUser.
-- =============================================================================

create or replace function public.cambiar_email_usuario(p_usuario uuid, p_email text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_email text := lower(trim(p_email));
  v_auth uuid;
begin
  if (select private.current_user_role()) is distinct from 'admin_primario' then
    raise exception 'Solo el administrador primario puede cambiar correos'
      using errcode = '42501';
  end if;

  if v_email is null or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'El correo % no es válido', coalesce(p_email, '');
  end if;

  select auth_user_id into v_auth from public.usuarios where id = p_usuario;
  if not found then
    raise exception 'El usuario no existe';
  end if;

  if exists (select 1 from public.usuarios where lower(email) = v_email and id <> p_usuario)
     or exists (select 1 from auth.users where lower(email) = v_email and id is distinct from v_auth) then
    raise exception 'El email % ya está registrado', v_email using errcode = '23505';
  end if;

  update public.usuarios set email = v_email where id = p_usuario;

  if v_auth is not null then
    update auth.users
       set email = v_email,
           email_confirmed_at = coalesce(email_confirmed_at, now()),
           email_change = '', email_change_token_new = '', email_change_token_current = '',
           updated_at = now()
     where id = v_auth;
    update auth.identities
       set identity_data = identity_data || jsonb_build_object('email', v_email),
           updated_at = now()
     where user_id = v_auth and provider = 'email';
  end if;
end;
$$;

revoke execute on function public.cambiar_email_usuario(uuid, text) from public, anon;
grant execute on function public.cambiar_email_usuario(uuid, text) to authenticated;
