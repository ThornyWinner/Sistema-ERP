-- =====================================================================
-- diseno_recursos.sql — Biblioteca de recursos internos de Diseño
-- (plan de Diseño del 7 de diciembre de 2026, mejora #10).
-- =====================================================================
-- Una sola copia, en el sistema, de lo que cada diseñador tenía en su computadora:
--   · Fuentes autorizadas (TTF, OTF, WOFF o ZIP) con su licencia: libre para uso
--     comercial, comprada por la empresa, exclusiva de un cliente o «revisar».
--   · Elementos frecuentes (SVG, AI, CDR, EPS, PDF, PNG…): escudos, banderas, iconos de
--     seguridad industrial, iconos, texturas y otros, con etiquetas para buscar.
-- Las plantillas de prenda siguen en su propia biblioteca (diseno_rondas_bordado_plantillas.sql).
--
--   1. Bucket privado «recursos_diseno» (recursos/<aleatorio>.<ext>, hasta 50 MB).
--   2. recursos_diseno: Diseño y el admin primario suben, editan y archivan; el admin
--      secundario consulta y descarga; solo el admin primario borra. El archivo no se
--      cambia (se sube otro recurso y se archiva el anterior).
--
-- Se puede ejecutar más de una vez.
-- Prueba: sql/probar_diseno_recursos.sql
-- =====================================================================
begin;

-- =================================================================== 1. bucket y permisos
insert into storage.buckets (id, name, public, file_size_limit)
values ('recursos_diseno', 'recursos_diseno', false, 52428800)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;

create or replace function private.ve_recursos_diseno()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(private.current_user_role() in ('admin_primario', 'admin_secundario', 'disenador'), false)
$$;
create or replace function private.edita_recursos_diseno()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(private.current_user_role() in ('admin_primario', 'disenador'), false)
$$;
revoke execute on function private.ve_recursos_diseno() from public, anon;
revoke execute on function private.edita_recursos_diseno() from public, anon;
-- Las políticas se evalúan con el rol del usuario.
grant execute on function private.ve_recursos_diseno() to authenticated;
grant execute on function private.edita_recursos_diseno() to authenticated;

-- =================================================================== 2. tabla
create table if not exists public.recursos_diseno (
  id uuid primary key default gen_random_uuid(),
  categoria text not null check (categoria in ('fuente', 'elemento')),
  -- Elementos: escudo, bandera, seguridad, icono, textura, otro. Fuentes: null.
  subcategoria text check (subcategoria is null or subcategoria in ('escudo', 'bandera', 'seguridad', 'icono', 'textura', 'otro')),
  nombre text not null check (char_length(btrim(nombre)) between 1 and 120),
  etiquetas text[] not null default '{}' check (cardinality(etiquetas) <= 20),
  -- Fuentes: libre (uso comercial), comprada, cliente (exclusiva de un cliente), revisar.
  licencia text check (licencia is null or licencia in ('libre', 'comprada', 'cliente', 'revisar')),
  cliente_id uuid references public.clientes (id) on delete set null,
  notas text check (notas is null or char_length(notas) <= 300),
  formato text not null check (formato ~ '^[a-z0-9]{1,10}$'),
  archivo_path text not null unique check (archivo_path like 'recursos/%'),
  nombre_archivo text not null check (char_length(nombre_archivo) between 1 and 200),
  tamano bigint check (tamano is null or tamano >= 0),
  activo boolean not null default true,
  subido_por uuid references public.usuarios (id) on delete set null default private.mi_usuario_id(),
  created_at timestamptz not null default now(),
  check ((categoria = 'fuente' and subcategoria is null) or (categoria = 'elemento' and subcategoria is not null and licencia is null))
);
comment on table public.recursos_diseno is
  'Fuentes autorizadas y elementos frecuentes de Diseño (sql/diseno_recursos.sql).';
create index if not exists recursos_diseno_categoria_idx on public.recursos_diseno (categoria, activo);
create index if not exists recursos_diseno_cliente_idx on public.recursos_diseno (cliente_id);

alter table public.recursos_diseno enable row level security;
revoke all on public.recursos_diseno from public, anon;
drop policy if exists recursos_lectura on public.recursos_diseno;
create policy recursos_lectura on public.recursos_diseno for select to authenticated
  using ((select private.ve_recursos_diseno()));
drop policy if exists recursos_alta on public.recursos_diseno;
create policy recursos_alta on public.recursos_diseno for insert to authenticated
  with check ((select private.edita_recursos_diseno()));
drop policy if exists recursos_cambio on public.recursos_diseno;
create policy recursos_cambio on public.recursos_diseno for update to authenticated
  using ((select private.edita_recursos_diseno()))
  with check ((select private.edita_recursos_diseno()));
drop policy if exists recursos_baja on public.recursos_diseno;
create policy recursos_baja on public.recursos_diseno for delete to authenticated
  using ((select private.current_user_role()) = 'admin_primario');
grant select, insert, update, delete on public.recursos_diseno to authenticated;

-- El archivo, quién lo subió y cuándo no se cambian.
create or replace function private.recurso_inmutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.archivo_path is distinct from old.archivo_path or new.formato is distinct from old.formato
     or new.nombre_archivo is distinct from old.nombre_archivo or new.tamano is distinct from old.tamano
     or new.subido_por is distinct from old.subido_por or new.created_at is distinct from old.created_at then
    raise exception 'El archivo del recurso no se cambia: sube uno nuevo y archiva este';
  end if;
  return new;
end;
$$;
revoke execute on function private.recurso_inmutable() from public, anon, authenticated;
drop trigger if exists trg_recurso_inmutable on public.recursos_diseno;
create trigger trg_recurso_inmutable
  before update on public.recursos_diseno
  for each row execute function private.recurso_inmutable();

-- Al dar de alta: quien sube es el usuario actual y el archivo debe existir en el bucket.
create or replace function private.recurso_alta()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.subido_por := private.mi_usuario_id();
  new.created_at := now();
  if not exists (select 1 from storage.objects o where o.bucket_id = 'recursos_diseno' and o.name = new.archivo_path) then
    raise exception 'El archivo no se subió';
  end if;
  return new;
end;
$$;
revoke execute on function private.recurso_alta() from public, anon, authenticated;
drop trigger if exists trg_recurso_alta on public.recursos_diseno;
create trigger trg_recurso_alta
  before insert on public.recursos_diseno
  for each row execute function private.recurso_alta();

-- =================================================================== 3. archivos
drop policy if exists recursos_diseno_lectura on storage.objects;
create policy recursos_diseno_lectura on storage.objects for select to authenticated
  using (bucket_id = 'recursos_diseno' and (select private.ve_recursos_diseno()));
drop policy if exists recursos_diseno_alta on storage.objects;
create policy recursos_diseno_alta on storage.objects for insert to authenticated
  with check (bucket_id = 'recursos_diseno' and name like 'recursos/%'
              and name ~* '\.(ttf|otf|woff2?|svg|ai|cdr|eps|pdf|png|jpe?g|webp|psd|zip)$'
              and (select private.edita_recursos_diseno()));
-- Se borra el archivo si no quedó registrado (alta fallida) o si el admin primario borra el recurso.
drop policy if exists recursos_diseno_baja on storage.objects;
create policy recursos_diseno_baja on storage.objects for delete to authenticated
  using (bucket_id = 'recursos_diseno'
         and ((select private.current_user_role()) = 'admin_primario'
              or ((select private.edita_recursos_diseno())
                  and not exists (select 1 from public.recursos_diseno r where r.archivo_path = name))));

commit;
