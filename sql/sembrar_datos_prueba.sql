-- =============================================================================
-- sembrar_datos_prueba.sql — Llena TODAS las pantallas con datos de prueba sobre una
-- base recién vaciada (sql/vaciar_datos_prueba.sql). Usa los usuarios, empleados,
-- talleres, máquinas y catálogo de productos que se conservan.
--
-- Fechas relativas a HOY (cada sección calcula private.hoy_local()), así que sirve el
-- día que se corra. Después se pueden mantener al día con sql/demo_fechas_al_dia.sql.
--
-- Uso: Supabase → SQL Editor → correr el archivo completo (o sección por sección, en
-- orden). Cada sección simula la sesión de un usuario (request.jwt.claims) para que los
-- triggers y funciones del sistema se comporten igual que desde la app.
-- Se detiene si ya hay órdenes (no es para correrse dos veces).
-- La sección 10 reparte el avance de producción por turno FIFO: antes de correrla hay
-- que crear la función con sql/demo_turnos_fifo.sql.
-- Las secciones 10 a 12 usan lo de sql/fila_talleres_orden.sql,
-- sql/mayoreo_precio_por_rango.sql y sql/horarios_por_dia.sql (correrlos antes).
--
-- Lo que necesita archivos reales en Storage (bocetos, logos con archivo, plantillas,
-- recursos, muestras de bordado, referencias) lo agregan después:
--   node scripts/datos_prueba_disenos.mjs
--   node scripts/datos_prueba_pantallas.mjs
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 0. Funciones auxiliares (se borran al final, sección 99)
-- -----------------------------------------------------------------------------
create or replace function private.sem_jwt(p_usuario text) returns void
language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', (select auth_user_id from public.usuarios where username = p_usuario), 'role', 'authenticated')::text, false);
$$;

create or replace function private.sem_uid(p_usuario text) returns uuid
language sql stable as $$ select id from public.usuarios where username = p_usuario $$;

create or replace function private.sem_emp(p_nombre text) returns uuid
language sql stable as $$ select id from public.empleados where nombre like p_nombre || '%' order by nombre limit 1 $$;

create or replace function private.sem_cli(p_texto text) returns uuid
language sql stable as $$ select id from public.clientes where razon_social ilike '%' || p_texto || '%' order by created_at limit 1 $$;

-- Fecha local + hora → timestamptz.
create or replace function private.sem_ts(p_fecha date, p_hora text) returns timestamptz
language sql immutable as $$ select (p_fecha + p_hora::time) at time zone 'America/Monterrey' $$;

-- Hoy + n días.
create or replace function private.sem_d(p_dias integer) returns date
language sql stable as $$ select private.hoy_local() + p_dias $$;

-- Dígito verificador de CLABE (pesos 3,7,1).
create or replace function private.sem_clabe(p_17 text) returns text
language sql immutable as $$
  select p_17 || ((10 - (sum(((substr(p_17, i, 1))::int * (array[3,7,1])[((i - 1) % 3) + 1]) % 10) % 10)) % 10)::text
    from generate_series(1, 17) i
$$;

-- Dígito verificador Luhn (tarjetas).
create or replace function private.sem_luhn(p_15 text) returns text
language sql immutable as $$
  select p_15 || ((10 - (sum(case when (16 - i) % 2 = 1 then
            case when substr(p_15, i, 1)::int * 2 > 9 then substr(p_15, i, 1)::int * 2 - 9 else substr(p_15, i, 1)::int * 2 end
          else substr(p_15, i, 1)::int end) % 10)) % 10)::text
    from generate_series(1, 15) i
$$;

/*
 Crea una orden como lo hace la app (cabecera, partidas, personalización y pasos de
 taller) y deja el avance de producción indicado. p:
   cliente (texto de la razón social), vendedor (username), creada / entrega (días
   respecto a hoy), tipo ('Fabricacion'|'Comercialización'|'Venta Rápida'|'Mixto'),
   metodo, notas, descuento, partidas: [{desc, prenda, talla, color, cant, precio, tipo,
   producto, var_talla, talleres:[...], hechos, proceso, lugar, hilos:[...]}]
   hechos = cuántos talleres ya terminó; proceso = el siguiente está en proceso.
*/
create or replace function private.sem_orden(p jsonb) returns uuid
language plpgsql as $$
declare
  v_hoy date := private.hoy_local();
  v_creada date := v_hoy + (p->>'creada')::int;
  v_entrega date := case when p ? 'entrega' then v_hoy + (p->>'entrega')::int end;
  v_creada_ts timestamptz := private.sem_ts(v_creada, '10:' || lpad((abs(hashtext(p::text)) % 50 + 5)::text, 2, '0'));
  v_orden uuid;
  v_det uuid;
  v_prod uuid;
  v_var uuid;
  v_pers uuid;
  v_n integer;
  v_seg integer;
  v_fin_base date;
  v_estado text;
  v_ini timestamptz;
  v_fin timestamptz;
  v_taller text;
  v_usuario uuid;
  pa jsonb;
  k integer;
begin
  insert into public.ordenes (cliente_id, vendedor_id, fecha_creacion, fecha_entrega, created_at, notas, descuento, anticipo,
                              estado_id, estado_pago_id, tipo_venta_id, metodo_pago_id, con_factura)
  values (private.sem_cli(p->>'cliente'), private.sem_uid(p->>'vendedor'), v_creada, coalesce(v_entrega, v_creada), v_creada_ts,
          p->>'notas', 0, 0,
          (select id from public.estados_orden where nombre = 'Pendiente'),
          (select id from public.estados_pago where nombre = 'Pendiente'),
          (select id from public.tipos_venta where nombre = coalesce(p->>'tipo', 'Fabricacion')),
          (select id from public.metodos_pago where nombre = coalesce(p->>'metodo', 'Transferencia')),
          coalesce((p->>'factura')::boolean, false))
  returning id into v_orden;
  if p ? 'clave' then
    insert into private.sem_ordenes (clave, id) values (p->>'clave', v_orden);
  end if;

  for pa in select * from jsonb_array_elements(p->'partidas') loop
    v_prod := (select id from public.productos where nombre = pa->>'producto');
    v_var := null;
    if pa->>'tipo' = 'directa' then
      select id into v_var from public.variantes_producto
       where producto_id = v_prod and talla = pa->>'var_talla' order by stock desc limit 1;
    end if;
    insert into public.orden_detalles (orden_id, producto_id, variante_id, cantidad, precio_unitario, tipo_produccion, descripcion,
                                       tipo_prenda, talla, color, marca, notas, created_at)
    values (v_orden, v_prod, v_var, (pa->>'cant')::int, (pa->>'precio')::numeric, coalesce(pa->>'tipo', 'fabricacion'),
            coalesce(pa->>'desc', pa->>'producto'), pa->>'prenda', pa->>'talla', pa->>'color', pa->>'marca', pa->>'notas', v_creada_ts)
    returning id into v_det;

    if pa ? 'lugar' then
      insert into public.personalizaciones (orden_detalle_id, lugar_bordado, logo_url, notas, created_at)
      values (v_det, pa->>'lugar', pa->>'logo', pa->>'pers_notas', v_creada_ts) returning id into v_pers;
      insert into public.personalizacion_hilos (personalizacion_id, color_hilo)
      select v_pers, h from jsonb_array_elements_text(coalesce(pa->'hilos', '[]')) h;
    end if;

    -- Pasos de taller: los terminados se reparten entre la creación y hoy (o la entrega).
    v_n := coalesce(jsonb_array_length(pa->'talleres'), 0);
    v_seg := greatest(coalesce((pa->>'hechos')::int, 0) + case when coalesce((pa->>'proceso')::boolean, false) then 1 else 0 end, 1);
    v_fin_base := least(coalesce(v_entrega, v_hoy) - case when coalesce((pa->>'hechos')::int, 0) >= v_n then 1 else 0 end, v_hoy);
    if v_fin_base <= v_creada then v_fin_base := least(v_creada + 1, v_hoy); end if;
    for k in 1 .. v_n loop
      v_taller := pa->'talleres'->>(k - 1);
      v_estado := case when k <= coalesce((pa->>'hechos')::int, 0) then 'completed'
                       when k = coalesce((pa->>'hechos')::int, 0) + 1 and coalesce((pa->>'proceso')::boolean, false) then 'in-progress'
                       else 'pending' end;
      v_ini := case when v_estado = 'pending' then null
                    else private.sem_ts(v_creada + ((v_fin_base - v_creada) * (k - 1) / v_seg), '09:' || lpad((k * 7)::text, 2, '0')) end;
      v_fin := case when v_estado = 'completed'
                    then private.sem_ts(v_creada + ((v_fin_base - v_creada) * k / v_seg), '17:' || lpad((k * 6)::text, 2, '0')) end;
      v_usuario := case v_taller when 'diseno' then private.sem_uid('Rosy') when 'sublimacion' then private.sem_uid('Felipe')
                                 when 'corte' then private.sem_uid('Don Ramón') when 'costura' then private.sem_uid('Lupita')
                                 when 'bordado' then private.sem_uid('Lily') end;
      insert into public.produccion_taller (orden_detalle_id, taller_id, usuario_id, estado, estado_id, fecha_inicio, fecha_fin, created_at,
                                            piezas_hechas)
      values (v_det, (select id from public.talleres where nombre = v_taller), case when v_estado = 'pending' then null else v_usuario end,
              v_estado,
              (select id from public.estados_produccion where nombre = case v_estado when 'pending' then 'Pendiente'
                                                                                     when 'in-progress' then 'En proceso' else 'Finalizado' end),
              v_ini, v_fin, v_creada_ts, 0);
    end loop;
  end loop;

  if coalesce((p->>'descuento')::numeric, 0) > 0 then
    update public.ordenes set descuento = (p->>'descuento')::numeric where id = v_orden;
  end if;

  -- Historial: la creación y los cambios automáticos llevan la fecha de la orden.
  update public.historial_ordenes set created_at = v_creada_ts where orden_id = v_orden and comentario = 'Orden creada';
  update public.historial_ordenes set created_at = least(v_creada_ts + interval '1 day', now())
   where orden_id = v_orden and comentario <> 'Orden creada';
  return v_orden;
end $$;

-- Pago: fracción del total (p_fraccion) o monto fijo; fecha = hoy + días.
create or replace function private.sem_pago(p_orden uuid, p_fraccion numeric, p_dias integer, p_metodo text, p_ref text default null, p_monto numeric default null)
returns void language plpgsql as $$
declare v_monto numeric;
begin
  select round(coalesce(p_monto, total * p_fraccion), 2) into v_monto from public.ordenes where id = p_orden;
  insert into public.pagos (orden_id, fecha, monto, metodo_pago, metodo_pago_id, referencia, created_at)
  values (p_orden, private.sem_d(p_dias), v_monto, p_metodo, (select id from public.metodos_pago where nombre = p_metodo), p_ref,
          private.sem_ts(private.sem_d(p_dias), '12:30'));
end $$;

-- Cambia el estado de la orden y fecha el renglón de historial.
create or replace function private.sem_estado(p_orden uuid, p_estado text, p_dias integer, p_comentario text default null)
returns void language plpgsql as $$
begin
  update public.ordenes set estado_id = (select id from public.estados_orden where nombre = p_estado) where id = p_orden;
  update public.historial_ordenes h
     set created_at = private.sem_ts(private.sem_d(p_dias), '17:10'),
         comentario = coalesce(p_comentario, h.comentario)
   where h.id = (select id from public.historial_ordenes where orden_id = p_orden
                    and estado_nuevo_id = (select id from public.estados_orden where nombre = p_estado)
                  order by created_at desc limit 1);
end $$;

-- Órdenes sembradas por clave (para referirse a ellas en las secciones siguientes).
create table if not exists private.sem_ordenes (clave text primary key, id uuid not null);

create or replace function private.sem_o(p_clave text) returns uuid
language sql stable as $$ select id from private.sem_ordenes where clave = p_clave $$;

-- Partida de una orden: la que empieza con p_desc (o la primera).
create or replace function private.sem_det(p_clave text, p_desc text default null) returns uuid
language sql stable as $$
  select d.id from public.orden_detalles d
   where d.orden_id = private.sem_o(p_clave) and (p_desc is null or d.descripcion ilike p_desc || '%')
   order by d.precio_unitario desc, d.id limit 1
$$;

-- -----------------------------------------------------------------------------
-- 1. Clientes, proveedores, materiales, activos y precios
-- -----------------------------------------------------------------------------
do $s1$
declare v_hoy date := private.hoy_local(); r record; v_id uuid;
begin
  if exists (select 1 from public.ordenes) then
    raise exception 'La base ya tiene órdenes: este script es para una base recién vaciada (sql/vaciar_datos_prueba.sql).';
  end if;
  perform private.sem_jwt('Dany');

  -- Clientes (con datos fiscales, crédito y permiso de galería variados).
  insert into public.clientes (razon_social, nombre_comercial, contacto, telefono, email, direccion, rfc, regimen_fiscal, codigo_postal,
                               uso_cfdi, metodo_pago_cfdi, forma_pago_cfdi, limite_credito, dias_credito, giro, permiso_galeria, notas, created_at)
  values
   ('CONSTRUCTORA DEL NORTE S.A. DE C.V.', 'Constructora del Norte', 'Ing. Raúl Treviño', '8441234501', 'compras@constructoranorte.mx', 'Blvd. Venustiano Carranza 2450, Saltillo', 'CNO980512AB1', '601', '25270', 'G03', 'PPD', '99', 80000, 30, 'Construcción', 'permitido', 'Pide factura en cada pedido; paga a 30 días.', private.sem_ts(v_hoy - 420, '09:00')),
   ('MINERA SIERRA MADRE S.A. DE C.V.', 'Minera Sierra Madre', 'Lic. Patricia Saucedo', '8441234502', 'seguridad@mineraSM.mx', 'Carretera 57 km 12, Ramos Arizpe', 'MSM100301QW2', '601', '25900', 'G03', 'PPD', '99', 120000, 45, 'Minería', 'permitido', 'Uniformes de seguridad con reflejante.', private.sem_ts(v_hoy - 300, '09:00')),
   ('TRANSPORTES RÁPIDOS DEL BAJÍO S.A. DE C.V.', 'TRB', 'Sr. Hugo Martínez', '4771234503', 'operaciones@trb.com.mx', 'Av. Industrial 820, León', 'TRB050817KJ3', '601', '37490', 'G03', 'PUE', '03', 0, null, 'Transporte', 'permitido', null, private.sem_ts(v_hoy - 200, '09:00')),
   ('CERVECERÍA DEL DESIERTO S. DE R.L. DE C.V.', 'Cervecería del Desierto', 'Mariana Fuentes', '8441234504', 'marketing@cerveceriadesierto.mx', 'Calle Allende 315, Centro, Saltillo', 'CDE160204LM4', '601', '25000', 'G03', 'PUE', '03', 0, null, 'Alimentos y bebidas', 'privado', 'No publicar sus diseños: piden confidencialidad.', private.sem_ts(v_hoy - 120, '09:00')),
   ('HOTEL REAL DE SALTILLO S.A. DE C.V.', 'Hotel Real', 'Gerente de A y B', '8441234505', 'gerencia@hotelreal.mx', 'Blvd. Los Fundadores 2100, Saltillo', 'HRS020715PO5', '601', '25280', 'G03', 'PUE', '04', 30000, 15, 'Hotelería', 'permitido', null, private.sem_ts(v_hoy - 260, '09:00')),
   ('AGROINDUSTRIAS LA LAGUNA S.P.R. DE R.L.', 'Agro Laguna', 'Ing. Martínez', '8711234506', 'almacen@agrolaguna.mx', 'Km 8 carretera Torreón-Matamoros', 'ALL110923ZX6', '601', '27400', 'G03', 'PPD', '99', 50000, 30, 'Agroindustria', 'permitido', 'Trae sus propias playeras para bordar.', private.sem_ts(v_hoy - 150, '09:00')),
   ('ESCUELA TÉCNICA INDUSTRIAL NO. 12', 'ETI 12', 'Profra. Leticia Ramos', '8441234507', 'direccion@eti12.edu.mx', 'Calle Hidalgo 1450, Saltillo', 'ETI850301AB7', '603', '25010', 'G03', 'PUE', '01', 0, null, 'Educación', 'permitido', null, private.sem_ts(v_hoy - 270, '09:00')),
   ('HOSPITAL SAN JOSÉ DE COAHUILA S.C.', 'Hospital San José', 'Enf. Claudia Reyna', '8441234508', 'compras@hsanjose.mx', 'Av. Universidad 900, Saltillo', 'HSJ990410CD8', '601', '25280', 'G03', 'PPD', '99', 60000, 30, 'Salud', 'privado', null, private.sem_ts(v_hoy - 340, '09:00')),
   ('RESTAURANTE EL FOGÓN NORTEÑO S.A. DE C.V.', 'El Fogón Norteño', 'Chef Arturo Garza', '8441234509', 'chef@elfogon.mx', 'Calle Victoria 220, Centro, Saltillo', 'RFN150612EF9', '601', '25000', 'G03', 'PUE', '03', 0, null, 'Restaurantes', 'permitido', null, private.sem_ts(v_hoy - 390, '09:00')),
   ('AUTOPARTES MAGNUM DEL NORTE S.A. DE C.V.', 'Magnum Autopartes', 'Lic. Sofía Cárdenas', '8441234510', 'rh@magnumautopartes.mx', 'Parque Industrial Derramadero, Saltillo', 'AMN070922GH1', '601', '25300', 'G03', 'PPD', '99', 150000, 30, 'Automotriz', 'permitido', 'Uniformes por área; manda lista de tallas.', private.sem_ts(v_hoy - 60, '09:00')),
   ('CLUB DEPORTIVO HALCONES A.C.', 'Halcones FC', 'Prof. Daniel Ochoa', '8441234511', 'halconesfc@gmail.com', 'Unidad deportiva Nazario Ortiz, Saltillo', 'CDH180115IJ2', '603', '25290', 'G03', 'PUE', '03', 0, null, 'Deportes', 'permitido', 'Uniformes sublimados con nombre y número.', private.sem_ts(v_hoy - 30, '09:00')),
   ('TALLER MECÁNICO HERMANOS RUIZ', 'Hermanos Ruiz', 'Sr. Pedro Ruiz', '8441234512', null, 'Calle Abasolo 77, Saltillo', null, null, null, null, null, null, 0, null, 'Talleres', null, 'Cliente sin compras recientes.', private.sem_ts(v_hoy - 440, '09:00')),
   ('PÚBLICO EN GENERAL', null, null, null, null, null, 'XAXX010101000', '616', '25000', 'S01', 'PUE', '01', 0, null, null, null, 'Ventas de mostrador.', private.sem_ts(v_hoy - 440, '08:00'));

  -- Proveedores y sus cuentas bancarias (CLABE y tarjeta con dígito verificador válido).
  insert into public.proveedores (nombre, contacto, telefono, email, calificacion, created_at) values
   ('Textiles del Norte', 'Jorge Villarreal', '8183456701', 'ventas@textilesnorte.mx', 4.6, private.sem_ts(v_hoy - 400, '09:00')),
   ('Hilos y Avíos Saltillo', 'Lucía Medina', '8443456702', 'pedidos@hilosavios.mx', 4.2, private.sem_ts(v_hoy - 400, '09:00')),
   ('Uniformes Mayoreo MX', 'Ernesto Gallegos', '3333456703', 'mayoreo@uniformesmx.com', 3.8, private.sem_ts(v_hoy - 300, '09:00')),
   ('Papel Sublimación Pro', 'Andrea Lozano', '5553456704', 'contacto@sublimacionpro.mx', 4.9, private.sem_ts(v_hoy - 250, '09:00')),
   ('Accesorios Industriales Coahuila', 'Mario Esquivel', '8443456705', 'aic@accesoriosind.mx', 3.5, private.sem_ts(v_hoy - 180, '09:00'));
  insert into public.proveedores_cuentas (proveedor_id, tipo, numero, banco, titular, principal, notas)
  select p.id, x.tipo, x.numero, x.banco, x.titular, x.principal, x.notas
  from (values
    ('Textiles del Norte', 'clabe', private.sem_clabe('01258000456789012'), 'BBVA', 'Textiles del Norte S.A. de C.V.', true, 'Transferencias de telas'),
    ('Textiles del Norte', 'cuenta', '0123456789', 'BBVA', 'Textiles del Norte S.A. de C.V.', false, null),
    ('Hilos y Avíos Saltillo', 'clabe', private.sem_clabe('07258000987654321'), 'Banorte', 'Lucía Medina Ortiz', true, null),
    ('Uniformes Mayoreo MX', 'clabe', private.sem_clabe('01418000112233445'), 'Santander', 'Uniformes Mayoreo MX S.A.', true, 'Pedir confirmación antes de transferir'),
    ('Papel Sublimación Pro', 'tarjeta', private.sem_luhn('415231000123456'), 'BBVA', 'Andrea Lozano', true, 'Depósito en OXXO'),
    ('Accesorios Industriales Coahuila', 'cuenta', '56781234901', 'Banamex', 'AIC S.A. de C.V.', true, null)
  ) x(prov, tipo, numero, banco, titular, principal, notas)
  join public.proveedores p on p.nombre = x.prov;

  -- Materiales (sin existencia: se cargan con entradas al kárdex).
  insert into public.materiales (nombre, tipo, unidad, stock_actual, stock_minimo, precio_unitario, proveedor_id, created_at)
  select x.nombre, x.tipo, x.unidad, 0, x.minimo, x.precio, p.id, private.sem_ts(v_hoy - 400, '09:00')
  from (values
    ('Tela gabardina azul marino', 'tela', 'metros', 150, 62, 'Textiles del Norte'),
    ('Tela drill gris Oxford', 'tela', 'metros', 120, 58, 'Textiles del Norte'),
    ('Tela piqué blanca (polo)', 'tela', 'metros', 100, 48, 'Textiles del Norte'),
    ('Tela dry-fit blanca (sublimación)', 'tela', 'metros', 200, 45, 'Textiles del Norte'),
    ('Tela antifluido azul cielo', 'tela', 'metros', 80, 70, 'Textiles del Norte'),
    ('Hilo de bordar blanco Madeira 1800', 'hilo', 'piezas', 10, 85, 'Hilos y Avíos Saltillo'),
    ('Hilo de bordar negro Madeira 1801', 'hilo', 'piezas', 10, 85, 'Hilos y Avíos Saltillo'),
    ('Hilo de bordar azul marino Madeira 1842', 'hilo', 'piezas', 8, 85, 'Hilos y Avíos Saltillo'),
    ('Hilo de bordar amarillo oro Madeira 1624', 'hilo', 'piezas', 6, 85, 'Hilos y Avíos Saltillo'),
    ('Hilo de costura poliéster negro', 'hilo', 'piezas', 20, 35, 'Hilos y Avíos Saltillo'),
    ('Entretela para bordado (rollo)', 'accesorio', 'metros', 50, 12, 'Hilos y Avíos Saltillo'),
    ('Papel de sublimación 44"', 'accesorio', 'metros', 300, 6.5, 'Papel Sublimación Pro'),
    ('Botones de pasta 4 orificios', 'accesorio', 'piezas', 500, 0.8, 'Accesorios Industriales Coahuila'),
    ('Cierre metálico 18 cm', 'accesorio', 'piezas', 100, 9.5, 'Accesorios Industriales Coahuila'),
    ('Cinta reflejante plata 2"', 'accesorio', 'metros', 100, 14, 'Accesorios Industriales Coahuila')
  ) x(nombre, tipo, unidad, minimo, precio, prov)
  join public.proveedores p on p.nombre = x.prov;

  -- Entradas de compra (kárdex con costo y proveedor), escalonadas en el tiempo.
  for r in
    select m.id, m.nombre, m.proveedor_id, x.cant, x.costo, x.dias, x.ref
    from (values
      ('Tela gabardina azul marino', 400, 60, -120, 'FAC-TN-8812'), ('Tela gabardina azul marino', 250, 62, -25, 'FAC-TN-9120'),
      ('Tela drill gris Oxford', 300, 58, -90, 'FAC-TN-8950'),
      ('Tela piqué blanca (polo)', 350, 47, -60, 'FAC-TN-9001'), ('Tela piqué blanca (polo)', 150, 48, -12, 'FAC-TN-9188'),
      ('Tela dry-fit blanca (sublimación)', 500, 44, -45, 'FAC-TN-9050'),
      ('Tela antifluido azul cielo', 120, 70, -70, 'FAC-TN-8990'),
      ('Hilo de bordar blanco Madeira 1800', 40, 85, -50, 'HA-3321'), ('Hilo de bordar negro Madeira 1801', 36, 85, -50, 'HA-3321'),
      ('Hilo de bordar azul marino Madeira 1842', 20, 85, -50, 'HA-3321'), ('Hilo de bordar amarillo oro Madeira 1624', 12, 85, -50, 'HA-3321'),
      ('Hilo de costura poliéster negro', 60, 35, -80, 'HA-3290'),
      ('Entretela para bordado (rollo)', 200, 12, -40, 'HA-3330'),
      ('Papel de sublimación 44"', 900, 6.5, -30, 'SP-1102'),
      ('Botones de pasta 4 orificios', 3000, 0.8, -100, 'AIC-778'),
      ('Cierre metálico 18 cm', 250, 9.5, -100, 'AIC-778'),
      ('Cinta reflejante plata 2"', 300, 14, -65, 'AIC-801')
    ) x(nombre, cant, costo, dias, ref)
    join public.materiales m on m.nombre = x.nombre
    order by x.dias
  loop
    perform public.registrar_entrada_material(r.id, r.cant, r.costo, r.proveedor_id, r.ref, 'Compra de reposición');
    update public.movimientos_material set created_at = private.sem_ts(v_hoy + r.dias, '11:00')
     where id = (select id from public.movimientos_material where material_id = r.id order by created_at desc limit 1);
  end loop;

  -- Ajuste por conteo físico (un faltante).
  perform public.ajustar_existencia_material((select id from public.materiales where nombre = 'Cierre metálico 18 cm'), 238, 'Conteo físico: faltaron 12 piezas');
  update public.movimientos_material set created_at = private.sem_ts(v_hoy - 9, '18:00')
   where id = (select id from public.movimientos_material order by created_at desc limit 1);

  -- Catálogo de hilos ligado al inventario; entretela de los parámetros de Diseño.
  update public.hilos_catalogo h set material_id = m.id
    from public.materiales m
   where (h.codigo, m.nombre) in (('1800', 'Hilo de bordar blanco Madeira 1800'), ('1801', 'Hilo de bordar negro Madeira 1801'),
                                  ('1842', 'Hilo de bordar azul marino Madeira 1842'), ('1624', 'Hilo de bordar amarillo oro Madeira 1624'))
     and h.marca ilike 'Madeira%';
  update public.parametros_diseno set bordado_entretela_material = (select id from public.materiales where nombre = 'Entretela para bordado (rollo)');

  -- Activo fijo (uno en mantenimiento y uno dado de baja) y las máquinas ligadas.
  insert into public.activos (nombre, descripcion, categoria_id, marca, modelo, numero_serie, sede_id, ubicacion, responsable_id, proveedor_id,
                              factura_compra, fecha_adquisicion, fecha_inicio_uso, costo_adquisicion, valor_residual, tasa_depreciacion,
                              estado, fecha_baja, motivo_baja, valor_baja, notas, created_by)
  select x.nombre, x.descr, c.id, x.marca, x.modelo, x.serie, s.id, x.ubic, private.sem_emp(x.resp), null, x.factura,
         v_hoy - x.dias, v_hoy - x.dias + 3, x.costo, x.residual, x.tasa, x.estado,
         case when x.estado = 'baja' then v_hoy - 20 end, case when x.estado = 'baja' then 'venta' end,
         case when x.estado = 'baja' then 4500 end, x.notas, private.sem_uid('Dany')
  from (values
    ('Bordadora Tajima 6 cabezas', 'Bordadora industrial TMEZ-SC 6 cabezas, 15 agujas', 'Maquinaria textil (corte, costura, bordado)', 'Tajima', 'TMEZ-SC1506', 'TJ-6C-20871', 'Taller de Bordado', 'Nave principal', 'Liliana', 'FAC-TJ-1120', 1500, 685000, 68500, 0.10, 'activo', null),
    ('Bordadora Tajima 4 cabezas', 'Bordadora TMAR-K 4 cabezas', 'Maquinaria textil (corte, costura, bordado)', 'Tajima', 'TMAR-KC1504', 'TJ-4C-19002', 'Taller de Bordado', 'Nave principal', 'Jesús', 'FAC-TJ-0988', 2100, 420000, 42000, 0.10, 'mantenimiento', 'Cambio de tarjeta de control en proceso'),
    ('Bordadora Tajima 1 cabeza', 'Bordadora compacta para muestras', 'Maquinaria textil (corte, costura, bordado)', 'Tajima', 'SAI MDP-S1501', 'TJ-1C-30551', 'Taller de Bordado', 'Área de muestras', 'Liliana', 'FAC-TJ-1402', 600, 145000, 14500, 0.10, 'activo', null),
    ('Calandra de sublimación 1.6 m', 'Calandra rotativa para rollo', 'Maquinaria textil (corte, costura, bordado)', 'Monti Antonio', 'MiniCal 160', 'MA-160-7781', 'Establecimiento', 'Área de sublimación', 'Felipe', 'FAC-MA-221', 900, 310000, 31000, 0.10, 'activo', null),
    ('Cortadora vertical 8"', 'Cortadora de cuchilla vertical', 'Maquinaria textil (corte, costura, bordado)', 'Eastman', 'Blue Streak II', 'EM-8-44120', 'Taller de Costura', 'Mesa de corte', 'Ramón', 'FAC-EM-090', 2600, 38000, 3800, 0.10, 'activo', null),
    ('Computadora de diseño', 'PC con tarjeta gráfica para Corel/Illustrator', 'Equipo de cómputo', 'Dell', 'Precision 3660', 'DL-PR-55123', 'Establecimiento', 'Oficina de diseño', 'Rosa Linda', 'FAC-DL-7710', 400, 42000, 0, 0.30, 'activo', null),
    ('Camioneta de reparto', 'Nissan NP300 para entregas', 'Equipo de transporte', 'Nissan', 'NP300 2022', '3N6AD33A1NK000123', 'Establecimiento', 'Estacionamiento', 'Miguel Ángel Salas Muñiz', 'FAC-NI-3321', 1100, 410000, 120000, 0.25, 'activo', null),
    ('Escritorio de recepción', 'Escritorio en L con cajonera', 'Mobiliario y equipo de oficina', 'Offiho', 'L-160', null, 'Establecimiento', 'Recepción', 'Karla', null, 1800, 9500, 500, 0.10, 'baja', 'Se vendió al renovar la recepción')
  ) x(nombre, descr, cat, marca, modelo, serie, sede, ubic, resp, factura, dias, costo, residual, tasa, estado, notas)
  join public.activo_categorias c on c.nombre = x.cat
  join public.sedes s on s.nombre = x.sede;

  update public.maquinas m set activo_id = a.id from public.activos a
   where (m.nombre, a.nombre) in (('Tajima 6 cabezas', 'Bordadora Tajima 6 cabezas'), ('Tajima 4 cabezas', 'Bordadora Tajima 4 cabezas'),
                                  ('Tajima 1 cabeza', 'Bordadora Tajima 1 cabeza'), ('Calandra', 'Calandra de sublimación 1.6 m'),
                                  ('Máquina de corte', 'Cortadora vertical 8"'));

  insert into public.activo_mantenimientos (activo_id, fecha, tipo, descripcion, costo, realizado_por, proximo)
  select a.id, v_hoy + x.dias, x.tipo, x.descr, x.costo, x.quien, v_hoy + x.prox
  from (values
    ('Bordadora Tajima 6 cabezas', -95, 'preventivo', 'Servicio anual: lubricación, ajuste de gancho y tensiones', 4200, 'Técnico Tajima', 270),
    ('Bordadora Tajima 4 cabezas', -3, 'correctivo', 'Falla en tarjeta de control; se envió a reparación', 8900, 'Servicio Técnico Bordamex', 30),
    ('Calandra de sublimación 1.6 m', -40, 'preventivo', 'Limpieza de fieltro y calibración de temperatura', 1500, 'Felipe Briones', 50),
    ('Camioneta de reparto', -15, 'preventivo', 'Afinación y cambio de aceite (45,000 km)', 3800, 'Agencia Nissan', 165)
  ) x(activo, dias, tipo, descr, costo, quien, prox)
  join public.activos a on a.nombre = x.activo;

  -- Costos de compra de los productos con existencia y precios especiales por cliente.
  insert into public.costos_compra (producto_id, variante_id, costo, updated_by)
  select p.id, null, x.costo, private.sem_uid('Dany')
  from (values ('Camisa Industrial Manga Larga', 285), ('Pantalón Cargo Reforzado', 340), ('Camisa Ejecutiva', 230),
               ('Chaleco Reflectivo', 165), ('Overol Completo', 470)) x(nombre, costo)
  join public.productos p on p.nombre = x.nombre;

  insert into public.precios_cliente (cliente_id, producto_id, descuento_pct, precio, vigente_hasta, notas, updated_by)
  values
   (private.sem_cli('CONSTRUCTORA'), (select id from public.productos where nombre = 'Camisa Industrial Manga Larga'), null, 480, v_hoy + 180, 'Precio por volumen (más de 50 piezas al año)', private.sem_uid('Dany')),
   (private.sem_cli('CONSTRUCTORA'), null, 5, null, v_hoy + 180, 'Descuento general por cliente frecuente', private.sem_uid('Dany')),
   (private.sem_cli('MINERA'), (select id from public.productos where nombre = 'Chaleco Reflectivo'), null, 350, v_hoy + 90, 'Convenio anual 2026', private.sem_uid('Dany')),
   (private.sem_cli('MAGNUM'), null, 8, null, v_hoy - 5, 'Promoción de apertura (ya venció)', private.sem_uid('Dany'));
end $s1$;

-- -----------------------------------------------------------------------------
-- 2. Órdenes en todos los estados, con pagos e historial (un año de historia)
--    Claves: H* históricas entregadas, P* en proceso, C* canceladas.
-- -----------------------------------------------------------------------------
do $s2$
declare o jsonb;
begin
  perform private.sem_jwt('Dany');
  for o in select * from jsonb_array_elements($j$[
   {"clave":"H3","cliente":"HERMANOS RUIZ","vendedor":"Ángel","creada":-430,"entrega":-428,"tipo":"Venta Rápida","metodo":"Efectivo","notas":"Venta de mostrador",
    "partidas":[{"producto":"Overol Completo","tipo":"directa","var_talla":"L","cant":4,"precio":850},{"producto":"Overol Completo","tipo":"directa","var_talla":"M","cant":4,"precio":850}]},
   {"clave":"H1","cliente":"CONSTRUCTORA","vendedor":"Karla","creada":-400,"entrega":-385,"factura":true,"notas":"Uniformes de obra 2025",
    "partidas":[{"desc":"Camisa industrial bordada","prenda":"camisa","talla":"CH a XG","color":"Azul marino","cant":60,"precio":480,"talleres":["corte","costura","bordado"],"hechos":3,"lugar":"bolsillo","hilos":["Amarillo oro","Negro"]}]},
   {"clave":"H2","cliente":"FOGÓN","vendedor":"Fer","creada":-380,"entrega":-366,"tipo":"Comercialización","metodo":"Efectivo",
    "partidas":[{"desc":"Mandil de cocina bordado","prenda":"mandil","color":"Negro","cant":25,"precio":210,"tipo":"comercializacion","talleres":["bordado"],"hechos":1,"lugar":"frente","hilos":["Naranja","Blanco"]}]},
   {"clave":"H4","cliente":"HOSPITAL","vendedor":"Karla","creada":-330,"entrega":-316,"factura":true,
    "partidas":[{"desc":"Pijama quirúrgica antifluido","prenda":"pijama","talla":"CH a XG","color":"Azul cielo","cant":40,"precio":390,"talleres":["corte","costura","bordado"],"hechos":3,"lugar":"bolsillo","hilos":["Azul marino"]}]},
   {"clave":"H5","cliente":"ESCUELA","vendedor":"Ángel","creada":-250,"entrega":-230,
    "partidas":[{"desc":"Playera deportiva sublimada","prenda":"playera","talla":"Juvenil y adulto","color":"Blanco/Azul rey","cant":150,"precio":165,"talleres":["diseno","sublimacion","corte","costura"],"hechos":4}]},
   {"clave":"H6","cliente":"HOTEL","vendedor":"Fer","creada":-200,"entrega":-186,"tipo":"Mixto","metodo":"Tarjeta Crédito",
    "partidas":[{"producto":"Camisa Ejecutiva","tipo":"directa","var_talla":"M","cant":10,"precio":450,"talleres":["bordado"],"hechos":1,"lugar":"bolsillo","hilos":["Dorado"]},
                {"producto":"Camisa Ejecutiva","tipo":"directa","var_talla":"L","cant":8,"precio":450,"talleres":["bordado"],"hechos":1,"lugar":"bolsillo","hilos":["Dorado"]},
                {"desc":"Filipina de chef bordada","prenda":"filipina","talla":"M y G","color":"Blanco","cant":12,"precio":520,"tipo":"comercializacion","talleres":["bordado"],"hechos":1,"lugar":"bolsillo","hilos":["Dorado","Vino"]}]},
   {"clave":"H7","cliente":"MINERA","vendedor":"Karla","creada":-150,"entrega":-135,"tipo":"Comercialización","metodo":"Crédito","factura":true,
    "partidas":[{"producto":"Chaleco Reflectivo","desc":"Chaleco reflectivo con logo","prenda":"chaleco","talla":"M a XXL","color":"Verde","cant":80,"precio":350,"tipo":"comercializacion","talleres":["bordado"],"hechos":1,"lugar":"espalda","hilos":["Negro"]}]},
   {"clave":"H8","cliente":"AGROINDUSTRIAS","vendedor":"Ángel","creada":-110,"entrega":-95,
    "partidas":[{"desc":"Playera polo bordada","prenda":"playera","talla":"CH a XG","color":"Verde","cant":50,"precio":290,"talleres":["diseno","corte","costura","bordado"],"hechos":4,"lugar":"pecho_izq","hilos":["Verde bandera","Amarillo oro"]}]},
   {"clave":"H9","cliente":"CONSTRUCTORA","vendedor":"Karla","creada":-75,"entrega":-60,"tipo":"Venta Rápida","metodo":"Crédito","factura":true,
    "partidas":[{"producto":"Pantalón Cargo Reforzado","tipo":"directa","var_talla":"32","cant":10,"precio":620},{"producto":"Pantalón Cargo Reforzado","tipo":"directa","var_talla":"34","cant":8,"precio":620}]},
   {"clave":"H10","cliente":"CERVECERÍA","vendedor":"Fer","creada":-60,"entrega":-45,"factura":true,
    "partidas":[{"desc":"Playera promocional sublimada","prenda":"playera","talla":"CH a XG","color":"Naranja/Negro","cant":100,"precio":145,"talleres":["diseno","sublimacion","corte","costura"],"hechos":4}]},
   {"clave":"H11","cliente":"TRANSPORTES","vendedor":"Ángel","creada":-45,"entrega":-31,"tipo":"Venta Rápida","factura":true,
    "partidas":[{"producto":"Camisa Industrial Manga Larga","tipo":"directa","var_talla":"M","cant":12,"precio":520,"talleres":["bordado"],"hechos":1,"lugar":"pecho_izq","hilos":["Rojo","Azul rey"]},
                {"producto":"Camisa Industrial Manga Larga","tipo":"directa","var_talla":"L","cant":12,"precio":520,"talleres":["bordado"],"hechos":1,"lugar":"pecho_izq","hilos":["Rojo","Azul rey"]}]},
   {"clave":"C15","cliente":"CERVECERÍA","vendedor":"Ángel","creada":-40,"entrega":-20,"tipo":"Comercialización",
    "partidas":[{"desc":"Gorra bordada para evento","prenda":"gorra","color":"Negro","cant":40,"precio":160,"tipo":"comercializacion","talleres":["bordado"],"lugar":"frente"}]},
   {"clave":"H14","cliente":"MAGNUM","vendedor":"Karla","creada":-30,"entrega":-10,"metodo":"Crédito","factura":true,"notas":"Uniformes del área de producción",
    "partidas":[{"desc":"Playera polo bordada","prenda":"playera","talla":"CH a 2XG","color":"Gris","cant":120,"precio":280,"talleres":["diseno","corte","costura","bordado"],"hechos":4,"lugar":"pecho_izq","hilos":["Azul marino","Rojo"]}]},
   {"clave":"H16","cliente":"HALCONES","vendedor":"Fer","creada":-25,"entrega":-7,"notas":"Uniforme de visitante temporada 2026",
    "partidas":[{"desc":"Uniforme de futbol sublimado (jersey y short)","prenda":"uniforme","talla":"Juvenil y adulto","color":"Azul/Blanco","cant":22,"precio":395,"talleres":["diseno","sublimacion","corte","costura"],"hechos":4}]},
   {"clave":"H12","cliente":"PÚBLICO","vendedor":"Karla","creada":-20,"entrega":-20,"tipo":"Venta Rápida","metodo":"Efectivo",
    "partidas":[{"producto":"Chaleco Reflectivo","tipo":"directa","var_talla":"M","cant":3,"precio":380}]},
   {"clave":"P9","cliente":"TRANSPORTES","vendedor":"Ángel","creada":-20,"entrega":-2,"notas":"Urgente: la necesitan para la temporada de frío",
    "partidas":[{"desc":"Chamarra de trabajo bordada","prenda":"chamarra","talla":"M a XG","color":"Negro","cant":45,"precio":690,"talleres":["diseno","corte","costura","bordado"],"hechos":3,"proceso":true,"lugar":"pecho_izq","hilos":["Rojo","Blanco"]}]},
   {"clave":"H13","cliente":"HOSPITAL","vendedor":"Fer","creada":-18,"entrega":-5,"factura":true,
    "partidas":[{"desc":"Bata clínica bordada","prenda":"bata","talla":"CH a G","color":"Blanco","cant":25,"precio":420,"talleres":["corte","costura","bordado"],"hechos":3,"lugar":"bolsillo","hilos":["Azul marino","Rojo"]}]},
   {"clave":"P16","cliente":"FOGÓN","vendedor":"Fer","creada":-16,"entrega":1,
    "partidas":[{"desc":"Camisa de mesero bordada","prenda":"camisa","talla":"CH a G","color":"Negro","cant":20,"precio":380,"talleres":["corte","costura","bordado"],"hechos":3,"lugar":"pecho_izq","hilos":["Naranja"]}]},
   {"clave":"P7","cliente":"MINERA","vendedor":"Ángel","creada":-15,"entrega":3,"factura":true,"metodo":"Crédito",
    "partidas":[{"desc":"Overol de mezclilla con reflejante","prenda":"overol","talla":"M a 2XG","color":"Azul","cant":60,"precio":780,"talleres":["diseno","corte","costura","bordado"],"hechos":2,"proceso":true,"lugar":"espalda","hilos":["Gris plata"]}]},
   {"clave":"P10","cliente":"CERVECERÍA","vendedor":"Fer","creada":-14,"entrega":2,
    "partidas":[{"desc":"Mandil de mezclilla bordado","prenda":"mandil","color":"Azul mezclilla","cant":40,"precio":260,"talleres":["corte","costura","bordado"],"hechos":3,"lugar":"frente","hilos":["Naranja","Negro"]}]},
   {"clave":"P6","cliente":"HOSPITAL","vendedor":"Karla","creada":-12,"entrega":4,
    "partidas":[{"desc":"Pijama quirúrgica antifluido","prenda":"pijama","talla":"CH a XG","color":"Verde quirúrgico","cant":40,"precio":390,"talleres":["diseno","corte","costura","bordado"],"hechos":1,"proceso":true,"lugar":"bolsillo","hilos":["Blanco"]}]},
   {"clave":"P12","cliente":"MAGNUM","vendedor":"Karla","creada":-11,"entrega":0,"metodo":"Crédito","factura":true,
    "partidas":[{"desc":"Camisa industrial bordada","prenda":"camisa","talla":"CH a 2XG","color":"Gris Oxford","cant":60,"precio":470,"talleres":["corte","costura","bordado"],"hechos":3,"lugar":"pecho_izq","hilos":["Azul marino","Rojo"]}]},
   {"clave":"P8","cliente":"AGROINDUSTRIAS","vendedor":"Ángel","creada":-10,"entrega":5,"tipo":"Comercialización",
    "partidas":[{"desc":"Gorra de gabardina bordada","prenda":"gorra","color":"Verde","cant":80,"precio":120,"tipo":"comercializacion","talleres":["diseno","bordado"],"hechos":1,"proceso":true,"lugar":"frente","hilos":["Amarillo oro","Blanco"]}]},
   {"clave":"P5","cliente":"HALCONES","vendedor":"Fer","creada":-9,"entrega":6,"notas":"Uniformes de local con nombre y número",
    "partidas":[{"desc":"Uniforme de futbol sublimado (jersey y short)","prenda":"uniforme","talla":"Juvenil y adulto","color":"Rojo/Negro","cant":18,"precio":420,"talleres":["diseno","sublimacion","corte","costura"],"hechos":1,"proceso":true}]},
   {"clave":"P13","cliente":"CONSTRUCTORA","vendedor":"Karla","creada":-8,"entrega":10,"tipo":"Mixto","metodo":"Crédito","factura":true,
    "partidas":[{"producto":"Chaleco Reflectivo","tipo":"directa","var_talla":"L","cant":10,"precio":350},
                {"desc":"Camisa industrial bordada","prenda":"camisa","talla":"CH a XG","color":"Azul marino","cant":30,"precio":480,"talleres":["corte","costura","bordado"],"hechos":0,"proceso":true,"lugar":"bolsillo","hilos":["Amarillo oro","Negro"]}]},
   {"clave":"P3","cliente":"CONSTRUCTORA","vendedor":"Karla","creada":-6,"entrega":14,"factura":true,
    "partidas":[{"desc":"Camisa de mezclilla bordada","prenda":"camisa","talla":"CH a 2XG","color":"Mezclilla","cant":60,"precio":460,"talleres":["diseno","corte","costura","bordado"],"hechos":0,"proceso":true,"lugar":"bolsillo","hilos":["Amarillo oro"]}]},
   {"clave":"P17","cliente":"AGROINDUSTRIAS","vendedor":"Ángel","creada":-6,"entrega":5,"notas":"Bordado sobre prendas que trajo el cliente",
    "partidas":[{"desc":"Bordado de logo en polo del cliente","prenda":"playera","color":"Verde","cant":50,"precio":65,"talleres":["bordado"],"hechos":0,"proceso":true,"lugar":"pecho_izq","hilos":["Amarillo oro","Blanco"]}]},
   {"clave":"P14","cliente":"HOTEL","vendedor":"Ángel","creada":-5,"entrega":9,"tipo":"Comercialización",
    "partidas":[{"desc":"Toalla de baño bordada","prenda":"accesorio","color":"Blanco","cant":50,"precio":140,"tipo":"comercializacion","talleres":["bordado"],"hechos":0,"lugar":"personalizado","hilos":["Dorado"]}]},
   {"clave":"P4","cliente":"HOTEL","vendedor":"Fer","creada":-4,"entrega":12,
    "partidas":[{"desc":"Filipina de chef bordada","prenda":"filipina","talla":"CH a XG","color":"Blanco","cant":30,"precio":520,"talleres":["diseno","corte","costura","bordado"],"hechos":0,"proceso":true,"lugar":"bolsillo","hilos":["Dorado","Vino"]}]},
   {"clave":"C16","cliente":"PÚBLICO","vendedor":"Karla","creada":-3,"entrega":7,
    "partidas":[{"desc":"Playera cuello redondo estampada","prenda":"playera","color":"Blanco","cant":15,"precio":150,"talleres":["diseno","sublimacion","costura"]}]},
   {"clave":"H15","cliente":"PÚBLICO","vendedor":"Ángel","creada":-2,"entrega":-2,"tipo":"Venta Rápida","metodo":"Tarjeta Débito",
    "partidas":[{"producto":"Overol Completo","tipo":"directa","var_talla":"XL","cant":2,"precio":850}]},
   {"clave":"P2","cliente":"ESCUELA","vendedor":"Ángel","creada":-2,"entrega":25,"notas":"Uniforme deportivo ciclo escolar",
    "partidas":[{"desc":"Playera deportiva sublimada","prenda":"playera","talla":"Juvenil y adulto","color":"Blanco/Azul rey","cant":200,"precio":160,"talleres":["diseno","sublimacion","corte","costura"],"hechos":0}]},
   {"clave":"P1","cliente":"AGROINDUSTRIAS","vendedor":"Karla","creada":-1,"entrega":20,
    "partidas":[{"desc":"Playera polo bordada","prenda":"playera","talla":"CH a XG","color":"Blanco","cant":50,"precio":290,"talleres":["diseno","bordado"],"hechos":0,"lugar":"pecho_izq","hilos":["Verde bandera"]}]},
   {"clave":"P18","cliente":"MAGNUM","vendedor":"Karla","creada":0,"entrega":18,"metodo":"Crédito","factura":true,"notas":"Tallas según la lista de tallas del área de almacén",
    "partidas":[{"desc":"Pantalón de trabajo","prenda":"pantalon","talla":"28 a 42","color":"Azul marino","cant":45,"precio":380,"talleres":["corte","costura"],"hechos":0},
                {"desc":"Camisa industrial bordada","prenda":"camisa","talla":"CH a 2XG","color":"Gris Oxford","cant":45,"precio":470,"talleres":["corte","costura","bordado"],"hechos":0,"lugar":"pecho_izq","hilos":["Azul marino","Rojo"]}]}
  ]$j$::jsonb) loop
    perform private.sem_orden(o);
  end loop;

  -- Pagos (fracción del total, días respecto a hoy).
  perform private.sem_pago(private.sem_o('H3'), 1, -428, 'Efectivo');
  perform private.sem_pago(private.sem_o('H1'), 0.5, -400, 'Transferencia', 'SPEI 102938');
  perform private.sem_pago(private.sem_o('H1'), 0.5, -380, 'Transferencia', 'SPEI 103377');
  perform private.sem_pago(private.sem_o('H2'), 1, -365, 'Efectivo');
  perform private.sem_pago(private.sem_o('H4'), 0.5, -330, 'Transferencia', 'SPEI 220114');
  perform private.sem_pago(private.sem_o('H4'), 0.5, -300, 'Cheque', 'CH 004512');
  perform private.sem_pago(private.sem_o('H5'), 0.5, -250, 'Transferencia');
  perform private.sem_pago(private.sem_o('H5'), 0.5, -229, 'Efectivo');
  perform private.sem_pago(private.sem_o('H6'), 1, -187, 'Tarjeta Crédito', 'Voucher 8821');
  perform private.sem_pago(private.sem_o('H7'), 1, -110, 'Transferencia', 'SPEI 551902');
  perform private.sem_pago(private.sem_o('H8'), 0.5, -110, 'Transferencia');
  perform private.sem_pago(private.sem_o('H8'), 0.5, -90, 'Transferencia');
  perform private.sem_pago(private.sem_o('H9'), 0.5, -45, 'Transferencia', 'SPEI 771204');
  perform private.sem_pago(private.sem_o('H10'), 0.5, -60, 'Transferencia');
  perform private.sem_pago(private.sem_o('H10'), 0.5, -44, 'Transferencia');
  perform private.sem_pago(private.sem_o('H11'), 1, -31, 'Transferencia', 'SPEI 802213');
  perform private.sem_pago(private.sem_o('H14'), 0.4, -30, 'Transferencia', 'SPEI 815570');
  perform private.sem_pago(private.sem_o('H16'), 0.5, -25, 'Efectivo');
  perform private.sem_pago(private.sem_o('H16'), 0.5, -7, 'Transferencia');
  perform private.sem_pago(private.sem_o('H12'), 1, -20, 'Efectivo');
  perform private.sem_pago(private.sem_o('P9'), 0.5, -20, 'Transferencia', 'SPEI 820045');
  perform private.sem_pago(private.sem_o('H13'), 1, -6, 'Transferencia', 'SPEI 829981');
  perform private.sem_pago(private.sem_o('P16'), 0.5, -16, 'Efectivo');
  perform private.sem_pago(private.sem_o('P16'), 0.5, -2, 'Efectivo');
  perform private.sem_pago(private.sem_o('P7'), 0.3, -15, 'Transferencia', 'SPEI 833310');
  perform private.sem_pago(private.sem_o('P10'), 0.5, -14, 'Transferencia');
  perform private.sem_pago(private.sem_o('P6'), 0.5, -12, 'Cheque', 'CH 004588');
  perform private.sem_pago(private.sem_o('P12'), 0.5, -11, 'Transferencia', 'SPEI 836002');
  perform private.sem_pago(private.sem_o('P8'), 0.5, -10, 'Efectivo');
  perform private.sem_pago(private.sem_o('P5'), 0.5, -9, 'Transferencia');
  perform private.sem_pago(private.sem_o('P3'), 0.3, -6, 'Transferencia', 'SPEI 840117');
  perform private.sem_pago(private.sem_o('P14'), 0.5, -5, 'Tarjeta Crédito', 'Voucher 9410');
  perform private.sem_pago(private.sem_o('P4'), 0.5, -4, 'Transferencia');
  perform private.sem_pago(private.sem_o('H15'), 1, -2, 'Tarjeta Débito', 'Voucher 9533');
  perform private.sem_pago(private.sem_o('P2'), 0.5, -2, 'Transferencia', 'SPEI 845620');

  -- Entregas (con la fecha real; H14 y H5 se entregaron tarde) y cancelaciones.
  perform private.sem_estado(private.sem_o('H3'), 'Entregada', -428);
  perform private.sem_estado(private.sem_o('H1'), 'Entregada', -386);
  perform private.sem_estado(private.sem_o('H2'), 'Entregada', -365, 'Entregada con un día de retraso');
  perform private.sem_estado(private.sem_o('H4'), 'Entregada', -317);
  perform private.sem_estado(private.sem_o('H5'), 'Entregada', -229, 'Se entregó un día tarde por falta de tela');
  perform private.sem_estado(private.sem_o('H6'), 'Entregada', -187);
  perform private.sem_estado(private.sem_o('H7'), 'Entregada', -136);
  perform private.sem_estado(private.sem_o('H8'), 'Entregada', -96);
  perform private.sem_estado(private.sem_o('H9'), 'Entregada', -60);
  perform private.sem_estado(private.sem_o('H10'), 'Entregada', -46);
  perform private.sem_estado(private.sem_o('H11'), 'Entregada', -31);
  perform private.sem_estado(private.sem_o('H14'), 'Entregada', -8, 'Entregada con dos días de retraso');
  perform private.sem_estado(private.sem_o('H16'), 'Entregada', -7);
  perform private.sem_estado(private.sem_o('H12'), 'Entregada', -20);
  perform private.sem_estado(private.sem_o('H13'), 'Entregada', -6);
  perform private.sem_estado(private.sem_o('H15'), 'Entregada', -2);
  perform private.sem_estado(private.sem_o('C15'), 'Cancelada', -35, 'El cliente canceló el evento');
  perform private.sem_estado(private.sem_o('C16'), 'Cancelada', -1, 'El cliente no confirmó el anticipo');
  perform private.sem_estado(private.sem_o('P10'), 'Control de Calidad', -1, 'Revisión de costuras y bordado antes de entregar');
end $s2$;

-- -----------------------------------------------------------------------------
-- 3. Ventas y CRM: prospectos, seguimiento, cotizaciones, autorizaciones, listas
--    de tallas, muestras, catálogos compartidos, metas, avisos, encuestas,
--    comprobantes de pago y comentarios de órdenes
-- -----------------------------------------------------------------------------
do $s3$
declare
  v_hoy date := private.hoy_local();
  c jsonb; v_cot jsonb; v_id uuid; v_lista uuid; v_cat uuid;
  v_admin uuid := private.sem_uid('Dany');
begin
  perform private.sem_jwt('Dany');

  -- Prospectos en todas las etapas (próximo contacto vencido, hoy y futuro).
  create temp table sem_pros on commit drop as
  select * from (values
    ('Grupo Industrial Arteaga', 'Ing. Roberto Saldaña', '8442001001', 'rsaldana@giarteaga.mx', 'recomendacion', '200 overoles y 200 camisas para planta nueva', 180000, 'nuevo', null, null, 0, 'Lo recomendó Constructora del Norte', 'Karla', -1, -1),
    ('Colegio Americano del Norte', 'Lic. Mónica Ibarra', '8442001002', 'compras@colegioamericano.mx', 'sitio_web', 'Uniforme deportivo para 350 alumnos', 95000, 'cotizado', null, null, -2, 'Pidió muestras de tela dry-fit', 'Ángel', -12, -1),
    ('Farmacias del Pueblo', 'Sra. Gabriela Ruiz', '8442001003', null, 'visita', 'Batas para 40 sucursales', 120000, 'cotizado', null, null, 2, 'Esperan presupuesto del corporativo', 'Fer', -20, -9),
    ('Logística Express del Norte', 'Ing. Pablo Esquivel', '8442001004', 'pesquivel@logexpress.mx', 'expo', 'Chamarras y gorras para choferes', 70000, 'negociacion', null, null, 1, 'Piden 10 % de descuento por volumen', 'Ángel', -30, -3),
    ('Clínica Dental Sonríe', 'Dra. Paola Medina', '8442001005', 'contacto@sonrie.mx', 'redes', 'Filipinas bordadas para 12 dentistas', 18000, 'cotizado', null, null, -5, null, 'Karla', -15, 0),
    ('Gimnasio Titán', 'Coach Marco Reyes', '8442001006', null, 'llamada', 'Playeras dry-fit con logo', 25000, 'perdido', 'precio', 'Se fue con un proveedor de Monterrey más barato', null, null, 'Fer', -60, -40),
    ('Seguridad Privada Centinela', 'Lic. Arturo Vela', '8442001007', 'avela@centinela.mx', 'recomendacion', 'Uniformes para 80 guardias', 140000, 'perdido', 'tiempo_entrega', 'Necesitaban entrega en una semana', null, null, 'Karla', -90, -75),
    ('Constructora Vértice', 'Arq. Lorena Soto', '8442001008', 'lsoto@vertice.mx', 'catalogo', 'Chalecos y camisas de obra', 60000, 'contactado', null, null, 3, 'Llegó por el catálogo compartido', 'Ángel', -2, -2),
    ('Panadería La Espiga', 'Sr. Tomás Pérez', '8442001009', null, 'visita', 'Mandiles y gorros para 15 empleados', 9000, 'cotizado', null, null, 0, null, 'Fer', -8, -4),
    ('Papelería Escolar Saltillo', 'Sra. Irma Lozano', '8442001011', null, 'redes', 'Playeras para su equipo de ventas', 6000, 'nuevo', null, null, -1, 'Escribió por Facebook', 'Fer', -3, -3)
  ) x(nombre, contacto, tel, email, origen, interes, valor, etapa, motivo, nota_perdida, prox, notas, vend, dias, dias_etapa);

  insert into public.prospectos (nombre, contacto, telefono, email, origen, interes, valor_estimado, etapa, motivo_perdida, nota_perdida,
                                 proximo_contacto, notas, vendedor_id)
  select nombre, contacto, tel, email, origen, interes, valor, case when etapa = 'perdido' then 'contactado' else etapa end, null, null,
         case when prox is null then null else v_hoy + prox end, notas, private.sem_uid(vend)
  from sem_pros;

  -- Seguimiento a clientes (incluye próximos contactos vencidos).
  insert into public.contactos_cliente (cliente_id, usuario_id, fecha, canal, resultado, notas, proximo_contacto, created_at)
  select private.sem_cli(x.cli), private.sem_uid(x.vend), private.sem_ts(v_hoy + x.dias, '11:30'), x.canal, x.res, x.notas,
         case when x.prox is null then null else v_hoy + x.prox end, private.sem_ts(v_hoy + x.dias, '11:30')
  from (values
    ('CONSTRUCTORA', 'Karla', -40, 'llamada', 'pedido', 'Confirmó pedido de pantalones', null),
    ('CONSTRUCTORA', 'Karla', -9, 'whatsapp', 'cotizacion', 'Pide cotizar camisas de mezclilla para supervisores', -2),
    ('MINERA', 'Ángel', -20, 'visita', 'interesado', 'Visita a planta: quieren overoles con reflejante', null),
    ('MINERA', 'Ángel', -3, 'correo', 'otro', 'Se envió estado de cuenta', 5),
    ('HOTEL', 'Fer', -14, 'llamada', 'interesado', 'Van a renovar filipinas en enero', 0),
    ('ESCUELA', 'Ángel', -30, 'visita', 'pedido', 'Firmaron pedido del ciclo escolar', null),
    ('ESCUELA', 'Ángel', -4, 'whatsapp', 'sin_respuesta', 'No contestan para validar tallas', -1),
    ('HOSPITAL', 'Karla', -25, 'correo', 'cotizacion', 'Cotización de batas con nombre', null),
    ('HOSPITAL', 'Karla', -2, 'llamada', 'interesado', 'Quieren agregar pijamas quirúrgicas', 4),
    ('CERVECER', 'Fer', -36, 'llamada', 'no_interesado', 'Cancelaron el evento; retomar en febrero', 50),
    ('FOGÓN', 'Fer', -6, 'whatsapp', 'pedido', 'Pasan por las camisas el martes', 1),
    ('MAGNUM', 'Karla', -1, 'visita', 'pedido', 'Entregaron lista de tallas de almacén', 7),
    ('HERMANOS RUIZ', 'Ángel', -60, 'llamada', 'sin_respuesta', 'Cliente inactivo: no contestó', -30),
    ('HALCONES', 'Fer', -3, 'whatsapp', 'interesado', 'Confirmaron nombres y números del uniforme de local', 2),
    ('AGROINDUSTRIAS', 'Karla', -1, 'correo', 'pedido', 'Orden de compra de polos blancos', 6),
    ('TRANSPORTES', 'Ángel', -5, 'otro', 'otro', 'Se les recordó que su pedido va con 2 días de atraso', 1)
  ) x(cli, vend, dias, canal, res, notas, prox);

  -- Cotizaciones en todos los estados (con la función del sistema, como el vendedor).
  for c in select * from jsonb_array_elements($j$[
    {"vend":"Karla","cliente":"CONSTRUCTORA DEL NORTE S.A. DE C.V.","dias":-9,"vig":20,"estado":"convertida","orden":"P3","partidas":[{"nombre":"Camisa de mezclilla bordada","cantidad":60,"precio_unitario":460,"tipo_produccion":"fabricacion"}]},
    {"vend":"Fer","cliente":"Farmacias del Pueblo","dias":-9,"vig":6,"estado":"enviada","vista":true,"partidas":[{"nombre":"Bata clínica bordada","cantidad":80,"precio_unitario":410,"tipo_produccion":"fabricacion"},{"nombre":"Pijama quirúrgica antifluido","cantidad":40,"precio_unitario":385,"tipo_produccion":"fabricacion"}]},
    {"vend":"Ángel","cliente":"Logística Express del Norte","dias":-12,"vig":2,"estado":"aceptada","partidas":[{"nombre":"Chamarra de trabajo bordada","cantidad":60,"precio_unitario":650,"tipo_produccion":"fabricacion"},{"nombre":"Gorra de gabardina bordada","cantidad":60,"precio_unitario":115,"tipo_produccion":"comercializacion"}]},
    {"vend":"Fer","cliente":"Panadería La Espiga","dias":-4,"vig":11,"estado":"enviada","partidas":[{"nombre":"Mandil de cocina bordado","cantidad":15,"precio_unitario":220,"tipo_produccion":"comercializacion"}]},
    {"vend":"Karla","cliente":"HOSPITAL SAN JOSÉ DE COAHUILA S.C.","dias":-3,"vig":12,"estado":"aceptada","partidas":[{"nombre":"Bata clínica bordada con nombre","cantidad":30,"precio_unitario":430,"tipo_produccion":"fabricacion"}]},
    {"vend":"Ángel","cliente":"Colegio Americano del Norte","dias":-1,"vig":14,"estado":"borrador","partidas":[{"nombre":"Playera deportiva sublimada","cantidad":350,"precio_unitario":155,"tipo_produccion":"fabricacion"},{"nombre":"Short deportivo","cantidad":350,"precio_unitario":120,"tipo_produccion":"fabricacion"}]},
    {"vend":"Karla","cliente":"Clínica Dental Sonríe","dias":0,"vig":15,"estado":"borrador","partidas":[{"nombre":"Filipina dental bordada","cantidad":12,"precio_unitario":480,"tipo_produccion":"fabricacion"}]},
    {"vend":"Fer","cliente":"Gimnasio Titán","dias":-50,"vig":-35,"estado":"rechazada","motivo":"El cliente consiguió mejor precio","partidas":[{"nombre":"Playera dry-fit con logo","cantidad":100,"precio_unitario":180,"tipo_produccion":"fabricacion"}]},
    {"vend":"Karla","cliente":"Seguridad Privada Centinela","dias":-85,"vig":-70,"estado":"rechazada","motivo":"No podíamos entregar en una semana","partidas":[{"nombre":"Camisa táctica bordada","cantidad":80,"precio_unitario":520,"tipo_produccion":"fabricacion"},{"nombre":"Pantalón táctico","cantidad":80,"precio_unitario":560,"tipo_produccion":"fabricacion"}]},
    {"vend":"Ángel","cliente":"MINERA SIERRA MADRE S.A. DE C.V.","dias":-45,"vig":-30,"estado":"enviada","partidas":[{"nombre":"Overol con reflejante","cantidad":40,"precio_unitario":790,"tipo_produccion":"fabricacion"}]},
    {"vend":"Fer","cliente":"HOTEL REAL DE SALTILLO S.A. DE C.V.","dias":-6,"vig":24,"estado":"enviada","vista":true,"respuesta":"rechazada","partidas":[{"nombre":"Filipina de chef bordada","cantidad":25,"precio_unitario":520,"tipo_produccion":"fabricacion"}]}
  ]$j$::jsonb) loop
    perform private.sem_jwt(c->>'vend');
    v_cot := public.guardar_cotizacion(null,
      jsonb_build_object('cliente', c->>'cliente', 'vigencia', (v_hoy + 15)::text, 'descuento', 0,
                         'notas', 'Precios antes de IVA. Entrega 15 días hábiles después del anticipo.'),
      (select jsonb_agg(p || jsonb_build_object('captura', jsonb_build_object('tipoPrenda', 'camisa', 'talla', 'Varias', 'color', '')))
         from jsonb_array_elements(c->'partidas') p));
    v_id := (v_cot->>'id')::uuid;
    if c->>'estado' in ('enviada', 'aceptada', 'rechazada', 'convertida') then
      perform public.cambiar_estado_cotizacion(v_id, 'enviada', null, null);
    end if;
    if c->>'estado' in ('aceptada', 'convertida') then
      perform public.cambiar_estado_cotizacion(v_id, 'aceptada', null, null);
    end if;
    if c->>'estado' = 'rechazada' then
      perform public.cambiar_estado_cotizacion(v_id, 'rechazada', c->>'motivo', null);
    end if;
    if c->>'estado' = 'convertida' then
      perform public.cambiar_estado_cotizacion(v_id, 'convertida', null, private.sem_o(c->>'orden'));
    end if;
    update public.cotizaciones q set
      fecha = v_hoy + (c->>'dias')::int, vigencia = v_hoy + (c->>'vig')::int,
      created_at = private.sem_ts(v_hoy + (c->>'dias')::int, '10:00'),
      updated_at = private.sem_ts(least(v_hoy, v_hoy + (c->>'dias')::int + 2), '16:00'),
      enviada_at = case when q.enviada_at is not null then private.sem_ts(v_hoy + (c->>'dias')::int, '13:00') end,
      cerrada_at = case when q.cerrada_at is not null then private.sem_ts(least(v_hoy, v_hoy + (c->>'dias')::int + 3), '12:00') end,
      vista_at = case when c ? 'vista' or q.estado in ('aceptada', 'convertida') then private.sem_ts(least(v_hoy, v_hoy + (c->>'dias')::int + 1), '09:20') end,
      ultima_vista_at = case when c ? 'vista' or q.estado in ('aceptada', 'convertida') then private.sem_ts(least(v_hoy, v_hoy + (c->>'dias')::int + 3), '18:40') end,
      veces_vista = case when c ? 'vista' then 4 when q.estado in ('aceptada', 'convertida') then 2 else 0 end,
      respuesta_tipo = case when q.estado = 'aceptada' then 'aceptada' when c ? 'respuesta' then c->>'respuesta' when c ? 'vista' then 'cambios' end,
      respuesta_nombre = case when q.estado = 'aceptada' then 'Compras del cliente' when c ? 'vista' then 'Contacto del cliente' end,
      respuesta_comentario = case when q.estado = 'aceptada' then 'Adelante, mandamos la orden de compra.'
                                  when c ? 'respuesta' then 'Por ahora no; el presupuesto se movió a marzo.'
                                  when c ? 'vista' then '¿Pueden cotizar 100 batas en lugar de 80?' end,
      respuesta_at = case when q.estado = 'aceptada' or c ? 'vista' then private.sem_ts(least(v_hoy, v_hoy + (c->>'dias')::int + 2), '10:15') end
    where q.id = v_id;
  end loop;
  perform private.sem_jwt('Dany');

  -- Fechas y cierre de los prospectos (la cotización los reactiva; se dejan como en el plan).
  alter table public.prospectos disable trigger trg_preparar_prospecto;
  update public.prospectos p set
    etapa = case when x.etapa = 'perdido' then 'perdido' else p.etapa end,
    motivo_perdida = x.motivo, nota_perdida = x.nota_perdida,
    cerrado_at = case when x.etapa = 'perdido' then private.sem_ts(v_hoy + x.dias_etapa, '12:00') end,
    etapa_at = private.sem_ts(v_hoy + x.dias_etapa, '12:00'),
    created_at = private.sem_ts(v_hoy + x.dias, '10:00'), updated_at = private.sem_ts(v_hoy + x.dias_etapa, '12:00')
  from sem_pros x where p.nombre = x.nombre;
  update public.prospectos p set
    created_at = q.created_at, etapa_at = coalesce(q.cerrada_at, q.enviada_at, q.created_at),
    cerrado_at = case when p.etapa in ('ganado', 'perdido') then coalesce(q.cerrada_at, q.created_at) end,
    updated_at = coalesce(q.cerrada_at, q.enviada_at, q.created_at)
  from public.cotizaciones q where q.prospecto_id = p.id and p.origen = 'cotizacion';
  alter table public.prospectos enable trigger trg_preparar_prospecto;

  -- Autorizaciones de venta: pendientes, aprobada sin usar, usada, rechazada y cancelada.
  insert into public.autorizaciones_venta (solicitante_id, cliente_id, cliente_nombre, descuento, saldo, subtotal, total, motivo_bloqueo, justificacion,
                                           captura, estado, resuelta_por, resuelta_at, comentario, vence, orden_id, usada_at, created_at)
  select private.sem_uid(x.vend), private.sem_cli(x.cli), cl.razon_social,
         x.descuento, x.saldo, x.subtotal, round((x.subtotal - coalesce(x.descuento, 0)) * 1.16, 2), x.motivo, x.just,
         jsonb_build_object('cliente', cl.razon_social, 'clienteTelefono', coalesce(cl.telefono, ''), 'clienteEmail', coalesce(cl.email, ''),
                            'descuento', coalesce(x.descuento, 0), 'fechaEntrega', (v_hoy + 20)::text, 'metodoPago', x.metodo, 'anticipo', 0, 'notas', '',
                            'productos', jsonb_build_array(jsonb_build_object('nombre', x.prenda, 'tipoPrenda', 'camisa', 'marca', '', 'talla', 'Varias',
                              'color', '', 'cantidad', x.cant, 'precioUnitario', x.precio, 'tipoProduccion', 'fabricacion', 'talleres', jsonb_build_array('corte', 'costura'),
                              'requiereBordado', false, 'bordadoUbicacion', 'pecho_izquierdo', 'bordadoColores', '', 'bordadoNotas', ''))),
         x.estado, case when x.estado in ('aprobada', 'rechazada') then v_admin end,
         case when x.estado in ('aprobada', 'rechazada') then private.sem_ts(v_hoy + x.dias, '17:00') end,
         x.comentario, case when x.estado = 'aprobada' then v_hoy + x.vence end,
         case when x.usada then private.sem_o('P13') end, case when x.usada then private.sem_ts(v_hoy - 8, '10:40') end,
         private.sem_ts(v_hoy + x.dias, '10:00')
  from (values
    ('Karla', 'CONSTRUCTORA', null::numeric, 62000::numeric, 70000::numeric, 'Se excede el límite de crédito: esta orden deja $62,000.00 pendientes.', 'Arranque de obra nueva; liquidan la factura anterior el viernes.', 'Camisa industrial bordada', 140, 500, 'Crédito', 'pendiente', 0, null, null::int, false),
    ('Fer', 'ESCUELA', 4800, null, 32000, 'El descuento de $4,800.00 (15 %) pasa del máximo permitido de 10 % del subtotal.', 'Licitación: la competencia cotizó 14 % abajo.', 'Playera deportiva sublimada', 200, 160, 'Transferencia', 'pendiente', -1, null, null, false),
    ('Karla', 'HOSPITAL', 1800, null, 12900, 'El descuento de $1,800.00 (14 %) pasa del máximo permitido de 10 % del subtotal.', 'Renovación anual de batas; igualamos el precio del año pasado.', 'Bata clínica bordada con nombre', 30, 430, 'Transferencia', 'aprobada', -2, 'Autorizado por volumen; 50 % de anticipo.', 5, false),
    ('Karla', 'CONSTRUCTORA', null, 20764, 17900, 'Se excede el límite de crédito.', 'Orden mixta con chalecos de stock; pagan a 30 días.', 'Camisa industrial bordada', 30, 480, 'Crédito', 'aprobada', -9, 'Autorizado: cliente con buen historial.', 3, true),
    ('Ángel', 'TRANSPORTES', 6000, null, 24000, 'El descuento de $6,000.00 (25 %) pasa del máximo permitido.', 'El cliente pide el precio de su proveedor actual.', 'Chamarra de trabajo bordada', 40, 600, 'Efectivo', 'rechazada', -22, 'Máximo 12 %; ofrécele entrega rápida.', null, false),
    ('Fer', 'CERVECER', 900, null, 6400, 'El descuento de $900.00 (14 %) pasa del máximo permitido.', 'Promoción por evento.', 'Gorra bordada para evento', 40, 160, 'Transferencia', 'cancelada', -38, null, null, false)
  ) x(vend, cli, descuento, saldo, subtotal, motivo, just, prenda, cant, precio, metodo, estado, dias, comentario, vence, usada)
  join public.clientes cl on cl.id = private.sem_cli(x.cli);

  -- Listas de tallas: dos abiertas y una cerrada con nombres y números para estampar.
  insert into public.listas_tallas (vendedor_id, cliente_nombre, titulo, instrucciones, productos, cierra, estado, orden_id, created_at)
  values (private.sem_uid('Karla'), 'AUTOPARTES MAGNUM DEL NORTE S.A. DE C.V.', 'Uniformes 2027 — Almacén y embarques',
          'Elige tu talla de siempre. Si estás entre dos tallas, elige la mayor.',
          '[{"clave":"camisa","nombre":"Camisa industrial bordada","color":"Gris Oxford","tallas":["CH","M","G","XG","2XG"],"tipoPrenda":"camisa","precioUnitario":470},
            {"clave":"pantalon","nombre":"Pantalón de trabajo","color":"Azul marino","tallas":["28","30","32","34","36","38","40","42"],"tipoPrenda":"pantalon","precioUnitario":380}]'::jsonb,
          v_hoy + 6, 'abierta', private.sem_o('P18'), private.sem_ts(v_hoy - 4, '09:00'))
  returning id into v_lista;
  insert into public.listas_tallas_respuestas (lista_id, nombre, area, tallas, notas, created_at, updated_at)
  select v_lista, x.nombre, x.area, x.tallas::jsonb, x.notas, private.sem_ts(v_hoy - x.d, '12:00'), private.sem_ts(v_hoy - x.d, '12:00')
  from (values
    ('Ricardo Gutiérrez Treviño', 'Almacén', '{"camisa":"G","pantalon":"34"}', null, 4), ('Mariana Castillo Ramos', 'Embarques', '{"camisa":"CH","pantalon":"28"}', 'Corte de dama, por favor', 4),
    ('José Luis Aguirre', 'Almacén', '{"camisa":"XG","pantalon":"36"}', null, 3), ('Ana Sofía Villarreal', 'Administración', '{"camisa":"CH"}', null, 3),
    ('Fernando Garza Leal', 'Embarques', '{"camisa":"2XG","pantalon":"38"}', 'Manga larga si se puede', 2), ('Daniela Ortiz', 'Almacén', '{"camisa":"M","pantalon":"30"}', null, 2),
    ('Héctor Valdés Rocha', 'Almacén', '{"camisa":"G","pantalon":"34"}', null, 1), ('Luis Ángel Mendoza', 'Embarques', '{"camisa":"M","pantalon":"32"}', null, 1),
    ('Patricia Rodríguez', 'Compras', '{"camisa":"M"}', null, 0), ('Jorge Alberto Cantú', 'Embarques', '{"camisa":"2XG","pantalon":"40"}', null, 0)
  ) x(nombre, area, tallas, notas, d);

  insert into public.listas_tallas (vendedor_id, cliente_nombre, titulo, instrucciones, productos, cierra, estado, created_at)
  values (private.sem_uid('Ángel'), 'AGROINDUSTRIAS LA LAGUNA S.P.R. DE R.L.', 'Playeras temporada de cosecha', 'Una playera por persona.',
          '[{"clave":"polo","nombre":"Playera polo bordada","color":"Blanco","tallas":["CH","M","G","XG","2XG"],"tipoPrenda":"playera","precioUnitario":290}]'::jsonb,
          null, 'abierta', private.sem_ts(v_hoy - 2, '09:00'))
  returning id into v_lista;
  insert into public.listas_tallas_respuestas (lista_id, nombre, area, tallas, created_at, updated_at)
  select v_lista, x.nombre, x.area, x.tallas::jsonb, private.sem_ts(v_hoy - 1, '10:00'), private.sem_ts(v_hoy - 1, '10:00')
  from (values ('Gerardo Martínez', 'Campo', '{"polo":"G"}'), ('Rosa Elena Hernández', 'Empaque', '{"polo":"M"}'), ('Juan Carlos Ibarra', 'Campo', '{"polo":"XG"}'),
               ('Silvia Moreno', 'Empaque', '{"polo":"CH"}'), ('Martín Esparza', 'Riego', '{"polo":"2XG"}'), ('Leticia Chávez', 'Administración', '{"polo":"M"}')) x(nombre, area, tallas);

  insert into public.listas_tallas (vendedor_id, cliente_nombre, titulo, instrucciones, productos, cierra, estado, orden_id, created_at)
  values (private.sem_uid('Fer'), 'CLUB DEPORTIVO HALCONES A.C.', 'Uniforme de local 2027', 'Escribe el nombre y número como quieres que salgan en el jersey.',
          '[{"clave":"jersey","nombre":"Jersey sublimado","color":"Rojo/Negro","tallas":["10","12","14","CH","M","G","XG"],"tipoPrenda":"uniforme","precioUnitario":420,"estampaNombre":true,"estampaNumero":true}]'::jsonb,
          v_hoy - 10, 'cerrada', private.sem_o('P5'), private.sem_ts(v_hoy - 15, '09:00'))
  returning id into v_lista;
  insert into public.listas_tallas_respuestas (lista_id, nombre, area, tallas, estampado, created_at, updated_at)
  select v_lista, x.nombre, 'Primera fuerza', jsonb_build_object('jersey', x.talla),
         jsonb_build_object('jersey', jsonb_strip_nulls(jsonb_build_object('nombre', x.estampa, 'numero', x.num))),
         private.sem_ts(v_hoy - 12, '19:00'), private.sem_ts(v_hoy - 12, '19:00')
  from (values ('Diego Ochoa', 'M', 'OCHOA', '10'), ('Emiliano Ríos', 'G', 'RÍOS', '9'), ('Santiago Flores', 'M', 'FLORES', '7'),
               ('Mateo Cárdenas', 'CH', 'CÁRDENAS', '1'), ('Leonardo Garza', 'G', 'GARZA', '4'), ('Sebastián Treviño', 'XG', 'TREVIÑO', '5'),
               ('Iker Morales', '14', 'IKER', '11'), ('Gael Sánchez', 'M', 'GAEL', '8'), ('Rodrigo Leal', 'G', 'LEAL', '3'),
               ('Ángel Zamora', 'M', 'ZAMORA', '6'), ('Fernando Silva', 'G', 'SILVA', '2'), ('Jesús Robles', 'XG', 'ROBLES', '13'),
               ('Andrés Ibarra', 'M', 'IBARRA', '14'), ('Carlos Medina', 'G', 'MEDINA', '15'), ('Luis Pérez', 'CH', 'LUIS', '16'),
               ('Pablo Herrera', 'M', 'HERRERA', '9'), ('Tomás Vega', '12', 'TOMÁS', null), ('Daniel Ochoa', 'XG', 'PROFE', '0')
  ) x(nombre, talla, estampa, num);
  insert into public.estampado_prendas (lista_id, clave, tecnica, fuente, alto_cm, posicion, color, notas, actualizado_por, updated_at,
                                        confirmado_huella, confirmado_at, confirmado_por, observacion, observacion_at)
  values (v_lista, 'jersey', 'sublimacion', 'Collegiate Bold', 25, 'Número en espalda; nombre arriba del número', 'Blanco con contorno negro',
          'Número al frente de 10 cm', private.sem_uid('Rosy'), private.sem_ts(v_hoy - 8, '13:00'),
          null, null, null,
          'Pablo Herrera y Emiliano Ríos tienen el mismo número (9); Tomás Vega no tiene número.', private.sem_ts(v_hoy - 7, '18:30'));

  -- Muestras prestadas (vencidas, por regresar y devueltas).
  insert into public.muestras_prestadas (cliente_nombre, descripcion, piezas, recibio, prestada_el, regresa_el, devuelta_el, devueltas, notas, vendedor_id, created_at)
  values
   ('Colegio Americano del Norte', 'Playera dry-fit sublimada talla M y G', 2, 'Lic. Mónica Ibarra', v_hoy - 12, v_hoy - 5, null, null, 'Para que la vea el comité de padres', private.sem_uid('Ángel'), private.sem_ts(v_hoy - 12, '12:00')),
   ('HOSPITAL SAN JOSÉ DE COAHUILA S.C.', 'Bata clínica bordada con nombre', 1, 'Enf. Claudia Reyna', v_hoy - 6, v_hoy + 2, null, null, null, private.sem_uid('Karla'), private.sem_ts(v_hoy - 6, '12:00')),
   ('Logística Express del Norte', 'Chamarra de trabajo y gorra', 2, 'Ing. Pablo Esquivel', v_hoy - 3, v_hoy + 4, null, null, 'Muestra para la junta de compras', private.sem_uid('Ángel'), private.sem_ts(v_hoy - 3, '12:00')),
   ('Farmacias del Pueblo', 'Bata clínica en tallas CH, M y G', 3, 'Sra. Gabriela Ruiz', v_hoy - 20, v_hoy - 13, null, null, 'Llamar para que la regresen', private.sem_uid('Fer'), private.sem_ts(v_hoy - 20, '12:00')),
   ('CONSTRUCTORA DEL NORTE S.A. DE C.V.', 'Camisa de mezclilla bordada', 1, 'Ing. Raúl Treviño', v_hoy - 15, v_hoy - 8, v_hoy - 9, 1, 'Aprobaron la muestra', private.sem_uid('Karla'), private.sem_ts(v_hoy - 15, '12:00')),
   ('HOTEL REAL DE SALTILLO S.A. DE C.V.', 'Filipina de chef y mandil', 2, 'Chef Ernesto Galván', v_hoy - 25, v_hoy - 18, v_hoy - 17, 1, 'Regresaron solo la filipina; el mandil se quedó como cortesía', private.sem_uid('Fer'), private.sem_ts(v_hoy - 25, '12:00'));

  -- Catálogos compartidos y solicitudes que llegaron por ellos.
  insert into public.catalogos_compartidos (titulo, mensaje, cliente_id, mostrar_precios, solo_con_foto, activo, vence_el, vendedor_id, vistas, ultima_vista_at, created_at)
  values ('Uniformes industriales 2027', 'Hola, te comparto nuestro catálogo de uniformes. Cualquier duda, aquí estoy.', null, true, false, true, v_hoy + 30,
          private.sem_uid('Ángel'), 27, private.sem_ts(v_hoy - 1, '20:15'), private.sem_ts(v_hoy - 18, '10:00'))
  returning id into v_cat;
  insert into public.solicitudes_catalogo (catalogo_id, vendedor_id, prospecto_id, nombre, empresa, telefono, email, mensaje, productos, piezas, atendida_at, created_at)
  values (v_cat, private.sem_uid('Ángel'), (select id from public.prospectos where nombre = 'Constructora Vértice'), 'Arq. Lorena Soto', 'Constructora Vértice', '8442001008', 'lsoto@vertice.mx',
          'Me interesan chalecos y camisas para 30 personas',
          '[{"nombre":"Chaleco Reflectivo","cantidad":30},{"nombre":"Camisa Industrial Manga Larga","cantidad":30}]'::jsonb, 60, private.sem_ts(v_hoy - 2, '11:00'), private.sem_ts(v_hoy - 2, '09:30')),
         (v_cat, private.sem_uid('Ángel'), null, 'Ing. Mauricio León', 'Talleres Industriales León', '8442001010', null, '¿Tienen overoles en talla 3XG?',
          '[{"nombre":"Overol Completo","cantidad":12}]'::jsonb, 12, null, private.sem_ts(v_hoy, '08:45'));
  insert into public.catalogos_compartidos (titulo, mensaje, cliente_id, mostrar_precios, solo_con_foto, activo, vence_el, vendedor_id, vistas, ultima_vista_at, created_at)
  values ('Catálogo para Hotel Real', 'Filipinas, mandiles y camisas para su personal.', private.sem_cli('HOTEL'), true, true, true, v_hoy + 10, private.sem_uid('Fer'), 6, private.sem_ts(v_hoy - 3, '17:40'), private.sem_ts(v_hoy - 9, '10:00')),
         ('Promoción Buen Fin', 'Precios especiales en playeras y polos.', null, true, false, true, v_hoy - 20, private.sem_uid('Karla'), 54, private.sem_ts(v_hoy - 21, '22:00'), private.sem_ts(v_hoy - 40, '10:00')),
         ('Catálogo general (sin precios)', null, null, false, false, false, null, private.sem_uid('Karla'), 3, private.sem_ts(v_hoy - 60, '12:00'), private.sem_ts(v_hoy - 70, '10:00'));
  insert into public.solicitudes_catalogo (catalogo_id, vendedor_id, cliente_id, nombre, empresa, telefono, mensaje, productos, piezas, created_at)
  select id, vendedor_id, cliente_id, 'Chef Ernesto Galván', 'Hotel Real de Saltillo', '8441234505', 'Cotízame 10 filipinas negras',
         '[{"nombre":"Filipina de chef","cantidad":10}]'::jsonb, 10, private.sem_ts(v_hoy - 1, '16:20')
    from public.catalogos_compartidos where titulo = 'Catálogo para Hotel Real';

  -- Metas y comisiones de los vendedores (mes actual y dos anteriores).
  insert into public.metas_vendedor (vendedor_id, periodo, meta, comision_pct, updated_by)
  select private.sem_uid(v.u), (date_trunc('month', v_hoy) - make_interval(months => m))::date, round(v.meta * (1 - m * 0.05)), v.pct, v_admin
  from (values ('Karla', 180000, 3), ('Ángel', 150000, 3), ('Fer', 120000, 2.5)) v(u, meta, pct)
  cross join generate_series(0, 2) m;

  -- Avisos de cobranza y recompra ya enviados; encuestas de entrega.
  insert into public.cobranza_avisos (orden_id, tramo, enviado_at) values
   (private.sem_o('H9'), '1_30', private.sem_ts(v_hoy - 10, '09:00')),
   (private.sem_o('H14'), '1_30', private.sem_ts(v_hoy - 3, '09:00'));
  insert into public.recompra_avisos (cliente_id, tipo, referencia, created_at)
  select private.sem_cli(x.cli), x.tipo, (select folio from public.ordenes where id = private.sem_o(x.ord)), private.sem_ts(v_hoy + x.d, '08:00')
  from (values ('HERMANOS RUIZ', 'recompra', 'H3', -30), ('FOGÓN', 'recompra', 'H2', -20), ('CONSTRUCTORA', 'seguimiento', 'H1', -25)) x(cli, tipo, ord, d);
  insert into public.encuestas_entrega (orden_id, calificacion, comentario, nombre, created_at) values
   (private.sem_o('H16'), 5, 'Quedaron increíbles, los muchachos felices.', 'Prof. Daniel Ochoa', private.sem_ts(v_hoy - 6, '20:00')),
   (private.sem_o('H13'), 4, 'Buena calidad; tardaron un poco en avisar que estaban listas.', 'Enf. Claudia Reyna', private.sem_ts(v_hoy - 5, '13:00')),
   (private.sem_o('H14'), 2, 'Se entregó dos días tarde y faltaron 3 piezas en el primer envío.', 'Lic. Sofía Cárdenas', private.sem_ts(v_hoy - 7, '10:00')),
   (private.sem_o('H11'), 5, null, 'Hugo Martínez', private.sem_ts(v_hoy - 30, '12:00')),
   (private.sem_o('H10'), 4, 'Muy bien la sublimación.', 'Mariana Fuentes', private.sem_ts(v_hoy - 44, '18:00'));

  -- Comprobantes de pago subidos por el cliente: pendiente, confirmado y rechazado.
  -- (Las rutas no tienen archivo real en Storage.)
  insert into public.comprobantes_pago (orden_id, archivo, tipo_archivo, monto, fecha_pago, referencia, nombre, comentario, estado, motivo_rechazo,
                                        pago_id, revisado_por, revisado_at, created_at, cuenta_uso)
  values
   (private.sem_o('P13'), 'comprobantes/demo/p13-transferencia.pdf', 'application/pdf', 10382.00, v_hoy - 1, 'SPEI 7781203', 'Ing. Raúl Treviño',
    'Anticipo del 50 %', 'pendiente', null, null, null, null, private.sem_ts(v_hoy - 1, '13:10'), 'con_factura'),
   (private.sem_o('P5'), 'comprobantes/demo/p5-deposito.jpg', 'image/jpeg', 4384.80, v_hoy - 14, 'Depósito OXXO 0021', 'Prof. Daniel Ochoa',
    null, 'confirmado', null, (select id from public.pagos where orden_id = private.sem_o('P5') order by created_at limit 1), v_admin, private.sem_ts(v_hoy - 13, '10:00'),
    private.sem_ts(v_hoy - 14, '18:00'), 'sin_factura'),
   (private.sem_o('P1'), 'comprobantes/demo/p1-captura.png', 'image/png', 8410.00, v_hoy - 2, null, 'Leticia Chávez',
    'Les mando el anticipo', 'rechazado', 'La captura no muestra la clave de rastreo y el monto no aparece en el banco.', null, v_admin, private.sem_ts(v_hoy - 1, '09:30'),
    private.sem_ts(v_hoy - 2, '17:45'), null);

  -- Comentarios internos en órdenes.
  insert into public.comentarios_orden (orden_id, usuario_id, comentario, created_at)
  select private.sem_o(x.ord), private.sem_uid(x.u), x.txt, private.sem_ts(v_hoy + x.d, x.h)
  from (values
    ('P9', 'Karla', 'El cliente llamó: necesita al menos 20 piezas el viernes aunque el resto llegue después.', -1, '10:15'),
    ('P9', 'Lily', 'Se rompió aguja en la máquina 2; vamos a 2 cabezas. Terminamos mañana.', -1, '16:40'),
    ('P9', 'Dany', 'Prioridad 1 en bordado. Avisar a Karla cuando salgan las primeras 20.', 0, '08:05'),
    ('P8', 'Ángel', 'El logo va en pecho izquierdo, 9 cm de ancho, igual que el pedido anterior.', -3, '12:00'),
    ('P3', 'Rosy', 'El cliente mandó el logo en baja resolución; ya pedí el vectorial.', -2, '11:20'),
    ('P10', 'Miguel', 'Revisar remates de bolsillo en 6 piezas antes de empacar.', -1, '17:00'),
    ('H14', 'Karla', 'Saldo pendiente: el cliente paga a 30 días por contrato.', -7, '09:00'),
    ('P18', 'Karla', 'Esperando que el cliente termine la lista de tallas para confirmar cantidades.', -1, '13:30')
  ) x(ord, u, txt, d, h);
end $s3$;

-- -----------------------------------------------------------------------------
-- 4. Devoluciones y cambios (con la función del sistema) + prospecto ganado
-- -----------------------------------------------------------------------------
do $s4$
declare
  v_hoy date := private.hoy_local();
  d record; v_res jsonb; v_ts timestamptz;
  v_det_h9 uuid; v_det_h11 uuid; v_det_h12 uuid; v_det_h13 uuid; v_det_h10 uuid;
begin
  perform private.sem_jwt('Dany');
  select id into v_det_h9 from public.orden_detalles where orden_id = private.sem_o('H9') and talla = '32' limit 1;
  select id into v_det_h11 from public.orden_detalles where orden_id = private.sem_o('H11') and talla = 'M' limit 1;
  select id into v_det_h12 from public.orden_detalles where orden_id = private.sem_o('H12') limit 1;
  select id into v_det_h13 from public.orden_detalles where orden_id = private.sem_o('H13') limit 1;
  select id into v_det_h10 from public.orden_detalles where orden_id = private.sem_o('H10') limit 1;

  for d in
    select * from (values
      -- Cambio de talla: regresan 2 pantalones 32 (vuelven al inventario) y se llevan 2 talla 34.
      (1, 'Dany', 'H9', -12, jsonb_build_object('motivo', 'talla', 'descripcion', 'Les quedaron chicos a dos trabajadores',
          'devueltas', jsonb_build_array(jsonb_build_object('detalle_id', v_det_h9, 'cantidad', 2,
                         'reingresar_variante_id', (select v.id from public.variantes_producto v join public.orden_detalles od on od.producto_id = v.producto_id where od.id = v_det_h9 and v.talla = '32'))),
          'nuevas', jsonb_build_array(jsonb_build_object('variante_id',
                         (select v.id from public.variantes_producto v join public.orden_detalles od on od.producto_id = v.producto_id where od.id = v_det_h9 and v.talla = '34'), 'cantidad', 2)))),
      -- Defecto: 2 camisas con costura abierta; no regresan al inventario; reembolso en efectivo.
      (2, 'vendedor', 'H11', -25, jsonb_build_object('motivo', 'defecto', 'descripcion', 'Costura del hombro abierta en 2 piezas',
          'devueltas', jsonb_build_array(jsonb_build_object('detalle_id', v_det_h11, 'cantidad', 2)),
          'reembolsar', true, 'metodo_reembolso', 'Efectivo')),
      -- Error de pedido: 3 batas de más; queda saldo a favor.
      (3, 'Dany', 'H13', -4, jsonb_build_object('motivo', 'error_pedido', 'descripcion', 'Se capturaron 25 y el hospital pidió 22',
          'devueltas', jsonb_build_array(jsonb_build_object('detalle_id', v_det_h13, 'cantidad', 3)))),
      -- No le gustó: 10 playeras; reembolso por transferencia.
      (4, 'Dany', 'H10', -40, jsonb_build_object('motivo', 'no_le_gusto', 'descripcion', 'El tono de azul salió más claro que su muestra',
          'devueltas', jsonb_build_array(jsonb_build_object('detalle_id', v_det_h10, 'cantidad', 10)),
          'reembolsar', true, 'metodo_reembolso', 'Transferencia')),
      -- Otro: cambio de un chaleco M por L.
      (5, 'vendedor', 'H12', -1, jsonb_build_object('motivo', 'otro', 'descripcion', 'El cliente lo quería para otra persona',
          'devueltas', jsonb_build_array(jsonb_build_object('detalle_id', v_det_h12, 'cantidad', 1,
                         'reingresar_variante_id', (select v.id from public.variantes_producto v join public.orden_detalles od on od.producto_id = v.producto_id where od.id = v_det_h12 and v.talla = 'M'))),
          'nuevas', jsonb_build_array(jsonb_build_object('variante_id',
                         (select v.id from public.variantes_producto v join public.orden_detalles od on od.producto_id = v.producto_id where od.id = v_det_h12 and v.talla = 'L'), 'cantidad', 1))))
    ) t(n, usuario, orden, dias, datos)
    order by n
  loop
    perform private.sem_jwt(case when d.usuario = 'vendedor'
      then (select u.username from public.usuarios u join public.ordenes o on o.vendedor_id = u.id where o.id = private.sem_o(d.orden))
      else d.usuario end);
    v_res := public.registrar_devolucion(private.sem_o(d.orden), d.datos);
    v_ts := private.sem_ts(v_hoy + d.dias, '12:30');
    update public.devoluciones set fecha = v_hoy + d.dias, created_at = v_ts where id = (v_res->>'id')::uuid;
    update public.pagos set fecha = v_hoy + d.dias, created_at = v_ts where devolucion_id = (v_res->>'id')::uuid;
    update public.historial_ordenes set created_at = v_ts where orden_id = private.sem_o(d.orden) and created_at = now();
    update public.orden_detalles set created_at = v_ts where orden_id = private.sem_o(d.orden) and created_at = now();
    update public.movimientos_producto set created_at = v_ts where referencia = private.sem_o(d.orden)::text and created_at = now();
    update public.notificaciones set created_at = v_ts, leida_at = case when d.dias < -3 then v_ts + interval '2 hours' end
     where enlace = '/ordenes/' || private.sem_o(d.orden) and created_at = now();
  end loop;
  perform private.sem_jwt('Dany');

  -- Prospecto ganado (ya es cliente y tiene orden).
  insert into public.prospectos (nombre, contacto, telefono, origen, interes, valor_estimado, etapa, vendedor_id, orden_id, notas)
  values ('CLUB DEPORTIVO HALCONES A.C.', 'Prof. Daniel Ochoa', '8441234511', 'recomendacion', 'Uniformes sublimados de local y visitante', 9000,
          'ganado', private.sem_uid('Fer'), private.sem_o('P5'), 'Lo recomendó la Escuela Técnica');
  alter table public.prospectos disable trigger trg_preparar_prospecto;
  update public.prospectos set created_at = private.sem_ts(v_hoy - 40, '10:00'), etapa_at = private.sem_ts(v_hoy - 16, '12:00'),
         cerrado_at = private.sem_ts(v_hoy - 16, '12:00'), updated_at = private.sem_ts(v_hoy - 16, '12:00')
   where nombre = 'CLUB DEPORTIVO HALCONES A.C.';
  alter table public.prospectos enable trigger trg_preparar_prospecto;
end $s4$;

-- -----------------------------------------------------------------------------
-- 5. Facturación: solicitudes de factura en todos los estados y CFDI de prueba
--    (series XA/XE/XP para no chocar con los folios fiscales reales A/E/P).
-- -----------------------------------------------------------------------------
-- Factura de ingreso a partir de las partidas de una orden.
create or replace function private.sem_factura(p_orden text, p_folio integer, p_dias integer, p_metodo text, p_forma text,
                                               p_estado text default 'vigente', p_origen text default 'erp', p_comentario text default null,
                                               p_rfc text default null)
returns uuid language plpgsql as $$
declare
  v_hoy date := private.hoy_local();
  o public.ordenes%rowtype; c public.clientes%rowtype; e public.empresa_fiscal%rowtype;
  v_id uuid; v_sub numeric; v_ts timestamptz := private.sem_ts(v_hoy + p_dias, '13:15');
begin
  select * into o from public.ordenes where id = private.sem_o(p_orden);
  select * into c from public.clientes where id = o.cliente_id;
  select * into e from public.empresa_fiscal limit 1;
  select round(sum(cantidad * precio_unitario), 2) into v_sub from public.orden_detalles where orden_id = o.id and coalesce(notas, '') not like 'Cambio DEV-%';
  insert into public.cfdis (tipo_comprobante, serie, folio, fecha, estado, estado_detalle, uuid, fecha_timbrado, cliente_id, receptor_rfc, receptor_nombre,
                            receptor_regimen, receptor_cp, receptor_email, uso_cfdi, metodo_pago, forma_pago, moneda, tipo_cambio, condiciones_pago,
                            fecha_vencimiento, exportacion, regimen_emisor, lugar_expedicion, es_global, subtotal, descuento, iva, total, saldo, fecha_pago,
                            orden_id, comentarios, origen, created_by, created_at, updated_at, emisor_rfc, subido_por, subido_at)
  values ('I', 'XA', p_folio, v_ts, p_estado, case p_estado when 'vigente' then 'Vigente' when 'cancelado' then 'Cancelado' when 'borrador' then 'Sin timbrar' end,
          case when p_estado <> 'borrador' then gen_random_uuid() end, case when p_estado <> 'borrador' then v_ts end,
          c.id, coalesce(p_rfc, c.rfc), c.razon_social, c.regimen_fiscal, c.codigo_postal, c.email, coalesce(c.uso_cfdi, 'G03'), p_metodo, p_forma, 'MXN', 1,
          case when p_metodo = 'PPD' then 'Crédito 30 días' else 'Contado' end, case when p_metodo = 'PPD' then v_hoy + p_dias + 30 end,
          '01', e.regimen_fiscal, e.codigo_postal, false, v_sub, coalesce(o.descuento, 0), round((v_sub - coalesce(o.descuento, 0)) * 0.16, 2),
          round((v_sub - coalesce(o.descuento, 0)) * 1.16, 2), case when p_metodo = 'PPD' then round((v_sub - coalesce(o.descuento, 0)) * 1.16, 2) else 0 end,
          case when p_metodo = 'PUE' then v_ts end, o.id, coalesce(p_comentario, 'DATO DE PRUEBA'), p_origen, private.sem_uid('Dany'), v_ts, v_ts,
          case when p_origen = 'contpaqi' then e.rfc end, case when p_origen = 'contpaqi' then private.sem_uid('Dany') end,
          case when p_origen = 'contpaqi' then v_ts + interval '1 hour' end)
  returning id into v_id;
  insert into public.cfdi_conceptos (cfdi_id, numero, producto_id, orden_detalle_id, descripcion, clave_prod_serv, clave_unidad, unidad, cantidad,
                                     valor_unitario, descuento, importe, objeto_imp, tasa_iva, iva)
  select v_id, row_number() over (order by d.created_at, d.id), d.producto_id, d.id, coalesce(d.descripcion, 'Prenda'),
         '53102710', 'H87', 'Pieza', d.cantidad, d.precio_unitario, 0, round(d.cantidad * d.precio_unitario, 2), '02', 0.16,
         round(d.cantidad * d.precio_unitario * 0.16, 2)
  from public.orden_detalles d where d.orden_id = o.id and coalesce(d.notas, '') not like 'Cambio DEV-%';
  return v_id;
end $$;

-- Complemento de pago (tipo P) por un pago de una factura PPD.
create or replace function private.sem_complemento(p_factura uuid, p_folio integer, p_monto numeric, p_dias integer, p_forma text, p_parcialidad integer default 1)
returns uuid language plpgsql as $$
declare
  f public.cfdis%rowtype; v_id uuid; v_ts timestamptz := private.sem_ts(private.hoy_local() + p_dias, '16:40');
begin
  select * into f from public.cfdis where id = p_factura;
  insert into public.cfdis (tipo_comprobante, serie, folio, fecha, estado, estado_detalle, uuid, fecha_timbrado, cliente_id, receptor_rfc, receptor_nombre,
                            receptor_regimen, receptor_cp, receptor_email, uso_cfdi, forma_pago, moneda, exportacion, regimen_emisor, lugar_expedicion,
                            es_global, subtotal, descuento, iva, total, saldo, fecha_pago, orden_id, comentarios, origen, created_by, created_at, updated_at)
  values ('P', 'XP', p_folio, v_ts, 'vigente', 'Vigente', gen_random_uuid(), v_ts, f.cliente_id, f.receptor_rfc, f.receptor_nombre,
          f.receptor_regimen, f.receptor_cp, f.receptor_email, 'CP01', p_forma, 'XXX', '01', f.regimen_emisor, f.lugar_expedicion,
          false, 0, 0, 0, 0, 0, v_ts, f.orden_id, 'DATO DE PRUEBA. Pago de ' || f.serie || '-' || f.folio, 'erp', private.sem_uid('Dany'), v_ts, v_ts)
  returning id into v_id;
  insert into public.cfdi_conceptos (cfdi_id, numero, descripcion, clave_prod_serv, clave_unidad, cantidad, valor_unitario, importe, objeto_imp)
  values (v_id, 1, 'Pago', '84111506', 'ACT', 1, 0, 0, '01');
  insert into public.cfdi_pago_documentos (cfdi_id, factura_id, factura_uuid, parcialidad, saldo_anterior, importe_pagado, saldo_insoluto)
  values (v_id, f.id, f.uuid, p_parcialidad, f.saldo, p_monto, f.saldo - p_monto);
  update public.cfdis set saldo = saldo - p_monto where id = f.id;
  return v_id;
end $$;

do $s5$
declare
  v_hoy date := private.hoy_local();
  f_h9 uuid; f_h14 uuid; f_h13 uuid; f_h6 uuid; f_h6b uuid; v_nc uuid; v_glob uuid; v_sol uuid; e public.empresa_fiscal%rowtype;
begin
  perform private.sem_jwt('Dany');
  select * into e from public.empresa_fiscal limit 1;

  -- Solicitudes de factura (como el vendedor de cada orden).
  create temp table sem_sol on commit drop as
  select * from (values
    ('H9', 'PPD', '99', 'Facturar a crédito; pagan contra revisión.', -40),
    ('H14', 'PPD', '99', 'Anexar orden de compra OC-88213.', -12),
    ('H13', 'PUE', '03', null, -6),
    ('P16', 'PUE', '03', 'La quieren con la entrega.', -1),
    ('P12', 'PUE', '04', 'Pagan con tarjeta corporativa.', 0),
    ('P7', 'PPD', '99', null, -3),
    ('P2', 'PUE', '03', 'Facturar a nombre de la escuela.', -8)
  ) x(ord, metodo, forma, notas, dias);
  declare r record; begin
    for r in select * from sem_sol loop
      perform private.sem_jwt((select u.username from public.usuarios u join public.ordenes o on o.vendedor_id = u.id where o.id = private.sem_o(r.ord)));
      v_sol := public.solicitar_factura(private.sem_o(r.ord), (
        select jsonb_build_object('rfc', c.rfc, 'razon_social', c.razon_social, 'regimen_fiscal', c.regimen_fiscal, 'codigo_postal', c.codigo_postal,
                                  'email', c.email, 'uso_cfdi', coalesce(c.uso_cfdi, 'G03'), 'metodo_pago', r.metodo, 'forma_pago', r.forma, 'notas', r.notas)
          from public.ordenes o join public.clientes c on c.id = o.cliente_id where o.id = private.sem_o(r.ord)));
      update public.solicitudes_factura set solicitada_at = private.sem_ts(v_hoy + r.dias, '10:30') where id = v_sol;
    end loop;
  end;
  perform private.sem_jwt('Dany');

  -- Rechazada (falta un dato) y cancelada por el vendedor.
  perform public.atender_solicitud_factura((select id from public.solicitudes_factura where orden_id = private.sem_o('P7')), 'rechazada',
    'El régimen fiscal no coincide con la constancia del cliente. Pide la constancia actualizada y vuelve a solicitarla.');
  update public.solicitudes_factura set estado = 'cancelada', respuesta = 'El cliente ya no la requiere',
         atendida_at = private.sem_ts(v_hoy - 7, '09:00') where orden_id = private.sem_o('P2');
  update public.solicitudes_factura set atendida_at = private.sem_ts(v_hoy - 2, '12:00') where orden_id = private.sem_o('P7');

  -- Facturas vigentes: H1 (importada de CONTPAQi, PUE), H9 y H14 (PPD con complementos), H13 (PUE con nota de crédito).
  perform private.sem_factura('H1', 101, -385, 'PUE', '03', 'vigente', 'contpaqi', 'DATO DE PRUEBA. Factura importada del XML de CONTPAQi');
  perform private.sem_factura('H4', 102, -310, 'PUE', '03');
  perform private.sem_factura('H7', 103, -130, 'PUE', '01');
  f_h9 := private.sem_factura('H9', 104, -38, 'PPD', '99');
  f_h14 := private.sem_factura('H14', 105, -10, 'PPD', '99');
  f_h13 := private.sem_factura('H13', 106, -6, 'PUE', '03');
  perform private.sem_complemento(f_h9, 51, (select monto from public.pagos where orden_id = private.sem_o('H9') and monto > 0 order by created_at limit 1), -30, '03');
  perform private.sem_complemento(f_h14, 52, (select monto from public.pagos where orden_id = private.sem_o('H14') and monto > 0 order by created_at limit 1), -5, '03');

  -- Nota de crédito por las 3 batas devueltas de H13.
  insert into public.cfdis (tipo_comprobante, serie, folio, fecha, estado, estado_detalle, uuid, fecha_timbrado, cliente_id, receptor_rfc, receptor_nombre,
                            receptor_regimen, receptor_cp, receptor_email, uso_cfdi, metodo_pago, forma_pago, moneda, tipo_cambio, exportacion,
                            regimen_emisor, lugar_expedicion, es_global, subtotal, descuento, iva, total, saldo, orden_id, comentarios, origen, created_by, created_at, updated_at)
  select 'E', 'XE', 11, private.sem_ts(v_hoy - 3, '11:00'), 'vigente', 'Vigente', gen_random_uuid(), private.sem_ts(v_hoy - 3, '11:00'), cliente_id, receptor_rfc,
         receptor_nombre, receptor_regimen, receptor_cp, receptor_email, 'G02', 'PUE', '03', 'MXN', 1, '01', regimen_emisor, lugar_expedicion, false,
         1260, 0, 201.60, 1461.60, 0, orden_id, 'DATO DE PRUEBA. Devolución de 3 batas capturadas de más', 'erp', private.sem_uid('Dany'),
         private.sem_ts(v_hoy - 3, '11:00'), private.sem_ts(v_hoy - 3, '11:00')
  from public.cfdis where id = f_h13
  returning id into v_nc;
  insert into public.cfdi_conceptos (cfdi_id, numero, descripcion, clave_prod_serv, clave_unidad, unidad, cantidad, valor_unitario, descuento, importe, objeto_imp, tasa_iva, iva)
  values (v_nc, 1, 'Devolución: bata clínica bordada', '84111506', 'ACT', 'Actividad', 3, 420, 0, 1260, '02', 0.16, 201.60);
  insert into public.cfdi_relacionados (cfdi_id, tipo_relacion, uuid_relacionado) select v_nc, '03', uuid from public.cfdis where id = f_h13;

  -- Factura cancelada por RFC equivocado y su sustitución (relación 04).
  f_h6 := private.sem_factura('H6', 107, -185, 'PUE', '03', 'cancelado', 'erp', 'DATO DE PRUEBA. Cancelada: RFC del receptor equivocado', 'HRS020715P05');
  update public.cfdis set estado_detalle = 'Cancelado (motivo 01: con relación)', updated_at = private.sem_ts(v_hoy - 184, '10:00') where id = f_h6;
  f_h6b := private.sem_factura('H6', 108, -184, 'PUE', '03', 'vigente', 'erp', 'DATO DE PRUEBA. Sustituye a XA-107');
  insert into public.cfdi_relacionados (cfdi_id, tipo_relacion, uuid_relacionado) select f_h6b, '04', uuid from public.cfdis where id = f_h6;

  -- Borrador para la orden P16 (la solicitud queda en proceso).
  perform private.sem_factura('P16', null, 0, 'PUE', '03', 'borrador');

  -- Factura global del mes anterior a público en general (ventas de mostrador).
  insert into public.cfdis (tipo_comprobante, serie, folio, fecha, estado, estado_detalle, uuid, fecha_timbrado, cliente_id, receptor_rfc, receptor_nombre,
                            receptor_regimen, receptor_cp, uso_cfdi, metodo_pago, forma_pago, moneda, tipo_cambio, exportacion, regimen_emisor, lugar_expedicion,
                            es_global, global_periodicidad, global_meses, global_anio, subtotal, descuento, iva, total, saldo, fecha_pago, comentarios, origen,
                            created_by, created_at, updated_at)
  values ('I', 'XA', 109, private.sem_ts((date_trunc('month', v_hoy) - interval '1 day')::date, '19:00'), 'vigente', 'Vigente', gen_random_uuid(),
          private.sem_ts((date_trunc('month', v_hoy) - interval '1 day')::date, '19:00'), private.sem_cli('PÚBLICO'), 'XAXX010101000', 'PUBLICO EN GENERAL',
          '616', e.codigo_postal, 'S01', 'PUE', '01', 'MXN', 1, '01', e.regimen_fiscal, e.codigo_postal,
          true, '04', lpad(extract(month from date_trunc('month', v_hoy) - interval '1 day')::text, 2, '0'),
          extract(year from date_trunc('month', v_hoy) - interval '1 day')::int, 4310, 0, 689.60, 4999.60, 0,
          private.sem_ts((date_trunc('month', v_hoy) - interval '1 day')::date, '19:00'), 'DATO DE PRUEBA. Ventas de mostrador sin factura del mes', 'erp',
          private.sem_uid('Dany'), private.sem_ts((date_trunc('month', v_hoy) - interval '1 day')::date, '19:00'), private.sem_ts((date_trunc('month', v_hoy) - interval '1 day')::date, '19:00'))
  returning id into v_glob;
  insert into public.cfdi_conceptos (cfdi_id, numero, descripcion, clave_prod_serv, clave_unidad, unidad, cantidad, valor_unitario, importe, objeto_imp, tasa_iva, iva)
  values (v_glob, 1, 'Venta', '01010101', 'ACT', 'Actividad', 1, 1850, 1850, '02', 0.16, 296),
         (v_glob, 2, 'Venta', '01010101', 'ACT', 'Actividad', 1, 1260, 1260, '02', 0.16, 201.60),
         (v_glob, 3, 'Venta', '01010101', 'ACT', 'Actividad', 1, 1200, 1200, '02', 0.16, 192);

  -- Fechas de atención de las solicitudes emitidas por la factura.
  update public.solicitudes_factura s set atendida_at = c.created_at + interval '5 minutes', atendida_por = private.sem_uid('Dany')
    from public.cfdis c where c.id = s.cfdi_id and s.estado in ('emitida', 'en_proceso');
  update public.notificaciones set created_at = private.sem_ts(v_hoy - 2, '12:00') where created_at = now() and titulo like 'Factura rechazada%';
  update public.notificaciones set created_at = private.sem_ts(v_hoy - 5, '13:30'), leida_at = private.sem_ts(v_hoy - 5, '15:00')
   where created_at = now() and titulo like 'Factura emitida%';
end $s5$;

-- -----------------------------------------------------------------------------
-- 6. Diseño (sin archivos), costos de partidas y notificaciones.
--    Bocetos, propuestas, plantillas, revisiones y archivos los agregan
--    scripts/datos_prueba_disenos.mjs y scripts/datos_prueba_pantallas.mjs.
-- -----------------------------------------------------------------------------
do $s6$
declare
  v_hoy date := private.hoy_local();
  v_rosy uuid := private.sem_uid('Rosy');
  v_logo uuid;
begin
  perform private.sem_jwt('Dany');

  -- Solicitudes de diseño (lo que pidió el vendedor; algunas esperan datos del cliente).
  insert into public.solicitudes_diseno (orden_detalle_id, orden_id, descripcion, calidad_logo, colores, faltantes, esperando_desde, creado_por, created_at, actualizado_por, updated_at)
  select d.id, d.orden_id, x.descr, x.calidad, x.colores, x.faltantes::text[], case when x.espera is not null then private.sem_ts(v_hoy + x.espera, '10:00') end,
         o.vendedor_id, o.created_at + interval '1 hour', o.vendedor_id, o.created_at + interval '1 hour'
  from (values
    ('P1', 'Logo de Agroindustrias en pecho izquierdo, 9 cm. Hilo verde y blanco.', 'sin_logo', 'Verde bandera y blanco', '{logo}', -2),
    ('P2', 'Playera deportiva con escudo al frente y número en espalda.', 'alta', 'Azul rey, blanco y dorado', '{tallas,colores}', -5),
    ('P3', 'Logo de Constructora del Norte en pecho izquierdo y nombre del empleado en el derecho.', 'baja', 'Naranja y gris', '{logo}', -2),
    ('P4', 'Logo del Hotel Real en pecho izquierdo; nombre del chef en manga.', 'vector', 'Dorado sobre negro', '{}', null),
    ('P5', 'Uniforme de local rojo con franjas negras; escudo al frente; nombre y número en espalda.', 'vector', 'Rojo, negro y blanco', '{}', null),
    ('P6', 'Logo del hospital en pecho izquierdo, solo un color.', 'biblioteca', 'Blanco', '{}', null),
    ('P7', 'Logo de la minera en espalda, 25 cm, con reflejante abajo.', 'vector', 'Amarillo y negro', '{}', null),
    ('P8', 'Logo frontal de gorra, 6 cm de alto.', 'alta', 'Verde y blanco', '{}', null),
    ('P9', 'Logo en espalda de 28 cm y pecho izquierdo de 9 cm.', 'vector', 'Azul marino y blanco', '{}', null),
    ('H14', 'Logo de Magnum en pecho izquierdo.', 'vector', 'Rojo y negro', '{}', null),
    ('H16', 'Uniforme de visitante blanco con detalles rojos.', 'vector', 'Blanco y rojo', '{}', null)
  ) x(ord, descr, calidad, colores, faltantes, espera)
  join public.orden_detalles d on d.orden_id = private.sem_o(x.ord) and d.tipo_produccion = 'fabricacion'
  join public.ordenes o on o.id = d.orden_id;

  -- Fichas técnicas para los talleres.
  insert into public.fichas_tecnicas (orden_detalle_id, orden_id, tela, notas_corte, notas_sublimacion, notas_bordado, notas_generales, actualizado_por, updated_at)
  select d.id, d.orden_id, x.tela, x.corte, x.sub, x.bor, x.gen, v_rosy, private.sem_ts(v_hoy + x.dias, '17:00')
  from (values
    ('P3', 'Mezclilla 12 oz índigo', 'Cortar con el hilo de la tela; bolsillo con cartera.', null, 'Logo 9 cm pecho izquierdo; nombre en Arial Bold 1.5 cm pecho derecho.', 'Revisar lista de nombres antes de bordar.', -1),
    ('P4', 'Gabardina negra antifluido', 'Manga 3/4.', null, 'Logo dorado 8 cm; nombre del chef en manga izquierda.', null, 0),
    ('P5', 'Dry-fit 140 g blanco', 'Cortar después de sublimar; respetar marcas de talla.', 'Espejo activado; perfil Epson; 200 °C 45 s.', null, 'Nombres y números de la lista de tallas.', -6),
    ('P6', 'Antifluido verde quirúrgico', 'Cuello en V, bolsa de parche.', null, 'Logo blanco 7 cm.', null, -7),
    ('P7', 'Mezclilla 14 oz con reflejante 2"', 'Reflejante a la altura de rodilla y pecho.', null, 'Logo espalda 25 cm a 8 cm del cuello.', 'Entregar en bolsas individuales con talla visible.', -12),
    ('P9', 'Lona 12 oz azul marino', 'Forro de borrega en cuerpo.', null, 'Espalda 28 cm centrado a 10 cm del cuello; pecho 9 cm.', null, -17),
    ('P13', 'Gabardina gris Oxford', 'Manga larga, dos bolsas con cartera.', null, 'Logo naranja 9 cm.', null, -8),
    ('P18', 'Gabardina gris Oxford', 'Esperar la lista de tallas para cortar.', null, 'Logo rojo/negro 9 cm.', 'Cantidades por talla pendientes del cliente.', -1)
  ) x(ord, tela, corte, sub, bor, gen, dias)
  join public.orden_detalles d on d.orden_id = private.sem_o(x.ord) and d.tipo_produccion = 'fabricacion';

  -- Cronómetro de diseño: sesiones cerradas, una cerrada automáticamente y una abierta.
  insert into public.tiempos_diseno (orden_detalle_id, orden_id, usuario_id, inicio, fin, cerrado_auto)
  select d.id, d.orden_id, v_rosy, private.sem_ts(v_hoy + x.dia, x.ini), case when x.fin is not null then private.sem_ts(v_hoy + x.dia, x.fin) end, x.auto
  from (values
    ('P9', -19, '09:10', '11:40', false), ('P9', -18, '10:00', '11:15', false),
    ('P7', -15, '09:30', '12:50', false), ('P7', -11, '16:00', '17:10', false),
    ('P6', -12, '09:00', '10:30', false), ('P6', -7, '12:00', '19:00', true),
    ('P8', -10, '11:00', '12:20', false), ('P5', -9, '09:15', '13:00', false), ('P5', -6, '10:00', '11:30', false),
    ('P3', -6, '09:00', '10:40', false), ('P3', -2, '15:00', '16:30', false),
    ('P4', -4, '10:20', '12:00', false), ('P4', 0, '09:05', null, false),
    ('H14', -30, '09:00', '11:00', false), ('H16', -25, '10:00', '13:30', false)
  ) x(ord, dia, ini, fin, auto)
  join public.orden_detalles d on d.orden_id = private.sem_o(x.ord) and d.tipo_produccion = 'fabricacion';

  -- Biblioteca de logos por cliente (sin archivos) y su uso en partidas.
  insert into public.logos_cliente (cliente_id, nombre, tecnica, ubicacion, ancho_cm, alto_cm, posicion, colores, hilos, puntadas, programa, notas,
                                    activo, creado_por, created_at, actualizado_por, updated_at, cargo_desarrollo, concepto_desarrollo, cargo_exento, cargo_nota,
                                    cobertura, puntadas_estimadas, estimado_base, estimado_at)
  select private.sem_cli(x.cli), x.nombre, x.tecnica, x.ubic, x.ancho, x.alto, x.pos, x.colores::text[], x.hilos::text[], x.puntadas, x.programa, x.notas,
         x.activo, v_rosy, private.sem_ts(v_hoy + x.dias, '12:00'), v_rosy, private.sem_ts(v_hoy + x.dias, '12:00'),
         x.cargo, x.concepto, x.exento, x.cargo_nota, x.cobertura, x.estimadas, x.base, case when x.estimadas is not null then private.sem_ts(v_hoy + x.dias, '12:05') end
  from (values
    ('CONSTRUCTORA', 'Logo Constructora pecho', 'bordado', 'pecho_izq', 9, 4.5, 'A 18 cm del hombro, centrado en el bolsillo', '{Naranja,Gris}', '{"Madeira 1624","Madeira 1801"}', 8400, 'corel', 'Versión aprobada 2026', true, -60, 350, 'ambos', false, null, 0.45, 8200, 120),
    ('CONSTRUCTORA', 'Logo Constructora espalda (2024)', 'bordado', 'espalda', 25, 12, null, '{Naranja,Gris}', '{"Madeira 1624","Madeira 1801"}', 31000, 'corel', 'Versión anterior, ya no se usa', false, -400, null, null, false, null, null, null, null),
    ('MINERA', 'Escudo Minera Sierra Madre', 'bordado', 'espalda', 25, 20, 'A 8 cm del cuello', '{Amarillo,Negro}', '{"Madeira 1842","Madeira 1800"}', 42000, 'illustrator', null, true, -30, 500, 'ponchado', false, null, 0.6, 40500, 450),
    ('TRANSPORTES', 'Logo TRB', 'bordado', 'pecho_izq', 9, 5, null, '{Azul,Blanco}', '{"Madeira 1966","Madeira 1801"}', 9100, 'corel', null, true, -25, 0, 'ponchado', true, 'Cliente frecuente: se exentó el ponchado', 0.5, 9000, 130),
    ('HOTEL', 'Logo Hotel Real dorado', 'bordado', 'pecho_izq', 8, 6, null, '{Dorado}', '{"Madeira 1624"}', 7600, 'illustrator', 'Hilo metálico', true, -200, null, null, false, null, null, null, null),
    ('HOSPITAL', 'Logo Hospital San José', 'bordado', 'pecho_izq', 7, 7, null, '{Blanco}', '{"Madeira 1801"}', 6100, 'corel', null, true, -90, null, null, false, null, null, null, null),
    ('AGROINDUSTRIAS', 'Logo Agro La Laguna', 'bordado', 'pecho_izq', 9, 5, null, '{Verde,Blanco}', '{"Madeira 1751","Madeira 1801"}', null, 'corel', 'Pendiente vectorizar el logo que mandaron por WhatsApp', true, -2, 400, 'ambos', false, null, 0.4, 7600, 115),
    ('HALCONES', 'Escudo Halcones', 'sublimacion', 'frente', 9, 10, 'Pecho izquierdo', '{Rojo,Negro,Blanco}', '{}', null, 'illustrator', null, true, -40, null, null, false, null, null, null, null),
    ('MAGNUM', 'Logo Magnum', 'bordado', 'pecho_izq', 9, 4, null, '{Rojo,Negro}', '{"Madeira 1747","Madeira 1800"}', 8800, 'corel', null, true, -35, null, null, false, null, null, null, null),
    ('ESCUELA', 'Escudo ETI 12', 'sublimacion', 'frente', 10, 12, null, '{Azul,Blanco,Dorado}', '{}', null, 'corel', null, true, -10, 250, 'vectorizado', false, null, null, null, null),
    ('MAGNUM', 'Logo Magnum gorra', 'bordado', 'gorra_frente', 10, 5, null, '{Rojo,Negro}', '{"Madeira 1747","Madeira 1800"}', 11200, 'corel', null, true, -35, null, null, false, null, null, null, null)
  ) x(cli, nombre, tecnica, ubic, ancho, alto, pos, colores, hilos, puntadas, programa, notas, activo, dias, cargo, concepto, exento, cargo_nota, cobertura, estimadas, base);

  insert into public.orden_detalle_logos (orden_detalle_id, logo_id, orden_id, creado_por, created_at)
  select d.id, l.id, d.orden_id, v_rosy, d.created_at + interval '3 hours'
  from (values ('P3', 'Logo Constructora pecho'), ('P13', 'Logo Constructora pecho'), ('H9', 'Logo Constructora pecho'),
               ('P7', 'Escudo Minera Sierra Madre'), ('P9', 'Logo TRB'), ('P4', 'Logo Hotel Real dorado'), ('P6', 'Logo Hospital San José'),
               ('H13', 'Logo Hospital San José'), ('P1', 'Logo Agro La Laguna'), ('P8', 'Logo Agro La Laguna'), ('P5', 'Escudo Halcones'),
               ('H14', 'Logo Magnum'), ('P18', 'Logo Magnum'), ('P2', 'Escudo ETI 12')) x(ord, logo)
  join public.logos_cliente l on l.nombre = x.logo
  join public.orden_detalles d on d.orden_id = private.sem_o(x.ord) and d.tipo_produccion in ('fabricacion', 'comercializacion')
  on conflict do nothing;

  -- Kits de marca (colores Pantone y tipografías).
  insert into public.kits_marca (cliente_id, colores, tipografias, notas, actualizado_por, updated_at)
  values
   (private.sem_cli('CONSTRUCTORA'), '[{"nombre":"Naranja seguridad","pantone":"1585 C","hex":"#FF6A13"},{"nombre":"Gris acero","pantone":"Cool Gray 9 C","hex":"#75787B"}]',
    '{Montserrat,"Arial Black"}', 'El naranja nunca va sobre fondo gris claro.', v_rosy, private.sem_ts(v_hoy - 60, '12:00')),
   (private.sem_cli('HALCONES'), '[{"nombre":"Rojo Halcón","pantone":"186 C","hex":"#C8102E"},{"nombre":"Negro","pantone":"Black 6 C","hex":"#101820"},{"nombre":"Blanco","pantone":"","hex":"#FFFFFF"}]',
    '{"Collegiate Bold",Anton}', 'Números con contorno negro de 3 mm.', v_rosy, private.sem_ts(v_hoy - 40, '12:00')),
   (private.sem_cli('HOTEL'), '[{"nombre":"Dorado","pantone":"871 C","hex":"#84754E"},{"nombre":"Negro","pantone":"Black C","hex":"#2D2926"}]',
    '{"Playfair Display"}', 'Usar hilo metálico en el logo.', v_rosy, private.sem_ts(v_hoy - 200, '12:00'));

  -- Conversación por partida (vendedor, diseño y taller) y quién ya la leyó.
  insert into public.mensajes_partida (orden_id, orden_detalle_id, autor_id, autor_nombre, autor_rol, texto, menciones, created_at)
  select d.orden_id, d.id, u.id, u.nombre, r.nombre, x.texto,
         case when x.menciona is not null then array[private.sem_uid(x.menciona)] else '{}'::uuid[] end, private.sem_ts(v_hoy + x.dia, x.hora)
  from (values
    ('P3', 'Karla', 'Rosy, el cliente dice que el vectorial lo manda mañana. ¿Avanzas con el de baja?', 'Rosy', -2, '10:05'),
    ('P3', 'Rosy', 'Sí, lo redibujo; está muy pixeleado para bordar así.', null, -2, '10:20'),
    ('P3', 'Karla', 'Perfecto, gracias. Les aviso que tarda un día más.', null, -2, '10:31'),
    ('P9', 'Lily', 'El logo de espalda sale más grande que el bastidor de 30. ¿Lo bajamos a 26 cm?', 'Rosy', -1, '09:40'),
    ('P9', 'Rosy', 'Déjame revisar el ponchado; te aviso en una hora.', null, -1, '09:52'),
    ('P5', 'Felipe', 'Ya salieron 10 jerseys de la plancha; el rojo quedó bien.', 'Fer', -2, '13:10'),
    ('P5', 'Fer', '¡Excelente! El cliente pregunta si pueden estar el viernes.', null, -2, '13:25'),
    ('P4', 'Fer', '¿El nombre del chef va en manga izquierda o derecha?', 'Rosy', 0, '09:30')
  ) x(ord, autor, texto, menciona, dia, hora)
  join public.orden_detalles d on d.orden_id = private.sem_o(x.ord) and d.tipo_produccion = 'fabricacion'
  join public.usuarios u on u.username = x.autor
  join public.roles r on r.id = u.rol_id;
  insert into public.mensajes_partida_lecturas (usuario_id, orden_detalle_id, leido_at)
  select private.sem_uid(x.u), d.id, private.sem_ts(v_hoy + x.dia, x.hora)
  from (values ('Rosy', 'P3', -2, '10:40'), ('Karla', 'P3', -2, '10:40'), ('Rosy', 'P9', -1, '09:50'), ('Lily', 'P9', -1, '10:00'),
               ('Fer', 'P5', -2, '13:30'), ('Felipe', 'P5', -2, '13:30')) x(u, ord, dia, hora)
  join public.orden_detalles d on d.orden_id = private.sem_o(x.ord) and d.tipo_produccion = 'fabricacion';

  -- Errores de diseño detectados en taller: abierto, resuelto y descartado.
  insert into public.errores_diseno (orden_detalle_id, orden_id, produccion_taller_id, taller, tipo, descripcion, empleado_id, reportado_por, reportado_at,
                                     disenador_id, estado, solucion, resuelto_por, resuelto_at)
  select d.id, d.orden_id, pt.id, x.taller, x.tipo, x.descr, private.sem_emp(x.emp), private.sem_uid(x.rep), private.sem_ts(v_hoy + x.dia, '10:00'),
         v_rosy, x.estado, x.solucion, case when x.estado <> 'abierto' then v_rosy end,
         case when x.estado <> 'abierto' then private.sem_ts(v_hoy + x.dia, '15:00') end
  from (values
    ('P9', 'bordado', 'medidas', 'El logo de espalda (28 cm) no cabe en el bastidor más grande.', 'Liliana', 'Lily', -1, 'abierto', null),
    ('H14', 'bordado', 'colores', 'El rojo del ponchado no era el Pantone del cliente.', 'Jesús', 'Jesús', -22, 'resuelto', 'Se cambió el hilo a Madeira 1747 y se reponchó.')
  ) x(ord, taller, tipo, descr, emp, rep, dia, estado, solucion)
  join public.orden_detalles d on d.orden_id = private.sem_o(x.ord) and d.tipo_produccion = 'fabricacion'
  join public.produccion_taller pt on pt.orden_detalle_id = d.id and pt.taller_id = (select id from public.talleres where nombre = x.taller);
  insert into public.errores_diseno (orden_detalle_id, orden_id, produccion_taller_id, taller, tipo, descripcion, empleado_id, reportado_por, reportado_at,
                                     disenador_id, estado, solucion, resuelto_por, resuelto_at)
  select d.id, d.orden_id, pt.id, 'corte', 'otro', 'El molde marcaba la bolsa del lado contrario.', private.sem_emp('Ramón'), private.sem_uid('Don Ramón'),
         private.sem_ts(v_hoy - 9, '11:00'), v_rosy, 'descartado', 'No era error de diseño: se usó el molde de la talla anterior.', v_rosy, private.sem_ts(v_hoy - 9, '12:30')
  from public.orden_detalles d join public.produccion_taller pt on pt.orden_detalle_id = d.id and pt.taller_id = (select id from public.talleres where nombre = 'corte')
  where d.orden_id = private.sem_o('P7') and d.tipo_produccion = 'fabricacion';

  -- Costo de cada partida (automático a partir de materiales; algunos capturados a mano).
  insert into public.costos_partida (orden_detalle_id, costo_unitario, origen, updated_at, updated_by)
  select d.id, round(d.precio_unitario * case when s.clave in ('P9', 'H14') then 0.62 else 0.52 end, 2),
         case when s.clave in ('P9', 'H14', 'P7') then 'manual' else 'automatico' end, d.created_at + interval '1 day', private.sem_uid('Dany')
  from public.orden_detalles d join private.sem_ordenes s on s.id = d.orden_id
  where d.precio_unitario > 0
  on conflict (orden_detalle_id) do nothing;

  -- Notificaciones de distintos tipos (leídas y sin leer) para cada área.
  insert into public.notificaciones (envio_id, destinatario_id, destinatario_nombre, remitente_id, remitente_nombre, titulo, mensaje, enlace, leida_at, created_at)
  select gen_random_uuid(), u.id, u.nombre, r.id, r.nombre, x.titulo, x.mensaje, x.enlace,
         case when x.leida then private.sem_ts(v_hoy + x.dia, x.hora) + interval '30 minutes' end, private.sem_ts(v_hoy + x.dia, x.hora)
  from (values
    ('Rosy', 'Karla', 'Nuevo diseño: ' || (select folio from public.ordenes where id = private.sem_o('P3')), 'Camisa de mezclilla bordada para Constructora del Norte.', '/talleres/diseno', -6, '10:00', true),
    ('Rosy', 'Fer', 'Te mencionaron en ' || (select folio from public.ordenes where id = private.sem_o('P4')), '¿El nombre del chef va en manga izquierda o derecha?', '/talleres/diseno', 0, '09:30', false),
    ('Lily', 'Dany', 'Prioridad en bordado', 'La orden ' || (select folio from public.ordenes where id = private.sem_o('P9')) || ' va atrasada: dale prioridad.', '/talleres/bordado', 0, '08:05', false),
    ('Karla', 'Rosy', 'Diseño listo para enviar', 'El diseño de la orden ' || (select folio from public.ordenes where id = private.sem_o('P6')) || ' está listo para mandarlo al cliente.', '/ordenes', -7, '19:05', true),
    ('Ángel', 'Dany', 'Meta del mes', 'Vas al 64 % de tu meta de este mes.', '/comisiones', -1, '09:00', false),
    ('Felipe', 'Rosy', 'Archivo listo para sublimar', 'Ya está el archivo final del uniforme de Halcones.', '/talleres/sublimacion', -6, '11:40', true),
    ('Don Ramón', 'Dany', 'Corte urgente', 'Corte de pijamas del hospital para mañana.', '/talleres/corte', -1, '18:00', true),
    ('Héctor', 'Dany', 'Prenómina lista para revisar', 'La prenómina de la semana pasada está lista.', '/prenomina', -2, '12:00', false),
    ('Miguel', 'Dany', 'Mantenimiento de máquina', 'La bordadora de 6 cabezas tiene servicio programado el viernes.', '/activo-fijo', -3, '16:00', true),
    ('Juani', 'Dany', 'Aviso general', 'El sábado 20 no se trabaja por inventario.', '/', -4, '13:00', false)
  ) x(dest, rem, titulo, mensaje, enlace, dia, hora, leida)
  join public.usuarios u on u.username = x.dest
  join public.usuarios r on r.username = x.rem;
end $s6$;

-- -----------------------------------------------------------------------------
-- 7. Producción: reportes diarios por persona (tableta y captura), piezas dañadas,
--    consumo de materiales, recepción de prendas del cliente y servicio a máquinas
-- -----------------------------------------------------------------------------
do $s7$
declare
  v_hoy date := private.hoy_local();
  v_admin uuid := private.sem_uid('Dany');
  r record; v_rep uuid; v_mov uuid[]; v_det uuid;
begin
  perform private.sem_jwt('Dany');

  -- Piezas por día: cada paso de taller con fecha de inicio reparte sus piezas entre los
  -- días hábiles (lunes a sábado) desde que empezó hasta que terminó (o hasta hoy).
  -- Terminados: todas las piezas; en proceso: alrededor del 60 %.
  create temp table sem_piezas on commit drop as
  with pasos as (
    select pt.id as pt_id, t.id as taller_id, t.nombre as taller, d.orden_id, d.descripcion, o.folio,
           upper(left(coalesce(c.nombre_comercial, c.razon_social, ''), 40)) as cliente,
           d.cantidad - coalesce(d.cantidad_devuelta, 0) as cant, pt.estado,
           (pt.fecha_inicio at time zone 'America/Monterrey')::date as ini,
           least(coalesce((pt.fecha_fin at time zone 'America/Monterrey')::date, v_hoy), v_hoy) as fin
    from public.produccion_taller pt
    join public.talleres t on t.id = pt.taller_id and t.nombre in ('sublimacion', 'corte', 'costura', 'bordado')
    join public.orden_detalles d on d.id = pt.orden_detalle_id
    join public.ordenes o on o.id = d.orden_id
    left join public.clientes c on c.id = o.cliente_id
    where pt.fecha_inicio is not null and pt.estado in ('completed', 'in-progress')
  ), dias as (
    select p.*, f::date as fecha, row_number() over (partition by p.pt_id order by f) as k, count(*) over (partition by p.pt_id) as n
    from pasos p cross join generate_series(p.ini, greatest(p.ini, p.fin), interval '1 day') f
    where extract(isodow from f) <> 7 or p.ini = p.fin
  )
  select d.*, (floor(meta * k / n) - floor(meta * (k - 1) / n))::int as piezas
  from (select *, case when estado = 'completed' then cant else floor(cant * 0.6) end as meta from dias) d;
  delete from sem_piezas where piezas <= 0;

  -- Quién lo hizo y en qué máquina (según el taller).
  alter table sem_piezas add column empleado_id uuid, add column maquina_id uuid;
  update sem_piezas s set
    empleado_id = case s.taller
      when 'corte' then private.sem_emp('Ramón')
      when 'sublimacion' then private.sem_emp('Felipe')
      when 'bordado' then case when (abs(hashtext(s.pt_id::text)) % 2) = 0 then private.sem_emp('Liliana') else private.sem_emp('Jesús') end
      else (array[private.sem_emp('Rosa María'), private.sem_emp('María del Refugio'), private.sem_emp('Juana'), private.sem_emp('María Guadalupe')])
           [1 + abs(hashtext(s.pt_id::text || s.fecha::text)) % 4] end,
    maquina_id = (select m.id from public.maquinas m where m.taller_id = s.taller_id and m.activo
                  order by abs(hashtext(m.id::text || s.pt_id::text)) limit 1);

  -- Un reporte por persona y día; la tableta registra a las 17:30 y algunos se capturan en oficina.
  for r in select distinct empleado_id, taller_id, fecha from sem_piezas loop
    insert into public.reportes_produccion (clave, empleado_id, taller_id, fecha, origen, registrado_por, notas, created_at)
    values (gen_random_uuid(), r.empleado_id, r.taller_id, r.fecha,
            case when abs(hashtext(r.empleado_id::text || r.fecha::text)) % 6 = 0 then 'captura' else 'tableta' end,
            case when abs(hashtext(r.empleado_id::text || r.fecha::text)) % 6 = 0 then v_admin end,
            null, private.sem_ts(r.fecha, '17:30'))
    returning id into v_rep;
    insert into public.reporte_produccion_partidas (reporte_id, tipo, produccion_taller_id, orden_id, maquina_id, cantidad, cliente, descripcion, created_at)
    select v_rep, 'piezas', s.pt_id, s.orden_id, s.maquina_id, s.piezas, s.cliente, s.folio || ' · ' || coalesce(s.descripcion, 'Producto'), private.sem_ts(r.fecha, '17:30')
    from sem_piezas s where s.empleado_id = r.empleado_id and s.taller_id = r.taller_id and s.fecha = r.fecha;
  end loop;

  -- Digitalización (ponchado) que reporta bordado sin orden.
  insert into public.reporte_produccion_partidas (reporte_id, tipo, cantidad, cliente, descripcion, created_at)
  select rp.id, 'digitalizacion', 1, 'MINERA SIERRA MADRE', 'Ponchado del escudo de espalda (42,000 puntadas)', rp.created_at
  from public.reportes_produccion rp where rp.empleado_id = private.sem_emp('Liliana') order by rp.fecha desc limit 1;

  -- Piezas dañadas en cada taller (una de prenda del cliente).
  insert into public.mermas_produccion (taller, orden_detalle_id, orden_id, produccion_taller_id, empleado_id, maquina_id, cantidad, causa, prenda_cliente,
                                        descripcion, fecha, origen, reportado_por, created_at)
  select x.taller, pt.orden_detalle_id, d.orden_id, pt.id, private.sem_emp(x.emp),
         (select m.id from public.maquinas m where m.taller_id = pt.taller_id order by m.nombre limit 1),
         x.cant, x.causa, x.cliente, x.descr, v_hoy + x.dia, x.origen, case when x.origen = 'captura' then v_admin end, private.sem_ts(v_hoy + x.dia, '16:00')
  from (values
    ('P9', 'bordado', 'Liliana', 1, 'hilo', false, 'Se reventó el hilo y quedó un hueco en el logo.', -1, 'tableta'),
    ('P8', 'bordado', 'Jesús', 1, 'perforada', false, 'La aguja perforó la visera.', -2, 'tableta'),
    ('P7', 'costura', 'Rosa María', 1, 'maquina', false, 'La máquina mordió la tela en la entrepierna.', -2, 'tableta'),
    ('P13', 'corte', 'Ramón', 2, 'mancha', false, 'Mancha de gis en el delantero.', -5, 'captura'),
    ('P5', 'sublimacion', 'Felipe', 1, 'posicion', false, 'El papel se movió en la plancha.', -4, 'tableta'),
    ('H14', 'costura', 'Juana', 1, 'otro', false, 'Costura torcida en el cuello; se descosió.', -18, 'captura')
  ) x(ord, taller, emp, cant, causa, cliente, descr, dia, origen)
  join public.orden_detalles d on d.orden_id = private.sem_o(x.ord) and d.tipo_produccion = 'fabricacion'
  join public.produccion_taller pt on pt.orden_detalle_id = d.id and pt.taller_id = (select id from public.talleres where nombre = x.taller);
  -- Prenda del cliente (P17: bordado sobre playeras que trajo el cliente).
  insert into public.mermas_produccion (taller, orden_detalle_id, orden_id, produccion_taller_id, empleado_id, maquina_id, cantidad, causa, prenda_cliente,
                                        descripcion, fecha, origen, created_at)
  select 'bordado', pt.orden_detalle_id, d.orden_id, pt.id, private.sem_emp('Jesús'), (select id from public.maquinas where nombre = 'Tajima 4 cabezas'),
         2, 'registro', true, 'El aro se movió y el logo quedó desfasado.', v_hoy - 3, 'tableta', private.sem_ts(v_hoy - 3, '16:00')
  from public.orden_detalles d join public.produccion_taller pt on pt.orden_detalle_id = d.id
  where d.orden_id = private.sem_o('P17');

  -- Consumo de materiales por orden (salidas del kárdex con la función del sistema).
  for r in select * from (values
      ('P9', 'Tela gabardina azul marino', 68, 'Corte de 45 chamarras', -15),
      ('P9', 'Hilo de bordar azul marino Madeira 1842', 4, 'Logo de espalda y pecho', -6),
      ('P7', 'Cinta reflejante plata 2"', 96, 'Reflejante de rodilla y pecho', -9),
      ('P7', 'Hilo de costura poliéster negro', 6, 'Costura de overoles', -4),
      ('P6', 'Tela antifluido azul cielo', 52, 'Corte de pijamas', -5),
      ('P5', 'Papel de sublimación 44"', 40, 'Impresión de jerseys', -4),
      ('P5', 'Tela dry-fit blanca (sublimación)', 30, 'Jerseys y shorts', -4),
      ('P13', 'Tela drill gris Oxford', 42, 'Corte de camisas', -7),
      ('P12', 'Botones de pasta 4 orificios', 420, 'Botonadura de 60 camisas', -9),
      ('P12', 'Hilo de bordar blanco Madeira 1800', 3, 'Logo pecho', -4),
      ('P8', 'Entretela para bordado (rollo)', 6, 'Gorras', -3),
      ('H14', 'Tela piqué blanca (polo)', 150, 'Corte de polos', -28),
      ('H16', 'Papel de sublimación 44"', 55, 'Uniformes de visitante', -20)
    ) x(ord, material, cant, nota, dia) loop
    perform public.registrar_consumo_material(private.sem_o(r.ord), (select id from public.materiales where nombre = r.material), r.cant, r.nota);
    update public.movimientos_material set created_at = private.sem_ts(v_hoy + r.dia, '12:00')
     where orden_id = private.sem_o(r.ord) and created_at = now() and material_id = (select id from public.materiales where nombre = r.material);
  end loop;

  -- Consumo de hilo de bordado de la orden P17 (prendas del cliente).
  select d.id into v_det from public.orden_detalles d where d.orden_id = private.sem_o('P17') limit 1;
  perform public.registrar_consumo_material(private.sem_o('P17'), (select id from public.materiales where nombre = 'Hilo de bordar negro Madeira 1801'), 3, 'Relleno del logo · 2,650 m');
  perform public.registrar_consumo_material(private.sem_o('P17'), (select id from public.materiales where nombre = 'Hilo de bordar amarillo oro Madeira 1624'), 1, 'Contorno y letras · 610 m');
  update public.movimientos_material set created_at = private.sem_ts(v_hoy - 2, '18:00') where orden_id = private.sem_o('P17') and created_at = now();
  select array_agg(id order by cantidad desc) into v_mov from public.movimientos_material where orden_id = private.sem_o('P17') and tipo_movimiento = 'salida';
  insert into public.consumos_bordado (orden_detalle_id, orden_id, movimientos, detalle, registrado_por, created_at)
  values (v_det, private.sem_o('P17'), v_mov,
          (select jsonb_agg(jsonb_build_object('material_id', m.id, 'material', m.nombre, 'cantidad', mm.cantidad, 'unidad', m.unidad,
                                               'nota', case when mm.cantidad = 3 then 'Relleno del logo · 2,650 m' else 'Contorno y letras · 610 m' end))
             from public.movimientos_material mm join public.materiales m on m.id = mm.material_id where mm.id = any(v_mov)),
          v_admin, private.sem_ts(v_hoy - 2, '18:00'));

  -- Prendas que trae el cliente: abierta (P17, en bordado) y cerrada (H15).
  insert into public.recepciones_prendas (orden_id, fecha, descripcion, cantidad, entrego, notas, created_at)
  values (private.sem_o('P17'), v_hoy - 7, 'Playeras polo verdes del cliente (sin bordar)', 52, 'Ing. Martínez (almacén del cliente)',
          'Traen 2 de más por si se daña alguna.', private.sem_ts(v_hoy - 7, '10:00'));
  insert into public.recepciones_prendas (orden_id, fecha, descripcion, cantidad, entrego, notas, entregadas, sobrantes, danadas, fecha_cierre, recibio_cierre, created_at)
  values (private.sem_o('H15'), v_hoy - 9, 'Overoles del cliente para bordar nombre', 3, 'Sr. Ruiz', 'Uno venía con el cierre roto (se avisó).',
          2, 1, 0, v_hoy - 2, 'Sr. Ruiz', private.sem_ts(v_hoy - 9, '11:00'));

  -- Servicio a máquinas (el contador de puntadas se reinicia con el servicio completo).
  insert into public.servicios_maquina (maquina_id, fecha, tipo, descripcion, costo, horas_paro, reinicia_contador, registrado_por, created_at)
  select (select id from public.maquinas where nombre = x.maq), v_hoy + x.dia, x.tipo, x.descr, x.costo, x.horas, x.reinicia, v_admin, private.sem_ts(v_hoy + x.dia, '18:00')
  from (values
    ('Tajima 6 cabezas', -45, 'servicio', 'Servicio preventivo: lubricación, tensiones y gancho.', 1850::numeric, 4::numeric, true),
    ('Tajima 6 cabezas', -10, 'agujas', 'Cambio de agujas 75/11 en las 6 cabezas.', 180, 0.5, false),
    ('Tajima 4 cabezas', -22, 'reparacion', 'Se cambió el sensor de hilo roto de la cabeza 3.', 950, 6, false),
    ('Tajima 4 cabezas', -3, 'limpieza', 'Limpieza de pelusa en gancho y bobina.', null, 1, false),
    ('Tajima 1 cabeza', -70, 'servicio', 'Servicio anual del técnico.', 1500, 3, true),
    ('Máquina de coser 2', -8, 'otro', 'Cambio de banda del motor.', 320, 2, false),
    ('Plancha térmica', -30, 'reparacion', 'Resistencia nueva; no calentaba parejo.', 1200, 16, false),
    ('Máquina de corte', -14, 'servicio', 'Afilado de cuchilla y ajuste.', 450, 1.5, true)
  ) x(maq, dia, tipo, descr, costo, horas, reinicia);

  -- Los reportes recalculan el avance y la orden P10 había pasado a Control de Calidad a mano: se regresa.
  alter table public.ordenes disable trigger trg_ordenes_cambio_estado;
  update public.ordenes set estado_id = (select id from public.estados_orden where nombre = 'Control de Calidad') where id = private.sem_o('P10');
  alter table public.ordenes enable trigger trg_ordenes_cambio_estado;
end $s7$;

-- -----------------------------------------------------------------------------
-- 8. Recursos humanos: incidencias, vacaciones, checadas, prenóminas,
--    un ex empleado con finiquito y expediente de documentos
-- -----------------------------------------------------------------------------
do $s8$
declare
  v_hoy date := private.hoy_local();
  v_ahora time := (now() at time zone 'America/Monterrey')::time;
  v_admin uuid := private.sem_uid('Dany');
  v_ex uuid; v_fin uuid; v_inc uuid; v_vac uuid; v_lunes date := v_hoy - (extract(isodow from v_hoy)::int - 1);
  r record;
begin
  perform private.sem_jwt('Dany');

  -- Incidencias capturadas (las de retardo salen de las checadas más abajo).
  insert into public.incidencias (empleado_id, tipo, fecha_inicio, fecha_fin, minutos_retardo, motivo, acta_administrativa, registrado_por, created_at, origen)
  select private.sem_emp(x.emp), x.tipo, v_hoy + x.ini, v_hoy + x.fin, null, x.motivo, x.acta, case when x.origen = 'manual' then v_admin end,
         private.sem_ts(v_hoy + x.fin, '18:00'), x.origen
  from (values
    ('Juana', 'falta_injustificada', -8, -8, 'No se presentó ni avisó.', false, 'checador'),
    ('María Guadalupe', 'falta_justificada', -13, -13, 'Cita médica en el IMSS (trajo justificante).', false, 'manual'),
    ('María del Refugio', 'incapacidad', -20, -18, 'Incapacidad por enfermedad general (folio IMSS RT-55821).', false, 'manual'),
    ('Karla', 'permiso_con_goce', -4, -4, 'Trámite escolar de su hijo.', false, 'manual'),
    ('Rosa María', 'permiso_sin_goce', -11, -11, 'Asunto personal.', false, 'manual'),
    ('Jesús', 'suspension', -26, -26, 'Suspensión de un día por llegar tarde 4 veces en el mes.', true, 'manual')
  ) x(emp, tipo, ini, fin, motivo, acta, origen);

  -- Vacaciones disfrutadas y programadas (año de servicio cumplido al iniciar).
  insert into public.vacaciones (empleado_id, anio_servicio, fecha_inicio, fecha_fin, dias, prima_vacacional, notas, registrado_por, created_at)
  select e.id,
         greatest(1, extract(year from age(v_hoy + x.ini, e.fecha_ingreso))::int),
         v_hoy + x.ini, v_hoy + x.fin, x.dias, round(x.dias * e.salario_diario * 0.25, 2), x.notas, v_admin, private.sem_ts(v_hoy + least(x.ini, 0) - 10, '12:00')
  from (values
    ('María Guadalupe', -40, -35, 6, 'Vacaciones de noviembre.'),
    ('Miguel Ángel Salas Muñiz', -9, -7, 3, 'Viaje familiar.'),
    ('Felipe', 8, 12, 4, 'Navidad con su familia (el 25 es día inhábil).'),
    ('Rosa María', 20, 25, 6, 'Vacaciones de enero.'),
    ('Jesús', 1, 3, 3, 'Primeros días de vacaciones de su primer año.')
  ) x(emp, ini, fin, dias, notas)
  join public.empleados e on e.id = private.sem_emp(x.emp);

  -- Checadas de cada persona desde que inicia su control de asistencia hasta hoy
  -- (según su horario; sin días inhábiles, vacaciones, faltas, incapacidades ni permisos).
  create temp table sem_dias on commit drop as
  select e.id as empleado_id, e.nombre, f::date as fecha, hd.hora_entrada, hd.hora_salida,
         -- Sede del día (horario mixto, sql/horarios_por_dia.sql) o la del horario.
         coalesce(hd.sede_id, h.sede_id) as sede_id,
         abs(hashtext(e.id::text || f::date::text)) as h
  from public.empleados e
  join public.horarios h on h.id = e.horario_id
  cross join generate_series(e.asistencia_desde, v_hoy, interval '1 day') f
  join public.horario_dias hd on hd.horario_id = e.horario_id and hd.dia_semana = extract(isodow from f)
  where e.activo and e.asistencia_desde is not null
    and not exists (select 1 from public.dias_inhabiles di where di.fecha = f::date)
    and not exists (select 1 from public.vacaciones v where v.empleado_id = e.id and f::date between v.fecha_inicio and v.fecha_fin)
    and not exists (select 1 from public.incidencias i where i.empleado_id = e.id and f::date between i.fecha_inicio and i.fecha_fin);

  -- Entrada: unos minutos antes; de vez en cuando un retardo de 12 a 25 minutos.
  insert into public.checadas (empleado_id, sede_id, tipo, fecha, fecha_hora, latitud, longitud, precision_m, distancia_m, origen, registrado_por, notas, created_at)
  select d.empleado_id, d.sede_id, 'entrada', d.fecha,
         private.sem_ts(d.fecha, to_char(d.hora_entrada, 'HH24:MI')) + make_interval(mins => case when d.h % 13 = 0 then 12 + d.h % 14 else -(d.h % 10) end),
         case when d.h % 17 = 0 then null else 25.4232 end, case when d.h % 17 = 0 then null else -101.0053 end,
         case when d.h % 17 = 0 then null else 8 + d.h % 7 end, case when d.h % 17 = 0 then null else 5 + d.h % 30 end,
         case when d.h % 17 = 0 then 'manual' else 'qr' end, case when d.h % 17 = 0 then v_admin end,
         case when d.h % 17 = 0 then 'Se le olvidó checar; lo registró la administración.' end,
         private.sem_ts(d.fecha, to_char(d.hora_entrada, 'HH24:MI'))
  from sem_dias d
  where d.fecha < v_hoy or v_ahora >= d.hora_entrada;
  -- Salida: unos minutos después (hoy solo si ya pasó la hora).
  insert into public.checadas (empleado_id, sede_id, tipo, fecha, fecha_hora, latitud, longitud, precision_m, distancia_m, origen, created_at)
  select d.empleado_id, d.sede_id, 'salida', d.fecha,
         private.sem_ts(d.fecha, to_char(d.hora_salida, 'HH24:MI')) + make_interval(mins => (d.h / 7) % 9),
         25.4232, -101.0053, 10, 12, 'qr', private.sem_ts(d.fecha, to_char(d.hora_salida, 'HH24:MI'))
  from sem_dias d
  where (d.fecha < v_hoy or v_ahora >= d.hora_salida) and d.h % 41 <> 0;  -- unos cuantos días sin checar salida

  -- Retardos que detectó el checador.
  insert into public.incidencias (empleado_id, tipo, fecha_inicio, fecha_fin, minutos_retardo, motivo, origen, checada_id, created_at)
  select c.empleado_id, 'retardo', c.fecha, c.fecha,
         greatest(1, extract(epoch from c.fecha_hora - private.sem_ts(d.fecha, to_char(d.hora_entrada, 'HH24:MI')))::int / 60),
         'Retardo registrado por el checador', 'checador', c.id, c.fecha_hora
  from public.checadas c join sem_dias d on d.empleado_id = c.empleado_id and d.fecha = c.fecha
  where c.tipo = 'entrada' and c.fecha_hora > private.sem_ts(d.fecha, to_char(d.hora_entrada, 'HH24:MI')) + interval '10 minutes';

  -- Prenóminas: tres semanas cerradas y la semana pasada en borrador.
  for r in select * from (values (v_lunes - 28, true, false, 'Semana cerrada y pagada el sábado.'),
                                 (v_lunes - 21, true, true, 'Se pagan horas extra por el pedido de Transportes.'),
                                 (v_lunes - 14, true, false, 'Semana cerrada.'),
                                 (v_lunes - 7, false, false, 'Pendiente revisar retardos de la semana.')) s(inicio, cerrar, extra, notas) loop
    perform public.guardar_prenomina(r.inicio, r.extra, '{}'::jsonb, (
      select jsonb_agg(jsonb_build_object(
               'empleado_id', e.id, 'nombre', e.nombre, 'puesto', e.puesto, 'salario_diario', e.salario_diario,
               'laborables', 6, 'pagados', 6 - f.faltas - f.vac, 'faltas', f.faltas, 'no_pagados', f.faltas, 'vacaciones', f.vac,
               'retardos', f.ret, 'minutos_retardo', f.min, 'horas_extra', f.hx,
               'conceptos', jsonb_build_array(
                  jsonb_build_object('clave', 'sueldo', 'concepto', 'Sueldo (días pagados)', 'dias', 6 - f.faltas - f.vac, 'importe', round((6 - f.faltas - f.vac) * e.salario_diario, 2)),
                  jsonb_build_object('clave', 'septimo', 'concepto', case when f.faltas > 0 then format('Descanso semanal proporcional (%s/6)', 6 - f.faltas) else 'Descanso semanal' end,
                                     'dias', round((6 - f.faltas) / 6.0, 2), 'importe', round(e.salario_diario * (6 - f.faltas) / 6.0, 2)))
                 || case when f.vac > 0 then jsonb_build_array(jsonb_build_object('clave', 'vacaciones', 'concepto', format('Vacaciones (%s días)', f.vac), 'dias', f.vac, 'importe', round(f.vac * e.salario_diario, 2))) else '[]'::jsonb end
                 || case when r.extra and f.hx > 0 then jsonb_build_array(jsonb_build_object('clave', 'horas_extra', 'concepto', format('Horas extra (%s h, al doble)', f.hx), 'dias', null, 'importe', round(f.hx * e.salario_diario / 8 * 2, 2))) else '[]'::jsonb end,
               'ajuste', 0,
               'total', round((6 - f.faltas) * e.salario_diario + e.salario_diario * (6 - f.faltas) / 6.0 + case when r.extra then f.hx * e.salario_diario / 8 * 2 else 0 end, 2)
             ) order by e.nombre)
      from public.empleados e
      cross join lateral (
        select (select count(*) from generate_series(r.inicio, r.inicio + 5, interval '1 day') g
                 where exists (select 1 from public.incidencias i where i.empleado_id = e.id and i.tipo in ('falta_injustificada', 'permiso_sin_goce', 'suspension')
                                 and g::date between i.fecha_inicio and i.fecha_fin))::int as faltas,
               (select count(*) from generate_series(r.inicio, r.inicio + 5, interval '1 day') g
                 where exists (select 1 from public.vacaciones v where v.empleado_id = e.id and g::date between v.fecha_inicio and v.fecha_fin))::int as vac,
               (select count(*) from public.incidencias i where i.empleado_id = e.id and i.tipo = 'retardo' and i.fecha_inicio between r.inicio and r.inicio + 6)::int as ret,
               (select coalesce(sum(minutos_retardo), 0) from public.incidencias i where i.empleado_id = e.id and i.tipo = 'retardo' and i.fecha_inicio between r.inicio and r.inicio + 6)::int as min,
               case when e.taller_id is not null and r.extra then 4 else 0 end as hx) f
      where e.activo and e.salario_diario > 0), r.notas, r.cerrar);
  end loop;
  update public.prenominas set cerrada_at = private.sem_ts(fin - 1, '18:30'), created_at = private.sem_ts(fin - 2, '12:00'), updated_at = private.sem_ts(fin - 1, '18:30')
   where estado = 'cerrada';
  update public.prenominas set created_at = private.sem_ts(v_hoy - 1, '13:10'), updated_at = private.sem_ts(v_hoy, '09:15') where estado = 'borrador';

  -- Ex empleado (sin usuario) con su finiquito por renuncia.
  insert into public.empleados (nombre, puesto, fecha_ingreso, salario_diario, porcentaje_prima, activo, notas, rfc, curp, nss, fecha_baja, causa_baja,
                                horario_id, taller_id, created_at)
  values ('Ricardo Ibarra Castillo', 'Costurero', '2023-03-01', 360, 25, false, 'Renunció para cambiarse de ciudad.', 'IACR900512AB3', 'IACR900512HCLBSC08',
          '43129012345', v_hoy - 30, 'renuncia', (select id from public.horarios where nombre = 'Taller de Costura'),
          (select id from public.talleres where nombre = 'costura'), private.sem_ts('2023-03-01', '09:00'))
  returning id into v_ex;
  insert into public.finiquitos (empleado_id, fecha_terminacion, causa, salario_diario, salario_diario_integrado, conceptos, total, notas, registrado_por, created_at)
  values (v_ex, v_hoy - 30, 'renuncia', 360, 377.75,
          jsonb_build_array(
            jsonb_build_object('clave', 'dias_trabajados', 'concepto', 'Días trabajados pendientes de pago', 'fundamento', 'Art. 84 LFT', 'dias', 3, 'base', 360, 'importe', 1080),
            jsonb_build_object('clave', 'aguinaldo', 'concepto', 'Aguinaldo proporcional', 'fundamento', 'Art. 87 LFT', 'dias', 13.15, 'base', 360, 'importe', 4734),
            jsonb_build_object('clave', 'vacaciones', 'concepto', 'Vacaciones no disfrutadas', 'fundamento', 'Art. 76 y 79 LFT', 'dias', 12.33, 'base', 360, 'importe', 4438.80),
            jsonb_build_object('clave', 'prima_vacacional', 'concepto', 'Prima vacacional (25 %)', 'fundamento', 'Art. 80 LFT', 'dias', 3.08, 'base', 360, 'importe', 1109.70),
            jsonb_build_object('clave', 'prima_antiguedad', 'concepto', 'Prima de antigüedad', 'fundamento', 'Art. 162 LFT (no aplica: menos de 15 años)', 'dias', 0, 'base', 0, 'importe', 0)),
          11362.50, 'Pagado en efectivo el día de la baja.', v_admin, private.sem_ts(v_hoy - 30, '14:00'))
  returning id into v_fin;

  -- Expediente: contratos, altas, documentos de incidencias, vacaciones y la baja.
  insert into public.documentos (empleado_id, tipo, fecha, descripcion, firmado, registrado_por, created_at)
  select e.id, x.tipo, coalesce(e.fecha_ingreso, v_hoy), x.descr, true, v_admin, private.sem_ts(coalesce(e.fecha_ingreso, v_hoy), '10:00')
  from public.empleados e cross join (values ('contrato', 'Contrato individual de trabajo por tiempo indeterminado'),
                                             ('alta_imss', 'Aviso de alta ante el IMSS'),
                                             ('reglamento_interior', 'Recibido del reglamento interior de trabajo')) x(tipo, descr)
  where e.activo and e.salario_diario > 0;
  insert into public.documentos (empleado_id, tipo, fecha, descripcion, firmado, incidencia_id, registrado_por, created_at)
  select i.empleado_id, case i.tipo when 'suspension' then 'acta_administrativa' else 'justificante' end, i.fecha_inicio,
         case i.tipo when 'suspension' then 'Acta administrativa por retardos reiterados' when 'incapacidad' then 'Incapacidad del IMSS' else 'Justificante médico' end,
         i.tipo <> 'incapacidad', i.id, v_admin, i.created_at
  from public.incidencias i where i.tipo in ('suspension', 'falta_justificada', 'incapacidad');
  insert into public.documentos (empleado_id, tipo, fecha, descripcion, firmado, vacacion_id, registrado_por, created_at)
  select v.empleado_id, 'recibo_vacaciones', v.fecha_inicio, format('Recibo de vacaciones (%s días) y prima vacacional', v.dias), v.fecha_inicio <= v_hoy, v.id, v_admin, v.created_at
  from public.vacaciones v where v.fecha_inicio <= v_hoy;
  insert into public.documentos (empleado_id, tipo, fecha, descripcion, firmado, finiquito_id, registrado_por, created_at)
  values (v_ex, 'renuncia', v_hoy - 32, 'Carta de renuncia voluntaria', true, null, v_admin, private.sem_ts(v_hoy - 32, '09:00')),
         (v_ex, 'finiquito_firmado', v_hoy - 30, 'Recibo de finiquito firmado', true, v_fin, v_admin, private.sem_ts(v_hoy - 30, '14:30')),
         (private.sem_emp('Karla'), 'recibo_aguinaldo', v_hoy - 2, 'Recibo de aguinaldo 2026', false, null, v_admin, private.sem_ts(v_hoy - 2, '12:00'));
end $s8$;

-- -----------------------------------------------------------------------------
-- 99. Cierre: fecha de referencia para sql/demo_fechas_al_dia.sql y limpieza de
--     las funciones auxiliares de este script.
-- -----------------------------------------------------------------------------
insert into private.demo_fechas (id, fecha, momento)
values (true, private.hoy_local(), now())
on conflict (id) do update set fecha = excluded.fecha, momento = excluded.momento;

select set_config('request.jwt.claims', '', false);

drop function if exists private.sem_factura(text, integer, integer, text, text, text, text, text, text);
drop function if exists private.sem_complemento(uuid, integer, numeric, integer, text, integer);
drop function if exists private.sem_estado(uuid, text, integer, text);
drop function if exists private.sem_pago(uuid, numeric, integer, text, text, numeric);
drop function if exists private.sem_orden(jsonb);
drop function if exists private.sem_det(text, text);
drop function if exists private.sem_o(text);
drop table if exists private.sem_ordenes;
drop function if exists private.sem_luhn(text);
drop function if exists private.sem_clabe(text);
drop function if exists private.sem_d(integer);
drop function if exists private.sem_ts(date, text);
drop function if exists private.sem_cli(text);
drop function if exists private.sem_emp(text);
drop function if exists private.sem_uid(text);
drop function if exists private.sem_jwt(text);

-- -----------------------------------------------------------------------------
-- 10. Turnos FIFO: el avance de las órdenes abiertas sigue el orden de creación.
--     Requiere haber corrido antes sql/demo_turnos_fifo.sql (crea la función).
--     Después ajusta lo que depende del avance (errores, comentarios y avisos).
-- -----------------------------------------------------------------------------
do $$
begin
  if to_regprocedure('private.demo_turnos_fifo(boolean, jsonb, jsonb, integer, text[])') is null then
    raise exception 'Primero corre sql/demo_turnos_fifo.sql y luego esta sección';
  end if;
end $$;

-- Una sola excepción autorizada, para ver en el detalle de la orden el aviso de
-- "pedidos que se adelantaron" (sql/fila_talleres_orden.sql): las toallas del Hotel
-- Real pasan antes en Bordado que el bordado de polos de Agroindustrias (más antiguo).
-- (El folio se busca antes: la función desactiva triggers de ordenes y no puede haber
-- una consulta abierta sobre esa tabla en la misma sentencia.)
do $$
declare
  v_urgentes text[];
begin
  select array_agg(x.folio) into v_urgentes from (
    select o.folio from public.ordenes o join public.clientes c on c.id = o.cliente_id
      join public.estados_orden e on e.id = o.estado_id
     where c.razon_social like 'HOTEL REAL DE SALTILLO%' and e.nombre not in ('Entregada', 'Cancelada')
     order by o.created_at limit 1) x;
  perform private.demo_turnos_fifo(true, p_urgentes => coalesce(v_urgentes, '{}'));
end $$;

do $$
declare
  c_bordado constant uuid := 'ba179d4f-9a10-4573-ae4c-9528c9dc44a7';
  c_diseno constant uuid := '1308dee1-5dc4-4eda-a95f-c6de75cf7d16';
  v_pt record;
  v_atrasada text;
begin
  -- El error abierto va en un bordado en curso (un paso terminado no puede tener errores abiertos).
  select pt.id, pt.orden_detalle_id, d.orden_id, pt.fecha_inicio into v_pt
    from public.produccion_taller pt join public.orden_detalles d on d.id = pt.orden_detalle_id
    join public.ordenes o on o.id = d.orden_id
   where pt.taller_id = c_bordado and pt.estado = 'in-progress'
   order by o.created_at limit 1;
  if v_pt.id is not null then
    update public.errores_diseno e set orden_id = v_pt.orden_id, orden_detalle_id = v_pt.orden_detalle_id,
           produccion_taller_id = v_pt.id, reportado_at = v_pt.fecha_inicio + interval '6 hours 50 minutes'
     where e.estado = 'abierto'
       and exists (select 1 from public.produccion_taller x where x.id = e.produccion_taller_id and x.estado = 'completed');
  end if;
  -- Errores resueltos o descartados: dentro de los días de su paso.
  update public.errores_diseno e set reportado_at = pt.fecha_inicio + interval '1 hour 45 minutes',
         resuelto_at = pt.fecha_inicio + interval '4 hours 10 minutes'
    from public.produccion_taller pt
   where pt.id = e.produccion_taller_id and e.estado <> 'abierto' and pt.fecha_inicio is not null
     and (e.reportado_at < pt.fecha_inicio or e.reportado_at > coalesce(pt.fecha_fin, now()));

  -- Comentarios del bordado urgente: dentro de los días en que se bordó esa orden.
  select pt.fecha_inicio into v_pt
    from public.comentarios_orden c
    join public.orden_detalles d on d.orden_id = c.orden_id
    join public.produccion_taller pt on pt.orden_detalle_id = d.id and pt.taller_id = c_bordado
   where c.comentario like 'Prioridad 1 en bordado%' limit 1;
  if v_pt.fecha_inicio is not null then
    update public.comentarios_orden set created_at = v_pt.fecha_inicio - interval '16 hours 20 minutes'
     where comentario like 'El cliente llamó: necesita al menos 20 piezas%';
    update public.comentarios_orden set created_at = v_pt.fecha_inicio + interval '35 minutes'
     where comentario like 'Prioridad 1 en bordado%';
    update public.comentarios_orden set created_at = v_pt.fecha_inicio + interval '1 day 5 hours',
           comentario = 'Se rompió aguja en la máquina 2; vamos a 2 cabezas mientras llega la refacción.'
     where comentario like 'Se rompió aguja en la máquina 2%';
  end if;

  -- Diseños ya terminados no siguen esperando al cliente; el comentario del logo va en Diseño.
  update public.solicitudes_diseno s set faltantes = '{}', esperando_desde = null, updated_at = pt.fecha_fin
    from public.produccion_taller pt
   where pt.orden_detalle_id = s.orden_detalle_id and pt.taller_id = c_diseno and pt.estado = 'completed'
     and (cardinality(s.faltantes) > 0 or s.esperando_desde is not null);
  update public.comentarios_orden c set created_at = pt.fecha_inicio + interval '1 hour 10 minutes'
    from public.orden_detalles d join public.produccion_taller pt on pt.orden_detalle_id = d.id and pt.taller_id = c_diseno
   where d.orden_id = c.orden_id and c.comentario like 'El cliente mandó el logo en baja resolución%' and pt.fecha_inicio is not null;
  update public.solicitudes_diseno s set esperando_desde = s.created_at + interval '2 hours'
   where s.esperando_desde is not null and s.esperando_desde < s.created_at;

  -- Aviso de prioridad: la orden abierta con entrega vencida que sigue en producción.
  select o.folio into v_atrasada from public.ordenes o join public.estados_orden e on e.id = o.estado_id
   where e.nombre like 'En %' and o.fecha_entrega < private.hoy_local() order by o.created_at limit 1;
  if v_atrasada is not null then
    update public.notificaciones
       set titulo = 'Prioridad en bordado',
           mensaje = format('La orden %s va atrasada: en cuanto salga de costura, dale prioridad.', v_atrasada)
     where titulo like 'Prioridad en %' and mensaje like '%va atrasada%';
  end if;
  update public.notificaciones n set created_at = pt.fecha_fin - interval '30 minutes'
    from public.ordenes o join public.orden_detalles d on d.orden_id = o.id
    join public.produccion_taller pt on pt.orden_detalle_id = d.id and pt.taller_id = c_diseno
   where n.titulo = 'Diseño listo para enviar' and n.mensaje like '%' || o.folio || '%' and pt.fecha_fin is not null;
  update public.notificaciones set mensaje = replace(mensaje, 'su pedido va con 2 días de atraso', 'su pedido ya está listo para recoger')
   where mensaje like '%su pedido va con 2 días de atraso%';
  update public.contactos_cliente set notas = replace(notas, 'su pedido va con 2 días de atraso', 'su pedido ya está listo para recoger')
   where notas like '%su pedido va con 2 días de atraso%';
end $$;

-- La excepción queda explicada: quién la autorizó, el aviso a Bordado y el costo para
-- la orden que se recorrió.
do $$
declare
  c_bordado constant uuid := 'ba179d4f-9a10-4573-ae4c-9528c9dc44a7';
  v_urg record;
  v_rec record;
  v_dany uuid := (select id from public.usuarios where username = 'Dany');
begin
  select o.id, o.folio, o.vendedor_id, pt.fecha_inicio into v_urg
    from public.ordenes o join public.clientes c on c.id = o.cliente_id
    join public.orden_detalles d on d.orden_id = o.id
    join public.produccion_taller pt on pt.orden_detalle_id = d.id and pt.taller_id = c_bordado
   where c.razon_social like 'HOTEL REAL DE SALTILLO%' and pt.fecha_inicio is not null
   order by o.created_at desc limit 1;
  if v_urg.id is null then
    return;
  end if;
  -- La orden más antigua (ya lista para Bordado) a la que se le adelantó.
  select o.id, o.folio, o.vendedor_id into v_rec
    from public.ordenes o join public.orden_detalles d on d.orden_id = o.id
    join public.produccion_taller pt on pt.orden_detalle_id = d.id and pt.taller_id = c_bordado
   where o.created_at < (select created_at from public.ordenes where id = v_urg.id)
     and o.id <> v_urg.id
     and (pt.fecha_inicio is null or pt.fecha_inicio > v_urg.fecha_inicio)
     and not exists (select 1 from public.produccion_taller a where a.orden_detalle_id = d.id
                       and a.taller_id <> c_bordado and (a.fecha_fin is null or a.fecha_fin > v_urg.fecha_inicio))
   order by o.created_at desc limit 1;

  delete from public.comentarios_orden where comentario like 'Autorizado: estas toallas pasan antes en Bordado%'
     or comentario like 'Se recorrió el bordado por las toallas del Hotel Real%';
  insert into public.comentarios_orden (orden_id, usuario_id, comentario, created_at, visibilidad)
  values (v_urg.id, v_dany,
          'Autorizado: estas toallas pasan antes en Bordado. El hotel adelantó la apertura de su ala nueva y las necesita para la inauguración.',
          v_urg.fecha_inicio - interval '15 hours', 'interno');
  if v_rec.id is not null then
    insert into public.comentarios_orden (orden_id, usuario_id, comentario, created_at, visibilidad)
    values (v_rec.id, v_rec.vendedor_id,
            format('Se recorrió el bordado por las toallas del Hotel Real (%s), autorizadas por Dany. Ya avisé al cliente que la entrega se mueve.', v_urg.folio),
            v_urg.fecha_inicio + interval '2 hours', 'interno');
  end if;

  delete from public.notificaciones where titulo = 'Cambio de prioridad en bordado';
  insert into public.notificaciones (envio_id, destinatario_id, destinatario_nombre, remitente_id, remitente_nombre, titulo, mensaje, enlace, created_at, leida_at)
  select gen_random_uuid(), u.id, u.nombre, v_dany, (select nombre from public.usuarios where id = v_dany),
         'Cambio de prioridad en bordado',
         format('La orden %s (toallas del Hotel Real) entra antes%s. Lo autorizó la dirección.', v_urg.folio,
                case when v_rec.id is not null then ' que la ' || v_rec.folio else '' end),
         '/talleres/bordado', v_urg.fecha_inicio - interval '14 hours 30 minutes', v_urg.fecha_inicio - interval '30 minutes'
  from public.usuarios u where u.username in ('Lily', 'Jesús');
end $$;

-- -----------------------------------------------------------------------------
-- 11. Mayoreo por rangos y precio mínimo (sql/mayoreo_precio_por_rango.sql)
--     Rangos de precio por pieza y mínimo de varios productos (unos con ambos, otros
--     solo rangos o solo mínimo, el resto sin nada) y autorizaciones "debajo del
--     mínimo": usadas en órdenes ya hechas, una pendiente, una aprobada sin usar y una
--     rechazada.
-- -----------------------------------------------------------------------------
do $s11$
declare
  v_hoy date := private.hoy_local();
  v_dany uuid := (select id from public.usuarios where username = 'Dany');
  r record;
  v_id uuid;
  v_esc jsonb;
  v_min numeric;
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', (select auth_user_id from public.usuarios where username = 'Dany'), 'role', 'authenticated')::text, true);

  -- Precio de lista (L) = el menor de sus variantes. Rangos al 95/90/85 % y mínimo al
  -- 80 %, redondeados a $5. El Chaleco Reflectivo tiene rangos más cerrados.
  for r in
    select p.id, p.nombre, x.modo, (select min(v.precio) from public.variantes_producto v where v.producto_id = p.id) as lista
    from (values
      ('Chaleco Reflectivo', 'chaleco'),
      ('Camisa Industrial Manga Larga', 'completo'),
      ('Pantalón Cargo Reforzado', 'completo'),
      ('Camisa Ejecutiva', 'completo'),
      ('Overol Completo', 'dos_rangos'),
      ('Playera Cuello Redondo · Gildan', 'volumen'),
      ('Playera Tipo Polo · Gildan', 'completo'),
      ('Playera Tipo Polo · Dry UIS', 'completo'),
      ('Playera Tipo Polo · Eurocotton', 'completo'),
      ('Playera Tipo Polo · Máxima (opción 1)', 'solo_rangos'),
      ('Playera Tipo Polo · Ultra Dry', 'solo_rangos'),
      ('Blusa de mezclilla 14 oz', 'solo_rangos'),
      ('Camisa de mezclilla 7.5 oz', 'completo'),
      ('Chaleco Brigadista Básico', 'volumen'),
      ('Chamarra de Neopreno · Uniformes Industriales de Saltillo', 'solo_minimo'),
      ('Camisa / Blusa Corporativa Bilbao · Bibo', 'completo'),
      ('Camisa / Blusa Corporativa Capri · Bibo', 'solo_minimo')
    ) x (nombre, modo)
    join public.productos p on p.nombre = x.nombre
  loop
    continue when r.lista is null;
    v_esc := case r.modo
      when 'chaleco' then '[{"cantidad_min": 12, "precio": 370}, {"cantidad_min": 50, "precio": 360}, {"cantidad_min": 100, "precio": 355}]'::jsonb
      when 'completo' then jsonb_build_array(
        jsonb_build_object('cantidad_min', 12, 'precio', round(r.lista * 0.95 / 5) * 5),
        jsonb_build_object('cantidad_min', 50, 'precio', round(r.lista * 0.90 / 5) * 5),
        jsonb_build_object('cantidad_min', 100, 'precio', round(r.lista * 0.85 / 5) * 5))
      when 'dos_rangos' then jsonb_build_array(
        jsonb_build_object('cantidad_min', 12, 'precio', round(r.lista * 0.95 / 5) * 5),
        jsonb_build_object('cantidad_min', 50, 'precio', round(r.lista * 0.90 / 5) * 5))
      when 'volumen' then jsonb_build_array(
        jsonb_build_object('cantidad_min', 25, 'precio', round(r.lista * 0.92 / 5) * 5),
        jsonb_build_object('cantidad_min', 100, 'precio', round(r.lista * 0.85 / 5) * 5),
        jsonb_build_object('cantidad_min', 500, 'precio', round(r.lista * 0.78 / 5) * 5))
      when 'solo_rangos' then jsonb_build_array(
        jsonb_build_object('cantidad_min', 24, 'precio', round(r.lista * 0.93 / 5) * 5),
        jsonb_build_object('cantidad_min', 72, 'precio', round(r.lista * 0.88 / 5) * 5))
      else '[]'::jsonb end;
    v_min := case r.modo
      when 'chaleco' then 355
      when 'solo_rangos' then null
      when 'volumen' then round(r.lista * 0.75 / 5) * 5
      else round(r.lista * 0.80 / 5) * 5 end;
    perform public.guardar_mayoreo_producto(r.id, v_esc, v_min);
  end loop;

  -- Órdenes ya hechas con precio debajo del mínimo: quedan cubiertas por una
  -- autorización aprobada y usada (si ya tenían una, se le suma lo de debajo del mínimo).
  for r in
    select o.id, o.folio, o.vendedor_id, o.cliente_id, c.razon_social, c.email, c.telefono, o.created_at, o.subtotal, o.total, o.fecha_entrega,
           sum(round((d.cantidad - coalesce(d.cantidad_devuelta, 0)) * (p.precio_minimo - d.precio_unitario), 2)) as falta,
           string_agg(format('%s a $%s (mínimo $%s)', p.nombre, d.precio_unitario, p.precio_minimo), '; ') as detalle,
           jsonb_agg(jsonb_build_object('nombre', p.nombre, 'cantidad', d.cantidad, 'precioUnitario', d.precio_unitario,
                     'precioLista', (select min(v.precio) from public.variantes_producto v where v.producto_id = p.id),
                     'productoId', p.id, 'varianteId', d.variante_id, 'talla', coalesce(d.talla, ''), 'color', coalesce(d.color, ''),
                     'marca', '', 'tipoPrenda', coalesce(d.tipo_prenda, 'otro'), 'tipoProduccion', d.tipo_produccion, 'talleres', '[]'::jsonb,
                     'requiereBordado', false, 'bordadoUbicacion', 'pecho_izquierdo', 'bordadoColores', '', 'bordadoNotas', '')) as productos
    from public.orden_detalles d
    join public.productos p on p.id = d.producto_id and p.precio_minimo is not null
    join public.ordenes o on o.id = d.orden_id
    join public.clientes c on c.id = o.cliente_id
    where d.precio_unitario < p.precio_minimo
    group by o.id, c.razon_social, c.email, c.telefono
  loop
    select a.id into v_id from public.autorizaciones_venta a where a.orden_id = r.id and a.estado = 'aprobada' limit 1;
    if v_id is not null then
      update public.autorizaciones_venta
         set bajo_minimo = r.falta,
             motivo_bloqueo = concat_ws(' ', motivo_bloqueo, format('Precio debajo del mínimo: %s.', r.detalle))
       where id = v_id and bajo_minimo is null;
    else
      insert into public.autorizaciones_venta
        (solicitante_id, cliente_id, cliente_nombre, bajo_minimo, subtotal, total, motivo_bloqueo, justificacion, captura,
         estado, resuelta_por, resuelta_at, comentario, vence, orden_id, usada_at, created_at)
      values
        (r.vendedor_id, r.cliente_id, r.razon_social, r.falta, r.subtotal, r.total,
         format('Precio debajo del mínimo: %s. Pide autorización al administrador.', r.detalle),
         'Compra de volumen para toda la plantilla; el cliente tenía cotización de la competencia más baja.',
         jsonb_build_object('cliente', r.razon_social, 'clienteEmail', coalesce(r.email, ''), 'clienteTelefono', coalesce(r.telefono, ''),
                            'fechaEntrega', r.fecha_entrega, 'metodoPago', 'Transferencia', 'anticipo', 0, 'descuento', 0, 'notas', '',
                            'productos', r.productos),
         'aprobada', v_dany, r.created_at - interval '40 minutes', 'Solo por este pedido; para la siguiente compra va el precio de rango.',
         (r.created_at at time zone 'America/Monterrey')::date + 7, r.id, r.created_at, r.created_at - interval '1 hour 30 minutes');
    end if;
  end loop;

  -- Solicitudes nuevas (por las funciones del sistema, con sus avisos).
  delete from public.notificaciones where mensaje like '%Debajo del precio mínimo%';
  delete from public.autorizaciones_venta where orden_id is null and bajo_minimo is not null;

  -- Pendiente: Fernanda, 40 camisas ejecutivas a $340 (mínimo $360).
  perform set_config('request.jwt.claims',
    json_build_object('sub', (select auth_user_id from public.usuarios where username = 'Fer'), 'role', 'authenticated')::text, true);
  select public.solicitar_autorizacion_venta(
    c.razon_social, null, null, 13600, 15776,
    'Precio debajo del mínimo: Camisa Ejecutiva a $340.00 (mínimo $360.00). Pide autorización al administrador.',
    'Es para toda la plantilla de meseros (40) y quieren repetir cada 6 meses; con $340 cerramos hoy.',
    jsonb_build_object('cliente', c.razon_social, 'clienteEmail', coalesce(c.email, ''), 'clienteTelefono', coalesce(c.telefono, ''),
      'fechaEntrega', v_hoy + 10, 'metodoPago', 'Transferencia', 'anticipo', 7888, 'descuento', 0, 'notas', '',
      'productos', jsonb_build_array(jsonb_build_object('nombre', p.nombre, 'cantidad', 40, 'precioUnitario', 340,
        'precioLista', (select min(v.precio) from public.variantes_producto v where v.producto_id = p.id),
        'productoId', p.id, 'varianteId', (select v.id from public.variantes_producto v where v.producto_id = p.id order by v.talla limit 1),
        'talla', 'M', 'color', 'Blanco', 'marca', '', 'tipoPrenda', 'camisa', 'tipoProduccion', 'directa', 'talleres', '[]'::jsonb,
        'requiereBordado', false, 'bordadoUbicacion', 'pecho_izquierdo', 'bordadoColores', '', 'bordadoNotas', ''))),
    800)
  into v_id
  from public.clientes c, public.productos p
  where c.razon_social like 'RESTAURANTE EL FOGÓN%' and p.nombre = 'Camisa Ejecutiva';
  update public.autorizaciones_venta set created_at = ((v_hoy + time '09:50') at time zone 'America/Monterrey') where id = v_id;
  update public.notificaciones set created_at = ((v_hoy + time '09:50') at time zone 'America/Monterrey')
   where mensaje like '%Debajo del precio mínimo: $800.00%';

  -- Aprobada y vigente (sin usar): Ángel, 25 overoles a $650 (mínimo $680).
  perform set_config('request.jwt.claims',
    json_build_object('sub', (select auth_user_id from public.usuarios where username = 'Ángel'), 'role', 'authenticated')::text, true);
  select public.solicitar_autorizacion_venta(
    c.razon_social, null, null, 16250, 18850,
    'Precio debajo del mínimo: Overol Completo a $650.00 (mínimo $680.00). Pide autorización al administrador.',
    'Cliente de recompra; la mina pide 25 overoles extra para personal de nuevo ingreso.',
    jsonb_build_object('cliente', c.razon_social, 'clienteEmail', coalesce(c.email, ''), 'clienteTelefono', coalesce(c.telefono, ''),
      'fechaEntrega', v_hoy + 12, 'metodoPago', 'Transferencia', 'anticipo', 9425, 'descuento', 0, 'notas', '',
      'productos', jsonb_build_array(jsonb_build_object('nombre', p.nombre, 'cantidad', 25, 'precioUnitario', 650,
        'precioLista', (select min(v.precio) from public.variantes_producto v where v.producto_id = p.id),
        'productoId', p.id, 'varianteId', (select v.id from public.variantes_producto v where v.producto_id = p.id order by v.talla limit 1),
        'talla', 'L', 'color', 'Azul marino', 'marca', '', 'tipoPrenda', 'overol', 'tipoProduccion', 'directa', 'talleres', '[]'::jsonb,
        'requiereBordado', false, 'bordadoUbicacion', 'pecho_izquierdo', 'bordadoColores', '', 'bordadoNotas', ''))),
    750)
  into v_id
  from public.clientes c, public.productos p
  where c.razon_social like 'MINERA SIERRA MADRE%' and p.nombre = 'Overol Completo';
  perform set_config('request.jwt.claims',
    json_build_object('sub', (select auth_user_id from public.usuarios where username = 'Dany'), 'role', 'authenticated')::text, true);
  perform public.resolver_autorizacion_venta(v_id, true, 'Va por ser recompra; en la próxima ofrécele $765 desde 50 piezas.', null, null, 7);
  update public.autorizaciones_venta
     set created_at = (((v_hoy - 1) + time '16:20') at time zone 'America/Monterrey'),
         resuelta_at = (((v_hoy - 1) + time '17:05') at time zone 'America/Monterrey')
   where id = v_id;
  update public.notificaciones set created_at = (((v_hoy - 1) + time '16:20') at time zone 'America/Monterrey')
   where mensaje like '%Debajo del precio mínimo: $750.00%' and titulo like 'Autorización solicitada%';
  update public.notificaciones set leida_at = created_at + interval '40 minutes'
   where mensaje like '%Debajo del precio mínimo: $750.00%' and titulo like 'Autorización solicitada%';
  update public.notificaciones set created_at = (((v_hoy - 1) + time '17:05') at time zone 'America/Monterrey')
   where mensaje like '%Debajo del precio mínimo: $750.00%' and titulo like 'Autorización aprobada%';

  -- Rechazada: Karla, 30 chalecos reflectivos a $320 (mínimo $355).
  perform set_config('request.jwt.claims',
    json_build_object('sub', (select auth_user_id from public.usuarios where username = 'Karla'), 'role', 'authenticated')::text, true);
  select public.solicitar_autorizacion_venta(
    c.razon_social, null, null, 9600, 11136,
    'Precio debajo del mínimo: Chaleco Reflectivo a $320.00 (mínimo $355.00). Pide autorización al administrador.',
    'El hotel dice que en otro lado se los dejan en $320.',
    jsonb_build_object('cliente', c.razon_social, 'clienteEmail', coalesce(c.email, ''), 'clienteTelefono', coalesce(c.telefono, ''),
      'fechaEntrega', v_hoy + 8, 'metodoPago', 'Efectivo', 'anticipo', 0, 'descuento', 0, 'notas', '',
      'productos', jsonb_build_array(jsonb_build_object('nombre', p.nombre, 'cantidad', 30, 'precioUnitario', 320,
        'precioLista', (select min(v.precio) from public.variantes_producto v where v.producto_id = p.id),
        'productoId', p.id, 'varianteId', (select v.id from public.variantes_producto v where v.producto_id = p.id order by v.talla limit 1),
        'talla', 'G', 'color', 'Verde', 'marca', '', 'tipoPrenda', 'chaleco', 'tipoProduccion', 'directa', 'talleres', '[]'::jsonb,
        'requiereBordado', false, 'bordadoUbicacion', 'pecho_izquierdo', 'bordadoColores', '', 'bordadoNotas', ''))),
    1050)
  into v_id
  from public.clientes c, public.productos p
  where c.razon_social like 'HOTEL REAL DE SALTILLO%' and p.nombre = 'Chaleco Reflectivo';
  perform set_config('request.jwt.claims',
    json_build_object('sub', (select auth_user_id from public.usuarios where username = 'Dany'), 'role', 'authenticated')::text, true);
  perform public.resolver_autorizacion_venta(v_id, false,
    'El mínimo ya considera el volumen. Ofrécele $370 desde 12 piezas o $360 si sube a 50.');
  update public.autorizaciones_venta
     set created_at = (((v_hoy - 3) + time '11:40') at time zone 'America/Monterrey'),
         resuelta_at = (((v_hoy - 3) + time '12:15') at time zone 'America/Monterrey')
   where id = v_id;
  update public.notificaciones set created_at = (((v_hoy - 3) + time '11:40') at time zone 'America/Monterrey'),
         leida_at = (((v_hoy - 3) + time '11:52') at time zone 'America/Monterrey')
   where mensaje like '%Debajo del precio mínimo: $1,050.00%';
  update public.notificaciones set created_at = (((v_hoy - 3) + time '12:15') at time zone 'America/Monterrey'),
         leida_at = (((v_hoy - 3) + time '12:30') at time zone 'America/Monterrey')
   where titulo like 'Autorización rechazada%' and mensaje like '%El mínimo ya considera el volumen%';

  perform set_config('request.jwt.claims', '', true);
end $s11$;

-- -----------------------------------------------------------------------------
-- 12. Horarios por día (sql/horarios_por_dia.sql): hora de comida en los horarios del
--     personal y checadas del personal de ventas según su horario mixto (sede de cada
--     día), con sus retardos y su prenómina. Requiere haber corrido ese script.
-- -----------------------------------------------------------------------------
do $s12$
declare
  v_hoy date := private.hoy_local();
  v_ahora time := (now() at time zone 'America/Monterrey')::time;
  v_admin uuid := (select id from public.usuarios where username = 'Dany');
  v_emps uuid[];
  r record;
begin
  -- Hora de comida de lunes a viernes (los sábados son medio día, sin comida).
  update public.horario_dias hd set comida_inicio = x.ci::time, comida_fin = x.cf::time
    from public.horarios h,
         (values ('Establecimiento', '14:00', '15:00'),
                 ('Taller de Costura', '13:00', '14:00'),
                 ('Bordado - turno diurno', '12:00', '12:30'),
                 ('Bordado - turno vespertino', '16:30', '17:00')) x (nombre, ci, cf)
   where h.id = hd.horario_id and h.nombre = x.nombre and hd.dia_semana between 1 and 5 and hd.comida_inicio is null;

  -- Personal de ventas: sus checadas se rehacen con el horario de ventas.
  v_emps := array(select e.id from public.empleados e join public.horarios h on h.id = e.horario_id
                   where h.nombre like 'Ventas –%' and e.activo and e.asistencia_desde is not null);
  if cardinality(v_emps) = 0 then
    raise notice 'No hay personal con horario de ventas: corre primero sql/horarios_por_dia.sql';
    return;
  end if;
  delete from public.incidencias where empleado_id = any (v_emps) and tipo = 'retardo' and origen = 'checador';
  delete from public.checadas where empleado_id = any (v_emps);

  create temp table s12_dias on commit drop as
  select e.id as empleado_id, f::date as fecha, hd.hora_entrada, hd.hora_salida,
         coalesce(hd.sede_id, h.sede_id) as sede_id,
         abs(hashtext(e.id::text || f::date::text || 'ventas')) as h
  from public.empleados e
  join public.horarios h on h.id = e.horario_id
  cross join generate_series(e.asistencia_desde, v_hoy, interval '1 day') f
  join public.horario_dias hd on hd.horario_id = e.horario_id and hd.dia_semana = extract(isodow from f)
  where e.id = any (v_emps)
    and not exists (select 1 from public.dias_inhabiles di where di.fecha = f::date)
    and not exists (select 1 from public.vacaciones v where v.empleado_id = e.id and f::date between v.fecha_inicio and v.fecha_fin)
    and not exists (select 1 from public.incidencias i where i.empleado_id = e.id and f::date between i.fecha_inicio and i.fecha_fin);

  -- Entrada: unos minutos antes; de vez en cuando tarde (10 a 30 min).
  insert into public.checadas (empleado_id, sede_id, tipo, fecha, fecha_hora, latitud, longitud, precision_m, distancia_m, origen, registrado_por, notas, created_at)
  select d.empleado_id, d.sede_id, 'entrada', d.fecha,
         ((d.fecha + d.hora_entrada) at time zone 'America/Monterrey') + make_interval(mins => case when d.h % 9 = 0 then 10 + d.h % 21 else -(d.h % 12) end),
         case when d.h % 19 = 0 then null else 25.4232 end, case when d.h % 19 = 0 then null else -101.0053 end,
         case when d.h % 19 = 0 then null else 8 + d.h % 7 end, case when d.h % 19 = 0 then null else 4 + d.h % 25 end,
         case when d.h % 19 = 0 then 'manual' else 'qr' end, case when d.h % 19 = 0 then v_admin end,
         case when d.h % 19 = 0 then 'Llegó a visitar un cliente antes; lo registró la administración.' end,
         ((d.fecha + d.hora_entrada) at time zone 'America/Monterrey')
  from s12_dias d
  where d.fecha < v_hoy or v_ahora >= d.hora_entrada;
  -- Salida: unos minutos después (hoy solo si ya pasó la hora).
  insert into public.checadas (empleado_id, sede_id, tipo, fecha, fecha_hora, latitud, longitud, precision_m, distancia_m, origen, created_at)
  select d.empleado_id, d.sede_id, 'salida', d.fecha,
         ((d.fecha + d.hora_salida) at time zone 'America/Monterrey') + make_interval(mins => (d.h / 7) % 12),
         25.4232, -101.0053, 10, 9, 'qr', ((d.fecha + d.hora_salida) at time zone 'America/Monterrey')
  from s12_dias d
  where (d.fecha < v_hoy or v_ahora >= d.hora_salida) and d.h % 37 <> 0;

  -- Un sábado Fernanda escaneó el QR del Taller de Costura en vez del Establecimiento.
  update public.checadas c set sede_id = (select id from public.sedes where nombre = 'Taller de Costura'), distancia_m = 6
   where c.id = (select c2.id from public.checadas c2 join public.empleados e on e.id = c2.empleado_id
                  where e.nombre like 'Fernanda Yosselin Vanegas%' and c2.tipo = 'entrada' and c2.origen = 'qr'
                    and extract(isodow from c2.fecha) = 6 and c2.fecha < v_hoy
                  order by c2.fecha desc limit 1);

  -- Retardos: los evalúa el sistema igual que al checar (horario del día y tolerancia).
  for r in select c.id, c.fecha_hora from public.checadas c where c.empleado_id = any (v_emps) and c.tipo = 'entrada' order by c.fecha_hora loop
    perform private.evaluar_entrada(r.id);
  end loop;
  update public.incidencias i set created_at = c.fecha_hora
    from public.checadas c where c.id = i.checada_id and i.empleado_id = any (v_emps) and i.tipo = 'retardo';

  -- Prenóminas: días laborables, retardos y conceptos de ventas con su horario
  -- (Karla ya no trabaja sábado: 5 días + 2 de descanso, mismo sueldo semanal).
  update public.prenominas p set filas = (
    select jsonb_agg(case when (f->>'empleado_id')::uuid = any (v_emps) then
             f || jsonb_build_object(
               'laborables', s.lab, 'pagados', s.lab - s.nopag, 'faltas', s.faltas, 'no_pagados', s.nopag,
               'retardos', s.ret, 'minutos_retardo', s.min,
               'conceptos', jsonb_build_array(
                 jsonb_build_object('clave', 'sueldo', 'concepto', 'Sueldo (días pagados)', 'dias', s.lab - s.nopag,
                                    'importe', round((s.lab - s.nopag) * s.sd, 2)),
                 jsonb_build_object('clave', 'septimo',
                                    'concepto', case when s.nopag > 0 then format('Descanso semanal proporcional (%s/%s)', s.lab - s.nopag, s.lab) else 'Descanso semanal' end,
                                    'dias', round((7 - s.lab) * (s.lab - s.nopag)::numeric / s.lab, 2),
                                    'importe', round((7 - s.lab) * s.sd * (s.lab - s.nopag) / s.lab, 2))),
               'total', round((s.lab - s.nopag) * s.sd + (7 - s.lab) * s.sd * (s.lab - s.nopag) / s.lab, 2) + coalesce((f->>'ajuste')::numeric, 0))
           else f end order by f->>'nombre')
    from jsonb_array_elements(p.filas) f
    left join lateral (
      select e.salario_diario as sd,
             (select count(*) from generate_series(p.inicio, p.inicio + 6, interval '1 day') g
               join public.horario_dias hd on hd.horario_id = e.horario_id and hd.dia_semana = extract(isodow from g))::int as lab,
             (select count(*) from generate_series(p.inicio, p.inicio + 6, interval '1 day') g
               join public.horario_dias hd on hd.horario_id = e.horario_id and hd.dia_semana = extract(isodow from g)
              where exists (select 1 from public.incidencias i where i.empleado_id = e.id
                              and i.tipo in ('falta_injustificada', 'permiso_sin_goce', 'suspension')
                              and g::date between i.fecha_inicio and i.fecha_fin))::int as nopag,
             (select count(*) from generate_series(p.inicio, p.inicio + 6, interval '1 day') g
              where exists (select 1 from public.incidencias i where i.empleado_id = e.id and i.tipo = 'falta_injustificada'
                              and g::date between i.fecha_inicio and i.fecha_fin))::int as faltas,
             (select count(*) from public.incidencias i where i.empleado_id = e.id and i.tipo = 'retardo'
               and i.fecha_inicio between p.inicio and p.inicio + 6)::int as ret,
             (select coalesce(sum(i.minutos_retardo), 0) from public.incidencias i where i.empleado_id = e.id and i.tipo = 'retardo'
               and i.fecha_inicio between p.inicio and p.inicio + 6)::int as min
      from public.empleados e where e.id = (f->>'empleado_id')::uuid
    ) s on true)
  where p.filas @? '$[*].empleado_id';
  update public.prenominas p set total = (select sum((f->>'total')::numeric) from jsonb_array_elements(p.filas) f);
end $s12$;

-- Resumen de lo sembrado.
select 'ordenes' tabla, count(*) from public.ordenes
union all select 'cotizaciones', count(*) from public.cotizaciones
union all select 'prospectos', count(*) from public.prospectos
union all select 'devoluciones', count(*) from public.devoluciones
union all select 'cfdis', count(*) from public.cfdis
union all select 'reportes_produccion', count(*) from public.reportes_produccion
union all select 'checadas', count(*) from public.checadas
union all select 'prenominas', count(*) from public.prenominas
union all select 'escalas_mayoreo', count(*) from public.escalas_mayoreo
union all select 'autorizaciones bajo mínimo', count(*) from public.autorizaciones_venta where bajo_minimo is not null;
