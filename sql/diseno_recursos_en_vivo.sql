-- =============================================================================
-- diseno_recursos_en_vivo.sql
-- Recursos de diseño y plantillas de prenda en tiempo real.
--
-- Agrega public.recursos_diseno y public.plantillas_prenda a la publicación de
-- Supabase Realtime: si alguien sube, edita, archiva o borra un recurso (o una
-- plantilla), las páginas /disenos/recursos y /disenos/plantillas de los demás se
-- actualizan solas, sin recargar. Los eventos respetan las políticas RLS de lectura.
--
-- Requiere sql/diseno_recursos.sql y la tabla de plantillas. Se puede ejecutar más de
-- una vez.
-- =============================================================================

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'recursos_diseno') then
    alter publication supabase_realtime add table public.recursos_diseno;
  end if;
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'plantillas_prenda') then
    alter publication supabase_realtime add table public.plantillas_prenda;
  end if;
end;
$$;
