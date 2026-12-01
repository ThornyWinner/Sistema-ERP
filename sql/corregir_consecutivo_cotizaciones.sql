-- =====================================================================
-- corregir_consecutivo_cotizaciones.sql — Empareja el consecutivo de folios de cotización
-- =====================================================================
-- Las cotizaciones de prueba se insertaron directo en la tabla (con folio propio) y el
-- consecutivo quedó atrás (iba en 8 con folios hasta COT-2026-000011). Por eso
-- guardar_cotizacion intentaba repetir un folio y fallaba con
-- "duplicate key value violates unique constraint cotizaciones_folio_key".
-- Este script sube el consecutivo de cada año al folio más alto que ya existe (nunca
-- lo baja). Se puede correr las veces que sea.
-- =====================================================================
insert into public.consecutivos_documentos (tipo_documento, anio, ultimo_numero)
select 'COTIZACION', split_part(folio, '-', 2)::int, max(split_part(folio, '-', 3)::int)
from public.cotizaciones
where folio ~ '^COT-\d{4}-\d+$'
group by split_part(folio, '-', 2)::int
on conflict (tipo_documento, anio) do update
  set ultimo_numero = greatest(public.consecutivos_documentos.ultimo_numero, excluded.ultimo_numero);

select tipo_documento, anio, ultimo_numero
from public.consecutivos_documentos
where tipo_documento = 'COTIZACION'
order by anio;
