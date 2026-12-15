-- =============================================================================
-- vaciar_datos_prueba.sql — Deja la base lista para capturar información real desde
-- cero. BORRA TODO lo operativo y conserva solo usuarios, empleados y la estructura
-- del sistema. NO SE PUEDE DESHACER (salvo con un respaldo de Supabase).
--
-- SE CONSERVA:
--   · Usuarios (y sus cuentas de acceso) y los empleados ligados a un usuario, con su PIN.
--   · Configuración del sistema: roles, estados de orden/pago/producción, tipos de
--     venta, métodos de pago, series de CFDI, parámetros, políticas de venta, días
--     inhábiles, tallas, colores, categorías de producto y datos fiscales.
--   · Estructura: talleres, sedes, horarios, máquinas, catálogo de productos y sus
--     variantes, catálogo de hilos, escalas de mayoreo, cuentas de depósito y
--     categorías de activos.
--
-- SE BORRA: todo lo demás de public (clientes, prospectos, cotizaciones, órdenes,
-- pagos, devoluciones, CFDI, diseño, producción, inventario y materiales,
-- proveedores, activos, asistencia, incidencias, vacaciones, prenóminas, documentos,
-- finiquitos, notificaciones, etc.), la ex-empleada de prueba (sin usuario) y los
-- respaldos de demostración del esquema private. La lista de tablas se arma sola:
-- cualquier tabla nueva que no esté en la lista de "se conserva" también se vacía.
--
-- FOLIOS: órdenes, cotizaciones y devoluciones vuelven a empezar en 1 (y los folios
-- de recepciones y códigos de activo). Las series de CFDI (factura A, pago P, etc.)
-- NO se reinician porque continúan tus folios fiscales.
--
-- ARCHIVOS: los de Storage se borran aparte con scripts/vaciar_storage.mjs (Supabase
-- no permite borrarlos desde SQL).
--
-- Uso: Supabase → SQL Editor → pegar y correr TODO el archivo. Corre en una sola
-- transacción: si algo falla, no se borra nada.
-- =============================================================================

do $vaciar$
declare
  c_conservar constant text[] := array[
    -- usuarios y personal
    'usuarios', 'empleados', 'empleado_pin',
    -- configuración del sistema
    'roles', 'estados_orden', 'estados_pago', 'estados_produccion', 'tipos_venta', 'metodos_pago',
    'series_folios', 'consecutivos_documentos', 'parametros_diseno', 'parametros_produccion',
    'politicas_venta', 'dias_inhabiles', 'tallas', 'colores', 'categorias_producto', 'empresa_fiscal',
    -- estructura
    'talleres', 'sedes', 'horarios', 'horario_dias', 'maquinas', 'productos', 'variantes_producto',
    'hilos_catalogo', 'escalas_mayoreo', 'cuentas_deposito', 'activo_categorias'
  ];
  v_vaciar text[];   -- todas las tablas que se vacían
  v_borrar text[] := '{}';  -- las que se vacían con DELETE (las referencia algo que no se trunca)
  v_truncar text[];
  v_mas text[];
  v_tabla text;
  v_n integer;
  r record;
begin
  -- 1. Lo que se conserva pero apunta a algo que se borra: se deja sin referencia.
  update public.hilos_catalogo set material_id = null where material_id is not null;
  update public.maquinas set activo_id = null where activo_id is not null;
  update public.parametros_diseno set bordado_entretela_material = null where bordado_entretela_material is not null;

  select array_agg(c.relname::text order by c.relname) into v_vaciar
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind in ('r', 'p')
     and c.relname <> all (c_conservar);

  -- 2. TRUNCATE no acepta una tabla a la que apunte una llave foránea de otra tabla que
  --    no se trunca (p. ej. maquinas → activos). Esas, y las que ellas referencian, se
  --    vacían con DELETE.
  loop
    select array_agg(distinct c.confrelid::regclass::text) into v_mas
      from pg_constraint c
     where c.contype = 'f'
       and c.confrelid::regclass::text = any (v_vaciar)
       and not (c.confrelid::regclass::text = any (v_borrar))
       and c.conrelid <> c.confrelid
       and (not (c.conrelid::regclass::text = any (v_vaciar)) or c.conrelid::regclass::text = any (v_borrar));
    exit when v_mas is null;
    v_borrar := v_borrar || v_mas;
  end loop;
  select array_agg(t) into v_truncar from unnest(v_vaciar) t where not (t = any (v_borrar));

  -- 3. Vaciar. Sin CASCADE a propósito: si alguna tabla que se conserva dependiera de
  --    una que se vacía, falla en lugar de borrarla en cascada.
  execute 'truncate table ' || (select string_agg(format('public.%I', t), ', ') from unnest(v_truncar) t) || ' restart identity';
  raise notice 'Tablas vaciadas con TRUNCATE (%): %', array_length(v_truncar, 1), array_to_string(v_truncar, ', ');

  -- Las demás, con DELETE y sin triggers (para que no se disparen validaciones ni
  -- avisos), empezando por las que ninguna otra pendiente referencia.
  while coalesce(array_length(v_borrar, 1), 0) > 0 loop
    select t into v_tabla from unnest(v_borrar) t
     where not exists (select 1 from pg_constraint c
                        where c.contype = 'f' and c.confrelid::regclass::text = t and c.conrelid <> c.confrelid
                          and c.conrelid::regclass::text = any (v_borrar))
     limit 1;
    if v_tabla is null then
      raise exception 'Referencias circulares entre %; no se borró nada.', v_borrar;
    end if;
    execute format('alter table public.%I disable trigger user', v_tabla);
    execute format('delete from public.%I', v_tabla);
    get diagnostics v_n = row_count;
    execute format('alter table public.%I enable trigger user', v_tabla);
    raise notice 'Vaciada con DELETE: % (% registros)', v_tabla, v_n;
    v_borrar := array_remove(v_borrar, v_tabla);
  end loop;

  -- 3. Ex-empleados sin usuario (registros de prueba, p. ej. el ejemplo de finiquito).
  delete from public.empleados where usuario_id is null;
  get diagnostics v_n = row_count;
  raise notice 'Empleados sin usuario borrados: %', v_n;

  -- 4. Folios internos desde 1.
  update public.consecutivos_documentos set ultimo_numero = 0;
  if to_regclass('public.recepciones_prendas_folio_seq') is not null then
    alter sequence public.recepciones_prendas_folio_seq restart with 1;
  end if;
  if to_regclass('public.activos_codigo_seq') is not null then
    alter sequence public.activos_codigo_seq restart with 1;
  end if;

  -- 5. Respaldos y referencia de los scripts de demostración (esquema private).
  for r in
    select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'private' and c.relkind = 'r' and c.relname like 'demo\_%'
  loop
    execute format('truncate table private.%I', r.relname);
    raise notice 'Vaciada private.%', r.relname;
  end loop;
end
$vaciar$;

-- Resumen: tablas que conservan registros.
select c.relname as tabla,
       (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from public.%I', c.relname), false, true, '')))[1]::text::int as registros
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relkind = 'r'
 order by registros desc, tabla;
