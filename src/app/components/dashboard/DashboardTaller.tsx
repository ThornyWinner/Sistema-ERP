/**
 * DashboardTaller.tsx — Inicio de las cuentas de Sublimación, Corte y Costura.
 *
 * Igual que Bordado (DashboardBordado.tsx), la cuenta del taller entra aquí al iniciar
 * sesión: durante el turno consulta qué sigue y, al terminar, abre la tableta para que
 * cada persona registre sus piezas del día. No muestra importes.
 *
 *  - Botón grande «Registrar mis piezas del día» (abre /tableta).
 *  - KPIs: trabajos listos para empezar, en proceso, piezas por hacer de lo que ya llegó
 *    y urgentes (entregan en 3 días o menos, o vencidos).
 *  - Antes de empezar (Sublimación y Corte): trabajos sin el archivo final de Diseño
 *    para este taller.
 *  - «Qué sigue»: lo que ya llegó al taller, primero lo que está en proceso y luego por
 *    fecha de entrega, con talla, color, archivo final y piezas reportadas.
 *  - «Todavía no llega»: lo que espera a otro taller (y si regresó a Diseño por un error
 *    que reportó un taller).
 *
 * Se actualiza en vivo con los archivos finales y los errores de diseño.
 */
import { Link } from "react-router";
import { AlertTriangle, ArrowRight, FileCheck2, FileX2, Hourglass, Inbox, Layers, PlayCircle, Siren, Sparkles } from "lucide-react";
import StatCard from "../StatCard";
import { Card, CardContent, CardHeader, CardTitle } from "../Card";
import { useOrdenesTaller } from "../../hooks/useOrdenesTaller";
import { useArchivosProduccion } from "../../lib/archivosProduccion";
import { idsGrupoDiseno, todosDelGrupo } from "../../lib/grupoDiseno";
import { textoTipoError, useErroresDiseno } from "../../lib/erroresDiseno";
import { useCambiosEnVivo } from "../../lib/enVivo";
import { BarraAvance, EtiquetaEntrega, RegistroTurnoCard, esUrgente } from "./comunTaller";
import type { Orden, ProductoOrden, Taller } from "../../data/modelo";

/** Nombre legible de cada taller. */
export const nombreTaller: Record<Taller, string> = {
  diseno: "Diseño",
  sublimacion: "Sublimación",
  corte: "Corte",
  costura: "Costura",
  bordado: "Bordado",
};

export type TallerConDashboard = "sublimacion" | "corte" | "costura";

const CONFIG: Record<TallerConDashboard, { verbo: string; participio: string; archivoFinal: boolean }> = {
  sublimacion: { verbo: "sublimaste", participio: "sublimadas", archivoFinal: true },
  corte: { verbo: "cortaste", participio: "cortadas", archivoFinal: true },
  costura: { verbo: "cosiste", participio: "cosidas", archivoFinal: false },
};

interface Trabajo {
  orden: Orden;
  producto: ProductoOrden;
  estado: "pending" | "in-progress";
  enEspera?: Taller;
  hechas: number;
  faltan: number;
  /** null = este taller no usa archivo final o Diseño no aplica. */
  conArchivo: boolean | null;
  /** Tipos de error de diseño abiertos (el producto regresó a Diseño). */
  errores: string[];
}

export default function DashboardTaller({ taller }: { taller: TallerConDashboard }) {
  // Solo órdenes activas: las canceladas no se trabajan.
  const ordenes = useOrdenesTaller();
  const archivos = useArchivosProduccion();
  const errores = useErroresDiseno();
  const cfg = CONFIG[taller];

  useCambiosEnVivo(`inicio-${taller}`, [{ tabla: "archivos_produccion" }, { tabla: "errores_diseno" }], (tablas) => {
    if (tablas.has("archivos_produccion")) void archivos.recargar();
    if (tablas.has("errores_diseno")) void errores.recargar();
  });

  const trabajos: Trabajo[] = ordenes.flatMap((orden) =>
    orden.productos
      .filter((p) => p.talleres.includes(taller) && (p.progreso[taller] ?? "pending") !== "completed")
      .map((producto) => {
        const anteriores = producto.talleres.slice(0, producto.talleres.indexOf(taller));
        const hechas = producto.piezasTaller?.[taller] ?? 0;
        const usaArchivo = cfg.archivoFinal && archivos.disponible && producto.talleres.includes("diseno");
        return {
          orden,
          producto,
          estado: (producto.progreso[taller] === "in-progress" ? "in-progress" : "pending") as Trabajo["estado"],
          enEspera: anteriores.find((t) => producto.progreso[t] !== "completed"),
          hechas,
          faltan: Math.max(producto.cantidad - hechas, 0),
          conArchivo: usaArchivo
            ? todosDelGrupo(archivos.porDetalle, idsGrupoDiseno(orden, producto)).some((a) => a.talleres.includes(taller as "sublimacion" | "corte"))
            : null,
          errores: errores.disponible ? errores.abiertos(producto.id).map((e) => textoTipoError(e.tipo)) : [],
        };
      })
  );

  const porFecha = (a: Trabajo, b: Trabajo) => (a.orden.fechaEntrega || "9999").localeCompare(b.orden.fechaEntrega || "9999");
  const listos = trabajos
    .filter((t) => !t.enEspera)
    .sort((a, b) => Number(b.estado === "in-progress") - Number(a.estado === "in-progress") || porFecha(a, b));
  const enEspera = trabajos.filter((t) => t.enEspera).sort(porFecha);
  const enProceso = listos.filter((t) => t.estado === "in-progress");
  const piezasPorHacer = listos.reduce((s, t) => s + t.faltan, 0);
  const urgentes = trabajos.filter((t) => esUrgente(t.orden.fechaEntrega)).length;
  const sinArchivo = listos.filter((t) => t.conArchivo === false);

  return (
    <>
      <RegistroTurnoCard verbo={cfg.verbo} />

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
        <StatCard
          title="Listos para empezar"
          value={listos.length - enProceso.length}
          icon={Sparkles}
          color="primary"
          footer={`${enEspera.length} todavía en otro taller`}
        />
        <StatCard title="En proceso" value={enProceso.length} icon={PlayCircle} color="warning" footer="Ya se empezaron" />
        <StatCard title="Piezas por hacer" value={piezasPorHacer.toLocaleString("es-MX")} icon={Layers} color="success" footer="De lo que ya llegó al taller" />
        <StatCard title="Urgentes" value={urgentes} icon={Siren} color="danger" footer="Entregan en 3 días o menos, o vencidos" />
      </div>

      {sinArchivo.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-status-pending-text" /> Antes de empezar
            </CardTitle>
          </CardHeader>
          <CardContent className="text-sm">
            <p className="flex items-start gap-2">
              <FileX2 className="mt-0.5 w-4 h-4 shrink-0 text-muted-foreground" />
              <span>
                {sinArchivo.length} trabajo(s) sin el archivo final de Diseño para {nombreTaller[taller]}: pídelo antes de empezar (
                {sinArchivo.map((t) => t.orden.numero).join(", ")}).
              </span>
            </p>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-primary" /> Qué sigue
          </CardTitle>
          <Link to={`/talleres/${taller}`} className="text-sm text-primary hover:underline font-medium">
            Ver tablero →
          </Link>
        </CardHeader>
        <CardContent className="space-y-3">
          {listos.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-8 text-center text-muted-foreground">
              <Inbox className="w-8 h-8" />
              <p>
                {enEspera.length
                  ? `No hay nada listo en ${nombreTaller[taller]}; lo que sigue está en otro taller.`
                  : `No hay trabajos pendientes en ${nombreTaller[taller]}.`}
              </p>
            </div>
          ) : (
            listos.map((t) => <FilaTrabajo key={t.producto.id} t={t} taller={taller} participio={cfg.participio} />)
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
                  {t.errores.length > 0 ? (
                    <span className="rounded px-2 py-0.5 text-xs bg-status-pending-bg text-status-pending-text">
                      Regresó a Diseño: {t.errores.join(", ").toLowerCase()}
                    </span>
                  ) : (
                    <span className="rounded px-2 py-0.5 text-xs bg-secondary text-muted-foreground border border-border">
                      Está en {nombreTaller[t.enEspera!]}
                    </span>
                  )}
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

function FilaTrabajo({ t, taller, participio }: { t: Trabajo; taller: TallerConDashboard; participio: string }) {
  const datos = [t.producto.talla && `Talla ${t.producto.talla}`, t.producto.color && `Color ${t.producto.color}`].filter(Boolean).join(" · ");
  return (
    <div className="flex items-start gap-3 rounded-lg border border-border p-3">
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{t.orden.numero}</span>
          <span className="text-sm text-muted-foreground truncate">
            {t.producto.cantidad} × {t.producto.nombre} · {t.orden.cliente}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {t.estado === "in-progress" ? (
            <span className="rounded-full px-2 py-0.5 text-xs font-medium bg-status-in-progress-bg text-status-in-progress-text">En proceso</span>
          ) : (
            <span className="rounded-full px-2 py-0.5 text-xs font-medium bg-status-completed-bg text-status-completed-text">Listo para empezar</span>
          )}
          <EtiquetaEntrega fecha={t.orden.fechaEntrega} />
          {t.conArchivo === true && (
            <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs bg-secondary text-foreground">
              <FileCheck2 className="w-3 h-3 text-primary" /> Archivo final listo
            </span>
          )}
          {t.conArchivo === false && (
            <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs bg-status-pending-bg text-status-pending-text">
              <FileX2 className="w-3 h-3" /> Falta el archivo final
            </span>
          )}
        </div>
        {(datos || t.producto.notas) && (
          <p className="text-sm text-muted-foreground">
            {datos}
            {datos && t.producto.notas ? " · " : ""}
            {t.producto.notas}
          </p>
        )}
        <BarraAvance hechas={t.hechas} total={t.producto.cantidad} participio={participio} />
      </div>
      <Link
        to={`/talleres/${taller}`}
        className="mt-1 shrink-0 rounded p-1 text-muted-foreground hover:bg-secondary hover:text-foreground"
        aria-label={`Ver ${t.orden.numero} en el tablero`}
      >
        <ArrowRight className="w-4 h-4" />
      </Link>
    </div>
  );
}
