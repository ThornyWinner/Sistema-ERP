/**
 * CargaTalleres.tsx — Carga actual de cada taller (ruta /produccion/carga).
 *
 * Por taller: lo que tiene en cola, su capacidad diaria (calculada con la tableta o con
 * lo terminado los últimos 30 días, o fijada a mano), en cuántos días hábiles se vacía
 * la cola y qué día. Con esto se calcula la fecha de entrega sugerida de cada orden nueva.
 * El admin primario fija capacidades y el colchón de días; el secundario solo consulta.
 *
 * Ver sql/carga_talleres.sql y lib/cargaTalleres.ts.
 */
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { CalendarClock, Factory, Gauge, RotateCcw, Save, Shield } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { formatFecha } from "../lib/fechas";
import {
  NOMBRE_TALLER,
  TEXTO_FUENTE,
  cargarCargaTalleres,
  guardarCapacidadManual,
  textoDias,
  type CargaTaller,
} from "../lib/cargaTalleres";
import { cargarParametrosProduccion, guardarParametrosProduccion, type ParametrosProduccion } from "../lib/costeo";
import StatCard from "../components/StatCard";
import { Card, CardContent, CardHeader, CardTitle } from "../components/Card";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../components/ui/table";

export default function CargaTalleres() {
  const { user } = useAuth();
  const puedeVer = user?.rol === "admin_primario" || user?.rol === "admin_secundario";
  const puedeEditar = user?.rol === "admin_primario";
  const [carga, setCarga] = useState<CargaTaller[]>([]);
  const [parametros, setParametros] = useState<ParametrosProduccion | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(true);

  const cargar = useCallback(async () => {
    try {
      const [c, p] = await Promise.all([cargarCargaTalleres(), cargarParametrosProduccion()]);
      setCarga(c);
      setParametros(p);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => {
    if (puedeVer) void cargar();
  }, [puedeVer, cargar]);

  if (!puedeVer) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="text-center">
          <Shield className="w-16 h-16 text-neutral-300 dark:text-neutral-600 mx-auto mb-4" />
          <h2 className="text-2xl mb-2">Acceso Restringido</h2>
          <p className="text-muted-foreground">Solo los administradores consultan la carga de los talleres</p>
        </div>
      </div>
    );
  }

  const conCapacidad = carga.filter((c) => c.capacidad != null);
  const masCargado = conCapacidad.reduce<CargaTaller | null>((a, c) => (!a || (c.dias_cola ?? 0) > (a.dias_cola ?? 0) ? c : a), null);
  const sinCapacidad = carga.filter((c) => c.capacidad == null && c.pendiente > 0);

  return (
    <div className="p-6 space-y-6">
      <div>
        <h1>Carga de talleres</h1>
        <p className="text-muted-foreground mt-1">
          Cuánto trabajo tiene cada taller y cuándo se desocupa; con esto se sugiere la fecha de entrega de cada orden nueva
        </p>
      </div>

      {error ? (
        <p className="rounded-lg bg-status-pending-bg px-4 py-3 text-sm text-status-pending-text">{error}</p>
      ) : cargando ? (
        <p className="py-12 text-center text-muted-foreground">Cargando…</p>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <StatCard
              title="Taller más cargado"
              value={masCargado ? NOMBRE_TALLER[masCargado.taller] ?? masCargado.taller : "—"}
              icon={Factory}
              color={masCargado && (masCargado.dias_cola ?? 0) > 5 ? "danger" : "warning"}
              footer={masCargado ? `${textoDias(masCargado.dias_cola)} de trabajo en cola` : "Sin datos de capacidad"}
            />
            <StatCard
              title="Piezas en cola"
              value={carga.filter((c) => c.unidad === "piezas").reduce((a, c) => a + c.pendiente, 0).toLocaleString("es-MX")}
              icon={Gauge}
              color="primary"
              footer={`y ${carga.find((c) => c.taller === "diseno")?.pendiente ?? 0} diseños pendientes`}
            />
            <StatCard
              title="Sin capacidad conocida"
              value={sinCapacidad.length}
              icon={CalendarClock}
              color={sinCapacidad.length ? "danger" : "success"}
              footer={sinCapacidad.length ? sinCapacidad.map((c) => NOMBRE_TALLER[c.taller]).join(", ") : "Todos los talleres con trabajo tienen capacidad"}
            />
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Talleres</CardTitle>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Taller</TableHead>
                    <TableHead className="text-right">En cola</TableHead>
                    <TableHead>Capacidad diaria</TableHead>
                    <TableHead className="text-right">Trabajo en cola</TableHead>
                    <TableHead>Se desocupa</TableHead>
                    <TableHead>Carga</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {carga.map((c) => (
                    <FilaTaller key={c.taller_id} c={c} puedeEditar={puedeEditar} maxDias={Math.max(...carga.map((x) => x.dias_cola ?? 0), 1)} onCambio={cargar} />
                  ))}
                </TableBody>
              </Table>
              <p className="mt-3 text-xs text-muted-foreground">
                La capacidad se calcula con lo reportado en la tableta los últimos 30 días (si hubo al menos 3 días con reporte) y
                con las partidas terminadas en ese lapso, divididos entre los días con actividad; se toma la mayor de las dos,
                porque mientras no todos reporten la tableta se queda corta. En Diseño se cuenta por diseño. Una capacidad
                fijada a mano tiene prioridad. Bordado, si tiene bordadoras registradas, se mide en horas de máquina según las
                puntadas de cada logo (sin puntadas se suponen las de Ajustes de Diseño) y su capacidad es cabezas activas ×
                jornada × eficiencia.
              </p>
            </CardContent>
          </Card>

          {parametros && <Colchon parametros={parametros} puedeEditar={puedeEditar} onGuardado={cargar} />}

          <Card>
            <CardHeader>
              <CardTitle>Cómo se sugiere la fecha de entrega</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm text-muted-foreground">
              <p>
                La orden nueva recorre sus talleres en orden (Diseño → Sublimación → Corte → Costura → Bordado) y, como se
                trabaja por orden de llegada, en cada taller entra detrás de lo que ya está en cola.
              </p>
              <p>
                En cada taller empieza cuando llega del anterior o cuando se vacía la cola, lo que pase después, y tarda sus
                piezas entre la capacidad diaria. Al final se suman los días de colchón y se cuentan días hábiles, sin domingos
                ni días inhábiles.
              </p>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

function FilaTaller({ c, puedeEditar, maxDias, onCambio }: { c: CargaTaller; puedeEditar: boolean; maxDias: number; onCambio: () => void }) {
  const [texto, setTexto] = useState(c.capacidad_manual == null ? "" : String(c.capacidad_manual));
  const [guardando, setGuardando] = useState(false);
  useEffect(() => setTexto(c.capacidad_manual == null ? "" : String(c.capacidad_manual)), [c.capacidad_manual]);

  const n = texto.trim() === "" ? null : Number(texto);
  const invalido = n != null && (!Number.isFinite(n) || n <= 0);
  const cambiado = n !== c.capacidad_manual;

  const guardar = async (valor: number | null) => {
    setGuardando(true);
    try {
      await guardarCapacidadManual(c.taller_id, valor);
      toast.success(valor == null ? "Se volverá a calcular la capacidad" : "Capacidad guardada");
      onCambio();
    } catch (e) {
      toast.error("No se guardó la capacidad", { description: (e as Error).message });
    } finally {
      setGuardando(false);
    }
  };

  const calculada = Math.max(c.capacidad_reportada ?? 0, c.capacidad_terminadas ?? 0) || null;
  const pct = c.dias_cola ? Math.min(100, (c.dias_cola / maxDias) * 100) : 0;
  const colorBarra = (c.dias_cola ?? 0) > 10 ? "bg-red-500" : (c.dias_cola ?? 0) > 5 ? "bg-amber-500" : "bg-emerald-500";

  return (
    <TableRow>
      <TableCell className="font-medium">{NOMBRE_TALLER[c.taller] ?? c.taller}</TableCell>
      <TableCell className="text-right tabular-nums">
        {c.pendiente.toLocaleString("es-MX")} {c.unidad === "horas" ? "h de máquina" : c.unidad}
        <span className="block text-xs text-muted-foreground">{c.partidas_pendientes} partidas</span>
      </TableCell>
      <TableCell>
        {c.fuente === "maquinas" ? (
          <span className="tabular-nums">{c.capacidad ?? "—"} h</span>
        ) : puedeEditar ? (
          <div className="flex items-center gap-1">
            <Input type="number" min={1} step="1" inputMode="numeric" value={texto}
              placeholder={calculada != null ? String(calculada) : "Sin datos"}
              aria-label={`Capacidad diaria de ${NOMBRE_TALLER[c.taller]}`} aria-invalid={invalido || undefined}
              onChange={(e) => setTexto(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && cambiado && !invalido) void guardar(n); }}
              className="h-8 w-24 tabular-nums" />
            {cambiado ? (
              <Button size="icon" variant="ghost" className="h-8 w-8" disabled={invalido || guardando} onClick={() => guardar(n)} aria-label="Guardar capacidad">
                <Save className="w-4 h-4" />
              </Button>
            ) : c.capacidad_manual != null ? (
              <Button size="icon" variant="ghost" className="h-8 w-8" disabled={guardando} onClick={() => guardar(null)}
                aria-label="Volver a la capacidad calculada" title="Volver a la capacidad calculada">
                <RotateCcw className="w-4 h-4" />
              </Button>
            ) : null}
          </div>
        ) : (
          <span className="tabular-nums">{c.capacidad ?? "—"}</span>
        )}
        <p className="mt-0.5 text-xs text-muted-foreground">
          {c.fuente === "maquinas"
            ? `${c.capacidad} h de cabeza/día · ${TEXTO_FUENTE.maquinas}`
            : c.fuente
            ? `${c.capacidad} ${c.unidad}/día · ${TEXTO_FUENTE[c.fuente]}`
            : "Sin datos: fíjala a mano"}
          {c.fuente === "manual" && calculada != null ? ` (calculada: ${calculada})` : ""}
        </p>
      </TableCell>
      <TableCell className="text-right tabular-nums">{textoDias(c.dias_cola)}</TableCell>
      <TableCell className="text-sm">
        {c.libre_el ? formatFecha(c.libre_el, { weekday: "short", day: "numeric", month: "short" }) : "—"}
      </TableCell>
      <TableCell className="w-40">
        <div className="h-2 w-full overflow-hidden rounded-full bg-secondary" aria-hidden>
          <div className={`h-full ${colorBarra}`} style={{ width: `${pct}%` }} />
        </div>
      </TableCell>
    </TableRow>
  );
}

function Colchon({ parametros, puedeEditar, onGuardado }: { parametros: ParametrosProduccion; puedeEditar: boolean; onGuardado: () => void }) {
  const [dias, setDias] = useState(String(parametros.dias_colchon_entrega));
  const [guardando, setGuardando] = useState(false);
  const n = Number(dias);
  const valido = Number.isInteger(n) && n >= 0 && n <= 30;

  const guardar = async (e: React.FormEvent) => {
    e.preventDefault();
    setGuardando(true);
    try {
      await guardarParametrosProduccion({ ...parametros, dias_colchon_entrega: n });
      toast.success("Colchón guardado");
      onGuardado();
    } catch (err) {
      toast.error("No se guardó el colchón", { description: (err as Error).message });
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Card>
      <CardContent className="pt-6">
        <form onSubmit={guardar} className="flex flex-wrap items-end gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="ct-colchon">Días de colchón</Label>
            <Input id="ct-colchon" type="number" min={0} max={30} step={1} value={dias} disabled={!puedeEditar}
              onChange={(e) => setDias(e.target.value)} className="w-24" />
          </div>
          {puedeEditar && (
            <Button type="submit" disabled={!valido || guardando || n === parametros.dias_colchon_entrega}>
              <Save className="w-4 h-4" />
              Guardar
            </Button>
          )}
          <p className="basis-full text-xs text-muted-foreground">
            Días hábiles que se suman al final para control de calidad, empaque y entrega.
          </p>
        </form>
      </CardContent>
    </Card>
  );
}
