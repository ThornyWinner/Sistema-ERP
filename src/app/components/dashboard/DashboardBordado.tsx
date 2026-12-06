/**
 * DashboardBordado.tsx — Inicio del bordador: qué bordar hoy y qué revisar antes.
 *
 * El bordador entra aquí al iniciar sesión (ya no directo a la tableta). Durante el turno
 * consulta qué sigue; al terminar abre la tableta para registrar sus piezas del día.
 *
 *  - Botón grande «Registrar mis piezas del día» (abre /tableta).
 *  - KPIs: trabajos listos para bordar, en máquina, puntadas por bordar (con las horas de
 *    máquina aproximadas según las bordadoras activas) y piezas dañadas en 30 días.
 *  - Antes de empezar: hilos agotados o bajos, muestras físicas sin aprobar y logos sin
 *    archivo de ponchado.
 *  - «Qué sigue»: lo que ya llegó a Bordado, primero lo que está en máquina y luego por
 *    fecha de entrega, con el logo, sus hilos, las puntadas y el avance reportado.
 *  - «Todavía no llega»: lo que espera a otro taller.
 *
 * Se actualiza en vivo con las muestras y las piezas dañadas; lo demás con los datos
 * generales de la sesión. No muestra importes.
 */
import { Link } from "react-router";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileWarning,
  Gauge,
  Hourglass,
  Inbox,
  Lock,
  PlayCircle,
  ShieldAlert,
  Sparkles,
  Tablet,
} from "lucide-react";
import StatCard from "../StatCard";
import { Card, CardContent, CardHeader, CardTitle } from "../Card";
import LogoMiniatura from "../disenos/LogoMiniatura";
import { MuestraHilo } from "../disenos/SelectorHilos";
import { useErpData } from "../../context/ErpDataContext";
import { useLogosOrden, type LogoCliente } from "../../lib/logosCliente";
import { buscarHilo, textoProblemasHilo, useCatalogoHilos } from "../../lib/hilos";
import { ESTADO_MUESTRA, useMuestrasBordado, type MuestraBordado } from "../../lib/muestraBordado";
import { useMermas } from "../../lib/mermas";
import { textoHoras, useMaquinasBordado, useParametrosDiseno } from "../../lib/parametrosDiseno";
import { SEMAFORO, diasParaEntrega, semaforoEntrega } from "../../lib/asignacionDiseno";
import { useCambiosEnVivo } from "../../lib/enVivo";
import { nombreTaller } from "./DashboardTaller";
import type { Orden, ProductoOrden, Taller } from "../../data/modelo";

interface TrabajoBordado {
  orden: Orden;
  producto: ProductoOrden;
  estado: "pending" | "in-progress";
  enEspera?: Taller;
  logos: LogoCliente[];
  hechas: number;
  faltan: number;
  /** Puntadas por pieza (suma de los logos de bordado); null si no están capturadas. */
  puntadas: number | null;
  muestra?: MuestraBordado;
  requiereMuestra: boolean;
}

const n0 = (n: number) => n.toLocaleString("es-MX", { maximumFractionDigits: 0 });

export default function DashboardBordado() {
  const { ordenes } = useErpData();
  const logosOrden = useLogosOrden();
  const hilos = useCatalogoHilos();
  const muestras = useMuestrasBordado();
  const mermas = useMermas("bordado");
  const { parametros } = useParametrosDiseno();
  const maquinas = useMaquinasBordado();

  useCambiosEnVivo("inicio-bordador", [{ tabla: "muestras_bordado" }, { tabla: "mermas_produccion" }], (tablas) => {
    if (tablas.has("muestras_bordado")) void muestras.recargar();
    if (tablas.has("mermas_produccion")) void mermas.recargar();
  });

  // Trabajos de Bordado sin terminar, con lo que hace falta para bordarlos.
  const trabajos: TrabajoBordado[] = ordenes.flatMap((orden) =>
    orden.productos
      .filter((p) => p.talleres.includes("bordado") && (p.progreso.bordado ?? "pending") !== "completed")
      .map((producto) => {
        const anteriores = producto.talleres.slice(0, producto.talleres.indexOf("bordado"));
        const logos = (logosOrden.porDetalle.get(producto.id) ?? []).filter((l) => l.tecnica === "bordado");
        const hechas = producto.piezasTaller?.bordado ?? 0;
        const conPuntadas = logos.filter((l) => (l.puntadas ?? 0) > 0);
        const muestra = muestras.porDetalle.get(producto.id);
        return {
          orden,
          producto,
          estado: (producto.progreso.bordado === "in-progress" ? "in-progress" : "pending") as TrabajoBordado["estado"],
          enEspera: anteriores.find((t) => producto.progreso[t] !== "completed"),
          logos,
          hechas,
          faltan: Math.max(producto.cantidad - hechas, 0),
          puntadas: conPuntadas.length ? conPuntadas.reduce((s, l) => s + (l.puntadas ?? 0), 0) : null,
          muestra,
          requiereMuestra: muestras.disponible && (muestras.requieren.has(producto.id) || !!muestra),
        };
      })
  );

  const porFecha = (a: TrabajoBordado, b: TrabajoBordado) =>
    (a.orden.fechaEntrega || "9999").localeCompare(b.orden.fechaEntrega || "9999");
  const listos = trabajos
    .filter((t) => !t.enEspera)
    .sort((a, b) => Number(b.estado === "in-progress") - Number(a.estado === "in-progress") || porFecha(a, b));
  const enEspera = trabajos.filter((t) => t.enEspera).sort(porFecha);
  const enMaquina = listos.filter((t) => t.estado === "in-progress");

  // Puntadas por bordar de lo que ya llegó y horas de máquina aproximadas.
  const puntadasPendientes = listos.reduce((s, t) => s + (t.puntadas ?? 0) * t.faltan, 0);
  const sinPuntadas = listos.filter((t) => t.puntadas == null && t.faltan > 0).length;
  const cabezas = maquinas.length ? maquinas.reduce((s, m) => s + m.cabezas, 0) : parametros?.bordadoCabezas ?? 1;
  const ppm = maquinas.length
    ? maquinas.reduce((s, m) => s + (m.ppm ?? parametros?.bordadoPpm ?? 700) * m.cabezas, 0) / Math.max(cabezas, 1)
    : parametros?.bordadoPpm ?? 700;
  const piezasPendientes = listos.reduce((s, t) => s + (t.puntadas != null ? t.faltan : 0), 0);
  const horasMaquina = parametros
    ? (puntadasPendientes / ppm + piezasPendientes * parametros.bordadoMinutosManejo) / Math.max(cabezas, 1) / 60
    : null;

  // Avisos antes de empezar (solo de lo que ya llegó).
  const problemasHilo = hilos.problemas(
    listos.flatMap((t) => [...(t.producto.personalizacion?.coloresHilo ?? []), ...t.logos.flatMap((l) => l.hilos)])
  );
  const muestrasPendientes = listos.filter((t) => t.requiereMuestra && t.muestra?.estado !== "aprobada");
  const sinPonchado = listos.filter((t) => t.logos.some((l) => !l.archivoPonchado));
  const danadas = mermas.mermas.reduce((s, x) => s + x.cantidad, 0);
  const hayAvisos = problemasHilo.length > 0 || muestrasPendientes.length > 0 || sinPonchado.length > 0;

  return (
    <>
      {/* Registro del día: lo más importante para el bordador, grande y arriba */}
      <Card>
        <CardContent className="flex flex-col gap-4 p-6 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-lg font-semibold">¿Terminaste tu turno?</p>
            <p className="text-muted-foreground">
              Abre la tableta, toca tu nombre, escribe tu PIN y anota las piezas que bordaste hoy.
            </p>
          </div>
          <Link
            to="/tableta"
            className="inline-flex shrink-0 items-center justify-center gap-3 rounded-xl bg-primary px-6 py-4 text-lg font-semibold text-primary-foreground hover:bg-primary/90"
          >
            <Tablet className="h-6 w-6" /> Registrar mis piezas del día
          </Link>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
        <StatCard
          title="Listos para bordar"
          value={listos.length - enMaquina.length}
          icon={Sparkles}
          color="primary"
          footer={`${enEspera.length} todavía en otro taller`}
        />
        <StatCard title="En máquina" value={enMaquina.length} icon={PlayCircle} color="warning" footer="Ya se empezaron" />
        <StatCard
          title="Puntadas por bordar"
          value={puntadasPendientes >= 1_000_000 ? `${(puntadasPendientes / 1_000_000).toLocaleString("es-MX", { maximumFractionDigits: 1 })} M` : n0(puntadasPendientes)}
          icon={Gauge}
          color="success"
          footer={
            horasMaquina != null && puntadasPendientes > 0
              ? `≈ ${textoHoras(horasMaquina)} de máquina${sinPuntadas ? ` · ${sinPuntadas} sin puntadas` : ""}`
              : sinPuntadas
              ? `${sinPuntadas} trabajo(s) sin puntadas capturadas`
              : "Nada pendiente"
          }
        />
        <StatCard
          title="Piezas dañadas"
          value={mermas.disponible ? danadas : "—"}
          icon={ShieldAlert}
          color="danger"
          footer={mermas.disponible ? "Últimos 30 días" : "Aún no se registran"}
        />
      </div>

      {hayAvisos && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-status-pending-text" /> Antes de empezar
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {problemasHilo.length > 0 && (
              <p className="flex items-start gap-2">
                <span className="mt-1 flex gap-0.5">
                  {problemasHilo.slice(0, 4).map((h) => (
                    <MuestraHilo key={h.id} hex={h.hex} />
                  ))}
                </span>
                <span className="text-status-pending-text">{textoProblemasHilo(problemasHilo)}. Avisa para que se compre.</span>
              </p>
            )}
            {muestrasPendientes.length > 0 && (
              <p className="flex items-start gap-2">
                <Lock className="mt-0.5 w-4 h-4 shrink-0 text-muted-foreground" />
                <span>
                  {muestrasPendientes.length} pedido(s) grande(s) necesitan la muestra aprobada por el cliente antes de bordar todo:{" "}
                  {muestrasPendientes.map((t) => t.orden.numero).join(", ")}.
                </span>
              </p>
            )}
            {sinPonchado.length > 0 && (
              <p className="flex items-start gap-2">
                <FileWarning className="mt-0.5 w-4 h-4 shrink-0 text-muted-foreground" />
                <span>
                  {sinPonchado.length} trabajo(s) con un logo sin archivo de ponchado: pídelo a Diseño ({" "}
                  {sinPonchado.map((t) => t.orden.numero).join(", ")}).
                </span>
              </p>
            )}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-primary" /> Qué sigue
          </CardTitle>
          <Link to="/talleres/bordado" className="text-sm text-primary hover:underline font-medium">
            Ver tablero →
          </Link>
        </CardHeader>
        <CardContent className="space-y-3">
          {listos.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-8 text-center text-muted-foreground">
              <Inbox className="w-8 h-8" />
              <p>{enEspera.length ? "No hay nada listo para bordar; lo que sigue está en otro taller." : "No hay trabajos de bordado pendientes."}</p>
            </div>
          ) : (
            listos.map((t) => <FilaBordado key={t.producto.id} t={t} hilosCatalogo={hilos.hilos} />)
          )}
        </CardContent>
      </Card>

      {enEspera.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Hourglass className="w-5 h-5 text-primary" /> Todavía no llega
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <ul className="divide-y divide-border">
              {enEspera.map((t) => (
                <li key={t.producto.id} className="flex flex-wrap items-center gap-3 px-6 py-3 text-sm">
                  <span className="font-medium">{t.orden.numero}</span>
                  <span className="flex-1 min-w-40 text-muted-foreground truncate">
                    {t.producto.cantidad} × {t.producto.nombre} · {t.orden.cliente}
                  </span>
                  <span className="rounded px-2 py-0.5 text-xs bg-secondary text-muted-foreground border border-border">
                    Está en {nombreTaller[t.enEspera!]}
                  </span>
                  <EtiquetaEntrega fecha={t.orden.fechaEntrega} />
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </>
  );
}

function EtiquetaEntrega({ fecha }: { fecha: string | undefined }) {
  const s = semaforoEntrega(fecha);
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ${SEMAFORO[s].clase}`}>
      <span className={`h-2 w-2 rounded-full ${SEMAFORO[s].punto}`} aria-hidden />
      {SEMAFORO[s].texto(diasParaEntrega(fecha))}
    </span>
  );
}

function FilaBordado({ t, hilosCatalogo }: { t: TrabajoBordado; hilosCatalogo: Parameters<typeof buscarHilo>[1] }) {
  const pct = t.producto.cantidad ? Math.min(100, Math.round((t.hechas / t.producto.cantidad) * 100)) : 0;
  const textosHilo = [...new Set([...(t.producto.personalizacion?.coloresHilo ?? []), ...t.logos.flatMap((l) => l.hilos)])];
  const logo = t.logos[0];
  return (
    <div className="flex items-start gap-3 rounded-lg border border-border p-3">
      {logo ? (
        <LogoMiniatura logo={logo} className="h-14 w-14" />
      ) : (
        <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-md border border-dashed border-border text-muted-foreground">
          <Sparkles className="w-5 h-5" />
        </div>
      )}
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{t.orden.numero}</span>
          <span className="text-sm text-muted-foreground truncate">
            {t.producto.cantidad} × {t.producto.nombre} · {t.orden.cliente}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {t.estado === "in-progress" ? (
            <span className="rounded-full px-2 py-0.5 text-xs font-medium bg-status-in-progress-bg text-status-in-progress-text">En máquina</span>
          ) : (
            <span className="rounded-full px-2 py-0.5 text-xs font-medium bg-status-completed-bg text-status-completed-text">Listo para bordar</span>
          )}
          <EtiquetaEntrega fecha={t.orden.fechaEntrega} />
          {t.requiereMuestra && (
            <span className={`rounded-full px-2 py-0.5 text-xs ${t.muestra ? ESTADO_MUESTRA[t.muestra.estado].clase : "bg-status-pending-bg text-status-pending-text"}`}>
              Muestra: {t.muestra ? ESTADO_MUESTRA[t.muestra.estado].texto.toLowerCase() : "falta subirla"}
            </span>
          )}
        </div>
        <p className="text-sm text-muted-foreground">
          {t.logos.length > 0 ? t.logos.map((l) => l.nombre).join(" + ") : t.producto.personalizacion?.logotipo || "Logo sin ficha"}
          {t.puntadas != null ? ` · ${n0(t.puntadas)} puntadas por pieza` : " · sin puntadas capturadas"}
        </p>
        {textosHilo.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {textosHilo.map((h) => (
              <span key={h} className="inline-flex items-center gap-1 rounded bg-secondary px-2 py-0.5 text-xs">
                <MuestraHilo hex={buscarHilo(h, hilosCatalogo)?.hex ?? null} /> {h}
              </span>
            ))}
          </div>
        )}
        <div className="flex items-center gap-3">
          <div className="h-2 flex-1 overflow-hidden rounded-full bg-secondary">
            <div className="h-full bg-primary" style={{ width: `${pct}%` }} />
          </div>
          <span className="text-xs text-muted-foreground whitespace-nowrap">
            {t.hechas >= t.producto.cantidad ? (
              <span className="inline-flex items-center gap-1 text-status-completed-text">
                <CheckCircle2 className="w-3 h-3" /> {t.hechas} de {t.producto.cantidad}
              </span>
            ) : (
              `${t.hechas} de ${t.producto.cantidad} bordadas`
            )}
          </span>
        </div>
      </div>
      <Link
        to="/talleres/bordado"
        className="mt-1 shrink-0 rounded p-1 text-muted-foreground hover:bg-secondary hover:text-foreground"
        aria-label={`Ver ${t.orden.numero} en el tablero`}
      >
        <ArrowRight className="w-4 h-4" />
      </Link>
    </div>
  );
}
