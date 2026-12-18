-- sistema_en_vivo.sql — Cambios en vivo en todo el sistema.
--
-- Agrega a la publicación `supabase_realtime` las tablas que las pantallas escuchan con
-- useCambiosEnVivo (src/app/lib/enVivo.ts): órdenes y sus partidas, pagos, clientes,
-- catálogos, cotizaciones, prospectos, cobranza, comprobantes, autorizaciones, muestras,
-- listas de tallas y nombres, producción por persona, facturación, asistencia,
-- vacaciones, devoluciones, comisiones y la biblioteca de logos. Incluye también
-- recursos_diseno y plantillas_prenda (lo mismo que sql/diseno_recursos_en_vivo.sql).
--
-- Realtime respeta las políticas RLS: cada usuario sólo recibe avisos de las filas que
-- ya puede ver. Las pantallas sólo reciben el aviso "algo cambió" y vuelven a consultar.
--
-- Idempotente: se puede ejecutar más de una vez.

do $$
declare
  t text;
begin
  foreach t in array array[
    'ordenes', 'orden_detalles', 'personalizaciones', 'pagos', 'clientes',
    'contactos_cliente', 'productos', 'variantes_producto', 'materiales', 'proveedores',
    'cotizaciones', 'cotizacion_partidas', 'prospectos', 'cobranza_avisos',
    'comprobantes_pago', 'autorizaciones_venta', 'muestras_prestadas',
    'listas_tallas', 'listas_tallas_respuestas', 'estampado_prendas',
    'reportes_produccion', 'reporte_produccion_partidas',
    'solicitudes_factura', 'cfdis',
    'checadas', 'incidencias', 'vacaciones', 'finiquitos', 'documentos',
    'metas_vendedor', 'devoluciones', 'devolucion_partidas',
    'logos_cliente', 'recursos_diseno', 'plantillas_prenda'
  ]
  loop
    if to_regclass('public.' || t) is not null and not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- Verificación: debe listar todas las tablas anteriores.
select tablename from pg_publication_tables
where pubname = 'supabase_realtime' and schemaname = 'public'
order by tablename;
