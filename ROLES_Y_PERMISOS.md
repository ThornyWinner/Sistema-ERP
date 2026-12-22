# Sistema de Roles y Permisos

## Descripción General

El sistema controla el acceso de cada usuario según su rol operativo, en dos capas:

1. **Interfaz** (`src/app/utils/permissions.ts`): qué módulos aparecen en el menú y qué acciones (ver / crear / editar / eliminar) se habilitan.
2. **Base de datos** (políticas RLS de Supabase, `sql/rls_por_rol.sql`): qué filas puede leer y modificar cada usuario. Es la frontera de seguridad real: aunque alguien abra una pantalla o llame a la API directamente, solo obtiene los datos que su rol permite.

La autenticación y los usuarios viven en **Supabase**:

- **Supabase Auth** guarda las credenciales (correo y contraseña).
- La tabla **`usuarios`** guarda el perfil (nombre, username, email, estado, rol) y se vincula con Auth mediante `auth_user_id`.
- La tabla **`roles`** contiene los roles; `usuarios.rol_id` apunta a ella. Los valores de `roles.nombre` deben coincidir con el tipo `UserRole` del frontend.

---

## Roles Disponibles

| Rol | Clave (`roles.nombre`) | Módulos visibles |
|-----|------------------------|------------------|
| Administrador Primario | `admin_primario` | Todos (control total) |
| Administrador Secundario | `admin_secundario` | Todos en solo lectura, excepto Gestión de Usuarios, Permisos Vacacionales y Activo Fijo |
| Vendedor | `vendedor` | Dashboard, Órdenes, Inventario (lectura) |
| Diseñador | `disenador` | Dashboard, Taller de Diseño, Biblioteca de logos, Estadísticas de diseño |
| Sublimador | `sublimador` | Dashboard, Taller de Sublimación |
| Cortador | `cortador` | Dashboard, Taller de Corte |
| Costurera | `costurera` | Dashboard, Taller de Costura |
| Bordador | `bordador` | Dashboard, Taller de Bordado |

Todos los roles tienen además el **buscador global** (solo busca en los módulos que el rol puede ver) y la **campana de notificaciones**.

### 1. Administrador Primario (`admin_primario`)

**Acceso:** total a todos los módulos del menú.

- ✅ Crear, editar y eliminar usuarios, y asignarles rol y estado
- ✅ Alta de materiales, alta y edición de productos (con imagen) y alta de proveedores
- ✅ Control total de órdenes, pagos y producción
- ✅ Todos los talleres, Seguimiento Global y Reportes
- ✅ **Permisos Vacacionales** (exclusivo): empleados, vacaciones, incidencias, expediente laboral y finiquitos, incluidos los salarios
- ✅ **Activo Fijo** (exclusivo): maquinaria, mobiliario, equipo y vehículos, con depreciación, mantenimientos y bajas
- ✅ Recibe el aviso automático cuando una orden termina producción
- 🛡️ **Autorizaciones** (`/autorizaciones`, `sql/autorizaciones_venta.sql`): aprueba o rechaza (con motivo) las órdenes que el tope de descuento o el crédito del cliente bloquearon. Al aprobar puede ajustar el descuento y el saldo autorizados y la vigencia (7 días por omisión); el vendedor recibe el aviso
- 🏦 **Cuentas de proveedores** (`sql/proveedores_cuentas.sql`): registra a qué CLABE, tarjeta o cuenta se le transfiere a cada proveedor (al darlo de alta o desde "Cuentas" en su tarjeta), marca la principal y copia los datos para la banca en línea. La CLABE se valida con su dígito verificador y la tarjeta con Luhn
- 🔁 Recibe los avisos de recompra y de seguimiento de los clientes cuyo vendedor ya no está activo (`sql/recordatorios_recompra.sql`)
- 🧾 **Solicitudes de factura** (`/facturacion/solicitudes`, `sql/solicitudes_factura.sql`): atiende las facturas que piden los vendedores. "Preparar factura" abre la factura nueva con la orden y los datos fiscales que capturó el vendedor; al guardar el borrador la solicitud pasa a "En preparación" y al timbrarse a "Facturada" (se avisa al vendedor). También puede marcarla emitida fuera del sistema (con el folio) o rechazarla con el motivo
- 💰 **Costos y márgenes** (`/costos`, exclusivo): costo y margen real por orden y por cliente, costos de compra por producto y variante, y los parámetros (factor de mano de obra e indirectos). En el detalle de cada orden carga material a la orden, lo devuelve y corrige el costo de la mercancía
- 📦 **Compras y conteo de materiales** (exclusivo): en Inventario de Materiales registra compras, que recalculan el precio promedio, y ajustes por conteo físico. Los admins y el vendedor ven el kárdex
- ⏱️ **Carga de talleres** (`/produccion/carga`): fija la capacidad diaria de cada taller y los días de colchón de la fecha de entrega
- 🏦 **Cuentas para depósito** (Configuración fiscal, `sql/cuentas_deposito.sql`): una para pagos con factura (Inbursa) y otra para pagos sin factura (Bancoppel), cada una con banco, titular, CLABE (validada con su dígito verificador), número de cuenta, tarjeta y qué poner en el concepto; más el correo que va en copia de los avisos de depósito. El cliente ve en su enlace mientras tenga saldo la cuenta que corresponde a su orden (o las dos si la orden no dice si lleva factura) y el correo de su vendedor para avisar del depósito. Revisa los **comprobantes de pago** de cualquier orden (en la orden, en Cobranza y en Mis pendientes) y recibe el aviso de cada uno
- 🧮 **Prenómina** (`/prenomina`, exclusivo): calcula la semana con checadas e incidencias, la guarda como borrador con ajustes, la cierra y la reabre
- 🔐 **Verificación en dos pasos** (`src/app/lib/mfa.ts`): al entrar, además de la contraseña escribe el código de 6 dígitos de una app de autenticación del teléfono (Google o Microsoft Authenticator). La primera vez la app le pide activarla escaneando un QR. Con `sql/mfa_obligatorio_primario.sql` aplicado, la base le niega sus permisos de primario a cualquier sesión que no pasó el código, también si alguien usa la API directamente
- 📜 **Bitácora y seguridad** (`/bitacora`, exclusivo, `sql/bitacora_auditoria.sql`): cada alta, cambio y baja en ventas, dinero, inventario, producción y personal, y cada inicio y cierre de sesión, con quién, cuándo, IP, equipo, vía (app o "directo en la base") y el valor de antes y después. Nadie puede editarla ni borrarla, tampoco el primario. Ve quién tiene la verificación en dos pasos, su último acceso y cuántos equipos usó en 30 días, y restablece la verificación de otro usuario que perdió su teléfono (con motivo; no la suya)
- 🚨 Recibe los avisos de seguridad: un administrador entra desde un equipo que no había usado, a un usuario le cambian el rol (o un administrador se activa o desactiva), y alguien activa o quita su verificación en dos pasos
- ⚠️ No puede eliminarse a sí mismo desde Gestión de Usuarios

### 2. Administrador Secundario (`admin_secundario`)

**Acceso:** solo lectura en todo el negocio.

- 👁️ Consultar Dashboard general, inventarios, órdenes y pagos, talleres, seguimiento, proveedores y reportes
- ❌ No puede crear, editar ni eliminar registros (la base de datos también lo rechaza)
- ❌ **Gestión de Usuarios**: el menú se la muestra como "Solo lectura", pero la página le muestra "Acceso Restringido" (solo el administrador primario la usa)
- ❌ **Permisos Vacacionales**: no aparece en su menú; contiene salarios y datos personales del personal
- ❌ **Activo Fijo**: no aparece en su menú (exclusivo del administrador primario)
- ❌ **Costos** y **Prenómina**: no aparecen en su menú (márgenes y salarios)
- ❌ **Bitácora y seguridad**: no aparece en su menú; lo que hace queda registrado en ella como lo de todos los usuarios
- 👁️ **Carga de talleres**: la consulta sin cambiar capacidades
- ✅ Puede enviar y recibir notificaciones
- 🏦 Consulta (sin editar) las cuentas bancarias de los proveedores
- 🛡️ Sujeto a las políticas de venta igual que el vendedor: puede pedir autorizaciones y crear listas de tallas para sus órdenes

**Indicadores visuales:**
- Insignia "Solo lectura" en cada módulo del sidebar, con tooltip explicativo
- Badge amarillo de rol en el header
- Aviso de solo lectura en Inventario de Materiales
- Botones de alta deshabilitados con tooltip (materiales, productos, proveedores)
- En el Taller de Diseño ve los bocetos y su aprobación, pero no sube versiones ni avanza el tablero ("Solo lectura")

### 3. Vendedor (`vendedor`)

**Acceso:** Dashboard y Órdenes (control total); Inventario de materiales y productos (solo lectura).

- ✅ Crear órdenes multiproducto y ventas rápidas de mostrador
- ✅ Hacer **cotizaciones** (`/cotizaciones`): enviarlas en PDF o WhatsApp, marcarlas aceptadas o rechazadas y convertirlas en orden con un clic (`sql/cotizaciones.sql`)
- 🔗 **Cotización en línea** (`sql/herramientas_vendedor.sql`): cada cotización tiene un enlace (`/cotizacion/…`, acción "Copiar enlace para el cliente"; también va en el mensaje de envío) donde el cliente, sin cuenta, ve productos, precios y vigencia y responde **Acepto**, **Pedir cambios** (con lo que hay que ajustar) o **No me interesa** (con el motivo). Le llega el aviso al vendedor; en el listado ve si el cliente ya la abrió (y cuántas veces) y si pidió cambios. Al editarla, el cliente ve la versión nueva en el mismo enlace. Las vistas del propio vendedor (con sesión) no cuentan
- 💵 **Comisión al capturar** (Nueva orden, Nueva cotización y Venta rápida): junto al total ve cuánto gana con esa venta (su % del mes sobre el subtotal menos el descuento, sin IVA; se le paga conforme el cliente paga) y, bajo el campo de descuento, cuánto le quita el descuento. El administrador primario no lo ve
- ⭐ **Encuesta al entregar** (`sql/encuesta_muestras.sql`): al entregar una orden, el mismo enlace de seguimiento le pide al cliente una calificación de 1 a 5 y un comentario (una sola vez; nadie con sesión puede contestarla por él). Al marcarla entregada aparece "Pedir calificación", que abre el mensaje para mandarle el enlace. Le llega el aviso con la calificación; si es de 3 o menos también le llega al administrador primario y queda como urgente en Mis pendientes. La ve en el detalle de la orden, en el historial del cliente y en su Dashboard (promedio de 90 días)
- 🧾 **Comprobante de pago desde el enlace** (`sql/comprobantes_prospectos_catalogo.sql`): con saldo pendiente, el enlace de seguimiento muestra la CLABE de la empresa y el botón "Ya pagué: subir comprobante" (foto o PDF de hasta 5 MB, con monto y fecha). El archivo queda en un espacio privado (máximo 10 por orden y 3 en revisión). Le llega el aviso al vendedor; lo revisa en la orden, en Cobranza o en Mis pendientes y lo **confirma** (se registra el abono con el monto, la fecha y el método que confirme) o lo **rechaza** con un motivo que el cliente ve en su enlace. Nada se abona sin esa confirmación. En la orden marca si **lleva factura** (con / sin / sin definir), que decide qué cuenta ve el cliente; al pedir la factura se marca sola
- 🎯 **Prospectos** (`/prospectos`): embudo por etapa (nuevo, contactado, cotizado, negociación) con qué busca, valor estimado y próximo contacto (sale en Mis pendientes). Al cotizar a alguien que no está en el catálogo de clientes, la cotización se liga a su prospecto (o se crea uno); cotización aceptada → negociación; al venderle (orden) → **ganado** y queda en el catálogo de clientes. También se puede marcar ganado sin orden (lo da de alta como cliente) o **perdido** con motivo (precio, tiempo de entrega, competencia…). Indicadores de 90 días: conversión, días para cerrar y motivos de pérdida. Los nombres sueltos de cotizaciones anteriores se importaron como prospectos
- 📖 **Catálogos compartidos** (`/catalogos/compartidos`): enlaces `/catalogo/…` con los productos (todas o algunas categorías, con o sin precios, solo con foto, con vigencia). Si se hace para un cliente muestra sus precios especiales y el mayoreo. El visitante, sin cuenta, arma una lista con piezas (y talla o color opcionales) y pide cotización: le llega el aviso al vendedor, si no es cliente se crea su prospecto, y con "Cotizar" se abre la cotización ya llena. Cuenta las visitas. Las fotos se cargan en Inventario de productos
- 👕 **Muestras prestadas** (`/muestras`, también en el historial del cliente): registra qué muestra o muestrario le dejó a un cliente, cuántas piezas, quién la recibió y cuándo regresa. Al regresar anota cuántas piezas volvieron (las que faltan quedan registradas). Las que ya deben regresar aparecen en Mis pendientes
- 📋 **Mis pendientes** (`/pendientes`, también en su Dashboard): una sola bandeja con lo que tiene que atender hoy, de urgente a esta semana, cada renglón con su botón: seguimientos de clientes, cotizaciones aceptadas o con cambios pedidos, por vencer, sin respuesta o sin enviar, autorizaciones aprobadas sin usar, saldos vencidos, órdenes listas/atrasadas/por entregar, bocetos por enviar o sin respuesta, listas de tallas por cerrar, facturas rechazadas, muestras por regresar, calificaciones bajas, comprobantes de pago por revisar, prospectos por contactar y pedidos desde el catálogo (función `mis_pendientes`; los admins ven lo suyo, y el primario todos los comprobantes)
- ✅ Dar de alta y actualizar clientes al capturar una orden (sin cambiar su límite ni sus días de crédito: eso lo asigna el admin primario)
- ⚖️ **Políticas de venta** (`sql/politicas_venta.sql`, también aplican al admin secundario):
  - Descuento máximo del 10 % del subtotal (el admin primario lo cambia en Catálogo de Clientes).
  - Método "Crédito" solo para clientes con límite de crédito asignado.
  - Lo que debe el cliente (todas sus órdenes, de cualquier vendedor) + el saldo de la nueva orden no puede pasar su límite, ni puede dejarse saldo nuevo si tiene saldos vencidos.
  - Si se excede, la orden no se guarda, pero puede **Solicitar autorización** desde el mismo formulario (`/autorizaciones`, `sql/autorizaciones_venta.sql`): la captura se guarda y le llega al admin primario. Cuando la aprueba, el vendedor la crea desde Autorizaciones con un clic (o volviéndola a capturar); la autorización sirve para una sola orden de ese cliente y vence en los días que fije el admin.
- 👁️ Consultar inventario y proveedores (en la base de datos; el módulo de Proveedores no aparece en su menú)
- ℹ️ Solo ve **sus propias órdenes** (Dashboard de ventas, Órdenes, buscador). La base de datos tampoco le deja ver ni asignar órdenes de otro vendedor
- ✅ Recibe el aviso automático cuando una de sus órdenes termina producción
- 🎨 **Aprobación del diseño**: en el detalle de la orden recibe el boceto que sube Diseño, se lo manda al cliente (WhatsApp/correo con enlace de 7 días, o la hoja de aprobación impresa para firma) y registra su respuesta: quién aprobó, cuándo y por qué medio, o los cambios que pidió. Sin esa aprobación Diseño no puede terminar el producto (el admin primario sí puede saltarlo)
- 🏷️ Consulta las **listas de precios** (`/catalogos/precios`, `sql/listas_precios.sql`): al capturar órdenes, cotizaciones y ventas rápidas se aplican solos el mayoreo y los precios especiales del cliente (los define el admin primario)
- 💰 **Cobranza** (`/cobranza`, `sql/cobranza.sql`): antigüedad de sus saldos (al corriente, 1–30, 31–60 y +60 días vencido), abonos, mensajes de cobro por WhatsApp/correo y estado de cuenta en PDF. Cada día a las 8:00 recibe un aviso cuando un saldo suyo entra a 1, 31 o 61 días vencido (a +60 días también se avisa al admin primario)
- 🏭 **Avance de pedidos** (`/avance`, `sql/avance_produccion.sql`): tablero con todas sus órdenes por etapa (sin iniciar, en cada taller, lista para entrega), con lo atrasado y un mensaje de avance para el cliente. El estado de la orden sigue solo al avance de los talleres; cuando todo está terminado la marca como **entregada** desde el tablero o el detalle de la orden
- 📇 **Historial de clientes** (`/clientes/historial`, `sql/historial_clientes.sql`): qué ha comprado cada cliente, tallas y colores que suele pedir, última compra, frecuencia, clientes inactivos por recontactar y bitácora de seguimiento (llamadas, WhatsApp, próximo contacto). Desde el historial o la orden puede **repetir un pedido**. Solo ve sus clientes y sus órdenes
- 📏 **Tallas del cliente** (`/tallas`, `sql/listas_tallas.sql`): arma una lista con las prendas, colores y tallas disponibles y manda el enlace (`/captura-tallas/…`) al contacto del cliente; cada empleado elige su talla desde el celular sin cuenta. Lo que captura cada persona se guarda en el **padrón de tallas** del cliente (se ve en su historial); en la siguiente lista, "Precargar del padrón" agrega a esas personas con su talla anterior y en el enlace solo tocan su nombre para confirmarla o cambiarla (quedan "Por confirmar" mientras tanto). Ve el concentrado por prenda y talla, corrige o captura a mano, y con "Crear orden" se arma la orden con una partida por talla (la lista queda ligada y cerrada)
- 🔗 **Seguimiento para el cliente** (`sql/seguimiento_publico.sql`): cada orden tiene un enlace público (`/pedido/…`, botón "Enlace de seguimiento" en el detalle) donde el cliente ve en qué etapa va cada producto, la fecha estimada y lo pagado, sin llamar. El enlace va solo en los mensajes de resumen y avance
- 🔁 **Recordatorios de recompra** (`sql/recordatorios_recompra.sql`): cada día a las 8:05 le llega un aviso cuando a un cliente suyo le faltan 14 días para su próxima compra estimada (última compra + frecuencia promedio, si compra cada 21 días o más) y cuando llega la fecha de "próximo contacto" que anotó en la bitácora. En el Historial de clientes ve la próxima compra estimada
- ↩️ **Devoluciones y cambios de talla** (`/devoluciones`, `sql/devoluciones.sql`): desde el detalle de la orden registra piezas terminadas que regresa el cliente (con reingreso al inventario si están en buen estado) y lo que se lleva a cambio del inventario; el total se recalcula y, si ya había pagado de más, se registra el reembolso (pago negativo que también descuenta su comisión)
- 🧾 **Solicitar factura**: en el detalle de la orden marca "el cliente requiere factura" con sus datos fiscales; el admin primario la emite y le llega el aviso cuando queda facturada o si se rechaza
- 🎯 Ve en su Dashboard el **avance de su meta del mes** y la **comisión** ganada sobre lo cobrado (`sql/metas_comisiones.sql`); no ve la de los demás
- ❌ Sin acceso a talleres, seguimiento, reportes, usuarios ni vacaciones

**Flujo típico:** login → revisar inventario → crear orden → dar seguimiento al estado → informar al cliente.

### 4–8. Roles de taller

Cada rol operativo ve únicamente su **Dashboard de taller** (cola FIFO, pendientes, en proceso y terminados, sin importes) y el **tablero Kanban de su taller**.

| Rol | Clave | Módulo | Tareas principales |
|-----|-------|--------|--------------------|
| Diseñador | `disenador` | `/talleres/diseno` | Revisar especificaciones, subir los bocetos (versiones) y avanzar el diseño. No puede completar Diseño hasta que el cliente apruebe (el vendedor la registra o el cliente responde desde el enlace) y haga la revisión técnica del archivo final (`sql/aprobacion_disenos.sql`, `sql/aprobacion_enlace_revision.sql`). Mantiene la biblioteca de logos por cliente (medidas, posición, colores, hilos, puntadas, editable de Corel/Illustrator y ponchado), los liga a los productos, usa un logo guardado como boceto en pedidos repetidos y llena la ficha técnica para Corte, Sublimación y Bordado (`sql/diseno_biblioteca_fichas.sql`) |
| Sublimador | `sublimador` | `/talleres/sublimacion` | Procesar órdenes listas para sublimar y marcarlas completadas |
| Cortador | `cortador` | `/talleres/corte` | Confirmar cortes y cantidad de piezas |
| Costurera | `costurera` | `/talleres/costura` | Registrar avances, marcar piezas terminadas |
| Bordador | `bordador` | `/talleres/bordado` | Revisar especificaciones y completar el bordado |

En la base de datos, un rol de taller:
- Solo ve las órdenes que pasan por su taller (y sus productos, variantes y clientes).
- Solo puede **editar el avance de su propio taller** (no crear ni eliminar registros de producción).
- No ve pagos, historial, inventario ni proveedores.

Cuando marca un trabajo como terminado, los usuarios del **siguiente taller** del flujo reciben un aviso automático "listo para <taller>".

#### Tableta del taller (reporte diario por persona)

Sublimación, Corte, Costura y Bordado tienen además **`/tableta`** (`sql/reporte_produccion.sql`): una tableta fija en el taller con la sesión abierta con la cuenta del rol. Cada persona (registro de `empleados` con `taller_id`, **sin usuario del ERP**) toca su nombre, escribe su PIN de 4 números y reporta cuántas piezas terminó de cada trabajo. La BD suma lo reportado en `produccion_taller.piezas_hechas` y mueve el paso a "en proceso" / "completado".

- Modo **sencillo** (letra grande, solo cantidades) o **detallado** (máquina, logos digitalizados y notas; Bordado por omisión), por taller.
- PIN con hash bcrypt en `empleado_pin` (sin acceso por la API); 5 intentos fallidos bloquean 5 minutos.
- No deja reportar más piezas de las que faltan ni bordar una serie sin muestra aprobada.
- **Producción por persona** (`/produccion/personal`): el admin primario asigna taller y PIN, administra máquinas, cambia el modo y corrige reportes; el secundario solo consulta. El primario también abre la tableta de cualquier taller y puede capturar a nombre de alguien sin PIN (queda marcado como "captura").
- Al iniciar sesión, las cuentas de Sublimación, Corte, Costura y Bordado entran a su Dashboard (qué sigue, avisos antes de empezar, urgentes; Bordado además hilos, muestras y puntadas por bordar) y abren la tableta al terminar el turno para registrar sus piezas.
- Los tableros `/talleres/sublimacion`, `/corte`, `/costura` y `/bordado` quedan **de supervisión**: cada tarjeta muestra "piezas hechas / total" y quién las hizo (el reparto por persona solo lo ve el admin primario, que es quien lee `empleados`). Solo el **admin primario** tiene Iniciar / Completar, para corregir; si completa con piezas faltantes, el sistema pide confirmación. Los roles de taller los ven en solo lectura (ficha técnica, ponchado, muestra física de Bordado). Diseño sigue trabajando en su tablero como antes.

---

## Tabla de Permisos por Módulo (interfaz)

| Módulo (ruta) | Admin Primario | Admin Secundario | Vendedor | Rol de taller |
|---------------|:-:|:-:|:-:|:-:|
| Dashboard (`/`) | ✅ general | 👁️ general | ✅ de ventas | ✅ de su taller |
| Inventario Materiales (`/inventario/materiales`) | ✅ | 👁️ | 👁️ | ❌ |
| Inventario Productos (`/inventario/productos`) | ✅ | 👁️ | 👁️ | ❌ |
| Órdenes de Producción (`/ordenes`) | ✅ | 👁️ | ✅ las suyas | ❌ |
| Mis pendientes (`/pendientes`) | ✅ los suyos | ✅ los suyos | ✅ los suyos | ❌ |
| Muestras prestadas (`/muestras`) | ✅ | 👁️ todas · ✅ las suyas | ✅ las suyas | ❌ |
| Cotizaciones (`/cotizaciones`) | ✅ | 👁️ todas · ✅ las suyas | ✅ las suyas | ❌ |
| Prospectos (`/prospectos`) | ✅ | 👁️ todos · ✅ los suyos | ✅ los suyos | ❌ |
| Catálogos compartidos (`/catalogos/compartidos`) | ✅ | 👁️ todos · ✅ los suyos | ✅ los suyos | ❌ |
| Listas de precios (`/catalogos/precios`) | ✅ | 👁️ | 👁️ | ❌ |
| Cobranza (`/cobranza`) | ✅ (confirma cualquier comprobante) | 👁️ toda la cartera · abona y confirma comprobantes de las suyas | ✅ las suyas | ❌ |
| Avance de pedidos (`/avance`) | ✅ | 👁️ | ✅ las suyas | ❌ |
| Devoluciones (`/devoluciones`) | ✅ | 👁️ todas · ✅ en sus órdenes | ✅ las suyas | ❌ |
| Historial de clientes (`/clientes/historial`) | ✅ | ✅ (registra seguimiento) | ✅ sus clientes | ❌ |
| Tallas del cliente (`/tallas`) | ✅ | 👁️ todas · ✅ las suyas | ✅ las suyas | ❌ |
| Autorizaciones (`/autorizaciones`) | ✅ aprueba | 👁️ todas · pide las suyas | ✅ pide las suyas | ❌ |
| Solicitudes de factura (`/facturacion/solicitudes`) | ✅ | 👁️ | ❌ ³ | ❌ |
| Talleres (`/talleres/*`) | ✅ | 👁️ | ❌ | ✅ solo el suyo |
| Seguimiento Global (`/seguimiento`) | ✅ | 👁️ | ❌ | ❌ |
| Proveedores (`/proveedores`) | ✅ (y sus cuentas bancarias) | 👁️ (y sus cuentas) | ❌ | ❌ |
| Reportes (`/reportes`) | ✅ | 👁️ | ❌ | ❌ |
| Metas y Comisiones (`/comisiones`) | ✅ | 👁️ | ❌ ² | ❌ |
| Gestión de Usuarios (`/usuarios`) | ✅ | ❌ ¹ | ❌ | ❌ |
| Permisos Vacacionales (`/vacaciones`) | ✅ | ❌ | ❌ | ❌ |
| Activo Fijo (`/activo-fijo`) | ✅ | ❌ | ❌ | ❌ |
| Carga de talleres (`/produccion/carga`) | ✅ | 👁️ | ❌ ⁴ | ❌ |
| Costos y márgenes (`/costos`) | ✅ | ❌ | ❌ | ❌ |
| Prenómina (`/prenomina`) | ✅ | ❌ | ❌ | ❌ |

**Leyenda:** ✅ ver, crear, editar y eliminar · 👁️ solo lectura · ❌ sin acceso (oculto en el menú)

² El vendedor ve su propia meta y comisión en su Dashboard.

³ El vendedor pide la factura y ve en qué va desde el detalle de la orden.

⁴ El vendedor ve la fecha de entrega sugerida al capturar una orden nueva.

¹ `permissions.ts` le da lectura (aparece en el menú), pero `GestionUsuarios.tsx` bloquea la página a todo rol distinto de `admin_primario`.

Los formularios de alta (`/materiales/nuevo`, `/productos/nuevo`, `/productos/editar/:id`, `/proveedores/nuevo`) heredan el permiso de su módulo y se bloquean si el rol no puede crear o editar.

---

## Seguridad en la Base de Datos (RLS)

Resumen; el detalle tabla por tabla está en [Políticas.txt](Pol%C3%ADticas.txt) y la definición en `sql/rls_por_rol.sql`.

| Datos | Admin Primario | Admin Secundario | Vendedor | Rol de taller |
|-------|:-:|:-:|:-:|:-:|
| Órdenes, detalles, personalizaciones, producción | CRUD | Lectura | CRUD de las suyas | Lectura de las de su taller; editar avance de su taller |
| Cotizaciones y sus partidas | Todo | Lectura de todas; crear y editar las suyas | Las suyas (se guardan solo con `guardar_cotizacion`) | — |
| Cotización en línea (página pública `/cotizacion/:token`) | Ve vistas y respuesta | Ve vistas y respuesta | Copia el enlace; recibe el aviso de la respuesta | El cliente (sin sesión) ve la cotización y responde una vez aceptada o rechazada (cambios: las veces que haga falta); solo funciona vigente |
| Encuesta al entregar (`encuestas_entrega`, en `/pedido/:token`) | Ve todas; recibe aviso de las de 3 o menos | Ve todas | Ve las de sus órdenes; recibe el aviso | El cliente (sin sesión) califica una vez cuando la orden está Entregada; nadie con sesión puede contestarla |
| Muestras prestadas (`muestras_prestadas`) | Todo | Ve todas; registra y edita las suyas | Las suyas | — |
| Padrón de tallas (`padron_tallas`) | Consulta y quita personas | Consulta y quita personas | Consulta y quita personas; precarga sus listas | — (se llena solo con un trigger al capturar en una lista de un cliente del catálogo) |
| Pagos e historial de órdenes | CRUD | Lectura | De sus órdenes | — |
| Cartera por cobrar (`cartera_por_cobrar`) y recordatorios | Toda; puede correr los recordatorios | Toda (lectura) | Solo sus órdenes | — |
| Bocetos y aprobación del diseño (`propuestas_diseno`, bucket `disenos`) | Todo; puede completar Diseño sin aprobación | Lectura | Los de sus órdenes; envía y registra la respuesta del cliente | Diseñador: sube versiones de las órdenes de su taller; los demás talleres ven el diseño de sus órdenes |
| Biblioteca de logos (`logos_cliente`, `orden_detalle_logos`, bucket `logos_clientes`) | Todo (también borra) | Lectura y descarga | Lectura y descarga; liga logos a sus órdenes; al repetir un pedido se copian solos | Diseñador: alta, edición, archivar y ligar. Los demás talleres ven solo los logos de sus órdenes (Bordado descarga el ponchado) |
| Ficha técnica (`fichas_tecnicas`) | Edita y genera PDF | Genera PDF | Genera PDF de sus órdenes | Diseñador edita; Corte, Sublimación y Bordado generan el PDF desde su tablero |
| Aprobación por enlace (`enlaces_aprobacion`, página pública `/aprobar-diseno/:token`) | Crea el enlace al enviar | — | Crea el enlace al enviar el boceto y ve si el cliente ya lo abrió | El cliente (sin sesión) aprueba o pide cambios una vez por versión; los talleres no ven el token |
| Revisión técnica del archivo final (`revisiones_diseno`) | Marca; puede completar Diseño sin ella | Consulta | Consulta | Diseñador: la marca con el diseño aprobado; sin ella no completa Diseño. Una versión nueva obliga a revisar otra vez |
| Aviso de boceto sin respuesta (`avisos_boceto`, cron cada hora) | Recibe el de 96 h; puede mandarlos a mano | — | Recibe el aviso a las 48 h | — |
| Estadísticas de diseño (`estadisticas_diseno`) | Todas | Todas | Las de sus órdenes | Diseñador: todas las de Diseño |
| Catálogo de hilos (`hilos_catalogo`, `catalogo_hilos()`) | Todo (también borra) | Consulta | Consulta y elige hilos al capturar la orden | Diseñador: alta, edición y liga al inventario. Diseño y Bordado ven si un hilo está agotado o bajo (sin abrir el inventario) |
| Solicitud de diseño y archivos del cliente (`solicitudes_diseno`, `referencias_diseno`) | Todo | Consulta | En sus órdenes: describe, sube archivos y marca lo que falta | Diseñador: edita y pide archivos (avisa al vendedor). Mientras falte algo, el producto queda en «Esperando archivos del cliente» |
| Diseñador asignado (`produccion_taller.usuario_id`, `asignar_disenador`) | Asigna | Consulta | Ve quién diseña | Diseñador: asigna o se asigna; el asignado recibe aviso. Tablero por fecha de entrega con semáforo y carga por diseñador |
| Cargo único de desarrollo (vectorizado / ponchado en `logos_cliente`) | Captura, cobra y bonifica | Consulta | Lo agrega a su orden una sola vez (`agregar_cargo_desarrollo`); al repetir ya no se cobra | Diseñador: captura el costo en el logo; nadie lo marca como cobrado a mano |
| Kit de marca (`kits_marca`, `archivos_marca`, `logos_clientes/<cliente>/marca/`) | Todo | Consulta y descarga | Consulta y descarga | Diseñador: edita colores, tipografías, reglas y archivos. Otros talleres: sin acceso |
| Muestra física de bordado (`muestras_bordado`, 50+ piezas iguales) | Sube, aprueba y puede completar Bordado sin ella | Consulta | Registra el visto bueno del cliente en sus órdenes | Bordador (y Diseñador): sube la foto; sin la aprobación no completa Bordado |
| Boceto con marca de agua (`disenos/<orden>/<detalle>/cliente-<id>.jpg`) | Lo genera al enviar | — | Se genera al enviar el boceto; el cliente solo recibe esa copia (los PDF van sin marca) | Diseñador: también puede generarlo |
| Archivos finales de producción (`archivos_produccion`, `disenos/…/final-*`) | Sube y borra; puede completar Diseño sin ellos | Consulta y descarga | Consulta y descarga en sus órdenes | Diseñador: sube y borra, marcando el taller destino; sin el archivo de Sublimación, Corte y Bordado (o un logo ligado con ponchado) no completa Diseño. Sublimación, Corte, Bordado y Costura descargan los suyos desde su tablero |
| Archivos del cliente por enlace (página pública `/archivos-diseno/:token`, mismo token del seguimiento) | Manda el enlace | — | Manda el enlace desde la orden («Pedir archivos al cliente») | El cliente (sin sesión) sube archivos o escribe lo que falta; lo que marca se quita de los faltantes y se avisa al vendedor y al diseñador |
| Nombre y número a estampar (`listas_tallas_respuestas.estampado`, `estampado_orden`) | Todo | Consulta | Activa «nombre / número» por prenda en sus listas, captura y corrige | Cada persona los escribe en `/captura-tallas/:token`. Diseñador: los consulta desde su tablero y descarga el CSV por prenda |
| Datos del estampado por prenda (`estampado_prendas`: técnica, fuente, alto, posición, color, notas; `guardar_estampado_prenda`) | Edita | Consulta | Consulta | Diseñador: edita. Todos los que ven la orden imprimen la hoja por persona para el taller |
| Confirmación de ortografía (página pública `/revisar-nombres/:token`, mismo token del seguimiento; `confirmar_estampado_interno`) | Manda el enlace y registra que el cliente confirmó por otro medio | Consulta | Manda el enlace y registra la confirmación en sus órdenes | El cliente (sin sesión) marca «Todo está correcto» o lo que hay que corregir; se avisa al vendedor y a Diseño. Si la lista cambia después, vuelve a pedir confirmación. Diseñador: manda el enlace; al completar Diseño sin confirmación el sistema pregunta |
| Checklist antes de enviar el boceto (`propuestas_diseno.checklist`, `guardar_checklist_propuesta`, `efecto_checklist_diseno`) | Lo llena; puede enviar sin él | Ve el efecto en Estadísticas | No puede enviar la versión ni registrar la respuesta hasta que Diseño lo llena | Diseñador: lo llena al subir el boceto (o desde la tarjeta) y ve el efecto en Estadísticas. Las casillas de medida, colores, posición y calidad del archivo se marcan solas cuando el sistema ya lo sabe |
| Motivos de rechazo (`propuestas_diseno.respuesta_motivos`, `motivos_rechazo_diseno`) | Registra respuestas con motivo; ve todo en Estadísticas | Ve todo en Estadísticas | Elige el motivo al registrar que el cliente pidió cambios (obligatorio en pantalla); la función de estadística le da solo sus órdenes | Diseñador: ve el motivo en su tarjeta y la estadística por motivo, diseñador y cliente. Cliente (enlace público): elige uno o varios motivos al pedir cambios |
| Estimado de puntadas antes del ponchado (`logos_cliente.cobertura`/`puntadas_estimadas`, `calibracion_puntadas`, `private.puntadas_planeacion`) | Ve la base ajustada y la comparación estimado vs. real en Estadísticas | Igual que el admin primario | Cotiza con la base ajustada en la calculadora (puede medir la imagen del logo); no ve la comparación | Diseñador: el logo de bordado mide su cobertura en la vista previa y guarda el estimado; ve la comparación. Bordado: su carga se planea con el estimado mientras no hay ponchado; el bono y el contador de máquinas usan solo puntadas reales |
| Conversación por producto (`mensajes_partida`, `enviar_mensaje_partida`, `mensajes_sin_leer`; adjuntos `disenos/<orden>/<partida>/msg-*`) | Lee y escribe en todas; puede mencionar a cualquiera que participe | Igual que el admin primario | Lee y escribe en sus órdenes (detalle de la orden); recibe aviso de cada mensaje nuevo | Diseñador: desde la hoja de diseño y el tablero; sigue las partidas que tiene asignadas. Sublimación, Corte, Costura y Bordado: desde la ficha del producto, solo en los productos que pasan por su taller. Solo se menciona a quien participa en ese producto; los mensajes no se editan ni se borran |
| Galería de diseños (`/disenos/galeria`, `galeria_disenos`, `clientes.giro`/`permiso_galeria`, `registrar_diseno_base`) | Todo: ve todos, define giro y permiso del cliente, quita trabajos y parte de uno anterior | Consulta todos y define giro y permiso del cliente | Consulta los de clientes que no son privados (y los suyos); define giro y permiso del cliente; copia un diseño como referencia de sus órdenes | Diseñador: ve todos, quita trabajos de la galería y parte de un diseño anterior (desde el tablero o la hoja de diseño). Los de otro cliente solo sirven de base si ese cliente dio permiso. Talleres: sin acceso |
| Calificación del diseño por el cliente (`propuestas_diseno.calificacion`, `calificar_diseno_publico`, `calificaciones_diseno`) | Ve todo en Estadísticas; recibe aviso de las de 1 o 2 estrellas | Ve todo en Estadísticas | Recibe aviso de cada calificación de sus órdenes; la estadística le da solo sus órdenes | Cliente (enlace público): al aprobar califica de 1 a 5 estrellas con comentario opcional, una vez y hasta 30 días después. Diseñador: recibe aviso de las versiones que subió y ve el promedio por diseñador en Estadísticas. Nadie del equipo puede cambiar una calificación |
| Recursos de diseño (`/disenos/recursos`, `recursos_diseno`, bucket `recursos_diseno`: fuentes autorizadas y elementos frecuentes) | Todo: sube, edita, archiva y borra | Consulta y descarga | — | Diseñador: sube, edita y archiva (no borra; el archivo no se cambia, se sube otro). Cada fuente lleva su licencia (libre, comprada, exclusiva de un cliente o «revisar»). Talleres: sin acceso. Las plantillas de prenda siguen en su propia página |
| Parámetros de Diseño (`parametros_diseno`: rondas incluidas, precio de la ronda extra, calculadora de bordado) | Los cambia («Ajustes» en el tablero de Diseño) y ve el costo por minuto de máquina | Consulta, con el costo por minuto | Consulta sin el costo | Todos los demás: consulta sin el costo (solo por `parametros_diseno_actuales`) |
| Rondas extra de cambios (`cargos_rondas_diseno`, `agregar_cargo_rondas`, `bonificar_rondas`) | Todo; bonifica con motivo | Consulta | Agrega el cargo a sus órdenes (partida) y recibe aviso al pasar del límite | Diseñador: ve en la tarjeta en qué ronda va. El cliente ve en el enlace de aprobación cuántas incluye y si la siguiente tiene costo |
| Calculadora de bordado (formulario de orden y cotización, tablero de Diseño) | Usa; ve costo y margen | Usa; ve costo y margen | Usa y suma el bordado al precio de la partida | Diseñador: la usa desde la tarjeta con las puntadas de los logos ligados |
| Marcas del cliente sobre el boceto (`propuestas_diseno.respuesta_marcas`, enlace `/aprobar-diseno/:token`) | Consulta | Consulta | Las ve en sus órdenes (también como lista numerada en los comentarios) | El cliente toca la imagen al pedir cambios (máx. 15 puntos con texto). Diseñador: las ve sobre el boceto («Ver marcas», «Comparar versiones») |
| Error de diseño reportado por el taller (`errores_diseno`, `reportar_error_diseno`, `resolver_error_diseno`) | Todo; puede descartarlo (no cuenta como retrabajo) y completar Diseño con errores abiertos | Consulta | Consulta en sus órdenes y recibe aviso | Sublimación, Corte y Bordado: lo reportan en la tableta con el PIN de la persona; el producto regresa a Diseño. Diseñador: recibe aviso, lo corrige y lo marca corregido (sin eso no completa Diseño). Costura: no reporta |
| Cronómetro de diseño (`tiempos_diseno`, `iniciar_tiempo_diseno`, `pausar_tiempo_diseno`) | Lo usa y consulta todos | Consulta | — | Diseñador: inicia y pausa (uno a la vez; un tramo olvidado se corta a las 10 h; al completar Diseño se pausa solo) |
| Retrabajo y horas en Estadísticas de diseño (`estadisticas_retrabajo_tiempo`) | Todo | Todo | Errores de sus órdenes (sin horas) | Diseñador: errores y horas de las órdenes que ve. Talleres: sin acceso |
| Maqueta automática y revisión del archivo al subirlo (en el navegador) | Usa | — | — | Diseñador: genera la maqueta (logo sobre la prenda) y la sube como boceto; al subir archivos ve la resolución real y si un «vector» es foto |
| Plantillas de prenda (`plantillas_prenda`, bucket `plantillas_prenda`, `/disenos/plantillas`) | Todo | Consulta y descarga | — | Diseñador: sube, edita, archiva y publica versiones (la anterior se conserva). Cortador: consulta y descarga. Sublimación, Bordado y Costura: consulta por la base, sin menú |
| Lectura de ponchados (`ponchados_logo`) | Todo | Consulta | Consulta en sus clientes | Diseñador: la guarda al leer el archivo. Bordado: la ve en su tablero |
| Mantenimiento de máquinas (`servicios_maquina`, `estado_maquinas_bordado()`) | Todo | Consulta | — | — |
| Hoja de máquina y consumo de Bordado (`consumos_bordado`, `registrar_consumo_bordado`) | Registra y anula el consumo | Consulta | Consulta en sus órdenes | Bordador: ve e imprime la hoja |
| Prendas del cliente (`recepciones_prendas`) | Todo (también borra) | Registra y cierra | Registra y cierra en sus órdenes | — |
| Piezas dañadas (`mermas_produccion`, `reportar_merma`) | Captura sin PIN, consulta y borra | Consulta | Consulta en sus órdenes; aviso si la prenda era del cliente | Bordador: reporta en la tableta con el PIN de la persona |
| Bono por millar de Bordado (`produccion_puntadas_empleados`, `guardar_bono_bordado`) | Todo (en la prenómina) | — | — | — |
| Mayoreo y precios por cliente | CRUD | Lectura | Lectura | — |
| Devoluciones y reembolsos (`devoluciones`, `devolucion_partidas`) | Todo (solo con `registrar_devolucion`) | Lectura; registra en sus órdenes | Las de sus órdenes (solo con `registrar_devolucion`) | — |
| Seguimiento de clientes (`contactos_cliente`, `resumen_clientes`) | Todo | Todo; registra a su nombre | Lo que él registró; resumen de sus clientes y órdenes | — |
| Solicitudes de factura | Todo; las atiende | Lectura | Las de sus órdenes (pide y cancela con funciones) | — |
| Autorizaciones de venta (`autorizaciones_venta`) | Lectura; aprueba / rechaza con `resolver_autorizacion_venta` | Lectura; pide las suyas | Las suyas (pide y retira con funciones) | — |
| Listas de tallas y respuestas | Todo | Lectura de todas; CRUD de las suyas | CRUD de las suyas | — |
| Cuentas bancarias de proveedores (`proveedores_cuentas`) | CRUD | Lectura | — | — |
| Recordatorios enviados (`recompra_avisos`) | Lectura; puede correrlos con `enviar_recordatorios_recompra` | — | — | — |
| Metas de vendedores y % de comisión | CRUD | Lectura | Lectura de las suyas (`desempeno_vendedores` solo le da su fila) | — |
| Clientes | CRUD | Lectura | Leer, crear y editar | Los de sus órdenes |
| Productos y variantes | CRUD | Lectura | Lectura | Los de sus órdenes |
| Materiales, movimientos y proveedores | CRUD | Lectura | Lectura | — |
| Usuarios | CRUD | Lectura | Solo su perfil | Solo su perfil |
| Empleados, vacaciones, incidencias, documentos, finiquitos | CRUD | — | — | — |
| Activo fijo (categorías, activos, mantenimientos) | CRUD | — | — | — |
| Notificaciones | Las propias (recibidas y enviadas) | Igual | Igual | Igual |
| Catálogos (roles, talleres, tallas, colores, estados…) | CRUD | Lectura | Lectura | Lectura |

Reglas generales:
- Un usuario **inactivo o sin perfil** no ve nada; el rol `anon` (sin sesión) no tiene permisos sobre las tablas. Solo puede ejecutar tres funciones de los enlaces para el cliente, que piden un token aleatorio y entregan datos limitados: `seguimiento_orden` (avance de una orden, sin teléfonos, correos ni notas), `lista_tallas_publica` y `registrar_tallas_publica` (solo listas abiertas y antes de su fecha límite; tallas validadas; hasta 1,000 personas por lista).
- Nadie puede cambiarse su propio rol.
- Las funciones auxiliares (`current_user_role`, `puede_ver_orden`, etc.) viven en el esquema `private`, que la API no expone.
- Los triggers (folio, historial, estado de pago, salida de inventario, avisos de producción) son `SECURITY DEFINER`: funcionan aunque el usuario no tenga permiso directo sobre esas tablas.
- Storage: el bucket `expedientes` es privado y exclusivo del admin primario; en `productos` (imágenes públicas por URL) solo él sube o borra. El bucket `comprobantes` es privado: el cliente sin sesión solo puede **subir** (imagen o PDF, 5 MB, a la carpeta de una orden existente, no cancelada, con saldo y con menos de 10 archivos; la regla la valida `ruta_comprobante_valida`); lo ven el vendedor de la orden y los admins.
- Enlaces públicos de `sql/comprobantes_prospectos_catalogo.sql`: `enviar_comprobante_pago` (registra un comprobante ya subido; solo sin sesión), `catalogo_publico` (productos y precios del catálogo; solo activos y vigentes) y `solicitar_desde_catalogo` (máximo 30 productos, 20 solicitudes por catálogo al día y 3 por teléfono por hora).
- Contacto del asesor (`sql/contacto_asesor.sql`): `contacto_asesor(tipo, token)` regresa nombre, teléfono / WhatsApp y correo del vendedor que atiende un enlace público (pedido, cotización, diseño, catálogo o tallas), solo con un token válido y si el vendedor está activo. El teléfono de cada usuario (`usuarios.telefono`, 10 dígitos) lo edita el administrador primario en Gestión de usuarios; también sale en la cotización y la nota de la orden impresas.
- `sql/verificar_rls.sql` simula a cada usuario y comprueba lo que ve y lo que puede modificar.

---

## Características del Sistema

### 🔐 Autenticación
- Login con **correo electrónico** y contraseña contra Supabase Auth
- Tras validar credenciales se carga el perfil de `usuarios`; si no existe o su estado es `inactivo`, se cierra la sesión y se muestra el error
- Sesión persistente: Supabase la guarda en `localStorage` y se restaura al recargar
- Al iniciar sesión se actualiza `ultimo_acceso` mediante la RPC `actualizar_mi_ultimo_acceso`
- Tras el login se regresa a la página que el usuario intentaba abrir

### 🎯 Control de Acceso en la Interfaz
- Sidebar dinámico: solo muestra los módulos con `canView` para el rol
- `ProtectedRoute` exige sesión iniciada (sin sesión redirige a `/login`) y que el rol pueda abrir la URL (`puedeAbrirRuta`); si no, lo regresa a su página de inicio (`/`, el Dashboard de su rol) con el aviso «No tienes acceso a esa sección». La verificación se repite en cada cambio de página, así que escribir otra URL en la barra de direcciones no salta la restricción
- Al iniciar sesión se vuelve a la página de origen solo si el rol puede abrirla; la tableta nunca es página de entrada (los talleres la abren desde su Dashboard)
- `PermissionButton` y `hasPermission` deshabilitan las altas en materiales, productos y proveedores
- El buscador global solo busca en los módulos visibles para el rol

### 🔔 Notificaciones
- Cualquier usuario activo puede notificar a usuarios concretos o a roles completos, con un enlace opcional a una pantalla
- El envío se hace con la RPC `enviar_notificacion`: el remitente siempre es el usuario de la sesión y nadie se notifica a sí mismo
- Avisos automáticos de producción (remitente "Aviso automático")
- Llegan en tiempo real (Supabase Realtime)

### 👁️ Indicadores Visuales
- Badge de rol en el header (verde para admin primario, amarillo para admin secundario)
- Insignia "Solo lectura" en el sidebar
- Botones deshabilitados con tooltip "No tienes permisos para realizar esta acción"

### 📱 Guía de Usuario
- Se abre automáticamente la primera vez que cada usuario entra al Dashboard (se recuerda por navegador en `localStorage`, clave `guide_seen_<id>`)
- Disponible en cualquier momento con el botón "Ver guía de usuario" del Dashboard

---

## Gestión de Usuarios (Admin Primario)

Ruta: **Gestión de Usuarios** (`/usuarios`).

### Crear usuario
1. Click en "Nuevo Usuario"
2. Capturar nombre, username, **email (obligatorio)**, contraseña, rol y estado
3. Guardar: se crea la cuenta en Supabase Auth; el trigger `on_auth_user_created` crea un perfil básico y la app lo completa con el nombre, username, rol y estado. Si algo falla, se deshace el alta (no quedan cuentas a medias)

Antes de crear la cuenta, la app comprueba que el username y el email no estén en uso y, si lo están, lo indica sin crear nada. El trigger da un username provisional único (p. ej. `ventas01_2` si `ventas01` ya existe; `sql/username_unico_alta.sql`), que se reemplaza por el capturado.

### Editar usuario
Permite cambiar nombre, username, email, rol y estado del **perfil**. La contraseña y el correo de la cuenta de Supabase Auth no se modifican desde aquí. Los cambios de rol se reflejan en la siguiente carga del perfil (si se edita al usuario conectado, de inmediato).

### Desactivar vs. eliminar
- **Desactivar** (estado `inactivo`): el usuario ya no puede iniciar sesión ni ve datos. Es la opción recomendada.
- **Eliminar**: borra el perfil de `usuarios`. Si el usuario tiene órdenes, movimientos u otros registros asociados, la base de datos lo impide y se sugiere desactivarlo. Antes de eliminar se muestra un cuadro de confirmación con los datos del usuario.
- Eliminar borra el perfil **y la cuenta de Supabase Auth** en una sola transacción, con la RPC `eliminar_usuario` (`sql/eliminar_usuario.sql`), que solo puede ejecutar el administrador primario. Si no se puede borrar el perfil, tampoco se borra la cuenta.

### Empleados y usuarios
Un empleado de Permisos Vacacionales puede vincularse (opcionalmente) a un usuario del sistema. Son registros distintos: dar de baja a un empleado no desactiva su usuario, y viceversa.

---

## Credenciales de Prueba

Las cuentas de prueba (una por rol) están en **`Credenciales.txt`** en la raíz del proyecto. Ese archivo está en `.gitignore` y **no debe subirse al repositorio**.

---

## Implementación Técnica

### Archivos clave

```
sql/
├── rls_por_rol.sql             # Políticas RLS por rol y funciones del esquema private
└── verificar_rls.sql           # Prueba de lo que ve/modifica cada usuario
src/app/
├── types/
│   └── auth.ts                 # UserRole, User, Permission, RoutePermission
├── context/
│   └── AuthContext.tsx         # Sesión, login/logout y CRUD de usuarios (Supabase)
├── lib/
│   ├── supabase.ts             # Cliente de Supabase y cliente aislado para altas
│   └── notificaciones.ts       # Envío y lectura de notificaciones
├── utils/
│   └── permissions.ts          # roleLabels, getRoutePermissions, hasPermission, getAccessibleRoutes
├── routes.tsx                  # Definición de rutas
├── components/
│   ├── ProtectedRoute.tsx      # Exige sesión y permiso del rol sobre la URL
│   ├── PermissionButton.tsx    # Botón habilitado/deshabilitado según permiso
│   ├── Sidebar.tsx             # Menú filtrado por rol
│   ├── Header.tsx              # Badge de rol, buscador y notificaciones
│   ├── BuscadorGlobal.tsx      # Búsqueda limitada a los módulos del rol
│   └── UserGuide.tsx           # Guía por rol
└── pages/
    ├── Login.tsx               # Inicio de sesión
    ├── Dashboard.tsx           # Elige el panel según el rol
    └── GestionUsuarios.tsx     # Administración de usuarios
```

### Uso de `PermissionButton`

El permiso se evalúa sobre la ruta actual (`location.pathname`):

```tsx
import PermissionButton from '../components/PermissionButton';

<PermissionButton requiredPermission="canCreate" className="bg-primary text-white">
  <Plus className="w-4 h-4 mr-2" />
  Crear Nuevo
</PermissionButton>
```

### Verificar permisos manualmente

Útil en páginas cuya ruta no coincide con la del módulo (p. ej. un formulario de alta):

```tsx
import { hasPermission } from '../utils/permissions';
import { useAuth } from '../context/AuthContext';

const { user } = useAuth();
const puedeCrear = !!user && hasPermission(user.rol, '/inventario/materiales', 'canCreate');
```

La ruta debe coincidir exactamente con una de las definidas en `getRoutePermissions`.

---

## Limitaciones Conocidas

- **Rutas nuevas:** toda ruta del router debe estar registrada en `getRoutePermissions` (o, si no coincide por prefijo con un módulo, en `RUTAS_ESPECIALES` de `permissions.ts`); de lo contrario `puedeAbrirRuta` la niega a todos los roles. La guarda de rutas es solo de interfaz: la protección real de los datos sigue siendo RLS.
- **Botones no restringidos en todas las pantallas:** fuera de las altas de materiales, productos y proveedores, del Taller de Diseño y de Gestión de Usuarios, la interfaz no deshabilita las acciones por rol (p. ej. "Iniciar"/"Completar" en el Kanban para el admin secundario). RLS impide el cambio: en el Kanban el UPDATE no afecta ninguna fila, así que la tarjeta no se mueve y no aparece ningún mensaje de error.

---

## Agregar o Modificar Roles

1. Insertar el rol en la tabla `roles` de Supabase (`nombre` = clave del rol).
2. `src/app/types/auth.ts`: agregar la clave al tipo `UserRole`.
3. `src/app/utils/permissions.ts`: agregar su etiqueta en `roleLabels` y su `case` en `getRoutePermissions`.
4. `src/app/components/UserGuide.tsx`: agregar su guía e icono.
5. `src/app/pages/Dashboard.tsx`: decidir qué panel ve.
6. Políticas RLS: revisar `sql/rls_por_rol.sql` (y `private.mi_taller_id()` si es un rol de taller), aplicar el cambio y comprobarlo con `sql/verificar_rls.sql`.

---

**Última actualización:** 26 de noviembre de 2026
