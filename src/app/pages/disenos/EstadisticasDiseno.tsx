/**
 * EstadisticasDiseno.tsx — Rondas de aprobación del diseño (ruta /disenos/estadisticas).
 *
 * Del periodo elegido (por fecha en que se aprobó): productos aprobados, rondas
 * promedio hasta la aprobación (cada versión que vio el cliente es una ronda), % aprobado
 * a la primera, días desde el primer boceto hasta la aprobación y horas que tarda el
 * cliente en responder. Desglose por diseñador, vendedor y cliente, los cambios que
 * más se piden y los bocetos que esperan respuesta (en rojo los de más de 48 h).
 * Cada usuario ve lo de las órdenes que puede ver; el admin primario puede mandar los
 * avisos de 48 h en ese momento (también salen solos cada hora).
 *
 * Además (sql/diseno_marcas_errores_tiempos.sql): retrabajo — errores que reportaron los
 * talleres desde la tableta, por diseñador, tipo y taller — y las horas reales del
 * cronómetro por diseñador y por diseño contra el cargo de desarrollo cobrado.
 *
 * Calificación del cliente (sql/diseno_calificacion_cliente.sql): estrellas que dio al
 * aprobar desde el enlace, por diseñador (quien subió la versión) y sus comentarios.
 */
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { AlarmClock, AlertTriangle, BellRing, CheckCircle2, Clock, Repeat, Timer } from "lucide-react";
import StatCard from "../../components/StatCard";
import Esqueleto from "../../components/Esqueleto";
import { Card, CardContent, CardHeader, CardTitle } from "../../components/Card";
import { Button } from "../../components/ui/button";
import { useAuth } from "../../context/AuthContext";
import { rutaOrden } from "../../utils/permissions";
import { supabase } from "../../lib/supabase";
import { fechaISO, hoyISO } from "../../lib/fechas";
import { tiempoRelativo } from "../../lib/notificaciones";
import {
  HORAS_SIN_RESPUESTA,
  cargarEstadisticasDiseno,
  cargarRetrabajoTiempo,
  textoEspera,
  type EstadisticasDiseno as Datos,
  type RetrabajoTiempo,
} from "../../lib/estadisticasDiseno";
import { NOMBRE_TALLER_ERROR, textoTipoError, type TallerErrorDiseno } from "../../lib/erroresDiseno";
import { pesos } from "../../lib/parametrosDiseno";
import { cargarEfectoChecklist, type EfectoChecklist } from "../../lib/checklistBoceto";
import {
  cargarCalificaciones,
  cargarMotivosRechazo,
  textoEstrellas,
  type CalificacionesDiseno,
  type MotivosRechazoStats,
} from "../../lib/estadisticasDiseno";
import { cargarCalibracionPuntadas, textoBase, type CalibracionPuntadas } from "../../lib/estimadoPuntadas";
import { textoMotivo } from "../../lib/disenos";

type Periodo = "mes" | "mes_pasado" | "90" | "anio" | "personalizado";

function rango(p: Periodo): [string, string] {
  const hoy = new Date();
  if (p === "mes") return [fechaISO(new Date(hoy.getFullYear(), hoy.getMonth(), 1)), hoyISO()];
  if (p === "mes_pasado")
    return [fechaISO(new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1)), fechaISO(new Date(hoy.getFullYear(), hoy.getMonth(), 0))];
  if (p === "anio") return [fechaISO(new Date(hoy.getFullYear(), 0, 1)), hoyISO()];
  const d = new Date(hoy);
  d.setDate(d.getDate() - 89);
  return [fechaISO(d), hoyISO()];
}

const n = (v: number | null | undefined, sufijo = "") => (v === null || v === undefined ? "—" : `${v.toLocaleString("es-MX")}${sufijo}`);
const control = "px-3 py-2 bg-secondary rounded-lg border border-transparent focus:border-primary focus:outline-none text-sm";

export default function EstadisticasDiseno() {
  const { user } = useAuth();
  const [periodo, setPeriodo] = useState<Periodo>("90");
  const [[desde, hasta], setRango] = useState<[string, string]>(rango("90"));
  const [datos, setDatos] = useState<Datos | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [rt, setRt] = useState<RetrabajoTiempo | null>(null);
  const [efecto, setEfecto] = useState<{ con: EfectoChecklist; sin: EfectoChecklist } | null>(null);
  const [motivos, setMotivos] = useState<MotivosRechazoStats | null>(null);
  const [calibracion, setCalibracion] = useState<CalibracionPuntadas | null>(null);
  const [calificaciones, setCalificaciones] = useState<CalificacionesDiseno | null>(null);

  useEffect(() => {
    if (periodo !== "personalizado") setRango(rango(periodo));
  }, [periodo]);

  const cargar = async () => {
    if (!desde || !hasta || hasta < desde) return;
    setCargando(true);
    // Retrabajo y tiempos van aparte: si falla (o falta la migración), lo demás se ve igual.
    void cargarRetrabajoTiempo(desde, hasta)
      .then(setRt)
      .catch(() => setRt(null));
    // ¿El checklist antes de enviar bajó los cambios y los errores? (sql/diseno_checklist_boceto.sql)
    void cargarEfectoChecklist(desde, hasta)
      .then(setEfecto)
      .catch(() => setEfecto(null));
    // Por qué piden cambios los clientes (sql/diseno_motivos_rechazo.sql).
    void cargarMotivosRechazo(desde, hasta).then(setMotivos);
    // Estimado de puntadas contra el ponchado real (sql/diseno_estimado_puntadas.sql).
    void cargarCalibracionPuntadas().then(setCalibracion);
    // Estrellas que dio el cliente al aprobar (sql/diseno_calificacion_cliente.sql).
    void cargarCalificaciones(desde, hasta).then(setCalificaciones);
    try {
      setDatos(await cargarEstadisticasDiseno(desde, hasta));
      setError(null);
    } catch (err: any) {
      setError(
        ["PGRST202", "42883"].includes(err?.code)
          ? "Falta aplicar el script sql/diseno_biblioteca_fichas.sql en la base de datos."
          : err?.message ?? "Error desconocido"
      );
    } finally {
      setCargando(false);
    }
  };

  useEffect(() => {
    void cargar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [desde, hasta]);

  const enviarAvisos = async () => {
    setEnviando(true);
    try {
      const { data, error } = await supabase.rpc("enviar_recordatorios_bocetos");
      if (error) throw error;
      toast.success(Number(data) ? `Se mandaron ${data} aviso(s) a los vendedores` : "No había avisos pendientes");
    } catch (err: any) {
      toast.error("No se pudieron mandar los avisos", { description: err?.message });
    } finally {
      setEnviando(false);
    }
  };

  const r = datos?.resumen;
  const dist = [1, 2, 3, 4].map((k) => ({ k, v: datos?.distribucion?.find((d) => d.rondas === k)?.productos ?? 0 }));
  const maxDist = Math.max(1, ...dist.map((d) => d.v));
  const esperando = datos?.esperando ?? [];

  return (
    <div className="p-6 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1>Estadísticas de diseño</h1>
          <p className="text-muted-foreground mt-1">
            Cuántas rondas de boceto necesita cada diseño hasta que el cliente lo aprueba y cuánto tarda en responder.
          </p>
        </div>
        {user?.rol === "admin_primario" && (
          <Button variant="outline" className="gap-2" onClick={enviarAvisos} disabled={enviando}>
            <BellRing className="w-4 h-4" /> {enviando ? "Enviando…" : "Mandar avisos de 48 h ahora"}
          </Button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <select aria-label="Periodo" value={periodo} onChange={(e) => setPeriodo(e.target.value as Periodo)} className={control}>
          <option value="mes">Este mes</option>
          <option value="mes_pasado">Mes pasado</option>
          <option value="90">Últimos 90 días</option>
          <option value="anio">Este año</option>
          <option value="personalizado">Personalizado</option>
        </select>
        {periodo === "personalizado" && (
          <>
            <input type="date" aria-label="Desde" value={desde} max={hasta} onChange={(e) => setRango([e.target.value, hasta])} className={control} />
            <span className="text-muted-foreground text-sm">a</span>
            <input type="date" aria-label="Hasta" value={hasta} min={desde} max={hoyISO()} onChange={(e) => setRango([desde, e.target.value])} className={control} />
          </>
        )}
        <span className="text-xs text-muted-foreground">Por fecha de aprobación. Ronda = cada versión que vio el cliente.</span>
      </div>

      {error ? (
        <Card>
          <CardContent className="py-10 text-center text-muted-foreground">{error}</CardContent>
        </Card>
      ) : (
        <Esqueleto activo={cargando && !datos}>
          <div className="space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
              <StatCard
                title="Diseños aprobados"
                value={n(r?.aprobados)}
                icon={CheckCircle2}
                color="success"
                footer={<span className="text-xs text-muted-foreground">{n(r?.versiones_subidas)} versiones subidas en el periodo</span>}
              />
              <StatCard
                title="Rondas promedio hasta aprobar"
                value={n(r?.rondas_promedio)}
                icon={Repeat}
                footer={<span className="text-xs text-muted-foreground">{n(r?.primera_ronda_pct, " %")} aprobados a la primera</span>}
              />
              <StatCard
                title="Respuesta del cliente"
                value={r?.horas_respuesta_cliente == null ? "—" : textoEspera(Math.round(r.horas_respuesta_cliente))}
                icon={Timer}
                color="warning"
                footer={
                  <span className="text-xs text-muted-foreground">
                    promedio desde que se le envía · {n(r?.cambios_pedidos)} veces pidió cambios
                  </span>
                }
              />
              <StatCard
                title="Del primer boceto a la aprobación"
                value={r?.dias_hasta_aprobacion == null ? "—" : `${r.dias_hasta_aprobacion} días`}
                icon={Clock}
                footer={
                  <span className="text-xs text-muted-foreground">
                    {n(r?.esperando)} esperando respuesta · {n(r?.esperando_48h)} con más de {HORAS_SIN_RESPUESTA} h
                  </span>
                }
              />
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <Card>
                <CardHeader>
                  <CardTitle>Rondas hasta la aprobación</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  {(r?.aprobados ?? 0) === 0 ? (
                    <p className="text-sm text-muted-foreground">Sin diseños aprobados en el periodo.</p>
                  ) : (
                    dist.map(({ k, v }) => {
                      const pct = r?.aprobados ? Math.round((100 * v) / r.aprobados) : 0;
                      return (
                        <div key={k} className="grid grid-cols-[6.5rem_1fr_5.5rem] items-center gap-3 text-sm" title={`${v} producto(s) · ${pct} %`}>
                          <span className="text-muted-foreground">{k === 4 ? "4 o más" : `${k} ronda${k > 1 ? "s" : ""}`}</span>
                          <div className="h-5 rounded-sm bg-secondary/60">
                            <div className="h-full rounded-r bg-primary transition-[width]" style={{ width: `${(100 * v) / maxDist}%`, minWidth: v ? 4 : 0 }} />
                          </div>
                          <span className="tabular-nums text-right">
                            {v} <span className="text-muted-foreground">({pct} %)</span>
                          </span>
                        </div>
                      );
                    })
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <AlarmClock className="w-5 h-5 text-primary" /> Esperando respuesta del cliente
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  {esperando.length === 0 ? (
                    <p className="text-sm text-muted-foreground">Ningún boceto pendiente de respuesta.</p>
                  ) : (
                    <ul className="divide-y divide-border">
                      {esperando.slice(0, 12).map((e) => {
                        const tarde = e.horas >= HORAS_SIN_RESPUESTA;
                        return (
                          <li key={e.id} className="py-2 flex flex-wrap items-center justify-between gap-2 text-sm">
                            <div className="min-w-0">
                              <Link to={user ? rutaOrden(user.rol, e.orden_id) : `/ordenes/${e.orden_id}`} className="font-medium hover:underline">
                                {e.folio}
                              </Link>{" "}
                              · {e.cliente}
                              <p className="text-xs text-muted-foreground truncate">
                                {e.producto} · v{e.version}
                                {e.vendedor ? ` · ${e.vendedor}` : ""}
                              </p>
                            </div>
                            <span
                              className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                                tarde ? "bg-status-pending-bg text-status-pending-text" : "bg-secondary text-muted-foreground"
                              }`}
                            >
                              {tarde && <AlarmClock className="inline w-3 h-3 mr-1 -mt-0.5" />}
                              {textoEspera(e.horas)}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  {esperando.length > 12 && <p className="text-xs text-muted-foreground mt-2">y {esperando.length - 12} más.</p>}
                </CardContent>
              </Card>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-6">
              <Tabla
                titulo="Por diseñador"
                columnas={["Diseñador", "Aprobados", "Rondas prom.", "A la primera", "Versiones", ...(calificaciones ? ["Calificación"] : [])]}
                filas={(datos?.por_disenador ?? []).map((d) => {
                  const c = calificaciones?.porDisenador.find((x) => x.nombre === d.nombre);
                  return [
                    d.nombre,
                    n(d.aprobados),
                    n(d.rondas_promedio),
                    n(d.primera_ronda_pct, " %"),
                    n(d.versiones_subidas),
                    ...(calificaciones ? [c ? `${c.promedio.toFixed(1)} ★ (${c.n})` : "—"] : []),
                  ];
                })}
              />
              <Tabla
                titulo="Por vendedor"
                columnas={["Vendedor", "Respuestas", "Tarda el cliente", `+${HORAS_SIN_RESPUESTA} h hoy`]}
                filas={(datos?.por_vendedor ?? []).map((v) => [
                  v.nombre,
                  n(v.respuestas),
                  v.horas_respuesta == null ? "—" : textoEspera(Math.round(v.horas_respuesta)),
                  n(v.esperando_48h),
                ])}
              />
              <Tabla
                titulo="Clientes con más rondas"
                columnas={["Cliente", "Aprobados", "Rondas prom.", "Máx."]}
                filas={(datos?.por_cliente ?? []).map((c) => [c.cliente, n(c.aprobados), n(c.rondas_promedio), n(c.max_rondas)])}
              />
            </div>

            {calificaciones && calificaciones.calificadas + calificaciones.sinCalificar > 0 && (
              <SeccionCalificaciones c={calificaciones} rutaDe={(id) => (user ? rutaOrden(user.rol, id) : `/ordenes/${id}`)} />
            )}

            {rt && <SeccionRetrabajoTiempo rt={rt} />}

            {efecto && efecto.con.enviados + efecto.sin.enviados > 0 && <SeccionChecklist efecto={efecto} />}

            {motivos && motivos.rechazos > 0 && <SeccionMotivos m={motivos} />}

            {calibracion && (calibracion.comparaciones.length > 0 || calibracion.muestras > 0) && <SeccionPuntadas c={calibracion} />}

            {(datos?.ultimos_cambios?.length ?? 0) > 0 && (
              <Card>
                <CardHeader>
                  <CardTitle>Cambios que pidieron los clientes</CardTitle>
                </CardHeader>
                <CardContent>
                  <ul className="divide-y divide-border">
                    {datos!.ultimos_cambios!.map((c, i) => (
                      <li key={i} className="py-2 text-sm">
                        <p>
                          <span className="font-medium">{c.folio}</span> · {c.cliente} · v{c.version}{" "}
                          <span className="text-xs text-muted-foreground">{tiempoRelativo(c.fecha)}</span>
                        </p>
                        <p className="text-muted-foreground whitespace-pre-line">“{c.cambios}”</p>
                      </li>
                    ))}
                  </ul>
                </CardContent>
              </Card>
            )}
          </div>
        </Esqueleto>
      )}
    </div>
  );
}

/** Estrellas que dio el cliente al aprobar: promedio, distribución, por diseñador y comentarios. */
function SeccionCalificaciones({ c, rutaDe }: { c: CalificacionesDiseno; rutaDe: (ordenId: string) => string }) {
  const max = Math.max(1, ...c.distribucion.map((x) => x.n));
  const total = c.calificadas + c.sinCalificar;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Calificación de los clientes</CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
          <p>
            <span className="text-3xl font-semibold tabular-nums">{c.promedio == null ? "—" : c.promedio.toFixed(1)}</span>
            <span className="text-muted-foreground"> de 5</span>
          </p>
          <p className="text-sm text-muted-foreground">
            {c.calificadas} {c.calificadas === 1 ? "diseño calificado" : "diseños calificados"}
            {total > 0 ? ` · ${Math.round((100 * c.calificadas) / total)} % de los aprobados desde el enlace` : ""}
            {c.sinCalificar > 0 ? ` (${c.sinCalificar} sin calificar)` : ""}
          </p>
        </div>
        {c.calificadas > 0 && (
          <ul className="space-y-1.5" aria-label="Calificaciones por estrellas">
            {c.distribucion.map((x) => (
              <li key={x.estrellas} className="grid grid-cols-[5.5rem_1fr_2.5rem] items-center gap-3 text-sm">
                <span className="text-amber-500 tracking-wider" aria-label={`${x.estrellas} estrellas`}>
                  {textoEstrellas(x.estrellas)}
                </span>
                <span className="h-3 rounded-r bg-secondary" title={`${x.estrellas} estrellas: ${x.n}`}>
                  <span className="block h-full rounded-r bg-primary" style={{ width: `${(x.n / max) * 100}%` }} />
                </span>
                <span className="text-right tabular-nums font-medium">{x.n}</span>
              </li>
            ))}
          </ul>
        )}
        <div className="grid gap-5 lg:grid-cols-2">
          <TablaSimple
            titulo="Por diseñador (quien subió la versión aprobada)"
            columnas={["Diseñador", "Promedio", "Calificados", "1–2 ★"]}
            filas={c.porDisenador.map((x) => [x.nombre, `${x.promedio.toFixed(1)} ★`, String(x.n), String(x.bajas)])}
          />
          <div className="min-w-0">
            <p className="mb-2 text-sm font-medium">Últimas calificaciones</p>
            {c.ultimas.length === 0 ? (
              <p className="text-sm text-muted-foreground">Sin datos.</p>
            ) : (
              <ul className="divide-y divide-border">
                {c.ultimas.map((u) => (
                  <li key={`${u.folio}-${u.version}-${u.fecha}`} className="py-2 text-sm">
                    <p className="flex flex-wrap items-center gap-x-2">
                      <span className="text-amber-500 tracking-wider" aria-label={`${u.estrellas} de 5 estrellas`}>
                        {textoEstrellas(u.estrellas)}
                      </span>
                      <Link to={rutaDe(u.ordenId)} className="font-medium hover:underline">
                        {u.folio}
                      </Link>
                      <span className="text-muted-foreground">
                        · {u.cliente} · {u.disenador}
                      </span>
                      <span className="text-xs text-muted-foreground">{tiempoRelativo(u.fecha)}</span>
                    </p>
                    {u.comentario && <p className="text-muted-foreground whitespace-pre-line">“{u.comentario}”</p>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

/** Estimado de puntadas contra el ponchado real (no depende del periodo). */
function SeccionPuntadas({ c }: { c: CalibracionPuntadas }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Estimado de puntadas vs. ponchado real</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Base del estimado: {textoBase(c)}
          {c.muestras >= 3 && c.base !== c.baseInicial ? ` (empezó en ${c.baseInicial})` : ""}.
          {c.errorMedianoPct != null ? ` El estimado se equivoca típicamente ${Math.round(c.errorMedianoPct)} % (mediana).` : ""}
        </p>
        {c.comparaciones.length > 0 && (
          <TablaSimple
            titulo="Últimos logos con estimado y ponchado"
            columnas={["Logo", "Estimado", "Real", "Diferencia"]}
            filas={c.comparaciones.map((x) => [
              `${x.nombre} · ${x.cliente}`,
              x.estimado.toLocaleString("es-MX"),
              x.real.toLocaleString("es-MX"),
              `${x.diferenciaPct > 0 ? "+" : ""}${x.diferenciaPct} %`,
            ])}
          />
        )}
      </CardContent>
    </Card>
  );
}

/** Por qué pidieron cambios: barras por motivo y tablas por diseñador y por cliente. */
function SeccionMotivos({ m }: { m: MotivosRechazoStats }) {
  const max = Math.max(1, ...m.porMotivo.map((x) => x.n));
  const principales = (motivos: Record<string, number>) =>
    Object.entries(motivos)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([k, n]) => `${textoMotivo(k)} (${n})`)
      .join(", ") || "—";
  return (
    <Card>
      <CardHeader>
        <CardTitle>Por qué piden cambios</CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        <p className="text-sm text-muted-foreground">
          {m.rechazos} vez(es) pidieron cambios en el periodo
          {m.sinMotivo > 0 ? ` · ${m.sinMotivo} sin motivo (registradas antes de pedirlo)` : ""}. Un cambio puede tener varios motivos.
        </p>
        {m.porMotivo.length > 0 && (
          <ul className="space-y-1.5" aria-label="Cambios por motivo">
            {m.porMotivo.map((x) => (
              <li key={x.motivo} className="grid grid-cols-[10rem_1fr_2.5rem] items-center gap-3 text-sm">
                <span className="truncate">{textoMotivo(x.motivo)}</span>
                <span className="h-3 rounded-r bg-secondary" title={`${textoMotivo(x.motivo)}: ${x.n}`}>
                  <span className="block h-full rounded-r bg-primary" style={{ width: `${(x.n / max) * 100}%` }} />
                </span>
                <span className="text-right tabular-nums font-medium">{x.n}</span>
              </li>
            ))}
          </ul>
        )}
        <div className="grid gap-5 lg:grid-cols-2">
          <TablaSimple
            titulo="Por diseñador (quien subió la versión)"
            columnas={["Diseñador", "Cambios", "Motivos más comunes"]}
            filas={m.porDisenador.map((x) => [x.nombre, String(x.rechazos), principales(x.motivos)])}
          />
          <TablaSimple
            titulo="Clientes que más cambios piden"
            columnas={["Cliente", "Cambios", "Motivos más comunes"]}
            filas={m.porCliente.map((x) => [x.cliente, String(x.rechazos), principales(x.motivos)])}
          />
        </div>
      </CardContent>
    </Card>
  );
}

/** Bocetos con y sin checklist: aprobados a la primera y errores de taller por producto. */
function SeccionChecklist({ efecto }: { efecto: { con: EfectoChecklist; sin: EfectoChecklist } }) {
  const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : "—");
  const porProducto = (e: EfectoChecklist) => (e.productos > 0 ? (e.errores / e.productos).toFixed(2) : "—");
  const fila = (titulo: string, e: EfectoChecklist) => [
    titulo,
    String(e.enviados),
    pct(e.aprobados, e.aprobados + e.conCambios),
    pct(e.conCambios, e.aprobados + e.conCambios),
    porProducto(e),
  ];
  return (
    <Card>
      <CardHeader>
        <CardTitle>Checklist antes de enviar</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr>
                {["Bocetos", "Enviados", "Aprobados", "Regresaron con cambios", "Errores de taller por producto"].map((c) => (
                  <th key={c} className="py-1.5 pr-3 font-medium">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[fila("Con checklist", efecto.con), fila("Sin checklist", efecto.sin)].map((f) => (
                <tr key={f[0]} className="border-t border-border">
                  {f.map((v, i) => (
                    <td key={i} className={`py-1.5 pr-3 ${i === 0 ? "font-medium" : ""}`}>
                      {v}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-muted-foreground">
          «Sin checklist» son los bocetos de antes de usarlo o los que el administrador mandó sin él. Aprobados y con cambios se cuentan
          sobre los bocetos que ya tienen respuesta; los errores son los que reportaron los talleres (sin los descartados) en productos ya
          aprobados.
        </p>
      </CardContent>
    </Card>
  );
}

function Tabla({ titulo, columnas, filas }: { titulo: string; columnas: string[]; filas: string[][] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{titulo}</CardTitle>
      </CardHeader>
      <CardContent>
        {filas.length === 0 ? (
          <p className="text-sm text-muted-foreground">Sin datos en el periodo.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-muted-foreground">
                  {columnas.map((c, i) => (
                    <th key={c} className={`pb-2 align-bottom text-xs font-medium leading-tight ${i ? "pl-3 text-right" : "pr-3"}`}>
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filas.map((f, i) => (
                  <tr key={i}>
                    {f.map((v, j) => (
                      <td key={j} className={`py-2 ${j ? "pl-3 text-right tabular-nums whitespace-nowrap" : "pr-3 min-w-32"}`}>
                        {v}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

const horas = (h: number | null | undefined) => (h === null || h === undefined ? "—" : `${h.toLocaleString("es-MX")} h`);

/** Retrabajo (errores reportados por los talleres) y horas del cronómetro. */
function SeccionRetrabajoTiempo({ rt }: { rt: RetrabajoTiempo }) {
  const e = rt.errores;
  const t = rt.tiempo;
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-status-pending" /> Retrabajo: errores que reportó el taller
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {e.total === 0 ? (
            <p className="text-sm text-muted-foreground">Ningún taller reportó errores de diseño en el periodo.</p>
          ) : (
            <>
              <p className="text-sm">
                <strong className="tabular-nums">{e.total}</strong> error(es) reportado(s)
                {e.abiertos ? (
                  <>
                    {" · "}
                    <span className="text-status-pending-text font-medium">{e.abiertos} sin corregir</span>
                  </>
                ) : null}
                {e.horas_resolver != null && <span className="text-muted-foreground"> · se corrigen en {textoEspera(Math.round(e.horas_resolver))} en promedio</span>}
                <span className="text-muted-foreground"> · no cuentan los descartados por el administrador.</span>
              </p>
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <TablaSimple
                  titulo="Por diseñador"
                  columnas={["Diseñador", "Errores", "Abiertos"]}
                  filas={e.por_disenador.map((d) => [d.nombre, n(d.errores), n(d.abiertos)])}
                />
                <TablaSimple titulo="Por tipo" columnas={["Qué falló", "Errores"]} filas={e.por_tipo.map((x) => [textoTipoError(x.tipo), n(x.errores)])} />
                <TablaSimple
                  titulo="Por taller que lo detectó"
                  columnas={["Taller", "Errores"]}
                  filas={e.por_taller.map((x) => [NOMBRE_TALLER_ERROR[x.taller as TallerErrorDiseno] ?? x.taller, n(x.errores)])}
                />
              </div>
              <ul className="divide-y divide-border">
                {e.recientes.map((x) => (
                  <li key={x.id} className="py-2 text-sm">
                    <p>
                      <Link to={`/talleres/diseno/orden/${x.orden_id}`} className="font-medium hover:underline">
                        {x.folio}
                      </Link>{" "}
                      · {x.producto} · {NOMBRE_TALLER_ERROR[x.taller as TallerErrorDiseno] ?? x.taller}: {textoTipoError(x.tipo).toLowerCase()}{" "}
                      <span className="text-xs text-muted-foreground">
                        {tiempoRelativo(x.fecha)} · {x.disenador}
                      </span>
                    </p>
                    {x.descripcion && <p className="text-muted-foreground">“{x.descripcion}”</p>}
                    <p className={`text-xs ${x.estado === "abierto" ? "text-status-pending-text font-medium" : "text-muted-foreground"}`}>
                      {x.estado === "abierto" ? "Sin corregir" : `Corregido${x.solucion ? `: ${x.solucion}` : ""}`}
                    </p>
                  </li>
                ))}
              </ul>
            </>
          )}
        </CardContent>
      </Card>

      {t && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Timer className="w-5 h-5 text-primary" /> Tiempo de diseño (cronómetro)
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {t.horas === 0 ? (
              <p className="text-sm text-muted-foreground">
                Nadie usó el cronómetro en el periodo. Se inicia y pausa desde cada tarjeta del Taller de Diseño.
              </p>
            ) : (
              <>
                <p className="text-sm">
                  <strong className="tabular-nums">{horas(t.horas)}</strong> registradas en el periodo.
                  <span className="text-muted-foreground"> Un tramo olvidado se corta solo a las 10 h.</span>
                </p>
                <div className="grid grid-cols-1 xl:grid-cols-[2fr_3fr] gap-6">
                  <TablaSimple
                    titulo="Por diseñador"
                    columnas={["Diseñador", "Horas", "Diseños", "Prom. por diseño"]}
                    filas={t.por_disenador.map((d) => [d.nombre, horas(d.horas), n(d.disenos), horas(d.promedio)])}
                  />
                  <TablaSimple
                    titulo="Diseños con más horas vs. cargo de desarrollo"
                    columnas={["Pedido / producto", "Horas", "Cargo", "Por hora"]}
                    filas={t.por_diseno.map((d) => [
                      `${d.folio} · ${d.producto}${d.cliente ? ` · ${d.cliente}` : ""}`,
                      horas(d.horas),
                      d.cargo == null ? "Sin cargo" : pesos(d.cargo),
                      d.por_hora == null ? "—" : pesos(d.por_hora),
                    ])}
                  />
                </div>
              </>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

/** Tabla sin tarjeta propia (va dentro de otra). */
function TablaSimple({ titulo, columnas, filas }: { titulo: string; columnas: string[]; filas: string[][] }) {
  return (
    <div className="min-w-0">
      <p className="mb-2 text-sm font-medium">{titulo}</p>
      {filas.length === 0 ? (
        <p className="text-sm text-muted-foreground">Sin datos.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-muted-foreground">
                {columnas.map((c, i) => (
                  <th key={c} className={`pb-2 align-bottom text-xs font-medium leading-tight ${i ? "pl-3 text-right" : "pr-3"}`}>
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filas.map((f, i) => (
                <tr key={i}>
                  {f.map((v, j) => (
                    <td key={j} className={`py-2 ${j ? "pl-3 text-right tabular-nums whitespace-nowrap" : "pr-3 min-w-32"}`}>
                      {v}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
