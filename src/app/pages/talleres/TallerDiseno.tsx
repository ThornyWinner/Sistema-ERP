/**
 * TallerDiseno.tsx — Tablero del taller de Diseño (ruta /talleres/diseno).
 *
 * Muestra todos los productos de las órdenes cuyo flujo incluye "diseno", acomodados
 * por el SIGUIENTE PASO que le toca a cada uno (no solo por pendiente/en proceso), para
 * que el diseñador vea de un vistazo qué hacer:
 *
 *   1. Falta información   → el cliente debe mandar logo, textos o colores (solicitud).
 *   2. Por diseñar         → sin boceto, o el cliente pidió cambios: subir versión.
 *   3. Con el cliente      → boceto por enviar o enviado: lo maneja el vendedor.
 *   4. Preparar producción → aprobado: revisión técnica, archivos finales y completar.
 *   Terminados             → abajo, plegados.
 *
 * Vista «Por diseñador»: una columna por diseñador (y «Sin asignar») con su carga —
 * productos, piezas, urgentes, en qué paso va cada uno y horas del cronómetro—. Quien
 * puede asignar arrastra la tarjeta a otra columna para reasignarla (en celular o con
 * teclado se usa el selector de la tarjeta).
 *
 * Cada tarjeta trae solo lo que toca hacer: la acción principal (el paso que sigue), el
 * estado en una frase, avisos cortos (logo en baja, hilo agotado, cobro pendiente), el
 * cronómetro y la asignación. Las herramientas (solicitud, logos, ficha, archivos finales,
 * comparar, nombres y números, maqueta…) están en «Detalles» = la hoja de diseño de la
 * orden (pages/disenos/HojaDisenoOrden.tsx); la lógica es la misma (useMesaDiseno.tsx).
 *
 * Reglas que valida la BD (el tablero solo las explica):
 *  - No se completa Diseño sin boceto aprobado (sql/aprobacion_disenos.sql), sin la
 *    revisión técnica (sql/aprobacion_enlace_revision.sql) ni sin el archivo final de
 *    Sublimación, Corte y Bordado (sql/diseno_archivos_estampado.sql; en Bordado vale un
 *    logo ligado con ponchado). El admin primario puede saltarlo.
 *  - Bocetos sin respuesta en 48 h: el vendedor recibe aviso.
 * Se actualiza en vivo (sql/diseno_marca_agua_vivo.sql). Al subir el primer boceto, el
 * producto pasa solo a «en proceso». El administrador secundario solo consulta.
 */
import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import {
  AlarmClock,
  ArrowRight,
  BarChart3,
  CheckCircle2,
  ChevronDown,
  Circle,
  FileQuestion,
  FileStack,
  Library,
  PackageCheck,
  PenTool,
  Search,
  Send,
  Settings2,
  Shirt,
  UserRound,
  X,
  type LucideIcon,
} from "lucide-react";
import BocetoMiniatura from "../../components/disenos/BocetoMiniatura";
import { CronometroCorriendo, useMesaDiseno, type Etapa, type ItemMesa } from "../../components/disenos/useMesaDiseno";
import { useOrdenesTaller } from "../../hooks/useOrdenesTaller";
import { textoRespuesta } from "../../lib/disenos";
import { HORAS_SIN_RESPUESTA } from "../../lib/estadisticasDiseno";
import { SEMAFORO, diasParaEntrega, semaforoEntrega } from "../../lib/asignacionDiseno";
import { textoDuracion } from "../../lib/tiemposDiseno";
import { estadoGrupoDiseno } from "../../lib/grupoDiseno";
import type { Orden, ProductoOrden } from "../../data/modelo";

/** Filtro por diseñador: todos, los míos, sin asignar o un id. */
type Filtro = "todos" | "mios" | "sin_asignar" | string;

const CARRILES: { etapa: Exclude<Etapa, "terminado">; titulo: string; ayuda: string; icono: LucideIcon; acento: string; vacio: string }[] = [
  {
    etapa: "info",
    titulo: "Falta información",
    ayuda: "El cliente debe mandar logo, textos o colores",
    icono: FileQuestion,
    acento: "border-t-muted-foreground/50",
    vacio: "Nada detenido por el cliente.",
  },
  {
    etapa: "disenar",
    titulo: "Por diseñar",
    ayuda: "Sube el boceto o los cambios que pidió el cliente",
    icono: PenTool,
    acento: "border-t-status-pending",
    vacio: "No hay bocetos por hacer.",
  },
  {
    etapa: "cliente",
    titulo: "Con el cliente",
    ayuda: "El vendedor lo envía y registra la respuesta",
    icono: Send,
    acento: "border-t-status-in-progress",
    vacio: "Ningún boceto esperando respuesta.",
  },
  {
    etapa: "produccion",
    titulo: "Preparar para producción",
    ayuda: "Revisión técnica, archivos finales y completar",
    icono: PackageCheck,
    acento: "border-t-status-completed",
    vacio: "Ningún diseño aprobado por preparar.",
  },
];

const sinAcentos = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export default function TallerDiseno() {
  // Solo órdenes activas: las canceladas no aparecen en el tablero.
  const ordenes = useOrdenesTaller();
  const {
    user, items: todos, productosDiseno, disponible, enVivo, puedeSubir,
    situacion, pasosProduccion, accionPrincipal, avisos, asignacion, errorTaller, cronometro,
    asignar, disenadores, asignacionDisponible, nombreDisenador, parametros, plantillas, setAjustes,
    tiempos, conCronometro, cronometrando, pausarCronometro, dialogos,
  } = useMesaDiseno(ordenes, { canal: "tablero-diseno" });
  const [busqueda, setBusqueda] = useState(() => new URLSearchParams(window.location.search).get("buscar") ?? "");
  const [verTerminados, setVerTerminados] = useState(false);

  // ?filtro=mios | sin_asignar (desde el inicio del diseñador) abre el tablero ya filtrado.
  const [params] = useSearchParams();
  const [filtro, setFiltro] = useState<Filtro>(() => {
    const f = params.get("filtro");
    return f === "mios" || f === "sin_asignar" ? f : "todos";
  });

  // Vista del tablero: por paso (carriles) o por diseñador (reparto de trabajo).
  const [vista, setVista] = useState<"pasos" | "disenadores">(() =>
    localStorage.getItem("diseno:vista") === "disenadores" ? "disenadores" : "pasos"
  );
  const cambiarVista = (v: "pasos" | "disenadores") => {
    setVista(v);
    localStorage.setItem("diseno:vista", v);
  };
  const [arrastrando, setArrastrando] = useState<string | null>(null);
  const [sobreColumna, setSobreColumna] = useState<string | null>(null);

  // Carga de trabajo: productos sin terminar por diseñador (para los filtros).
  const carga = useMemo(() => {
    const m = new Map<string, { activos: number; urgentes: number }>();
    for (const { orden, producto, miembros } of productosDiseno) {
      if (estadoGrupoDiseno(miembros) === "completed") continue;
      const clave = producto.responsables?.diseno ?? "sin_asignar";
      const c = m.get(clave) ?? { activos: 0, urgentes: 0 };
      c.activos++;
      const s = semaforoEntrega(orden.fechaEntrega);
      if (s === "rojo" || s === "vencido") c.urgentes++;
      m.set(clave, c);
    }
    return m;
  }, [productosDiseno]);

  const pasaFiltro = (p: ProductoOrden) => {
    const asignado = p.responsables?.diseno;
    if (filtro === "todos") return true;
    if (filtro === "mios") return !!user?.id && asignado === user.id;
    if (filtro === "sin_asignar") return !asignado;
    return asignado === filtro;
  };
  const textoBuscado = sinAcentos(busqueda.trim());
  const pasaBusqueda = (orden: Orden, producto: ProductoOrden) =>
    !textoBuscado || sinAcentos(`${orden.numero} ${orden.cliente} ${producto.nombre}`).includes(textoBuscado);

  // ---------------------------------------------------------------- tarjetas
  type Item = ItemMesa;
  const items = todos.filter(({ orden, producto }) => pasaFiltro(producto) && pasaBusqueda(orden, producto));

  const porEtapa = (e: Etapa) => items.filter((i) => i.etapa === e);
  const terminados = porEtapa("terminado");
  const sinRespuesta = items.filter((i) => i.atrasado && i.etapa === "cliente").length;

  // ---------------------------------------------------------------- vista por diseñador
  const soltarEn = (columna: string) => {
    const id = arrastrando;
    setArrastrando(null);
    setSobreColumna(null);
    if (!id) return;
    const i = items.find((x) => x.producto.id === id);
    const destino = columna === "sin_asignar" ? "" : columna;
    if (!i || (i.asignado ?? "") === destino) return;
    void asignar(i.ids, destino);
  };

  const porDisenador = () => {
    const activos = items.filter((i) => i.etapa !== "terminado");
    const columnas: { clave: string; titulo: string }[] = [
      { clave: "sin_asignar", titulo: "Sin asignar" },
      ...disenadores.map((d) => ({ clave: d.id, titulo: d.nombre })),
    ];
    // Asignados a alguien que ya no está activo en Diseño.
    for (const i of activos)
      if (i.asignado && !columnas.some((c) => c.clave === i.asignado))
        columnas.push({ clave: i.asignado, titulo: nombreDisenador.get(i.asignado) ?? "Otro (inactivo)" });

    return (
      <div className="-mx-4 flex gap-4 overflow-x-auto px-4 pb-2 sm:-mx-6 sm:px-6">
        {columnas.map((c) => {
          const lista = activos.filter((i) => (i.asignado ?? "sin_asignar") === c.clave);
          const piezas = lista.reduce((s, i) => s + i.producto.cantidad, 0);
          const urgentes = lista.filter((i) => i.semaforo === "vencido" || i.semaforo === "rojo").length;
          const minutos = lista.reduce((s, i) => s + (i.tiempo?.minutos ?? 0), 0);
          const pasos = CARRILES.map((k) => ({ k, n: lista.filter((i) => i.etapa === k.etapa).length })).filter((x) => x.n > 0);
          const resaltada = sobreColumna === c.clave && arrastrando;
          return (
            <section
              key={c.clave}
              aria-labelledby={`col-${c.clave}`}
              onDragOver={(e) => {
                if (!arrastrando) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                if (sobreColumna !== c.clave) setSobreColumna(c.clave);
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setSobreColumna(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                soltarEn(c.clave);
              }}
              className={`flex w-[85vw] max-w-sm shrink-0 flex-col rounded-xl border bg-secondary/30 sm:w-80 ${
                resaltada ? "border-primary ring-2 ring-primary/30" : "border-border"
              } ${c.clave === "sin_asignar" && lista.length > 0 ? "border-t-4 border-t-status-pending" : ""}`}
            >
              <header className="space-y-1.5 border-b border-border px-3 py-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 id={`col-${c.clave}`} className="flex min-w-0 items-center gap-2 text-base font-semibold">
                    <UserRound className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="truncate">{c.titulo}</span>
                  </h2>
                  <span className="rounded-full bg-secondary px-2 py-0.5 text-sm font-medium tabular-nums">{lista.length}</span>
                </div>
                <p className="text-xs text-muted-foreground">
                  {piezas} pzas
                  {conCronometro && ` · ${minutos ? textoDuracion(minutos) : "0 min"} trabajados`}
                  {urgentes > 0 && <span className="font-medium text-red-600 dark:text-red-400"> · {urgentes} urgente(s)</span>}
                </p>
                {pasos.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {pasos.map(({ k, n }) => (
                      <span key={k.etapa} className="inline-flex items-center gap-1 rounded-full bg-background px-2 py-0.5 text-[11px] text-muted-foreground">
                        <k.icono className="h-3 w-3" aria-hidden /> {k.titulo} {n}
                      </span>
                    ))}
                  </div>
                )}
              </header>
              <div className="flex-1 space-y-3 overflow-y-auto p-3 xl:max-h-[calc(100vh-16rem)]">
                {lista.map((i) => (
                  <div
                    key={i.producto.id}
                    draggable={puedeSubir}
                    onDragStart={(e) => {
                      e.dataTransfer.setData("text/plain", i.producto.id);
                      e.dataTransfer.effectAllowed = "move";
                      setArrastrando(i.producto.id);
                    }}
                    onDragEnd={() => {
                      setArrastrando(null);
                      setSobreColumna(null);
                    }}
                    className={`${puedeSubir ? "cursor-grab active:cursor-grabbing" : ""} ${arrastrando === i.producto.id ? "opacity-50" : ""}`}
                  >
                    {tarjeta(i)}
                  </div>
                ))}
                {lista.length === 0 && (
                  <p className="py-8 text-center text-sm text-muted-foreground">
                    {puedeSubir ? "Arrastra aquí una tarjeta para asignarla." : "Sin productos."}
                  </p>
                )}
              </div>
            </section>
          );
        })}
      </div>
    );
  };

  const tarjeta = (i: Item) => {
    const urgente = i.semaforo === "vencido" || i.semaforo === "rojo";
    const s = SEMAFORO[i.semaforo];
    return (
      <article
        key={i.producto.id}
        className={`rounded-xl border border-border bg-card p-3 shadow-sm space-y-3 ${urgente ? "border-l-4 border-l-red-500" : ""}`}
      >
        <div className="flex items-center justify-between gap-2">
          <Link to={`/talleres/diseno/orden/${i.orden.id}`} title="Ver la hoja de diseño de la orden" className="font-mono text-xs text-muted-foreground hover:text-foreground hover:underline">
            {i.orden.numero}
          </Link>
          <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ${s.clase}`}>
            <span className={`h-2 w-2 rounded-full ${s.punto}`} aria-hidden />
            {s.texto(diasParaEntrega(i.orden.fechaEntrega))}
          </span>
        </div>

        <div className="flex gap-3">
          {i.ultima ? (
            <BocetoMiniatura propuesta={i.ultima} className="h-16 w-16" />
          ) : (
            <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-md border border-dashed border-border text-muted-foreground" aria-hidden>
              <Shirt className="h-6 w-6" />
            </div>
          )}
          <div className="min-w-0">
            <h3 className="font-semibold leading-snug text-foreground">{i.producto.nombre}</h3>
            <p className="text-sm text-muted-foreground">
              {i.producto.cantidad} pzas · {i.orden.cliente}
            </p>
            {i.tallas && (
              <p className="text-xs text-muted-foreground" title={i.miembros.length > 1 ? `${i.miembros.length} partidas de la orden, un solo diseño` : undefined}>
                Tallas: {i.tallas}
              </p>
            )}
            {i.ultima && <p className="text-xs text-muted-foreground">Boceto v{i.ultima.version}</p>}
          </div>
        </div>

        {errorTaller(i)}
        {situacion(i)}

        {i.etapa === "produccion" && (
          <ol className="space-y-1">
            {pasosProduccion(i).map((p) => {
              const Icono = p.listo ? CheckCircle2 : Circle;
              const contenido = (
                <>
                  <Icono className={`h-4 w-4 shrink-0 ${p.listo ? "text-status-completed-text" : "text-muted-foreground"}`} />
                  <span className={p.listo ? "text-muted-foreground" : "font-medium text-foreground"}>{p.texto}</span>
                </>
              );
              return (
                <li key={p.texto}>
                  {p.accion ? (
                    <button type="button" onClick={p.accion} className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-sm hover:bg-secondary">
                      {contenido}
                    </button>
                  ) : (
                    <div className="flex items-center gap-2 px-1.5 py-1 text-sm">{contenido}</div>
                  )}
                </li>
              );
            })}
            {i.ultima && textoRespuesta(i.ultima) && <li className="px-1.5 text-xs text-muted-foreground">{textoRespuesta(i.ultima)}</li>}
          </ol>
        )}

        {avisos(i)}
        {accionPrincipal(i)}
        {cronometro(i)}
        <Link
          to={`/talleres/diseno/orden/${i.orden.id}`}
          className="flex min-h-9 items-center justify-center gap-1.5 rounded-md border border-border px-3 text-xs font-medium text-foreground hover:bg-secondary"
        >
          Detalles y herramientas <ArrowRight className="h-3.5 w-3.5" />
        </Link>
        {asignacion(i)}
      </article>
    );
  };

  // ---------------------------------------------------------------- filtros
  const opcionesFiltro: { clave: Filtro; texto: string; c?: { activos: number; urgentes: number } }[] = [
    ...(user?.rol === "disenador" && user.id ? [{ clave: "mios", texto: "Mis diseños", c: carga.get(user.id) }] : []),
    { clave: "todos", texto: "Todos" },
    ...(user?.rol !== "disenador" ? disenadores.map((d) => ({ clave: d.id, texto: d.nombre, c: carga.get(d.id) })) : []),
    { clave: "sin_asignar", texto: "Sin asignar", c: carga.get("sin_asignar") },
  ];

  return (
    <div className="p-4 sm:p-6 space-y-5">
      {/* Título y accesos */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-3">
            Taller de Diseño
            {enVivo && (
              <span className="flex items-center gap-1.5 text-xs font-normal text-muted-foreground" title="El tablero se actualiza solo">
                <span className="h-2 w-2 animate-pulse rounded-full bg-status-completed-text" aria-hidden /> En vivo
              </span>
            )}
          </h1>
          <p className="mt-1 text-muted-foreground">Cada producto está en el paso que le toca. Lo más urgente va arriba.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to="/disenos/logos" className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm hover:bg-secondary">
            <Library className="h-4 w-4" /> Biblioteca de logos
          </Link>
          {plantillas.disponible && (
            <Link to="/disenos/plantillas" className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm hover:bg-secondary">
              <FileStack className="h-4 w-4" /> Plantillas
            </Link>
          )}
          <Link to="/disenos/estadisticas" className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm hover:bg-secondary">
            <BarChart3 className="h-4 w-4" /> Estadísticas
          </Link>
          {user?.rol === "admin_primario" && parametros && (
            <button type="button" onClick={() => setAjustes(true)} className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm hover:bg-secondary">
              <Settings2 className="h-4 w-4" /> Ajustes
            </button>
          )}
        </div>
      </div>

      {/* Búsqueda y filtro por diseñador */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <label className="relative block lg:w-80">
          <span className="sr-only">Buscar en el tablero</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
            placeholder="Buscar folio, cliente o producto"
            className="w-full rounded-lg border border-border bg-input-background py-2 pl-9 pr-9 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
          />
          {busqueda && (
            <button type="button" onClick={() => setBusqueda("")} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 hover:bg-secondary" aria-label="Limpiar búsqueda">
              <X className="h-4 w-4" />
            </button>
          )}
        </label>
        {asignacionDisponible && (
          <div className="inline-flex shrink-0 rounded-lg border border-border p-0.5" role="group" aria-label="Vista del tablero">
            {(
              [
                ["pasos", "Por paso"],
                ["disenadores", "Por diseñador"],
              ] as const
            ).map(([v, texto]) => (
              <button
                key={v}
                type="button"
                aria-pressed={vista === v}
                onClick={() => cambiarVista(v)}
                className={`min-h-8 rounded-md px-3 text-sm ${vista === v ? "bg-primary text-primary-foreground" : "hover:bg-secondary"}`}
              >
                {texto}
              </button>
            ))}
          </div>
        )}
        {asignacionDisponible && (
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filtrar por diseñador">
            {opcionesFiltro.map((o) => (
              <button
                key={o.clave}
                type="button"
                onClick={() => setFiltro(o.clave)}
                aria-pressed={filtro === o.clave}
                className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-sm transition-colors ${
                  filtro === o.clave ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-secondary"
                }`}
              >
                {o.texto}
                {o.c && o.c.activos > 0 && (
                  <span className={`rounded-full px-1.5 text-xs ${filtro === o.clave ? "bg-primary-foreground/20" : "bg-secondary"}`}>{o.c.activos}</span>
                )}
                {o.c && o.c.urgentes > 0 && (
                  <span className="h-2 w-2 rounded-full bg-red-500" title={`${o.c.urgentes} urgente(s)`} aria-label={`${o.c.urgentes} urgente(s)`} />
                )}
              </button>
            ))}
          </div>
        )}
      </div>

      {conCronometro && tiempos.mio && (
        <CronometroCorriendo
          inicio={tiempos.mio.inicio}
          titulo={(() => {
            const x = productosDiseno.find((p) => p.ids.includes(tiempos.mio?.detalleId ?? ""));
            return x ? `${x.orden.numero} · ${x.producto.nombre} · ${x.orden.cliente}` : "un producto";
          })()}
          pausando={cronometrando}
          onPausar={() => void pausarCronometro()}
        />
      )}

      {sinRespuesta > 0 && (
        <p className="flex items-center gap-2 rounded-lg bg-status-pending-bg px-3 py-2 text-sm text-status-pending-text">
          <AlarmClock className="h-4 w-4 shrink-0" />
          {sinRespuesta} boceto(s) llevan más de {HORAS_SIN_RESPUESTA} h sin respuesta del cliente; ya se avisó a su vendedor.
        </p>
      )}

      {!disponible && (
        <p className="rounded-lg bg-secondary px-3 py-2 text-sm text-muted-foreground">
          Falta ejecutar la migración de bocetos (sql/aprobacion_disenos.sql) para ver el avance del diseño.
        </p>
      )}

      {vista === "disenadores" && asignacionDisponible ? (
        porDisenador()
      ) : (
      /* Tablero: un carril por paso; se desliza de lado en pantallas angostas */
      <div className="-mx-4 flex snap-x gap-4 overflow-x-auto px-4 pb-2 sm:-mx-6 sm:px-6 xl:mx-0 xl:grid xl:grid-cols-4 xl:overflow-visible xl:px-0">
        {CARRILES.map((c, n) => {
          const lista = porEtapa(c.etapa);
          return (
            <section
              key={c.etapa}
              aria-labelledby={`carril-${c.etapa}`}
              className={`flex w-[85vw] max-w-sm shrink-0 snap-start flex-col rounded-xl border border-border border-t-4 bg-secondary/30 sm:w-80 xl:w-auto xl:max-w-none ${c.acento}`}
            >
              <header className="space-y-0.5 border-b border-border px-3 py-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 id={`carril-${c.etapa}`} className="flex items-center gap-2 text-base font-semibold">
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-secondary text-xs" aria-hidden>
                      {n + 1}
                    </span>
                    {c.titulo}
                  </h2>
                  <span className="rounded-full bg-secondary px-2 py-0.5 text-sm font-medium tabular-nums">{lista.length}</span>
                </div>
                <p className="flex items-center gap-1.5 pl-8 text-xs text-muted-foreground">
                  <c.icono className="h-3.5 w-3.5 shrink-0" aria-hidden /> {c.ayuda}
                </p>
              </header>
              <div className="flex-1 space-y-3 overflow-y-auto p-3 xl:max-h-[calc(100vh-16rem)]">
                {lista.map(tarjeta)}
                {lista.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">{c.vacio}</p>}
              </div>
            </section>
          );
        })}
      </div>
      )}

      {/* Terminados, plegados para no estorbar */}
      <section className="rounded-xl border border-border">
        <button
          type="button"
          onClick={() => setVerTerminados((v) => !v)}
          aria-expanded={verTerminados}
          className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left hover:bg-secondary/50"
        >
          <span className="flex items-center gap-2 font-semibold">
            <CheckCircle2 className="h-4 w-4 text-status-completed-text" /> Terminados
            <span className="rounded-full bg-secondary px-2 py-0.5 text-sm font-medium tabular-nums">{terminados.length}</span>
          </span>
          <ChevronDown className={`h-4 w-4 transition-transform ${verTerminados ? "rotate-180" : ""}`} />
        </button>
        {verTerminados && (
          <div className="grid gap-3 border-t border-border p-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {terminados.map((i) => (
              <article key={i.producto.id} className="flex gap-3 rounded-lg border border-border bg-card p-3">
                {i.ultima ? (
                  <BocetoMiniatura propuesta={i.ultima} className="h-14 w-14" />
                ) : (
                  <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-md border border-dashed border-border text-muted-foreground" aria-hidden>
                    <Shirt className="h-5 w-5" />
                  </div>
                )}
                <div className="min-w-0 flex-1 space-y-2">
                  <div>
                    <Link to={`/talleres/diseno/orden/${i.orden.id}`} title="Ver la hoja de diseño de la orden" className="font-mono text-xs text-muted-foreground hover:underline">
                      {i.orden.numero}
                    </Link>
                    <p className="truncate font-medium">{i.producto.nombre}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {i.producto.cantidad} pzas · {i.orden.cliente}
                      {i.asignado ? ` · ${nombreDisenador.get(i.asignado) ?? ""}` : ""}
                    </p>
                  </div>
                  <Link to={`/talleres/diseno/orden/${i.orden.id}`} className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
                    Detalles y herramientas <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              </article>
            ))}
            {terminados.length === 0 && <p className="py-4 text-sm text-muted-foreground">Todavía no hay diseños terminados.</p>}
          </div>
        )}
      </section>

      {dialogos}
    </div>
  );
}
