-- =====================================================================
-- datos_demo_completar.sql — Datos de prueba para las pantallas que estaban vacías
-- (aplicado el 2026-12-01 sobre la base de prueba)
-- =====================================================================
-- Completa: devoluciones, prenóminas, finiquito y expediente laboral, catálogo de
-- hilos, logos de clientes y su vínculo con partidas, kits de marca, solicitudes de
-- diseño, fichas técnicas, avisos de boceto, CFDI relacionados y checadas hasta hoy.
--
-- IMPORTANTE
-- * Ejecútalo en el SQL Editor (rol postgres). Cada bloque simula la sesión de un
--   usuario con set_config('request.jwt.claims', ...) para que las funciones RPC
--   (registrar_devolucion, guardar_prenomina, guardar_ficha_tecnica, …) se comporten
--   igual que desde la app. Por eso cada bloque va en su propia transacción.
-- * NO es idempotente: volver a correrlo duplica registros (o falla por folios /
--   llaves únicas). Úsalo solo sobre una base que no tenga estos datos.
-- * Usa los IDs de órdenes, partidas, variantes, materiales, vacaciones y CFDI que
--   ya existían en la base de prueba (datos_demo.sql / datos_demo_ventas.sql).
-- * Se omitieron a propósito (necesitan archivo real en Storage o boceto aprobado):
--   archivos_marca, referencias_diseno, muestras_bordado, revisiones_diseno, archivos.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. Fechas incoherentes: órdenes "Entregadas" con fecha de entrega futura
-- ---------------------------------------------------------------------
update ordenes set fecha_entrega = '2025-07-24' where folio = 'ORD-2026-000002';
update ordenes set fecha_entrega = '2026-10-10' where folio = 'ORD-2026-000008';


-- ---------------------------------------------------------------------
-- 2. Devoluciones (vía RPC: recalcula totales, pagos, inventario e historial)
-- ---------------------------------------------------------------------
begin;
select set_config('request.jwt.claims', json_build_object('sub', (select auth_user_id from usuarios where username = 'Dany'), 'role', 'authenticated')::text, true);

-- Cambio de talla: devuelve 1 pantalón 34 (regresa al inventario) y se lleva un 36.
select public.registrar_devolucion((select id from ordenes where folio = 'ORD-2026-000008'), jsonb_build_object(
  'motivo', 'talla', 'descripcion', 'Le quedó chico de cintura; se cambia por talla 36',
  'devueltas', jsonb_build_array(jsonb_build_object('detalle_id', '85e057dc-e827-48cb-a151-fd3b22292e81', 'cantidad', 1, 'reingresar_variante_id', '009eb7df-a180-45d0-bdc6-ba832f9562f6')),
  'nuevas', jsonb_build_array(jsonb_build_object('variante_id', 'f0d13138-4305-453b-9512-13b16d7ec714', 'cantidad', 1))));

-- Defecto con reembolso en efectivo.
select public.registrar_devolucion((select id from ordenes where folio = 'ORD-2026-000013'), jsonb_build_object(
  'motivo', 'defecto', 'descripcion', 'Costura de entrepierna abierta en un overol XL', 'reembolsar', true, 'metodo_reembolso', 'Efectivo',
  'devueltas', jsonb_build_array(jsonb_build_object('detalle_id', 'c19a604d-6589-4c08-90b1-57e508b0f302', 'cantidad', 1))));

-- Error en el pedido: queda saldo a favor.
select public.registrar_devolucion((select id from ordenes where folio = 'ORD-2026-000020'), jsonb_build_object(
  'motivo', 'error_pedido', 'descripcion', 'Se pidieron 42 polos, se capturaron 45; quedan como saldo a favor',
  'devueltas', jsonb_build_array(jsonb_build_object('detalle_id', '9520505d-8a49-4db0-94df-30d3ce350e56', 'cantidad', 3))));

-- No le gustó: reembolso por transferencia.
select public.registrar_devolucion((select id from ordenes where folio = 'ORD-2026-000024'), jsonb_build_object(
  'motivo', 'no_le_gusto', 'descripcion', 'El cliente esperaba otro tono de azul', 'reembolsar', true, 'metodo_reembolso', 'Transferencia',
  'devueltas', jsonb_build_array(jsonb_build_object('detalle_id', 'f7331d68-6d0d-417b-91ee-64bfb5fe0463', 'cantidad', 2))));
commit;

-- Fechas escalonadas (en la base de prueba los folios salieron DEV-2026-000003 a 000006).
update devoluciones set fecha = '2026-10-16', created_at = '2026-10-16 11:20-06' where folio = 'DEV-2026-000003';
update devoluciones set fecha = '2026-11-04', created_at = '2026-11-04 16:05-06' where folio = 'DEV-2026-000004';
update devoluciones set fecha = '2026-11-12', created_at = '2026-11-12 10:40-06' where folio = 'DEV-2026-000005';
update devoluciones set fecha = '2026-11-20', created_at = '2026-11-20 13:15-06' where folio = 'DEV-2026-000006';
update pagos p set fecha = d.fecha from devoluciones d where p.devolucion_id = d.id;
update historial_ordenes h set created_at = d.created_at from devoluciones d
 where h.orden_id = d.orden_id and h.comentario like '%' || d.folio || '%';


-- ---------------------------------------------------------------------
-- 3. Prenóminas (semanas lunes-domingo; sin Héctor Fernando, salario 0)
-- ---------------------------------------------------------------------
begin;
select set_config('request.jwt.claims', json_build_object('sub', (select auth_user_id from usuarios where username = 'Dany'), 'role', 'authenticated')::text, true);
with semanas(inicio, cerrar, extra, notas, falta_de) as (values
 ('2026-11-09'::date, true,  false, 'Semana cerrada y pagada el sábado 14', 'Juana María Segovia Cerecero'),
 ('2026-11-16'::date, true,  true,  'Se pagan horas extra por el pedido de Magna', 'Jesús Pérez Pérez'),
 ('2026-11-23'::date, false, false, 'Pendiente revisar retardos de la semana', null)),
filas as (
 select s.inicio, s.cerrar, s.extra, s.notas, jsonb_agg(jsonb_build_object(
   'empleado_id', e.id, 'nombre', e.nombre, 'puesto', e.puesto, 'salario_diario', e.salario_diario,
   'laborables', 6, 'pagados', 6 - f.faltas, 'faltas', f.faltas, 'no_pagados', f.faltas, 'vacaciones', 0,
   'retardos', f.ret, 'minutos_retardo', f.ret * 12, 'horas_extra', f.hx,
   'conceptos', jsonb_build_array(
      jsonb_build_object('clave', 'sueldo', 'concepto', 'Sueldo (días pagados)', 'dias', 6 - f.faltas, 'importe', round((6 - f.faltas) * e.salario_diario, 2)),
      jsonb_build_object('clave', 'septimo', 'concepto', case when f.faltas > 0 then format('Descanso semanal proporcional (%s/6)', 6 - f.faltas) else 'Descanso semanal' end,
                         'dias', round((6 - f.faltas) / 6.0, 2), 'importe', round(e.salario_diario * (6 - f.faltas) / 6.0, 2)))
     || case when s.extra and f.hx > 0 then jsonb_build_array(jsonb_build_object('clave', 'horas_extra', 'concepto', format('Horas extra (%s h, al doble)', f.hx), 'dias', null, 'importe', round(f.hx * e.salario_diario / 8 * 2, 2))) else '[]'::jsonb end,
   'ajuste', 0,
   'total', round((6 - f.faltas) * e.salario_diario + e.salario_diario * (6 - f.faltas) / 6.0 + case when s.extra then f.hx * e.salario_diario / 8 * 2 else 0 end, 2)
 ) order by e.nombre) filas
 from semanas s cross join empleados e
 cross join lateral (select case when e.nombre = s.falta_de then 1 else 0 end faltas,
                            case when e.taller_id is not null and (hashtext(e.nombre || s.inicio) % 3) = 0 then 1 else 0 end ret,
                            case when e.taller_id is not null and s.extra then 4 else 0 end hx) f
 where e.activo and e.salario_diario > 0
 group by 1, 2, 3, 4)
select (public.guardar_prenomina(inicio, extra, '{}'::jsonb, filas, notas, cerrar)).total from filas;
commit;

update prenominas set cerrada_at = ((fin - 1) + time '18:30') at time zone 'America/Monterrey',
                      created_at = ((fin - 2) + time '12:00') at time zone 'America/Monterrey',
                      updated_at = ((fin - 1) + time '18:30') at time zone 'America/Monterrey'
 where estado = 'cerrada';
update prenominas set created_at = '2026-11-28 13:10-06', updated_at = '2026-11-30 09:15-06' where estado = 'borrador';


-- ---------------------------------------------------------------------
-- 4. Ex-empleada con finiquito y documentos de expediente
-- ---------------------------------------------------------------------
begin;
select set_config('request.jwt.claims', json_build_object('sub', (select auth_user_id from usuarios where username = 'Dany'), 'role', 'authenticated')::text, true);
with ex as (
  insert into empleados (nombre, puesto, fecha_ingreso, salario_diario, porcentaje_prima, activo, notas, rfc, curp, nss, fecha_baja, causa_baja, taller_id, horario_id)
  select 'Ana Karen Ríos Mendoza', 'Costurera', '2024-06-03', 375, 25, false, 'Registro de prueba: ex-empleada para ejemplo de finiquito',
         'RIMA960412QX3', 'RIMA960412MCLSNN05', '32169612345', '2026-10-31', 'renuncia',
         (select id from talleres where nombre = 'costura'), (select id from horarios where nombre = 'Taller de Costura')
  returning id),
fin as (
  insert into finiquitos (empleado_id, fecha_terminacion, causa, salario_diario, salario_diario_integrado, conceptos, total, notas, created_at)
  select id, '2026-10-31', 'renuncia', 375, 393.49, '[
   {"clave":"salario_pendiente","concepto":"Salario devengado no pagado","fundamento":"Art. 84 y 88 LFT","dias":5,"base":375,"importe":1875.00},
   {"clave":"aguinaldo","concepto":"Aguinaldo proporcional","fundamento":"Art. 87 LFT","dias":12.49,"base":375,"importe":4684.93},
   {"clave":"vacaciones","concepto":"Vacaciones proporcionales","fundamento":"Art. 76 y 79 LFT","dias":6.58,"base":375,"importe":2465.75},
   {"clave":"prima_vacacional","concepto":"Prima vacacional (25 %)","fundamento":"Art. 80 LFT","dias":6.58,"base":93.75,"importe":616.44}]'::jsonb,
   9642.12, 'Renuncia voluntaria; se cambió de ciudad. Pagado por transferencia el 03/11/2026.', '2026-10-31 17:00-06'
  from ex returning id, empleado_id)
insert into documentos (empleado_id, tipo, fecha, descripcion, firmado, finiquito_id, created_at)
select empleado_id, 'contrato', '2024-06-03'::date, 'Contrato individual de trabajo por tiempo indeterminado', true, null::uuid, '2024-06-03 10:00-06'::timestamptz from fin
union all select empleado_id, 'renuncia', '2026-10-24', 'Carta de renuncia voluntaria con fecha efectiva 31/10/2026', true, null, '2026-10-24 12:00-06' from fin
union all select empleado_id, 'finiquito_firmado', '2026-11-03', 'Recibo de finiquito firmado de conformidad', true, id, '2026-11-03 13:00-06' from fin;

insert into documentos (empleado_id, tipo, fecha, descripcion, firmado, vacacion_id, incidencia_id, created_at)
select e.id, x.tipo, x.fecha::date, x.descr, x.firmado, x.vac::uuid, x.inc::uuid, (x.fecha || ' 11:00-06')::timestamptz
from (values
 ('Ramón Hernández García', 'contrato', '2015-03-02', 'Contrato individual de trabajo por tiempo indeterminado', true, null, null),
 ('Ramón Hernández García', 'alta_imss', '2015-03-02', 'Aviso de alta ante el IMSS', true, null, null),
 ('María Guadalupe Patlán Cazares', 'contrato', '2020-01-13', 'Contrato individual de trabajo por tiempo indeterminado', true, null, null),
 ('María Guadalupe Patlán Cazares', 'reglamento_interior', '2024-01-08', 'Acuse de entrega del reglamento interior de trabajo', true, null, null),
 ('Jesús Pérez Pérez', 'contrato', '2025-12-01', 'Contrato por periodo de prueba (30 días) y posterior indeterminado', true, null, null),
 ('Jesús Pérez Pérez', 'identificacion', '2025-12-01', 'INE vigente (copia)', false, null, null),
 ('Felipe Abraham Briones Marino', 'recibo_vacaciones', '2026-10-31', 'Recibo de pago de vacaciones y prima vacacional (26-30 oct)', true, 'aaa6717e-67ae-4751-b1d8-cde7c9cc8ef3', null),
 ('Rosa Linda González Reyna', 'recibo_vacaciones', '2026-10-24', 'Recibo de pago de vacaciones (19-24 oct)', true, 'd2fb2be4-d9b6-4f5a-9221-9e801a03999e', null),
 ('Karla Guadalupe Flores Silva', 'recibo_aguinaldo', '2025-12-19', 'Recibo de aguinaldo 2025', true, null, null),
 ('Juana María Segovia Cerecero', 'acta_administrativa', '2026-11-27', 'Acta por falta sin aviso; se le pide justificar en 48 h', false, null,
    (select id::text from incidencias i where i.fecha_inicio = '2026-11-27' and i.origen = 'manual' limit 1)),
 ('Fernanda Yosselin Vanegas Lugo', 'justificante', '2026-11-26', 'Constancia médica del IMSS', true, null, null),
 ('Miguel Ángel Salas Muñiz', 'control_asistencia', '2026-11-21', 'Lista de asistencia semanal firmada (16-21 nov)', true, null, null)
) x(nombre, tipo, fecha, descr, firmado, vac, inc) join empleados e on e.nombre = x.nombre;
commit;


-- ---------------------------------------------------------------------
-- 5. Asistencia: checadas del 28-nov, 30-nov y entradas del 1-dic según horario
--    (Rosa Linda no checa el 30-nov: queda como la falta real de ejemplo)
-- ---------------------------------------------------------------------
with base as (
  select e.id emp, d.fecha, hd.hora_entrada, hd.hora_salida,
    (select c.sede_id from checadas c where c.empleado_id = e.id order by c.fecha_hora desc limit 1) sede,
    abs(hashtext(e.id::text || d.fecha)) h
  from empleados e
  join horario_dias hd on hd.horario_id = e.horario_id
  cross join (values ('2026-11-28'::date), ('2026-11-30'::date), ('2026-12-01'::date)) d(fecha)
  where e.activo and e.asistencia_desde is not null and hd.dia_semana = extract(isodow from d.fecha)
    and not (e.nombre like 'Rosa Linda%' and d.fecha = '2026-11-30')
)
insert into checadas (empleado_id, sede_id, tipo, fecha, fecha_hora, origen, precision_m, distancia_m)
select emp, sede, 'entrada', fecha, ((fecha + hora_entrada) - make_interval(mins => (h % 9)::int) + case when h % 11 = 0 then interval '17 min' else interval '0' end) at time zone 'America/Monterrey', 'qr', 10, 12 from base
union all
select emp, sede, 'salida', fecha, ((fecha + hora_salida) + make_interval(mins => (h % 8)::int)) at time zone 'America/Monterrey', 'qr', 10, 12 from base where fecha < '2026-12-01';

-- Faltas automáticas que el cron generó por no haber checadas de prueba esos días
-- (este paso lo ejecutó el usuario manualmente).
delete from incidencias i
where i.origen = 'checador' and i.tipo = 'falta_injustificada'
  and i.fecha_inicio in ('2026-11-28', '2026-11-30')
  and exists (select 1 from checadas c
              where c.empleado_id = i.empleado_id and c.fecha = i.fecha_inicio and c.tipo = 'entrada');


-- ---------------------------------------------------------------------
-- 6. Catálogo de hilos
-- ---------------------------------------------------------------------
insert into hilos_catalogo (marca, codigo, nombre, hex, material_id) values
('Madeira Polyneon', '1800', 'Blanco', '#ffffff', '7d31f5b0-eaad-49c9-910e-67826c48a8d3'),
('Madeira Polyneon', '1801', 'Negro', '#000000', '4802897c-1158-44a8-bdb3-178544662011'),
('Madeira Polyneon', '1747', 'Rojo bandera', '#c8102e', null),
('Madeira Polyneon', '1842', 'Azul marino', '#1b2a4a', null),
('Madeira Polyneon', '1934', 'Azul rey', '#1f4fa3', null),
('Madeira Polyneon', '1951', 'Verde bandera', '#00843d', null),
('Madeira Polyneon', '1624', 'Amarillo oro', '#f2b705', null),
('Madeira Polyneon', '1678', 'Naranja', '#f26a21', null),
('Madeira Polyneon', '1812', 'Gris plata', '#a7a9ac', null),
('Madeira Polyneon', '1855', 'Vino', '#6d1f2f', null),
('Isacord', '0020', 'Negro', '#111111', null),
('Isacord', '0015', 'Blanco', '#fafafa', null),
('Isacord', '3554', 'Azul Magna', '#004b87', null),
('Isacord', '1902', 'Rojo', '#b3122e', null),
('Isacord', '0824', 'Dorado metálico', '#c5a253', null);


-- ---------------------------------------------------------------------
-- 7. Logos de clientes (sin archivos), vínculo con partidas y kits de marca
-- ---------------------------------------------------------------------
begin;
select set_config('request.jwt.claims', json_build_object('sub', (select auth_user_id from usuarios where username = 'Rosy'), 'role', 'authenticated')::text, true);

update logos_cliente set colores = '{"Azul Magna","Blanco"}', hilos = '{"Isacord 3554","Isacord 0015"}', puntadas = 6800,
       notas = 'Logo oficial en texto; respetar proporción 2:1'
 where id = '364ab7d3-4703-4f54-bdcf-6b5e6f5bee04';

insert into logos_cliente (cliente_id, nombre, tecnica, ubicacion, ancho_cm, alto_cm, posicion, colores, hilos, puntadas, programa, notas,
                           creado_por, actualizado_por, created_at, updated_at, cargo_desarrollo, concepto_desarrollo, cargo_exento, cargo_nota)
select c.id, x.nombre, x.tec, x.ubi, x.an, x.al, x.pos, x.col::text[], x.hil::text[], x.pun, x.prog, x.notas,
       u.id, u.id, x.fecha::timestamptz, x.fecha::timestamptz, x.cargo, x.conc, x.exento, x.nota
from (values
 ('Constructora del Norte S.A. de C.V.', 'Logo Constructora del Norte', 'bordado', 'pecho_izq', 8.5, 6.0, 'A 18 cm del hombro, centrado en la vista', '{"Amarillo oro","Negro"}', '{"Madeira 1624","Madeira 1801"}', 9400, 'corel', 'Casco amarillo con letras negras', '2026-01-05 10:00-06', 350, 'ponchado', false, null),
 ('Constructora del Norte S.A. de C.V.', 'Nombre en espalda', 'bordado', 'espalda_alta', 28.0, 6.0, 'Debajo del cuello, 8 cm', '{"Negro"}', '{"Madeira 1801"}', 14200, 'corel', null, '2026-01-05 10:30-06', null, null, false, null),
 ('Minera Peñoles Unidad Saltillo', 'Escudo Peñoles', 'bordado', 'pecho_izq', 9.0, 9.0, null, '{"Azul marino","Gris plata","Blanco"}', '{"Madeira 1842","Madeira 1812","Madeira 1800"}', 11800, 'illustrator', 'El cliente envió el vector en AI', '2026-11-06 12:00-06', 450, 'ambos', true, 'Cliente frecuente: se exenta el desarrollo'),
 ('Minera Peñoles Unidad Saltillo', 'Reflejante "SEGURIDAD"', 'vinil', 'espalda', 30.0, 5.0, 'Vinil textil reflejante plata', '{"Plata reflejante"}', '{}', null, 'corel', null, '2026-11-06 12:30-06', null, null, false, null),
 ('Transportes Rápidos del Bajío', 'Logo TRB full color', 'sublimacion', 'frente', 22.0, 14.0, 'Centrado en el pecho', '{"Rojo","Azul rey","Blanco"}', '{}', null, 'illustrator', 'Sublimar en tela blanca antes del corte', '2026-10-30 09:00-06', 600, 'vectorizado', false, null),
 ('Cervecería del Desierto', 'Logo Cervecería del Desierto', 'serigrafia', 'espalda', 25.0, 25.0, null, '{"Naranja","Negro"}', '{}', null, 'illustrator', 'Dos tintas; mandar a serigrafía externa', '2026-11-20 15:00-06', null, null, false, null),
 ('Cervecería del Desierto', 'Nombre bordado pecho', 'bordado', 'pecho_der', 9.0, 3.0, null, '{"Naranja"}', '{"Madeira 1678"}', 4200, 'corel', null, '2026-11-20 15:20-06', null, null, false, null),
 ('Hotel Real de Saltillo', 'Corona Hotel Real', 'bordado', 'pecho_izq', 7.0, 7.0, null, '{"Dorado metálico","Vino"}', '{"Isacord 0824","Madeira 1855"}', 10500, 'corel', 'Hilo metálico: bajar velocidad de máquina', '2026-11-11 11:00-06', 350, 'ponchado', false, null),
 ('Agroindustrias La Laguna', 'Logo Agro Laguna', 'bordado', 'pecho_izq', 9.0, 5.5, null, '{"Verde bandera","Amarillo oro"}', '{"Madeira 1951","Madeira 1624"}', 8700, 'corel', null, '2026-11-09 10:00-06', null, null, false, null),
 ('Escuela Técnica Industrial No. 12', 'Escudo ETI 12', 'bordado', 'pecho_izq', 8.0, 9.5, null, '{"Azul rey","Blanco","Rojo"}', '{"Madeira 1934","Madeira 1800","Madeira 1747"}', 12600, 'corel', 'Escudo con lema; letra mínima 5 mm', '2026-11-04 10:00-06', 350, 'ponchado', false, null),
 ('Hospital San José de Coahuila', 'Logo Hospital San José', 'bordado', 'pecho_izq', 8.0, 5.0, null, '{"Azul marino","Rojo"}', '{"Madeira 1842","Madeira 1747"}', 7600, 'corel', null, '2026-10-19 10:00-06', null, null, false, null),
 ('Restaurante El Fogón Norteño', 'Logo El Fogón', 'bordado', 'pecho_izq', 8.0, 8.0, null, '{"Naranja","Negro","Rojo"}', '{"Madeira 1678","Madeira 1801","Madeira 1747"}', 9800, 'corel', 'Llama en degradado: simplificado a 3 hilos', '2026-04-21 10:00-06', 350, 'ponchado', false, null)
) x(cli, nombre, tec, ubi, an, al, pos, col, hil, pun, prog, notas, fecha, cargo, conc, exento, nota)
join clientes c on c.razon_social = x.cli
cross join (select id from usuarios where username = 'Rosy') u;

insert into orden_detalle_logos (orden_detalle_id, logo_id, orden_id, creado_por)
select d.id, l.id, d.orden_id, (select id from usuarios where username = 'Rosy')
from (values
 ('1cf9f6e5-b874-46a5-babc-47fc65937dc9', 'Logo Constructora del Norte'),
 ('1cf9f6e5-b874-46a5-babc-47fc65937dc9', 'Nombre en espalda'),
 ('60feaed1-70a9-4be9-8ec0-6aaed69a4a11', 'Escudo Peñoles'),
 ('60feaed1-70a9-4be9-8ec0-6aaed69a4a11', 'Reflejante "SEGURIDAD"'),
 ('ca522bd0-83e9-4969-897d-c60dade722d8', 'Escudo Peñoles'),
 ('22ebea34-1f0e-41c5-b8e0-cf1f1ad7a014', 'Logo TRB full color'),
 ('4f1ebd01-817e-42de-927c-10f285445e23', 'Logo Cervecería del Desierto'),
 ('f19d105d-67fc-4588-8c65-d031523fa0aa', 'Nombre bordado pecho'),
 ('0b7f02ad-5927-4331-99a2-349c04ef30d0', 'Corona Hotel Real'),
 ('123bba25-fb7c-45b4-88ee-2774500c7e97', 'Logo Agro Laguna'),
 ('5daa5dde-f0ee-45cb-8c46-4635c21b3fe5', 'Escudo ETI 12'),
 ('9520505d-8a49-4db0-94df-30d3ce350e56', 'Logo Hospital San José'),
 ('2106acaf-9ba1-4e08-bf02-886f8c432795', 'Logo El Fogón'),
 ('0ffb9665-7ed5-47a7-92ca-27f2ca87e5a9', 'Logo El Fogón'),
 ('8521be84-7d47-4deb-8f3a-634228ee857e', 'Logo El Fogón')
) x(det, logo)
join orden_detalles d on d.id = x.det::uuid
join ordenes o on o.id = d.orden_id
join logos_cliente l on l.nombre = x.logo and l.cliente_id = o.cliente_id
on conflict do nothing;

insert into kits_marca (cliente_id, colores, tipografias, notas, actualizado_por, updated_at)
select c.id, x.col::jsonb, x.tip::text[], x.notas, (select id from usuarios where username = 'Rosy'), x.f::timestamptz
from (values
 ('Magna International', '[{"nombre":"Azul Magna","pantone":"PMS 301 C","hex":"#004b87"},{"nombre":"Blanco","pantone":"","hex":"#ffffff"}]', '{"Helvetica Neue Bold","Arial"}', 'Manual de identidad 2024. No usar el logo sobre fondos de color distintos al azul o blanco.', '2026-11-24 13:00-06'),
 ('Cervecería del Desierto', '[{"nombre":"Naranja desierto","pantone":"PMS 1585 C","hex":"#f26a21"},{"nombre":"Negro","pantone":"","hex":"#111111"},{"nombre":"Arena","pantone":"","hex":"#e8d3a9"}]', '{"Bebas Neue","Montserrat"}', 'Logo siempre a una tinta sobre prendas oscuras.', '2026-11-20 16:00-06'),
 ('Hotel Real de Saltillo', '[{"nombre":"Vino","pantone":"PMS 7421 C","hex":"#6d1f2f"},{"nombre":"Dorado","pantone":"PMS 871 C","hex":"#c5a253"}]', '{"Trajan Pro","Garamond"}', 'Corona en dorado metálico; texto en vino.', '2026-11-11 12:00-06'),
 ('Constructora del Norte S.A. de C.V.', '[{"nombre":"Amarillo seguridad","pantone":"","hex":"#f2b705"},{"nombre":"Negro","pantone":"","hex":"#000000"}]', '{"Impact"}', null, '2026-01-05 11:00-06'),
 ('Transportes Rápidos del Bajío', '[{"nombre":"Rojo TRB","pantone":"","hex":"#c8102e"},{"nombre":"Azul TRB","pantone":"","hex":"#1f4fa3"}]', '{"Futura Bold"}', 'Sublimación: usar perfil de color del RIP de Felipe.', '2026-10-30 10:00-06')
) x(cli, col, tip, notas, f)
join clientes c on c.razon_social = x.cli
on conflict (cliente_id) do nothing;
commit;


-- ---------------------------------------------------------------------
-- 8. Solicitudes de diseño y fichas técnicas (vía RPC)
-- ---------------------------------------------------------------------
begin;
select set_config('request.jwt.claims', json_build_object('sub', (select auth_user_id from usuarios where username = 'Dany'), 'role', 'authenticated')::text, true);

select public.guardar_solicitud_diseno(x.det::uuid, x.descr, x.cal, x.col, x.falt::text[]) from (values
 ('c7eabe75-d0a7-4d8e-a72b-66ab27463bbd', 'Logo Magna en texto bordado en pecho izquierdo, 9 cm de ancho. Camisa azul marino.', 'vector', 'Azul Magna PMS 301 y blanco', '{}'),
 ('4f1ebd01-817e-42de-927c-10f285445e23', 'Chaleco reflectivo con logo de la cervecería en espalda (serigrafía) y nombre del empleado al frente.', 'alta', 'Naranja PMS 1585 y negro', '{"textos"}'),
 ('f19d105d-67fc-4588-8c65-d031523fa0aa', 'Pantalón cargo con nombre de la marca bordado en bolsa trasera.', 'alta', 'Naranja', '{"ubicacion"}'),
 ('8521be84-7d47-4deb-8f3a-634228ee857e', 'Camisa ejecutiva con logo de El Fogón sublimado en manga y bordado en pecho.', 'baja', 'Naranja, negro y rojo', '{"logo","referencia"}'),
 ('ca522bd0-83e9-4969-897d-c60dade722d8', 'Overol con escudo Peñoles en pecho y "SEGURIDAD" reflejante en espalda.', 'biblioteca', 'Azul marino, gris y plata', '{"tallas"}'),
 ('60feaed1-70a9-4be9-8ec0-6aaed69a4a11', 'Mismo diseño que pedidos anteriores de Peñoles.', 'biblioteca', 'Azul marino, gris y plata', '{}'),
 ('22ebea34-1f0e-41c5-b8e0-cf1f1ad7a014', 'Logo TRB full color sublimado al frente.', 'vector', 'Rojo, azul rey y blanco', '{}'),
 ('0b7f02ad-5927-4331-99a2-349c04ef30d0', 'Corona del hotel en hilo dorado metálico.', 'vector', 'Dorado y vino', '{}')
) x(det, descr, cal, col, falt);

select public.guardar_ficha_tecnica(x.det::uuid, x.tela, x.corte, x.sub, x.bor, x.gen) from (values
 ('c7eabe75-d0a7-4d8e-a72b-66ab27463bbd', 'Gabardina 100% algodón azul marino', 'Corte por tallas según padrón; dejar 1.5 cm de pestaña en costados.', null, 'Logo pecho izq. a 18 cm del hombro, 9×4.5 cm. Hilos Isacord 3554 y 0015.', 'Revisar padrón de tallas antes de cortar.'),
 ('1cf9f6e5-b874-46a5-babc-47fc65937dc9', 'Drill gris 65/35', 'Corte estándar industrial.', null, 'Pecho izq. 8.5×6 cm; espalda alta nombre 28×6 cm.', 'Botones metálicos grandes.'),
 ('60feaed1-70a9-4be9-8ec0-6aaed69a4a11', 'Gabardina azul marino', 'Overol con refuerzo en rodillas.', null, 'Escudo 9×9 cm pecho izq.', 'Vinil reflejante en espalda después de costura.'),
 ('22ebea34-1f0e-41c5-b8e0-cf1f1ad7a014', 'Poliéster blanco para sublimar', 'Cortar después de sublimar; respetar sangrado de 1 cm.', 'Sublimar a 200 °C por 45 s. Perfil RIP Epson F570.', null, null),
 ('0b7f02ad-5927-4331-99a2-349c04ef30d0', 'Popelina blanca', 'Corte entallado dama/caballero.', null, 'Hilo metálico dorado: velocidad máxima 600 ppm.', null),
 ('123bba25-fb7c-45b4-88ee-2774500c7e97', 'Oxford verde', 'Corte estándar.', null, 'Logo pecho izq. 9×5.5 cm.', null),
 ('5daa5dde-f0ee-45cb-8c46-4635c21b3fe5', 'Drill gris 65/35', 'Pantalón cargo con 6 bolsas; reforzar costuras de bolsas laterales.', null, 'Escudo en bolsa lateral derecha 8×9.5 cm.', null),
 ('4f1ebd01-817e-42de-927c-10f285445e23', 'Malla poliéster naranja con cinta reflejante', 'Cinta reflejante de 5 cm a 2 alturas.', 'Sin sublimación.', null, 'Serigrafía externa en espalda.')
) x(det, tela, corte, sub, bor, gen);
commit;

-- Autores realistas: fichas por la diseñadora; solicitudes por el vendedor de la orden.
update fichas_tecnicas set actualizado_por = (select id from usuarios where username = 'Rosy')
 where actualizado_por = (select id from usuarios where username = 'Dany');
update solicitudes_diseno s set creado_por = o.vendedor_id, actualizado_por = o.vendedor_id,
       created_at = o.created_at + interval '2 hours', updated_at = o.created_at + interval '2 hours'
  from ordenes o
 where o.id = s.orden_id and o.vendedor_id is not null
   and s.creado_por = (select id from usuarios where username = 'Dany');


-- ---------------------------------------------------------------------
-- 9. Avisos de boceto sin respuesta (bocetos v4 y v5 de Magna, ORD-2026-000001)
-- ---------------------------------------------------------------------
insert into avisos_boceto (propuesta_id, tipo, enviada_at) values
 ('3fb4ce77-96eb-4829-bf65-ff490a8c629a', '48h', '2026-11-24 19:12:41.617876+00'),
 ('12decf84-bd94-486c-92e4-43e8120d8156', '48h', '2026-11-24 19:03:38.045777+00');


-- ---------------------------------------------------------------------
-- 10. CFDI relacionados: sustitución de PR-5 (cancelada) y nota de crédito sobre PR-3
-- ---------------------------------------------------------------------
with sust as (
 insert into cfdis (tipo_comprobante, serie, folio, fecha, estado, estado_detalle, uuid, fecha_timbrado, cliente_id, receptor_rfc, receptor_nombre,
                    receptor_regimen, receptor_cp, receptor_email, uso_cfdi, metodo_pago, forma_pago, moneda, tipo_cambio, exportacion,
                    regimen_emisor, lugar_expedicion, es_global, subtotal, descuento, iva, total, saldo, comentarios, origen, created_at, updated_at)
 select 'I', 'PR', 7, '2026-11-04 17:30+00', 'vigente', 'Vigente', gen_random_uuid(), '2026-11-04 17:30+00', cliente_id, receptor_rfc, receptor_nombre,
        receptor_regimen, receptor_cp, receptor_email, uso_cfdi, metodo_pago, forma_pago, moneda, tipo_cambio, exportacion,
        regimen_emisor, lugar_expedicion, false, 6200, 0, 992, 7192, 0, 'DATO DE PRUEBA. Sustituye a PR-5 (RFC del receptor corregido)', origen,
        '2026-11-13 17:03+00', '2026-11-13 17:03+00'
 from cfdis where id = 'e03a8c1a-43f7-4629-a54e-ea7a10185174' returning id),
nc as (
 insert into cfdis (tipo_comprobante, serie, folio, fecha, estado, estado_detalle, uuid, fecha_timbrado, cliente_id, receptor_rfc, receptor_nombre,
                    receptor_regimen, receptor_cp, receptor_email, uso_cfdi, metodo_pago, forma_pago, moneda, tipo_cambio, exportacion,
                    regimen_emisor, lugar_expedicion, es_global, subtotal, descuento, iva, total, saldo, comentarios, origen, created_at, updated_at)
 select 'E', 'PRN', 1, '2026-11-08 18:00+00', 'vigente', 'Vigente', gen_random_uuid(), '2026-11-08 18:00+00', cliente_id, receptor_rfc, receptor_nombre,
        receptor_regimen, receptor_cp, receptor_email, 'G02', 'PUE', '03', moneda, tipo_cambio, exportacion,
        regimen_emisor, lugar_expedicion, false, 500, 0, 80, 580, 0, 'DATO DE PRUEBA. Bonificación por 2 camisas con bordado desfasado', origen,
        '2026-11-13 17:03+00', '2026-11-13 17:03+00'
 from cfdis where id = '2d372524-7890-4080-b478-141847af0d2c' returning id),
c1 as (
 insert into cfdi_conceptos (cfdi_id, numero, descripcion, clave_prod_serv, clave_unidad, unidad, cantidad, valor_unitario, descuento, importe, objeto_imp, tasa_iva, iva)
 select id, 1, 'Playera tipo polo bordada con logo institucional', '53101902', 'H87', 'Pieza', 20, 310, 0, 6200, '02', 0.16, 992 from sust returning cfdi_id),
c2 as (
 insert into cfdi_conceptos (cfdi_id, numero, descripcion, clave_prod_serv, clave_unidad, unidad, cantidad, valor_unitario, descuento, importe, objeto_imp, tasa_iva, iva)
 select id, 1, 'Bonificación por defecto de bordado', '84111506', 'ACT', 'Actividad', 1, 500, 0, 500, '02', 0.16, 80 from nc returning cfdi_id)
insert into cfdi_relacionados (cfdi_id, tipo_relacion, uuid_relacionado)
select id, '04', 'd0ca2b03-245f-4269-9a7f-e0aa5dc40791'::uuid from sust
union all
select id, '01', 'ecc50f0c-6bc6-4f7f-9303-9ec961c18a55'::uuid from nc;

-- La nota de crédito de $580 reduce el saldo de PR-3 (Agroindustrias).
update cfdis set saldo = 4350, updated_at = now()
 where id = '2d372524-7890-4080-b478-141847af0d2c' and saldo = 4930;
