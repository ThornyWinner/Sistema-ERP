/**
 * DashboardDisenador.tsx — Inicio del diseñador: lo suyo primero.
 *
 *  - KPIs: lo que le toca hacer, urgentes por fecha de entrega, lo que espera al
 *    cliente (o al vendedor) y los diseños sin asignar que puede tomar.
 *  - «Te toca»: sus productos donde el siguiente paso es de Diseño (hacer el boceto,
 *    aplicar los cambios que pidió el cliente, la revisión técnica, subir el archivo final
 *    o completar), por
 *    fecha de entrega, con los comentarios del cliente a la vista.
 *  - «Esperando a otros»: bocetos sin enviar o sin respuesta y solicitudes con archivos
 *    faltantes, con las horas que llevan.
 *
 * «Suyos» = producto asignado a él en Diseño (produccion_taller.usuario_id). Se
 * actualiza en vivo igual que el tablero.
 */
import { Link } from "react-router";
import { AlarmClock, ArrowRight, FileQuestion, Hourglass, Inbox, PenTool, Siren, UserPlus } from "lucide-react";
import StatCard from "../StatCard";
import { Card, CardContent, CardHeader, CardTitle } from "../Card";
import BocetoMiniatura from "../disenos/BocetoMiniatura";
import { useAuth } from "../../context/AuthContext";
import { useErpData } from "../../context/ErpDataContext";
import { usePropuestasDiseno, type PropuestaDiseno } from "../../lib/disenos";
import { useRevisiones } from "../../lib/revisionDiseno";
import { FALTANTES, useSolicitudesDiseno } from "../../lib/solicitudDiseno";
import { SEMAFORO, diasParaEntrega, semaforoEntrega } from "../../lib/asignacionDiseno";
import { HORAS_SIN_RESPUESTA, horasEsperando, textoEspera } from "../../lib/estadisticasDiseno";
import { useCambiosEnVivo, useIdTallerDiseno } from "../../lib/enVivo";
import { talleresSinArchivoFinal, textoTalleres, useArchivosProduccion } from "../../lib/archivosProduccion";
import { useLogosOrden } from "../../lib/logosCliente";
import { estadoGrupoDiseno, gruposDisenoOrden, todosDelGrupo } from "../../lib/grupoDiseno";
import type { Orden, ProductoOrden } from "../../data/modelo";

type Paso = "boceto" | "cambios" | "revision" | "final" | "completar" | "por_enviar" | "cliente" | "archivos";

const PASOS: Record<Paso, { texto: string; clase: string }> = {
  cambios: { texto: "Aplicar cambios del cliente", clase: "bg-status-pending-bg text-status-pending-text" },
  boceto: { texto: "Hacer el boceto", clase: "bg-status-in-progress-bg text-status-in-progress-text" },
  revision: { texto: "Revisión técnica", clase: "bg-status-in-progress-bg text-status-in-progress-text" },
  final: { texto: "Subir archivo final", clase: "bg-status-in-progress-bg text-status-in-progress-text" },
  completar: { texto: "Listo para completar", clase: "bg-status-completed-bg text-status-completed-text" },
  por_enviar: { texto: "El vendedor no lo ha enviado", clase: "bg-secondary text-foreground" },
  cliente: { texto: "Esperando al cliente", clase: "bg-secondary text-foreground" },
  archivos: { texto: "Faltan archivos del cliente", clase: "bg-secondary text-foreground" },
};

/** Lo que le toca a Diseño, en orden de prioridad dentro de la misma fecha. */
const PRIORIDAD: Paso[] = ["cambios", "boceto", "revision", "final", "completar"];

interface Trabajo {
  orden: Orden;
  producto: ProductoOrden;
  ultima?: PropuestaDiseno;
  paso: Paso;
  detalle?: string;
  horas?: number | null;
}

export default function DashboardDisenador() {
  const { user } = useAuth();
  const { ordenes, refresh } = useErpData();
  const propuestas = usePropuestasDiseno();
  const revisiones = useRevisiones();
  const solicitudes = useSolicitudesDiseno();
  const archivosFinales = useArchivosProduccion();
  const logosOrden = useLogosOrden();
  const idDiseno = useIdTallerDiseno();

  useCambiosEnVivo(
    "inicio-disenador",
    [
      { tabla: "propuestas_diseno" },
      { tabla: "solicitudes_diseno" },
      { tabla: "revisiones_diseno" },
      { tabla: "archivos_produccion" },
      { tabla: "orden_detalle_logos" },
      ...(idDiseno ? [{ tabla: "produccion_taller", filtro: `taller_id=eq.${idDiseno}` }] : []),
    ],
    (tablas) => {
      if (tablas.has("propuestas_diseno")) void propuestas.recargar();
      if (tablas.has("solicitudes_diseno")) void solicitudes.recargar();
      if (tablas.has("revisiones_diseno")) void revisiones.recargar();
      if (tablas.has("archivos_produccion")) void archivosFinales.recargar();
      if (tablas.has("orden_detalle_logos")) void logosOrden.recargar();
      if (tablas.has("produccion_taller")) void refresh({ silencioso: true });
    }
  );

  // Un trabajo por prenda: las tallas de la misma prenda y color van juntas (lib/grupoDiseno.ts).
  const activos = ordenes
    .flatMap((orden) =>
      gruposDisenoOrden(orden, (id) => (propuestas.porDetalle.get(id)?.length ?? 0) > 0)
        .filter((g) => estadoGrupoDiseno(g.miembros) !== "completed")
        .map((g) => ({
          orden,
          producto: { ...g.principal, cantidad: g.cantidad } as ProductoOrden,
          ids: [g.principal.id, ...g.miembros.filter((m) => m.id !== g.principal.id).map((m) => m.id)],
        }))
    )
    .sort((a, b) => (a.orden.fechaEntrega || "9999").localeCompare(b.orden.fechaEntrega || "9999"));

  const mios = activos.filter(({ producto }) => producto.responsables?.diseno === user?.id);
  const sinAsignar = activos.filter(({ producto }) => !producto.responsables?.diseno);

  // Siguiente paso de cada producto mío.
  const trabajos: Trabajo[] = mios.map(({ orden, producto, ids }) => {
    const ultima = propuestas.porDetalle.get(producto.id)?.[0];
    const faltan = ids.map((id) => solicitudes.porDetalle.get(id)).find(Boolean)?.faltantes ?? [];
    const rev = revisiones.porDetalle.get(producto.id);
    const base = { orden, producto, ultima };
    if (!ultima) {
      return faltan.length > 0
        ? { ...base, paso: "archivos" as const, detalle: faltan.map((f) => FALTANTES[f].toLowerCase()).join(", ") }
        : { ...base, paso: "boceto" as const };
    }
    switch (ultima.estado) {
      case "rechazada":
        return { ...base, paso: "cambios" as const, detalle: ultima.respuestaComentarios ?? undefined };
      case "por_enviar":
        return { ...base, paso: "por_enviar" as const, horas: horasEsperando(ultima.subidaAt) };
      case "enviada":
        return { ...base, paso: "cliente" as const, horas: horasEsperando(ultima.enviadaAt) };
      default: {
        const revisado = revisiones.disponible ? !!rev?.completa && rev.propuestaId === ultima.id : true;
        if (!revisado) return { ...base, paso: "revision" as const };
        // Sin el archivo final de Sublimación, Corte o Bordado la BD no deja completar.
        const sinFinal = archivosFinales.disponible
          ? talleresSinArchivoFinal(producto.talleres, todosDelGrupo(archivosFinales.porDetalle, ids), todosDelGrupo(logosOrden.porDetalle, ids))
          : [];
        return sinFinal.length
          ? { ...base, paso: "final" as const, detalle: textoTalleres(sinFinal) }
          : { ...base, paso: "completar" as const };
      }
    }
  });

  const teToca = trabajos
    .filter((t) => PRIORIDAD.includes(t.paso))
    .sort(
      (a, b) =>
        (a.orden.fechaEntrega || "9999").localeCompare(b.orden.fechaEntrega || "9999") ||
        PRIORIDAD.indexOf(a.paso) - PRIORIDAD.indexOf(b.paso)
    );
  const esperando = trabajos.filter((t) => !PRIORIDAD.includes(t.paso));
  const urgentes = mios.filter(({ orden }) => ["rojo", "vencido"].includes(semaforoEntrega(orden.fechaEntrega))).length;
  const sinRespuesta = esperando.filter((t) => t.paso === "cliente" && (t.horas ?? 0) >= HORAS_SIN_RESPUESTA).length;

  const enlaceTablero = (filtro: string) => (
    <Link to={`/talleres/diseno?filtro=${filtro}`} className="text-primary hover:underline">
      Ver en el tablero →
    </Link>
  );

  return (
    <>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
        <StatCard
          title="Te toca"
          value={teToca.length}
          icon={PenTool}
          color="danger"
          footer={`${teToca.filter((t) => t.paso === "cambios").length} con cambios del cliente`}
        />
        <StatCard title="Urgentes" value={urgentes} icon={Siren} color="warning" footer="Entregan en 3 días o menos, o ya vencidos" />
        <StatCard
          title="Esperando a otros"
          value={esperando.length}
          icon={Hourglass}
          color="primary"
          footer={sinRespuesta ? `${sinRespuesta} sin respuesta en más de ${HORAS_SIN_RESPUESTA} h` : "Cliente, vendedor o archivos"}
        />
        <StatCard title="Sin asignar" value={sinAsignar.length} icon={UserPlus} color="success" footer={enlaceTablero("sin_asignar")} />
      </div>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="flex items-center gap-2">
            <PenTool className="w-5 h-5 text-primary" /> Te toca
          </CardTitle>
          <Link to="/talleres/diseno?filtro=mios" className="text-sm text-primary hover:underline font-medium">
            Mis diseños en el tablero →
          </Link>
        </CardHeader>
        <CardContent className="space-y-3">
          {teToca.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-8 text-center text-muted-foreground">
              <Inbox className="w-8 h-8" />
              <p>
                {mios.length === 0
                  ? sinAsignar.length
                    ? `No tienes diseños asignados. Hay ${sinAsignar.length} sin asignar en el tablero.`
                    : "No tienes diseños asignados."
                  : "Nada pendiente de tu parte: todo está con el cliente o el vendedor."}
              </p>
            </div>
          ) : (
            teToca.map((t) => <FilaTrabajo key={t.producto.id} t={t} />)
          )}
        </CardContent>
      </Card>

      {esperando.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Hourglass className="w-5 h-5 text-primary" /> Esperando a otros
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {esperando
              .sort((a, b) => (b.horas ?? 0) - (a.horas ?? 0))
              .map((t) => (
                <FilaTrabajo key={t.producto.id} t={t} />
              ))}
          </CardContent>
        </Card>
      )}
    </>
  );
}

function FilaTrabajo({ t }: { t: Trabajo }) {
  const semaforo = semaforoEntrega(t.orden.fechaEntrega);
  const atrasado = t.paso === "cliente" && (t.horas ?? 0) >= HORAS_SIN_RESPUESTA;
  return (
    <div className="flex items-start gap-3 rounded-lg border border-border p-3">
      {t.ultima ? (
        <BocetoMiniatura propuesta={t.ultima} className="h-14 w-14" />
      ) : (
        <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-md border border-dashed border-border text-muted-foreground">
          <FileQuestion className="w-5 h-5" />
        </div>
      )}
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <Link to={`/talleres/diseno/orden/${t.orden.id}`} className="font-medium text-primary hover:underline">
            {t.orden.numero}
          </Link>
          <span className="text-sm text-muted-foreground truncate">
            {t.producto.cantidad} × {t.producto.nombre} · {t.orden.cliente}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${PASOS[t.paso].clase}`}>
            {PASOS[t.paso].texto}
            {t.ultima && t.paso !== "boceto" ? ` · v${t.ultima.version}` : ""}
          </span>
          <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ${SEMAFORO[semaforo].clase}`}>
            <span className={`h-2 w-2 rounded-full ${SEMAFORO[semaforo].punto}`} aria-hidden />
            {SEMAFORO[semaforo].texto(diasParaEntrega(t.orden.fechaEntrega))}
          </span>
          {t.horas != null && (
            <span className={`inline-flex items-center gap-1 text-xs ${atrasado ? "font-medium text-status-pending-text" : "text-muted-foreground"}`}>
              <AlarmClock className="w-3 h-3" /> hace {textoEspera(t.horas)}
            </span>
          )}
        </div>
        {t.detalle && (
          <p className={`text-sm whitespace-pre-line ${t.paso === "cambios" ? "text-status-pending-text" : "text-muted-foreground"}`}>
            {t.paso === "cambios" ? `“${t.detalle}”` : t.paso === "final" ? `Falta el archivo para ${t.detalle}` : `Falta: ${t.detalle}`}
          </p>
        )}
      </div>
      <Link
        to={`/talleres/diseno/orden/${t.orden.id}`}
        className="mt-1 shrink-0 rounded p-1 text-muted-foreground hover:bg-secondary hover:text-foreground"
        aria-label={`Abrir la orden ${t.orden.numero}`}
      >
        <ArrowRight className="w-4 h-4" />
      </Link>
    </div>
  );
}
