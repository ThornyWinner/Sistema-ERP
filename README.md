# ERP Uniformes Industriales

Aplicación web para un negocio de uniformes industriales: ventas (cotizaciones, órdenes, cobranza y facturación CFDI 4.0), producción por talleres, inventario, diseño, proveedores, activo fijo y control laboral del personal. El frontend está hecho en React + Vite; los datos, la autenticación, los archivos y la seguridad por rol (RLS) están en **Supabase**.

El diseño original está en [Figma](https://www.figma.com/design/9W6JSc1CNpVPERiXN6GBeh/Sistema-de-gesti%C3%B3n-de-inventarios).

## Contenido

1. [Módulos](#módulos)
2. [Roles](#roles)
3. [Guía de uso](#guía-de-uso)
4. [Desarrollo](#desarrollo)
5. [Base de datos](#base-de-datos)
6. [Estructura del proyecto](#estructura-del-proyecto)
7. [Seguridad](#seguridad)
8. [Pruebas manuales](#pruebas-manuales)
9. [Documentación adicional](#documentación-adicional)

---

## Módulos

| Ruta | Módulo |
| --- | --- |
| `/` | Dashboard según el rol: general (admins), de ventas (vendedor) o de taller |
| **Ventas** | |
| `/cotizaciones` | Cotizaciones a clientes; se convierten en orden cuando el cliente acepta |
| `/ordenes`, `/ordenes/:id` | Órdenes en cola FIFO, nueva orden multiproducto, venta rápida, edición, abonos y detalle |
| `/avance` | Avance de producción del lado del vendedor (en qué taller va cada orden) |
| `/tallas`, `/tallas/:id` | Enlace para que el cliente capture las tallas de su personal; arma la orden |
| `/devoluciones` | Devoluciones y cambios de talla (se registran desde la orden) |
| `/autorizaciones` | Excepciones de descuento o crédito: el vendedor las pide y el admin primario las aprueba |
| `/cobranza` | Antigüedad de saldos y recordatorios de cobro |
| `/comisiones` | Metas mensuales y comisiones de vendedores |
| **Clientes y catálogos** | |
| `/catalogos/clientes` | Catálogo de clientes con datos fiscales |
| `/clientes/historial`, `/clientes/historial/:id` | Historial de compras, clientes inactivos por recontactar y seguimiento (CRM ligero) |
| `/catalogos/precios` | Precios de mayoreo y precios especiales por cliente |
| **Facturación (CFDI 4.0)** | |
| `/facturacion/facturas`, `/facturacion/facturas/nueva` | Facturas (reemplazo de CONTPAQi Vende) |
| `/facturacion/solicitudes` | Facturas que piden los vendedores desde la orden |
| `/facturacion/complementos` | Complementos de pago |
| `/facturacion/configuracion` | Datos fiscales del emisor |
| **Producción** | |
| `/talleres/{diseno,sublimacion,corte,costura,bordado}` | Tablero Kanban de cada taller |
| `/tableta` | Tableta del taller: cada persona reporta su avance del día con su PIN |
| `/produccion/personal` | Lo que reporta cada persona en la tableta; personal, PIN y máquinas |
| `/seguimiento` | Seguimiento global de la producción y cuellos de botella |
| **Diseño** | |
| `/disenos/logos` | Biblioteca de logos por cliente (medidas, hilos, archivos editables, ponchado) |
| `/disenos/estadisticas` | Rondas de aprobación del boceto y tiempos de respuesta del cliente |
| **Inventario y compras** | |
| `/inventario/materiales`, `/materiales/nuevo` | Materia prima (telas, hilos, accesorios) |
| `/inventario/productos`, `/productos/nuevo`, `/productos/editar/:id` | Catálogo de productos con variantes corte × manga × talla × color e imagen |
| `/proveedores`, `/proveedores/nuevo` | Directorio de proveedores, cuentas bancarias, contacto, reabastecimiento e historial |
| **Administración** | |
| `/reportes` | Reportes (el resumen de inventario usa datos reales; las gráficas aún son de ejemplo) |
| `/activo-fijo` | Maquinaria, mobiliario, equipo y vehículos con depreciación (LISR) y mantenimientos |
| `/usuarios` | Gestión de usuarios y roles |
| `/vacaciones` | Vacaciones, incidencias, expediente y finiquitos conforme a la LFT |
| `/asistencia`, `/checar` | Control de asistencia y reloj checador (QR de cada sede) |
| **Públicas (sin sesión, para el cliente)** | |
| `/pedido/:token` | Avance de su pedido |
| `/captura-tallas/:token` | Captura de tallas de su personal |
| `/aprobar-diseno/:token` | Aprobación del boceto |

En la barra superior hay además un **buscador global** (Ctrl+K) limitado a los módulos de tu rol y una **campana de notificaciones** entre usuarios, que también recibe avisos automáticos cuando un taller termina su etapa.

El estado de cada dominio (qué está integrado y qué falta) está en la matriz de [ARQUITECTURA_ERP.md](ARQUITECTURA_ERP.md).

---

## Roles

| Rol | Alcance | Página de inicio |
| --- | --- | --- |
| Administrador primario (`admin_primario`) | Todo | `/` |
| Administrador secundario (`admin_secundario`) | Consulta todo el negocio; crea y edita sus propias órdenes y cotizaciones. Sin datos laborales ni activo fijo | `/` |
| Vendedor (`vendedor`) | Sus órdenes, cotizaciones, clientes y cobranza; inventario en lectura | `/` |
| Diseñador (`disenador`) | Tablero de Diseño y biblioteca de logos | `/` |
| Sublimador, Cortador, Costurera, Bordador | Reportan en la tableta; su tablero queda de consulta | `/tableta` |

Cada rol solo puede abrir las rutas de su rol: si escribe otra URL en el navegador, el sistema lo regresa a su página de inicio. Detalle completo en [ROLES_Y_PERMISOS.md](ROLES_Y_PERMISOS.md).

---

## Guía de uso

### Iniciar sesión

1. Escribe tu **correo electrónico** y tu contraseña y pulsa **Iniciar Sesión**.
2. Si son incorrectos verás «Usuario o contraseña incorrectos». Si tu cuenta está inactiva o no tiene perfil verás el motivo; pide ayuda al administrador primario.
3. Entras a la página de inicio de tu rol. Si tu sesión expiró por inactividad, al volver a entrar regresas a la página en la que estabas.

Para salir: clic en tu nombre (esquina superior derecha) → **Cerrar Sesión**. La primera vez que entras se abre una **guía personalizada** de tu rol; puedes volver a verla desde el Dashboard con «Ver guía de usuario».

### Partes de la pantalla

- **Menú lateral**: solo muestra los módulos a los que tienes acceso. «Solo lectura» indica que puedes consultar pero no modificar.
- **Buscador** (Ctrl+K o ⌘K): ↑/↓ y Enter para abrir un resultado, Esc para cerrar.
- **Campana** 🔔: tus notificaciones (el número rojo son las no leídas). **Nueva** envía un mensaje a personas concretas o a todo un rol; en **Enviadas** ves quién lo leyó.

### Vendedor: crear una orden

1. **Órdenes de Producción** → **Nueva Orden**.
2. Captura el cliente, la fecha de entrega, el método de pago y el anticipo (no puede superar el total).
3. Agrega uno o varios productos, cada uno con su tipo:
   - **Venta directa**: sale del inventario, sin talleres.
   - **Fabricación**: elige los talleres por los que pasa y, si lleva bordado, su configuración (lugar, hilos, logotipo).
   - **Comercialización**: indica el proveedor.
4. Guarda. El folio (ORD-AAAA-NNNNNN) se asigna solo y la orden entra a la cola **FIFO**.

Para una venta de mostrador con existencias usa **Venta Rápida**: se crea entregada y liquidada, y el stock se descuenta solo. Si necesitas un descuento o un crédito fuera de las políticas, pide una **autorización** al administrador primario.

### Talleres: reportar el avance

- **Sublimación, Corte, Costura y Bordado** reportan en la **tableta** del taller: cada persona entra con su PIN y registra lo que hizo en el día. Al terminar un taller, el siguiente recibe un aviso automático; si era la última etapa, se avisa al vendedor y a los administradores.
- **Diseño** trabaja en su tablero: **Iniciar** pasa un trabajo de Pendiente a En Proceso y **Completar** lo termina.

### Administrador primario

- **Inventario**: «Agregar Material» o «Nuevo Producto» (una variante por corte × manga × talla × color; imagen PNG, JPG o WEBP de máx. 5 MB). Los materiales bajo su mínimo se marcan en rojo.
- **Proveedores**: en cada tarjeta, **Contactar** ofrece llamar, WhatsApp o correo y, si algún material suyo tiene stock bajo, arma un mensaje de **reabastecimiento**.
- **Usuarios**: «Nuevo Usuario» (nombre, username, correo, contraseña, rol y estado). Para quitar el acceso es preferible marcarlo **inactivo**; un usuario con órdenes o movimientos no se puede eliminar.
- **Permisos Vacacionales**: alta de empleados y, por empleado, vacaciones (Art. 76) con prima (Art. 80), incidencias con aviso de causal de rescisión (Art. 47 fr. X), expediente documental con riesgos ante demanda (Arts. 784, 804, 805) y cálculo de finiquito o liquidación.

> Los cálculos laborales son orientativos e importes brutos (sin ISR). Los casos reales deben revisarse con un abogado laboral.

---

## Desarrollo

### Stack

- **React 18** + **TypeScript**, **Vite 6**, **React Router 7**
- **Tailwind CSS 4** y componentes Radix/shadcn (`src/app/components/ui`)
- **Recharts** (gráficas, cargadas de forma diferida), **lucide-react** (iconos), **sonner** (avisos), **qrcode**
- **Supabase** (`@supabase/supabase-js`): Postgres, Auth, RLS, Storage y Realtime

### Requisitos

- Node.js 18 o superior y **npm** (el proyecto usa `package-lock.json`; no uses pnpm ni yarn)
- Un proyecto de Supabase con el esquema y los scripts de `sql/` aplicados

### Puesta en marcha

1. Instala las dependencias:

   ```bash
   npm install
   ```

2. Copia `.env.example` a `.env` y llena las credenciales de tu proyecto de Supabase (Project Settings → API):

   ```env
   VITE_SUPABASE_URL=https://<tu-proyecto>.supabase.co
   VITE_SUPABASE_PUBLISHABLE_KEY=<tu-publishable-key>
   ```

   La app no arranca si falta alguna de las dos. `.env` está en `.gitignore`; no lo subas al repositorio.

3. Comandos:

   | Comando | Qué hace |
   | --- | --- |
   | `npm run dev` | Servidor de desarrollo en `http://localhost:5173` |
   | `npm run typecheck` | Revisa los tipos de TypeScript (Vite compila sin revisarlos) |
   | `npm run build` | Build de producción en `dist/` |

   Corre `npm run typecheck` antes de subir cambios.

Las cuentas de prueba (una por rol) están en `Credenciales.txt`, que no se sube al repositorio.

### Skills de Claude Code

El proyecto usa tres skills de buenas prácticas (Supabase, Postgres y React). Las versiones están en
`skills-lock.json`; los archivos se instalan en `.agents/skills/` con enlaces en `.claude/skills/`, y las
dos carpetas están fuera del repositorio. Para instalarlos en otro equipo:

```bash
npx skills add supabase/agent-skills
npx skills add vercel-labs/agent-skills
```

### Al agregar una ruta

Toda ruta nueva de `routes.tsx` debe registrarse en `getRoutePermissions` de [permissions.ts](src/app/utils/permissions.ts), o en `RUTAS_ESPECIALES` si no coincide por prefijo con un módulo. Si no, `ProtectedRoute` la bloquea para todos los roles.

### Diseño visual

Minimalista, tipografía **Work Sans** y color principal verde industrial `#059669`. Estados de producción: rojo (pendiente), amarillo (en proceso), verde (terminado). Las reglas de código están en [guidelines/Guidelines.md](guidelines/Guidelines.md).

---

## Base de datos

### Referencia del esquema

Archivos de texto en la raíz, generados desde la base real:

| Archivo | Contenido |
| --- | --- |
| [Esquema Base de Datos.txt](Esquema%20Base%20de%20Datos.txt) | `CREATE TABLE` de las tablas (solo referencia, no ejecutable) |
| [Tablas.txt](Tablas.txt) | Columnas, tipos, NULL y valores por defecto |
| [Constraints.txt](Constraints.txt) | Llaves primarias, únicas, foráneas, CHECK y EXCLUDE |
| [Índices.txt](%C3%8Dndices.txt) | Índices |
| [Triggers.txt](Triggers.txt) | Triggers y funciones (incluidas las RPC) |
| [Políticas.txt](Pol%C3%ADticas.txt) | Resumen de las políticas RLS y de Storage por rol |

### Scripts SQL (`sql/`)

Cada script explica en su encabezado qué hace y de qué otros depende. Por tipo:

- **Esquema y reglas**: `rls_por_rol`, `variantes_corte_manga`, `catalogo_productos` (se genera con `python -X utf8 sql/generar_catalogo_productos.py "<ruta del Excel>"`), `storage_productos`, `chk_anticipo_total`, `iva_ordenes`, `abonos_pagos`, `editar_orden`, `permisos_edicion_ordenes`, `avance_produccion`, `proteger_avance_taller`, `avisos_produccion`, `reporte_produccion`, `notificaciones`, `cotizaciones`, `cobranza`, `devoluciones`, `listas_tallas`, `listas_precios`, `politicas_venta`, `autorizaciones_venta`, `metas_comisiones`, `historial_clientes`, `recordatorios_recompra`, `seguimiento_publico`, `facturacion`, `solicitudes_factura`, `proveedores_cuentas`, `aprobacion_disenos`, `aprobacion_enlace_revision`, `diseno_biblioteca_fichas`, `diseno_organizacion`, `activo_fijo`, `vacaciones`, `expediente_laboral`, `asistencia`, `comentarios_tablas`.
- **Usuarios**: `username_unico_alta`, `eliminar_usuario`, `cambiar_email_usuario`.
- **Pruebas que no dejan datos** (terminan en ROLLBACK): `verificar_rls` y los `probar_*.sql`.
- **Datos de prueba** (sí guardan datos): `seed_*.sql`, `datos_demo.sql` y `datos_demo_ventas.sql`; se quitan con `borrar_datos_demo*.sql`. `scripts/datos_prueba_disenos.mjs` carga los del área de Diseño con archivos en Storage.

### Usuarios y Auth

El inicio de sesión usa Supabase Auth (correo y contraseña). Cada cuenta necesita una fila en `usuarios` con `auth_user_id` apuntando a ella, un rol y `estado = 'activo'`. Sin perfil o inactiva no puede entrar; sin rol entra, pero no ve ningún módulo.

Al crear una cuenta en Auth, el trigger `on_auth_user_created` inserta un perfil básico (sin rol) que Gestión de Usuarios completa después. Al eliminar un usuario se borran su perfil y su cuenta de Auth (`sql/eliminar_usuario.sql`).

---

## Estructura del proyecto

```text
sql/                          # Scripts aplicados a Supabase
scripts/                      # Utilidades de Node (datos de prueba con archivos)
src/
├── main.tsx                  # Punto de entrada
├── vite-env.d.ts             # Tipos de las variables de entorno
├── styles/                   # Tailwind, tema y esqueletos de carga
└── app/
    ├── App.tsx
    ├── routes.tsx            # Rutas (carga diferida por página)
    ├── context/
    │   ├── AuthContext.tsx   # Sesión, perfil y usuarios
    │   └── ErpDataContext.tsx # Carga y escritura de los datos del ERP
    ├── lib/                  # Acceso a datos y reglas de cada dominio
    ├── hooks/                # Inactividad de sesión, filtro ?q= del buscador…
    ├── utils/permissions.ts  # Permisos por rol (menú, botones y rutas)
    ├── types/                # Tipos de autenticación
    ├── data/modelo.ts        # Tipos del modelo de datos de la UI
    ├── layouts/              # Layout principal (sidebar + header)
    ├── pages/                # Pantallas (talleres/, facturacion/, catalogos/, publico/…)
    └── components/           # Componentes por dominio y ui/ (shadcn)
```

---

## Seguridad

- Autenticación con Supabase Auth; las contraseñas nunca pasan por tablas del negocio.
- El navegador solo usa la clave pública. Los datos los protege **RLS por rol** (`sql/rls_por_rol.sql`), probada con `sql/verificar_rls.sql`. La validación de rutas y botones en la interfaz es una capa extra, no la protección principal.
- Las operaciones sensibles (folio, stock, estado de pago, historial, avisos, validaciones laborales) se ejecutan en la base de datos con triggers, constraints y RPC.
- Datos laborales y expedientes: exclusivos del administrador primario; el bucket `expedientes` es privado y se accede con URLs firmadas.
- Credenciales fuera del repositorio (`.env` y `Credenciales.txt` están en `.gitignore`).

---

## Pruebas manuales

1. **Login**: con cada rol, con credenciales incorrectas y con un usuario inactivo. El admin primario entra a `/` y las cuentas de taller a `/tableta`.
2. **Rutas por rol**: con una cuenta de taller escribe `/cobranza` o `/cotizaciones` en la URL; debe regresarte a `/tableta` con el aviso «No tienes acceso a esa sección».
3. **Permisos**: menú por rol, insignias «Solo lectura» y altas deshabilitadas para el admin secundario.
4. **RLS**: ejecutar `sql/verificar_rls.sql` y los `sql/probar_*.sql`.
5. **Órdenes**: crear una orden multiproducto y una venta rápida; comprobar folio, estado de pago y descuento de stock.
6. **Producción**: reportar avance en la tableta y verificar el aviso al siguiente taller.
7. **Vacaciones**: registrar vacaciones que excedan los días pendientes o se traslapen (deben rechazarse).

---

## Documentación adicional

- [CONTEXTO_ERP.md](CONTEXTO_ERP.md): contexto del negocio y reglas para continuar el proyecto
- [ARQUITECTURA_ERP.md](ARQUITECTURA_ERP.md): arquitectura, dominios y estado de cada módulo
- [ROLES_Y_PERMISOS.md](ROLES_Y_PERMISOS.md): roles, permisos y RLS en detalle
- [guidelines/Guidelines.md](guidelines/Guidelines.md): reglas para modificar el código
