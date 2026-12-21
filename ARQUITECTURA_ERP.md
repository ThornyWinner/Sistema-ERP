# Arquitectura del ERP — Uniformes Industriales

**Versión:** 1.1  
**Fecha:** 5 de noviembre de 2026

Este documento describe la arquitectura del sistema, sus dominios y el estado de integración de cada uno, para que las modificaciones futuras partan de lo que realmente existe.

---

## 1. Arquitectura actual

```text
┌─────────────────────────────────────────────┐
│                 USUARIOS                    │
│ Admin · Ventas · Diseño · Talleres          │
└──────────────────────┬──────────────────────┘
                       │
                       ▼
┌─────────────────────────────────────────────┐
│              FRONTEND REACT                 │
│ Vite · TypeScript · Router · UI Components  │
│                                             │
│ Dashboard · Órdenes · Inventario · Talleres │
│ Proveedores · Reportes · Usuarios           │
│ Permisos Vacacionales · Notificaciones      │
└──────────────────────┬──────────────────────┘
                       │ supabase-js (clave publishable
                       │ + sesión del usuario)
                       ▼
┌─────────────────────────────────────────────┐
│              SUPABASE / POSTGRESQL          │
│                                             │
│ Auth · Postgres · RLS por rol · Triggers    │
│ RPC · Storage · Realtime                    │
└─────────────────────────────────────────────┘
```

No hay un backend propio: el navegador habla directamente con Supabase y las políticas RLS deciden qué puede leer o escribir cada usuario. La lógica que debe ser confiable (folios, historial, stock, estado de pago, avisos, validaciones laborales, envío de notificaciones) vive en triggers, constraints y funciones RPC de la base de datos.

---

## 2. Capas del sistema

### Capa de presentación

Responsable de:

- navegación
- formularios
- tablas
- dashboards
- Kanban
- filtros
- indicadores
- interacción con el usuario
- visualización condicionada por permisos

Ubicación principal:

`src/app/`

### Capa de estado/contexto

- `src/app/context/AuthContext.tsx`: sesión, perfil del usuario y CRUD de usuarios.
- `src/app/context/ErpDataContext.tsx`: carga materiales, productos, proveedores y órdenes (con detalles, producción, personalizaciones y pagos), y expone `crearOrden` y `actualizarProgresoTaller`. Convierte las filas de Supabase a los tipos de la UI.

### Capa de acceso a datos y reglas

`src/app/lib/`:

- `supabase.ts`: cliente principal y cliente aislado para altas de usuarios.
- `productos.ts`: guardado de productos, variantes e imagen.
- `notificaciones.ts`: lectura y envío de notificaciones (RPC).
- `vacaciones.ts` y `laboral.ts`: reglas de la LFT (vacaciones, incidencias, finiquitos, riesgos).
- `fechas.ts`: formato de fechas `date` sin desfase de zona horaria.

El módulo laboral consulta sus tablas directamente desde sus componentes (`components/vacaciones/`), no desde `ErpDataContext`.

### Tipos del modelo de UI

`src/app/data/modelo.ts` contiene las interfaces (`Orden`, `Producto`, `Material`, `Proveedor`…) que usa la interfaz (antes se llamaba `mockData.ts`; ya no hay datos de prueba).

### Capa de persistencia

PostgreSQL en Supabase. Los cambios posteriores al esquema original están en los scripts de `sql/`.

Los archivos de referencia (generados desde la base real) son:

- `Esquema Base de Datos.txt`
- `Tablas.txt`
- `Constraints.txt`
- `Índices.txt`
- `Triggers.txt`
- `Políticas.txt`

---

## 3. Dominios funcionales

### 3.1 Identidad y acceso

Entidades principales:

`roles → usuarios`

La tabla `usuarios` relaciona el usuario operativo con el rol y puede asociarse a `auth_user_id`.

La autenticación real debe distinguir entre:

- identidad/autenticación
- perfil de usuario
- rol
- autorización

No almacenar contraseñas en tablas de negocio si la autenticación se gestiona mediante Supabase Auth.

---

### 3.2 Catálogo

```text
categorias_producto
       │
       ▼
   productos
       │
       ▼
variantes_producto
```

Las variantes pueden representar combinaciones como talla, color y SKU.

También existen catálogos para:

- tallas
- colores
- estados
- métodos de pago
- tipos de venta
- estados de producción
- talleres

---

### 3.3 Inventario de materiales

```text
proveedores
     │
     ▼
materiales
     │
     ▼
movimientos_material
```

Los movimientos deben conservar trazabilidad del stock anterior y nuevo.

Todo movimiento pasa por funciones de la base de datos (solo el administrador primario), que bloquean la fila del material y escriben el kárdex:

| Movimiento | Función | Efecto en el precio |
|---|---|---|
| Compra (`entrada`, con proveedor y factura/remisión) | `registrar_entrada_material` | Promedio ponderado: (existencia × precio + cantidad × costo) ÷ nueva existencia |
| Consumo de una orden (`salida` con `orden_id`) | `registrar_consumo_material` | Ninguno; congela el precio vigente en `costo_unitario` |
| Devolución de un consumo (`entrada` con `salida_id`) | `devolver_consumo_material` | Ninguno; regresa al costo del consumo |
| Conteo físico (`ajuste`) | `ajustar_existencia_material` | Ninguno; no se carga a ninguna orden |

Scripts: `sql/costeo_ordenes.sql` (consumos) y `sql/entradas_material_prenomina.sql` (compras y conteo). En la pantalla, cada material tiene "Compra", "Conteo" y "Kárdex".

---

### 3.4 Inventario de productos

```text
productos
   │
   ▼
variantes_producto
   │
   ▼
movimientos_producto
```

Los movimientos deben permitir determinar cómo y por qué cambió el inventario de una variante.

---

### 3.5 Clientes y ventas

```text
clientes
    │
    ▼
ordenes
    │
    ├── orden_detalles
    ├── pagos
    ├── comentarios_orden
    ├── archivos
    └── historial_ordenes
```

Una orden también se relaciona con:

- vendedor
- estado
- método de pago
- tipo de venta
- estado de pago

---

### 3.6 Producción

```text
ordenes
   │
   ▼
orden_detalles
   │
   ├── personalizaciones
   │       └── personalizacion_hilos
   │
   └── produccion_taller
              │
              ├── taller
              ├── usuario
              └── estado_produccion
```

Una orden no necesariamente atraviesa todos los talleres.

El sistema debe permitir flujos variables según el tipo de producto y los requisitos de la orden.

Al terminar un taller, el trigger `trg_produccion_taller_avisos` crea notificaciones para el siguiente taller y, si la orden terminó, para el vendedor y los administradores primarios.

**Carga de talleres y fecha sugerida** (`sql/carga_talleres.sql`, `/produccion/carga`). La cola de cada taller son las piezas pendientes de órdenes vivas (en Diseño, los diseños). La capacidad diaria es la fijada a mano en `talleres.capacidad_diaria` o, si no hay, la mayor entre lo reportado en la tableta y lo terminado en los últimos 30 días. `sugerir_fecha_entrega` recorre los talleres de la orden en secuencia y por FIFO, suma los días de colchón y cuenta días hábiles (sin domingos ni `dias_inhabiles`). Se muestra al capturar la fecha de entrega de una orden nueva.

**Costeo y margen** (`sql/costeo_ordenes.sql`, `/costos`, solo administrador primario). Costo de una orden = mercancía + materiales + mano de obra + indirectos:

- Mercancía: solo en comercialización y venta directa. Usa el costo congelado de la partida (`costos_partida`) o, si no hay, el de compra vigente (`costos_compra`), marcado "estimado". En fabricación el costo sale de materiales y mano de obra.
- Materiales: salidas de `movimientos_material` con `orden_id`, menos sus devoluciones.
- Mano de obra: el costo diario de cada persona (`salario_diario × factor_mano_obra`, 7/6 por omisión) se reparte entre las piezas que reportó ese día en la tableta.
- Indirectos: porcentaje de `parametros_produccion`.

**Bordado ampliado** (`sql/bordado_mejoras.sql`):

- Lectura de ponchados en el navegador (`lib/lectorPonchado.ts`: .dst, .pes, .exp, .jef). La lectura se guarda en `ponchados_logo` (puntadas por color, medidas, recortes) y se borra sola si cambia el archivo del logo. .emb, .vp3, .hus y .xxx no se leen: los datos se capturan a mano.
- Máquinas: `maquinas.ppm` y `servicio_cada_millones`; bitácora `servicios_maquina`; `estado_maquinas_bordado()` estima las puntadas desde el último servicio (piezas reportadas × puntadas ÷ cabezas).
- Capacidad de Bordado en horas de máquina (Σ cabezas activas × jornada × eficiencia de `parametros_diseno`); la cola se mide en horas con `minutos_bordado(puntadas)`.
- Hoja de máquina y consumo: orden de colores con aguja; hilo (metros por millar) y entretela estimados contra existencia; `registrar_consumo_bordado` genera las salidas del kárdex ligadas a la orden (`consumos_bordado`).
- Prendas del cliente (`recepciones_prendas`, folio RP) y piezas dañadas (`mermas_produccion`, `reportar_merma` desde la tableta con PIN).
- Bono por millar de puntadas (`parametros_produccion.bono_bordado_millar`, `produccion_puntadas_empleados`) que la prenómina suma al ajuste; el costeo reparte la mano de obra de Bordado por minutos de máquina.

---

### 3.7 Notificaciones

```text
usuarios ──► enviar_notificacion() (RPC) ──► notificaciones (una fila por destinatario)
                                                  ▲
produccion_taller ──► trg_produccion_taller_avisos┘
```

Un envío a varias personas comparte `envio_id`. La app recibe las nuevas en tiempo real con Supabase Realtime.

---

### 3.8 Personal y relaciones laborales

```text
usuarios (opcional)
     │
     ▼
empleados
     │
     ├── vacaciones      (trigger validar_vacaciones, EXCLUDE sin traslapes)
     ├── incidencias
     ├── finiquitos
     └── documentos ───► Storage: expedientes (privado)
                          (pueden ligarse a una incidencia, vacación o finiquito)
```

Exclusivo del administrador primario. Reglas de la LFT en `lib/vacaciones.ts` y `lib/laboral.ts`, repetidas en la base de datos donde es posible.

**Prenómina semanal** (`/prenomina`). Se calcula en el navegador (`lib/prenomina.ts`) con checadas, incidencias, vacaciones y días inhábiles, y queda en la tabla `prenominas` (`sql/entradas_material_prenomina.sql`):

- Una fila por semana, con estado `borrador` o `cerrada`.
- Al guardar se conservan los ajustes por persona, si se pagan horas extra y una foto de lo calculado (conceptos y total).
- Solo se escribe con `guardar_prenomina` y `reabrir_prenomina`. Una semana cerrada no cambia hasta que se reabre.
- Si después del cierre cambian las checadas, la pantalla avisa que el total de hoy ya no coincide.

**Reforma de la jornada (DOF 3 de marzo y 1 de mayo de 2026).** Los límites que cambian por año están solo en `lib/jornadaLegal.ts`:

| Año | Jornada máxima semanal | Horas extra al doble (el resto al triple) | Salario mínimo general |
|---|---|---|---|
| 2026 | 48 h | 9 | 315.04 |
| 2027 | 46 h | 9 | 348.12 |
| 2028 | 44 h | 10 | por publicar |
| 2029 | 42 h | 11 | por publicar |
| 2030 en adelante | 40 h | 12 | por publicar |

- La prenómina toma las reglas del año del día central de la semana. El valor de la hora es el salario diario ÷ las horas por día del horario (la comida es parte de la jornada pagada y cuenta como tiempo trabajado). Si el horario pasa de la jornada máxima, las horas de más de los días trabajados se pagan siempre como extra.
- Avisa si el salario queda bajo el mínimo, si hubo más de 4 h extra en un día o extras en más de 4 días.
- En Asistencia → Horarios se ve cuántas horas efectivas suma cada horario contra el máximo de este año y del siguiente.
- "Registro de jornada" (Asistencia → Día) exporta el inicio y fin de la jornada de cada persona para cumplir el Art. 132 fr. XXXIV (obligatorio desde 2027).
- Cada enero hay que capturar el salario mínimo nuevo en `lib/jornadaLegal.ts` y los días de descanso obligatorio en `dias_inhabiles`.

El control de asistencia de cada persona empieza en `empleados.asistencia_desde`. Mientras esté vacío, los días sin checada se pagan y el proceso nocturno `procesar_faltas` no registra faltas.

---

## 4. Historial y auditoría

`historial_ordenes` debe considerarse una pieza importante del ERP.

El objetivo es conservar:

- orden afectada
- usuario que realizó la acción
- estado anterior
- estado nuevo
- comentario
- fecha/hora

Además existen triggers documentados que participan en la automatización del historial.

**Regla:** nunca eliminar o duplicar triggers relacionados con auditoría sin analizar primero qué eventos cubren.

---

## 5. Archivos y evidencias

La tabla `archivos` permite asociar archivos a una orden (diseños, evidencias u otros documentos de producción). Existe con RLS, pero la app todavía no la usa.

Supabase Storage en uso:

| Bucket | Acceso | Uso |
|---|---|---|
| `productos` | Público por URL; escribe solo admin primario | Imagen de referencia de productos (PNG/JPG/WEBP, 5 MB) |
| `expedientes` | Privado; solo admin primario (URLs firmadas de 60 s) | Expediente laboral (PDF/imagen, 10 MB) |
| `logos`, `documentos` | Públicos, sin políticas de escritura | Sin uso por ahora |

No introducir archivos reales sensibles en el repositorio Git.

---

## 6. RLS y autorización

La seguridad de datos debe implementarse en capas:

```text
UI permissions
      ↓
Route/component restrictions
      ↓
Supabase Auth
      ↓
PostgreSQL RLS
      ↓
Constraints / database rules
```

Ocultar un botón no equivale a seguridad.

Una acción no autorizada debe ser rechazada también por la capa de datos.

Estado: las cinco capas están implementadas. Las políticas RLS por rol están en `sql/rls_por_rol.sql` y se basan en funciones `SECURITY DEFINER` del esquema `private` (`current_user_role`, `puede_ver_orden`, `puede_editar_orden`…), que no expone la API. La capa de rutas solo valida la sesión, no el rol; ver "Limitaciones conocidas" en `ROLES_Y_PERMISOS.md`.

---

## 7. Orden de implementación recomendado

Orden seguido para conectar el frontend con la base de datos (los pasos 1–10 y 13 ya están, total o parcialmente; ver la matriz siguiente):

1. Configuración segura de Supabase.
2. Autenticación.
3. Perfil de usuario y roles.
4. Clientes y proveedores.
5. Catálogo de productos.
6. Materiales e inventario.
7. Órdenes y detalles.
8. Pagos y estados de pago.
9. Producción por taller.
10. Historial y auditoría.
11. Archivos/comentarios.
12. Reportes y métricas.
13. Notificaciones.
14. Facturación/CONTPAQi.

Este orden es orientativo; cualquier dependencia existente en la base de datos tiene prioridad.

---

## 8. Matriz de estado (21 de diciembre de 2026)

| Dominio | Estado | Qué hay | Qué falta |
|---|---|---|---|
| Autenticación | INTEGRADO | Supabase Auth, perfil en `usuarios`, sesión persistente | — |
| Roles y permisos | INTEGRADO | Menú por rol, validación del rol en cada ruta (`puedeAbrirRuta`) y RLS por rol | — |
| Usuarios | INTEGRADO | Alta, edición, desactivación y eliminación (perfil + cuenta de Auth con la RPC `eliminar_usuario`); cambio de correo (`cambiar_email_usuario`) | Cambiar la contraseña de Auth desde la app |
| Clientes | INTEGRADO | Catálogo con datos fiscales (`/catalogos/clientes`), historial por cliente, precios por cliente, tallas, prospectos | — |
| Proveedores | PARCIAL | Directorio, alta, contacto, reabastecimiento e historial | Edición; "Órdenes de Compra" es un valor fijo |
| Materiales | PARCIAL | Inventario, alta, alertas de stock bajo, ajustes de existencia con movimiento, prendas que entrega el cliente | Edición |
| Productos | INTEGRADO | Catálogo, alta/edición, variantes talla × color, imagen | Ajustes de stock fuera de una venta |
| Órdenes | INTEGRADO | Turno FIFO calculado en la BD, orden multiproducto, venta rápida, edición, cancelación (fuera de la cola y de los tableros), fila en cada taller, devoluciones | Crear la orden en una sola transacción (ver §13) |
| Pagos | INTEGRADO | Anticipo o pago al crear, abonos posteriores, comprobantes del cliente por enlace, cobranza; la BD rechaza abonos a órdenes canceladas | — |
| Producción | INTEGRADO | Kanban por taller, seguimiento global, avisos al siguiente taller | — |
| Historial | PARCIAL | Triggers en `historial_ordenes`; se usa en Reportes y en el aviso de orden cancelada | Línea de tiempo completa en el detalle de la orden |
| Archivos de orden | IMPLEMENTADO_BASE_DATOS | Tabla `archivos` con RLS | Interfaz y bucket |
| Comentarios | IMPLEMENTADO_BASE_DATOS | Tabla `comentarios_orden` con RLS | Interfaz |
| Notificaciones | INTEGRADO | Entre usuarios y roles, tiempo real, avisos de producción | Avisos por cambios de orden (cuando exista la edición) |
| Personal / LFT | INTEGRADO | Empleados, vacaciones, incidencias, expediente, finiquitos | Revisión legal de los cálculos |
| Dashboard | INTEGRADO | Panel general, de ventas y de taller con datos reales | — |
| Reportes | INTEGRADO | Indicadores y gráficas con datos reales del periodo elegido; comisiones y costeo | — |
| Facturación | INTEGRADO | El timbrado se hace en CONTPAQi; el ERP registra el XML y el PDF (CFDI 3.3/4.0 y complementos de pago), solicitudes de factura y configuración | Integración directa con CONTPAQi |
| Diseño | INTEGRADO | Tablero por diseñador, bocetos con aprobación por enlace, ficha técnica, biblioteca de logos, galería, recursos, plantillas, estadísticas, conversación por producto | — |
| Bordado | INTEGRADO | Ponchados, estimado de puntadas, consumo de hilo, mermas, mantenimiento de máquinas, bono en prenómina | — |
| Asistencia y prenómina | INTEGRADO | Reloj checador por QR, horarios por día con sede y comida, prenómina | — |

Actualizar esta tabla cada vez que cambie el estado de un dominio.

---

## 9. Reglas para cambios de esquema

Antes de modificar PostgreSQL:

1. Buscar todas las referencias a la tabla/columna.
2. Revisar foreign keys.
3. Revisar constraints.
4. Revisar índices.
5. Revisar triggers.
6. Revisar funciones que la utilicen.
7. Revisar RLS/policies.
8. Revisar frontend y tipos TypeScript.
9. Preparar la migración como script nuevo en `sql/` (reversible cuando sea posible).
10. Probar antes de considerar el cambio terminado (para RLS, con `sql/verificar_rls.sql`).
11. Regenerar los `.txt` de la raíz desde la base real.

Nunca utilizar el archivo `Esquema Base de Datos.txt` como un script de migración directo sin validar dependencias y estado real de la base.

---

## 10. Convención para nuevos desarrollos

Cada nueva funcionalidad debería poder describirse así:

```text
REQUERIMIENTO
    ↓
REGLA DE NEGOCIO
    ↓
MODELO DE DATOS
    ↓
PERMISOS / RLS
    ↓
API / CONSULTA
    ↓
TIPOS TYPESCRIPT
    ↓
COMPONENTES / PÁGINAS
    ↓
VALIDACIÓN
    ↓
AUDITORÍA
```

Esto evita desarrollar primero una pantalla y descubrir después que la base de datos no puede representar correctamente el comportamiento requerido.

---

## 11. Prioridad del negocio sobre el prototipo

Cuando exista una contradicción entre un mock, una pantalla o un dato de demostración y una regla de negocio documentada, el agente debe detenerse y señalar la contradicción.

No debe resolverla inventando una regla.

La prioridad recomendada es:

1. Reglas de negocio confirmadas por el propietario.
2. Arquitectura y restricciones de la base de datos.
3. Políticas de seguridad.
4. Documentación del ERP.
5. Código existente.
6. Datos mock.

---

## 12. Objetivo final

El objetivo no es únicamente tener un dashboard bonito.

El ERP debe proporcionar una fuente centralizada y trazable para:

- ventas
- clientes
- inventario
- productos
- materiales
- proveedores
- producción
- talleres
- pagos
- órdenes
- auditoría
- documentos
- reportes
- facturación

La interfaz debe ser consecuencia de este modelo operativo, no sustituirlo.

---

## 13. Revisión técnica (21 de diciembre de 2026)

Revisión de todo el proyecto con los skills `supabase`, `supabase-postgres-best-practices` y
`vercel-react-best-practices` (ver `skills-lock.json`), más los advisors de Supabase sobre la base en vivo.

**Bien resuelto**
- El navegador solo usa la llave publicable; la `service_role` solo vive en la terminal al correr `scripts/`.
- Las 21 funciones `SECURITY DEFINER` que puede llamar `anon` son las de las páginas públicas: todas
  validan el token del enlace y tienen `search_path` fijo. Las de usuarios con sesión revisan permisos
  dentro; las únicas sin revisión son funciones de trigger, que no se pueden llamar por la API.
- No hay `auth.role()` ni `user_metadata` en los SQL, y la base no tiene vistas (que se saltarían RLS).
- El advisor de rendimiento no marca `auth_rls_initplan` (políticas que recalculan `auth.uid()` fila por fila).
- Cada página se descarga sola (`lazy` de React Router); Recharts va en su propio paquete y solo se pide
  en Reportes, Comisiones y las gráficas de dona. La carga inicial de datos va en paralelo (`Promise.all`).

**Corregido en esta revisión**
- Nueva orden: si fallaba guardar los hilos o asignar los talleres, el error se ignoraba y el producto
  no llegaba al tablero del taller. Ahora se avisa como en los demás pasos.

**Pendiente (en orden de prioridad)**
1. **Crear la orden en una sola transacción.** `crearOrden` (`ErpDataContext.tsx`) hace hasta ~10
   escrituras desde el navegador; si una falla, lo anterior queda guardado (orden incompleta). Moverlo a
   una RPC que reciba la orden completa y la guarde en una transacción.
2. **Protección de contraseñas filtradas** de Supabase Auth (HaveIBeenPwned): está apagada. Se enciende
   en el panel: Authentication → Sign In / Providers → Password.
3. **69 llaves foráneas sin índice** (advisor `unindexed_foreign_keys`). La mayoría son columnas de
   auditoría (`creado_por`, `actualizado_por`…) y no urgen; conviene indexar las que se usan para filtrar
   o unir: `ordenes.estado_pago_id`, `ordenes.metodo_pago_id`, `ordenes.tipo_venta_id`,
   `pagos.metodo_pago_id`, `solicitudes_catalogo.catalogo_id`, `cotizaciones.orden_id`,
   `prospectos.cliente_id` y `productos.categoria_id`.
4. **6 tablas con dos políticas de lectura** para `authenticated` (`costos_compra`, `costos_partida`,
   `escalas_mayoreo`, `maquinas`, `precios_cliente`, `servicios_maquina`): unir cada par en una sola
   política, o limitar la de edición a `insert`/`update`/`delete`.
5. **6 tablas con RLS y sin políticas** (`cobranza_avisos`, `disenos_base`, `empleado_pin`,
   `estampado_prendas`, `mensajes_partida_lecturas`, `parametros_diseno`): nadie las lee directo y solo
   se usan desde funciones. Es correcto si es intencional; dejarlo anotado en el SQL de cada una.
6. **24 índices sin uso**: no borrarlos todavía; la base tiene datos de prueba y el uso real cambiará.

