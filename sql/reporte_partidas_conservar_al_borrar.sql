-- =====================================================================
-- reporte_partidas_conservar_al_borrar.sql — Borrar una orden que ya tiene piezas
-- reportadas en la tableta.
-- =====================================================================
-- Problema: al borrar una orden, la base pone en blanco (ON DELETE SET NULL) la orden y
-- la partida de los renglones de `reporte_produccion_partidas` que la mencionan. La regla
-- `reporte_produccion_partidas_check` exige que un renglón de piezas tenga una de las dos,
-- así que el borrado fallaba con:
--   new row for relation "reporte_produccion_partidas" violates check constraint
--   "reporte_produccion_partidas_check"
--
-- Cambio: la regla se revisa SOLO al capturar el renglón (alta, o cuando se cambia a
-- tipo 'piezas'). Si después se borra la orden, el renglón se queda sin orden pero se
-- conserva: guarda cliente, descripción y cantidad, así que las piezas del empleado ese
-- día siguen contando para su producción, la prenómina y el costeo del día.
--
-- Para correrlo: Supabase → SQL Editor. Después, sql/probar_reporte_partidas_conservar.sql.
-- =====================================================================
begin;

create or replace function private.exigir_referencia_reporte_partida()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.tipo = 'digitalizacion' or new.produccion_taller_id is not null or new.orden_id is not null then
    return new;
  end if;
  -- Al editar un renglón que ya existía solo se exige si se cambia el tipo: así la base
  -- puede dejarlo sin orden cuando la orden se borra.
  if tg_op = 'UPDATE' and new.tipo is not distinct from old.tipo then
    return new;
  end if;
  raise exception 'Las piezas reportadas deben indicar la orden o la partida del taller'
    using errcode = 'check_violation';
end;
$$;

revoke all on function private.exigir_referencia_reporte_partida() from public, anon, authenticated;

drop trigger if exists trg_reporte_partida_referencia on public.reporte_produccion_partidas;
create trigger trg_reporte_partida_referencia
  before insert or update of tipo, produccion_taller_id, orden_id on public.reporte_produccion_partidas
  for each row execute function private.exigir_referencia_reporte_partida();

alter table public.reporte_produccion_partidas
  drop constraint if exists reporte_produccion_partidas_check;

comment on trigger trg_reporte_partida_referencia on public.reporte_produccion_partidas is
  'Al capturar piezas se exige orden o partida; si luego se borra la orden el renglón se conserva sin ella (sql/reporte_partidas_conservar_al_borrar.sql).';

commit;
