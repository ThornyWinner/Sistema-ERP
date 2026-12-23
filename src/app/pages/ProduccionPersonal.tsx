/**
 * ProduccionPersonal.tsx — Producción por persona (ruta /produccion/personal).
 *
 * Lo que el personal reporta en la tableta de su taller (pages/Tableta.tsx,
 * sql/reporte_produccion.sql). Pestañas:
 *  - Reportes:        piezas por persona en el periodo (hoy / semana / rango) y el detalle
 *                     de cada renglón; el admin primario borra un renglón equivocado (el
 *                     avance del taller se recalcula solo).
 *  - Personal y PIN:  taller de cada empleado, su PIN de la tableta y el modo de la
 *                     pantalla de cada taller (sencillo / detallado), con el enlace a la tableta.
 *  - Máquinas:        catálogo de máquinas por taller. Con sql/bordado_mejoras.sql, además
 *                     la velocidad de cada bordadora, cada cuántos millones de puntadas toca
 *                     servicio, su activo fijo y el panel de mantenimiento (contador y bitácora).
 *
 * Admin primario: todo. Admin secundario: solo consulta los reportes.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useCambiosEnVivo } from "../lib/enVivo";
import { toast } from "sonner";
import {
  ExternalLink,
  KeyRound,
  Layers,
  Plus,
  RefreshCw,
  Shield,
  Tablet,
  Trash2,
  Trophy,
  Users,
} from "lucide-react";
import { supabase } from "../lib/supabase";
import { useAuth } from "../context/AuthContext";
import { fechaISO, formatFecha, hoyISO } from "../lib/fechas";
import {
  NOMBRE_TALLER_TABLETA,
  TALLERES_TABLETA,
  asignarPin,
  mensajeError,
  type ModoReporte,
  type TallerTableta,
} from "../lib/reporteProduccion";
import { confirmar } from "../components/Confirmar";
import MantenimientoBordado from "../components/maquinas/MantenimientoBordado";
import StatCard from "../components/StatCard";
import { Card, CardContent, CardHeader, CardTitle } from "../components/Card";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog";

interface TallerFila {
  id: string;
  nombre: string;
  modo_reporte: ModoReporte;
}
interface Maquina {
  id: string;
  taller_id: string;
  nombre: string;
  marca: string | null;
  modelo: string | null;
  cabezas: number | null;
  orden: number;
  activo: boolean;
  notas: string | null;
  /** sql/bordado_mejoras.sql (undefined sin la migración). */
  ppm?: number | null;
  servicio_cada_millones?: number | null;
  activo_id?: string | null;
}
interface EmpleadoFila {
  id: string;
  nombre: string;
  puesto: string | null;
  taller_id: string | null;
  activo: boolean;
  fecha_baja: string | null;
}
interface Partida {
  id: string;
  tipo: "piezas" | "digitalizacion";
  cantidad: number;
  cliente: string | null;
  descripcion: string;
  maquina_id: string | null;
  orden_id: string | null;
}
interface Reporte {
  id: string;
  empleado_id: string;
  taller_id: string;
  fecha: string;
  origen: "tableta" | "captura";
  notas: string | null;
  created_at: string;
  reporte_produccion_partidas: Partida[];
}

const CLASE_SELECT =
  "h-9 w-full rounded-md border border-input bg-input-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]";

const horaLocal = (iso: string) =>
  new Date(iso).toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit", timeZone: "America/Monterrey" });

/** Lunes de la semana de hoy. */
function lunesISO(): string {
  const d = new Date();
  const dow = d.getDay() === 0 ? 7 : d.getDay();
  d.setDate(d.getDate() - (dow - 1));
  return fechaISO(d);
}

const esTallerTableta = (n: string): n is TallerTableta => (TALLERES_TABLETA as readonly string[]).includes(n);

type Pestana = "reportes" | "personal" | "maquinas";

export default function ProduccionPersonal() {
  const { user } = useAuth();
  const esPrimario = user?.rol === "admin_primario";
  const puedeVer = esPrimario || user?.rol === "admin_secundario";
  const [pestana, setPestana] = useState<Pestana>("reportes");

  const [talleres, setTalleres] = useState<TallerFila[]>([]);
  const [empleados, setEmpleados] = useState<EmpleadoFila[]>([]);
  const [maquinas, setMaquinas] = useState<Maquina[]>([]);
  const [cargando, setCargando] = useState(true);
  const [errorBase, setErrorBase] = useState<string | null>(null);

  const cargarBase = useCallback(async () => {
    const [t, e, m] = await Promise.all([
      supabase.from("talleres").select("id,nombre,modo_reporte").order("nombre"),
      // El admin secundario no lee empleados (RLS); los nombres salen vacíos y se usa el id.
      supabase.from("empleados").select("id,nombre,puesto,taller_id,activo,fecha_baja").order("nombre"),
      supabase.from("maquinas").select("*").order("orden").order("nombre"),
    ]);
    const error = t.error || m.error;
    if (error)
      setErrorBase(
        /modo_reporte|maquinas/.test(error.message)
          ? "Falta instalar el reporte de producción en la base de datos (sql/reporte_produccion.sql)."
          : mensajeError(error)
      );
    else {
      setErrorBase(null);
      setTalleres((t.data as TallerFila[]).filter((x) => esTallerTableta(x.nombre)));
      setMaquinas(m.data as Maquina[]);
      setEmpleados((e.data as EmpleadoFila[] | null) ?? []);
    }
    setCargando(false);
  }, []);

  useEffect(() => {
    if (puedeVer) void cargarBase();
  }, [puedeVer, cargarBase]);

  if (!puedeVer) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="text-center">
          <Shield className="w-16 h-16 text-neutral-300 dark:text-neutral-600 mx-auto mb-4" />
          <h2 className="text-2xl mb-2">Acceso Restringido</h2>
          <p className="text-muted-foreground">Solo los administradores consultan la producción por persona</p>
        </div>
      </div>
    );
  }

  const pestanas: { clave: Pestana; texto: string; soloPrimario?: boolean }[] = [
    { clave: "reportes", texto: "Reportes" },
    { clave: "personal", texto: "Personal y PIN", soloPrimario: true },
    { clave: "maquinas", texto: "Máquinas", soloPrimario: true },
  ];

  return (
    <div className="p-6 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1>Producción por persona</h1>
          <p className="text-muted-foreground mt-1">
            Lo que cada persona reporta al final del día en la tableta de su taller
          </p>
        </div>
        {esPrimario && (
          <Button variant="outline" onClick={() => window.open("/tableta", "_blank")}>
            <Tablet /> Abrir tableta
          </Button>
        )}
      </div>

      <div className="flex gap-1 border-b border-border overflow-x-auto" role="tablist">
        {pestanas
          .filter((p) => esPrimario || !p.soloPrimario)
          .map((p) => (
            <button
              key={p.clave}
              role="tab"
              aria-selected={pestana === p.clave}
              onClick={() => setPestana(p.clave)}
              className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px whitespace-nowrap transition-colors ${
                pestana === p.clave ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground"
              }`}
            >
              {p.texto}
            </button>
          ))}
      </div>

      {cargando ? (
        <p className="py-12 text-center text-muted-foreground">Cargando…</p>
      ) : errorBase ? (
        <Card>
          <CardContent className="py-10 text-center space-y-3">
            <p>{errorBase}</p>
            <Button variant="outline" onClick={() => void cargarBase()}>
              <RefreshCw /> Reintentar
            </Button>
          </CardContent>
        </Card>
      ) : pestana === "reportes" ? (
        <PestanaReportes talleres={talleres} empleados={empleados} maquinas={maquinas} puedeBorrar={esPrimario} />
      ) : pestana === "personal" ? (
        <PestanaPersonal talleres={talleres} empleados={empleados} onCambio={cargarBase} />
      ) : (
        <PestanaMaquinas talleres={talleres} maquinas={maquinas} onCambio={cargarBase} />
      )}
    </div>
  );
}

// =====================================================================================
// Reportes
// =====================================================================================

function PestanaReportes({
  talleres,
  empleados,
  maquinas,
  puedeBorrar,
}: {
  talleres: TallerFila[];
  empleados: EmpleadoFila[];
  maquinas: Maquina[];
  puedeBorrar: boolean;
}) {
  const [desde, setDesde] = useState(hoyISO());
  const [hasta, setHasta] = useState(hoyISO());
  const [taller, setTaller] = useState<string>("");
  const [reportes, setReportes] = useState<Reporte[]>([]);
  const [cargando, setCargando] = useState(true);

  const nombreEmpleado = useMemo(() => new Map(empleados.map((e) => [e.id, e.nombre])), [empleados]);
  const nombreTaller = useMemo(
    () => new Map(talleres.map((t) => [t.id, esTallerTableta(t.nombre) ? NOMBRE_TALLER_TABLETA[t.nombre] : t.nombre])),
    [talleres]
  );
  const nombreMaquina = useMemo(() => new Map(maquinas.map((m) => [m.id, m.nombre])), [maquinas]);

  const cargar = useCallback(async (silencioso = false) => {
    if (!silencioso) setCargando(true);
    let q = supabase
      .from("reportes_produccion")
      .select("id,empleado_id,taller_id,fecha,origen,notas,created_at,reporte_produccion_partidas(id,tipo,cantidad,cliente,descripcion,maquina_id,orden_id)")
      .gte("fecha", desde)
      .lte("fecha", hasta)
      .order("created_at", { ascending: false })
      .limit(1000);
    if (taller) q = q.eq("taller_id", taller);
    const { data, error } = await q;
    if (error) toast.error("No se pudieron cargar los reportes", { description: mensajeError(error) });
    else setReportes(data as Reporte[]);
    setCargando(false);
  }, [desde, hasta, taller]);

  // En vivo: lo que otros cambian se ve sin recargar (sql/sistema_en_vivo.sql).
  useCambiosEnVivo("produccion-personal", [{ tabla: "reportes_produccion" }, { tabla: "reporte_produccion_partidas" }], () => void cargar(true));
  useEffect(() => {
    void cargar();
  }, [cargar]);

  // Totales por persona.
  const porPersona = useMemo(() => {
    const m = new Map<string, { empleado_id: string; taller_id: string; piezas: number; logos: number; dias: Set<string> }>();
    for (const r of reportes) {
      const fila = m.get(r.empleado_id) ?? { empleado_id: r.empleado_id, taller_id: r.taller_id, piezas: 0, logos: 0, dias: new Set<string>() };
      for (const p of r.reporte_produccion_partidas) {
        if (p.tipo === "piezas") fila.piezas += p.cantidad;
        else fila.logos += p.cantidad;
      }
      fila.dias.add(r.fecha);
      m.set(r.empleado_id, fila);
    }
    return [...m.values()].sort((a, b) => b.piezas - a.piezas);
  }, [reportes]);

  const totalPiezas = porPersona.reduce((s, p) => s + p.piezas, 0);
  const totalLogos = porPersona.reduce((s, p) => s + p.logos, 0);

  const borrarPartida = async (r: Reporte, p: Partida) => {
    const ok = await confirmar({
      titulo: "¿Borrar este renglón del reporte?",
      mensaje: `${nombreEmpleado.get(r.empleado_id) ?? "Empleado"}: ${p.cantidad} · ${p.cliente ?? ""} ${p.descripcion}. Las piezas se descuentan del avance del taller.`,
      peligro: true,
    });
    if (!ok) return;
    const { error } =
      r.reporte_produccion_partidas.length === 1
        ? await supabase.from("reportes_produccion").delete().eq("id", r.id)
        : await supabase.from("reporte_produccion_partidas").delete().eq("id", p.id);
    if (error) toast.error("No se pudo borrar", { description: mensajeError(error) });
    else {
      toast.success("Renglón borrado; el avance del taller se recalculó");
      void cargar();
    }
  };

  const filas = reportes.flatMap((r) => r.reporte_produccion_partidas.map((p) => ({ r, p })));

  return (
    <div className="space-y-6">
      <Card>
        <CardContent className="pt-6 flex flex-wrap items-end gap-4">
          <div className="space-y-1">
            <Label htmlFor="rp-desde">Desde</Label>
            <Input id="rp-desde" type="date" value={desde} max={hasta} onChange={(e) => setDesde(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="rp-hasta">Hasta</Label>
            <Input id="rp-hasta" type="date" value={hasta} min={desde} onChange={(e) => setHasta(e.target.value)} />
          </div>
          <div className="space-y-1 min-w-44">
            <Label htmlFor="rp-taller">Taller</Label>
            <select id="rp-taller" className={CLASE_SELECT} value={taller} onChange={(e) => setTaller(e.target.value)}>
              <option value="">Todos</option>
              {talleres.map((t) => (
                <option key={t.id} value={t.id}>{nombreTaller.get(t.id)}</option>
              ))}
            </select>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => { setDesde(hoyISO()); setHasta(hoyISO()); }}>Hoy</Button>
            <Button variant="outline" size="sm" onClick={() => { setDesde(lunesISO()); setHasta(hoyISO()); }}>Esta semana</Button>
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard title="Piezas reportadas" value={totalPiezas.toLocaleString("es-MX")} icon={Layers} color="success" />
        <StatCard title="Personas que reportaron" value={porPersona.length} icon={Users} />
        <StatCard title="Logos digitalizados" value={totalLogos} icon={Trophy} color="warning" />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Por persona</CardTitle>
        </CardHeader>
        <CardContent>
          {cargando ? (
            <p className="py-6 text-center text-muted-foreground">Cargando…</p>
          ) : porPersona.length === 0 ? (
            <p className="py-6 text-center text-muted-foreground">Nadie ha reportado en este periodo.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Persona</TableHead>
                  <TableHead>Taller</TableHead>
                  <TableHead className="text-right">Piezas</TableHead>
                  <TableHead className="text-right">Logos digitalizados</TableHead>
                  <TableHead className="text-right">Días con reporte</TableHead>
                  <TableHead className="text-right">Promedio por día</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {porPersona.map((p) => (
                  <TableRow key={p.empleado_id}>
                    <TableCell className="font-medium">{nombreEmpleado.get(p.empleado_id) ?? "—"}</TableCell>
                    <TableCell>{nombreTaller.get(p.taller_id)}</TableCell>
                    <TableCell className="text-right tabular-nums">{p.piezas.toLocaleString("es-MX")}</TableCell>
                    <TableCell className="text-right tabular-nums">{p.logos || "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{p.dias.size}</TableCell>
                    <TableCell className="text-right tabular-nums">{Math.round(p.piezas / Math.max(p.dias.size, 1))}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Detalle</CardTitle>
        </CardHeader>
        <CardContent>
          {filas.length === 0 ? (
            <p className="py-6 text-center text-muted-foreground">Sin renglones.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Fecha</TableHead>
                  <TableHead>Persona</TableHead>
                  <TableHead>Cliente</TableHead>
                  <TableHead>Trabajo</TableHead>
                  <TableHead className="text-right">Cantidad</TableHead>
                  <TableHead>Máquina</TableHead>
                  <TableHead>Notas</TableHead>
                  {puedeBorrar && <TableHead />}
                </TableRow>
              </TableHeader>
              <TableBody>
                {filas.map(({ r, p }) => (
                  <TableRow key={p.id}>
                    <TableCell className="whitespace-nowrap">
                      {formatFecha(r.fecha, { day: "numeric", month: "short" })} · {horaLocal(r.created_at)}
                      {r.origen === "captura" && (
                        <span className="ml-2 rounded bg-status-in-progress-bg text-status-in-progress-text px-1.5 py-0.5 text-xs">captura</span>
                      )}
                    </TableCell>
                    <TableCell>{nombreEmpleado.get(r.empleado_id) ?? "—"}</TableCell>
                    <TableCell className="font-medium">{p.cliente ?? "—"}</TableCell>
                    <TableCell>
                      {p.tipo === "digitalizacion" ? <span className="text-muted-foreground">Digitalización · </span> : null}
                      {p.orden_id ? (
                        <a href={`/ordenes/${p.orden_id}`} className="hover:underline">{p.descripcion}</a>
                      ) : (
                        p.descripcion
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{p.cantidad}</TableCell>
                    <TableCell>{p.maquina_id ? nombreMaquina.get(p.maquina_id) ?? "—" : "—"}</TableCell>
                    <TableCell className="max-w-56 truncate" title={r.notas ?? undefined}>{r.notas ?? ""}</TableCell>
                    {puedeBorrar && (
                      <TableCell>
                        <Button variant="ghost" size="icon" onClick={() => void borrarPartida(r, p)} aria-label="Borrar renglón">
                          <Trash2 className="text-status-pending" />
                        </Button>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

// =====================================================================================
// Personal y PIN
// =====================================================================================

function PestanaPersonal({
  talleres,
  empleados,
  onCambio,
}: {
  talleres: TallerFila[];
  empleados: EmpleadoFila[];
  onCambio: () => Promise<void>;
}) {
  const [conPin, setConPin] = useState<Map<string, boolean>>(new Map());
  const [pinPara, setPinPara] = useState<EmpleadoFila | null>(null);

  const cargarPines = useCallback(async () => {
    const { data, error } = await supabase.rpc("empleados_con_pin");
    if (error) toast.error("No se pudo leer quién tiene PIN", { description: mensajeError(error) });
    else setConPin(new Map((data as { empleado_id: string; bloqueado: boolean }[]).map((r) => [r.empleado_id, r.bloqueado])));
  }, []);

  useEffect(() => {
    void cargarPines();
  }, [cargarPines]);

  const activos = empleados.filter((e) => e.activo && !e.fecha_baja);

  const cambiarTaller = async (e: EmpleadoFila, tallerId: string) => {
    const { error } = await supabase.from("empleados").update({ taller_id: tallerId || null }).eq("id", e.id);
    if (error) toast.error("No se pudo cambiar el taller", { description: mensajeError(error) });
    else {
      toast.success(`${e.nombre}: taller actualizado`);
      await onCambio();
    }
  };

  const cambiarModo = async (t: TallerFila, modo: ModoReporte) => {
    const { error } = await supabase.from("talleres").update({ modo_reporte: modo }).eq("id", t.id);
    if (error) toast.error("No se pudo cambiar el modo", { description: mensajeError(error) });
    else await onCambio();
  };

  const quitarPin = async (e: EmpleadoFila) => {
    if (!(await confirmar({ titulo: `¿Quitar el PIN de ${e.nombre}?`, mensaje: "No podrá reportar en la tableta hasta que le asignes otro.", peligro: true, confirmar: "Quitar PIN" }))) return;
    try {
      await asignarPin(e.id, null);
      toast.success("PIN quitado");
      void cargarPines();
    } catch (err) {
      toast.error("No se pudo quitar el PIN", { description: mensajeError(err) });
    }
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Tableta de cada taller</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">
            En cada taller deja una tableta (o un celular) con la sesión abierta con la cuenta del taller y la página
            <strong> /tableta</strong>. <strong>Sencillo</strong>: letra muy grande y solo cantidades.{" "}
            <strong>Detallado</strong>: además máquina por trabajo, logos digitalizados y notas.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {talleres.map((t) => (
              <div key={t.id} className="rounded-lg border border-border p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <p className="font-medium">{esTallerTableta(t.nombre) ? NOMBRE_TALLER_TABLETA[t.nombre] : t.nombre}</p>
                  <a
                    href={`/tableta?taller=${t.nombre}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-sm text-primary inline-flex items-center gap-1 hover:underline"
                  >
                    Abrir <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
                <div className="grid grid-cols-2 gap-1 rounded-md bg-muted p-1">
                  {(["sencillo", "detallado"] as const).map((m) => (
                    <button
                      key={m}
                      onClick={() => t.modo_reporte !== m && void cambiarModo(t, m)}
                      className={`h-8 rounded text-sm capitalize ${t.modo_reporte === m ? "bg-card shadow-sm font-medium" : "text-muted-foreground"}`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground">
                  {activos.filter((e) => e.taller_id === t.id).length} persona(s)
                </p>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Personal</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground mb-4">
            Las personas se dan de alta en <a href="/vacaciones" className="text-primary hover:underline">Permisos Vacacionales</a>{" "}
            (no necesitan usuario del ERP). Aquí se les asigna su taller y su PIN de 4 números. El PIN sirve
            para reportar en la tableta del taller y para firmar en la bitácora de entregas, así que también lo
            necesitan vendedores y administradores aunque no tengan taller.
          </p>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Nombre</TableHead>
                <TableHead>Puesto</TableHead>
                <TableHead className="w-52">Taller</TableHead>
                <TableHead>PIN</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {activos.map((e) => {
                const tiene = conPin.has(e.id);
                const bloqueado = conPin.get(e.id) === true;
                return (
                  <TableRow key={e.id}>
                    <TableCell className="font-medium">{e.nombre}</TableCell>
                    <TableCell className="text-muted-foreground">{e.puesto ?? "—"}</TableCell>
                    <TableCell>
                      <select
                        className={CLASE_SELECT}
                        value={e.taller_id ?? ""}
                        onChange={(ev) => void cambiarTaller(e, ev.target.value)}
                        aria-label={`Taller de ${e.nombre}`}
                      >
                        <option value="">Sin taller (no reporta)</option>
                        {talleres.map((t) => (
                          <option key={t.id} value={t.id}>
                            {esTallerTableta(t.nombre) ? NOMBRE_TALLER_TABLETA[t.nombre] : t.nombre}
                          </option>
                        ))}
                      </select>
                    </TableCell>
                    <TableCell>
                      {bloqueado ? (
                        <span className="text-status-pending text-sm">Bloqueado 5 min</span>
                      ) : tiene ? (
                        <span className="text-status-completed text-sm">Asignado</span>
                      ) : (
                        <span className="text-muted-foreground text-sm">Sin PIN</span>
                      )}
                    </TableCell>
                    <TableCell className="text-right whitespace-nowrap">
                      <Button variant="outline" size="sm" onClick={() => setPinPara(e)}>
                        <KeyRound /> {tiene ? "Cambiar PIN" : "Asignar PIN"}
                      </Button>
                      {tiene && (
                        <Button variant="ghost" size="sm" onClick={() => void quitarPin(e)}>
                          Quitar
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <DialogoPin
        empleado={pinPara}
        onCerrar={() => setPinPara(null)}
        onGuardado={() => {
          setPinPara(null);
          void cargarPines();
        }}
      />
    </div>
  );
}

const PINES_FACILES = new Set(["0000", "1111", "2222", "3333", "4444", "5555", "6666", "7777", "8888", "9999", "1234", "4321"]);

function pinAleatorio(): string {
  for (;;) {
    const n = new Uint16Array(1);
    crypto.getRandomValues(n);
    const pin = String(n[0] % 10000).padStart(4, "0");
    if (!PINES_FACILES.has(pin)) return pin;
  }
}

function DialogoPin({
  empleado,
  onCerrar,
  onGuardado,
}: {
  empleado: EmpleadoFila | null;
  onCerrar: () => void;
  onGuardado: () => void;
}) {
  const [pin, setPin] = useState("");
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    if (empleado) setPin(pinAleatorio());
  }, [empleado]);

  const valido = /^\d{4}$/.test(pin) && !PINES_FACILES.has(pin);

  const guardar = async () => {
    if (!empleado || !valido) return;
    setGuardando(true);
    try {
      await asignarPin(empleado.id, pin);
      toast.success(`PIN de ${empleado.nombre} guardado`, { description: "Díselo en persona; no se puede volver a consultar." });
      onGuardado();
    } catch (e) {
      toast.error("No se pudo guardar el PIN", { description: mensajeError(e) });
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Dialog open={!!empleado} onOpenChange={(a) => !a && onCerrar()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>PIN de {empleado?.nombre}</DialogTitle>
          <DialogDescription>
            4 números para firmar su reporte en la tableta. Anótalo y dáselo en persona: después ya no se puede ver.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor="pin-nuevo">PIN</Label>
          <div className="flex gap-2">
            <Input
              id="pin-nuevo"
              inputMode="numeric"
              maxLength={4}
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
              className="text-3xl tracking-[0.5em] text-center font-mono h-14"
            />
            <Button variant="outline" className="h-14" onClick={() => setPin(pinAleatorio())} title="Otro PIN al azar">
              <RefreshCw />
            </Button>
          </div>
          {pin.length === 4 && PINES_FACILES.has(pin) && (
            <p className="text-sm text-status-pending">Muy fácil de adivinar; elige otro.</p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onCerrar}>Cancelar</Button>
          <Button onClick={() => void guardar()} disabled={!valido || guardando}>Guardar PIN</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// =====================================================================================
// Máquinas
// =====================================================================================

type FormMaquina = {
  id: string | null;
  taller_id: string;
  nombre: string;
  marca: string;
  modelo: string;
  cabezas: string;
  notas: string;
  ppm: string;
  servicio: string;
  activoId: string;
};

function PestanaMaquinas({
  talleres,
  maquinas,
  onCambio,
}: {
  talleres: TallerFila[];
  maquinas: Maquina[];
  onCambio: () => Promise<void>;
}) {
  const [form, setForm] = useState<FormMaquina | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [activos, setActivos] = useState<{ id: string; codigo: string; nombre: string }[]>([]);
  // Columnas de sql/bordado_mejoras.sql (si alguna máquina las trae, la migración ya está).
  const conMejoras = maquinas.some((m) => m.ppm !== undefined);
  const conActivo = maquinas.some((m) => m.activo_id !== undefined);
  const tallerBordado = talleres.find((t) => t.nombre === "bordado")?.id;

  useEffect(() => {
    if (!conActivo) return;
    supabase
      .from("activos")
      .select("id,codigo,nombre")
      .neq("estado", "baja")
      .order("codigo")
      .then(({ data }) => setActivos((data as any[]) ?? []));
  }, [conActivo]);

  const nueva = (tallerId: string): FormMaquina => ({
    id: null,
    taller_id: tallerId,
    nombre: "",
    marca: "",
    modelo: "",
    cabezas: "",
    notas: "",
    ppm: "",
    servicio: "",
    activoId: "",
  });
  const numMal = (v: string, min: number, max: number) => v.trim() !== "" && !(Number(v) >= min && Number(v) <= max);
  const errorForm = !form
    ? null
    : numMal(form.ppm, 100, 2000)
    ? "La velocidad va de 100 a 2,000 puntadas por minuto."
    : numMal(form.servicio, 0.1, 99999)
    ? "El servicio va en millones de puntadas (p. ej. 50)."
    : null;

  const guardar = async () => {
    if (!form || !form.nombre.trim() || errorForm) return;
    setGuardando(true);
    const fila = {
      taller_id: form.taller_id,
      nombre: form.nombre.trim(),
      marca: form.marca.trim() || null,
      modelo: form.modelo.trim() || null,
      cabezas: form.cabezas ? Number(form.cabezas) : null,
      notas: form.notas.trim() || null,
      ...(conMejoras
        ? { ppm: form.ppm ? Math.round(Number(form.ppm)) : null, servicio_cada_millones: form.servicio ? Number(form.servicio) : null }
        : {}),
      ...(conActivo ? { activo_id: form.activoId || null } : {}),
    };
    const { error } = form.id
      ? await supabase.from("maquinas").update(fila).eq("id", form.id)
      : await supabase
          .from("maquinas")
          .insert({ ...fila, orden: maquinas.filter((m) => m.taller_id === form.taller_id).length + 1 });
    setGuardando(false);
    if (error) {
      toast.error("No se pudo guardar la máquina", {
        description: error.code === "23505" ? "Ya hay una máquina con ese nombre en el taller." : mensajeError(error),
      });
      return;
    }
    setForm(null);
    await onCambio();
  };

  const alternarActiva = async (m: Maquina) => {
    const { error } = await supabase.from("maquinas").update({ activo: !m.activo }).eq("id", m.id);
    if (error) toast.error("No se pudo actualizar", { description: mensajeError(error) });
    else await onCambio();
  };

  return (
    <div className="space-y-6">
      <MantenimientoBordado editable recargarClave={maquinas} />
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      {talleres.map((t) => {
        const lista = maquinas.filter((m) => m.taller_id === t.id);
        return (
          <Card key={t.id}>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle>{esTallerTableta(t.nombre) ? NOMBRE_TALLER_TABLETA[t.nombre] : t.nombre}</CardTitle>
              <Button size="sm" variant="outline" onClick={() => setForm(nueva(t.id))}>
                <Plus /> Agregar
              </Button>
            </CardHeader>
            <CardContent>
              {lista.length === 0 ? (
                <p className="text-sm text-muted-foreground">Sin máquinas.</p>
              ) : (
                <ul className="divide-y divide-border">
                  {lista.map((m) => (
                    <li key={m.id} className={`py-2 flex items-center gap-3 ${m.activo ? "" : "opacity-50"}`}>
                      <div className="flex-1 min-w-0">
                        <p className="font-medium">{m.nombre}</p>
                        <p className="text-xs text-muted-foreground">
                          {[
                            m.marca,
                            m.modelo,
                            m.cabezas && `${m.cabezas} cabeza${m.cabezas === 1 ? "" : "s"}`,
                            m.ppm && `${m.ppm.toLocaleString("es-MX")} ppm`,
                          ]
                            .filter(Boolean)
                            .join(" · ") || "—"}
                          {!m.activo && " · fuera de servicio"}
                        </p>
                      </div>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          setForm({
                            id: m.id,
                            taller_id: m.taller_id,
                            nombre: m.nombre,
                            marca: m.marca ?? "",
                            modelo: m.modelo ?? "",
                            cabezas: m.cabezas ? String(m.cabezas) : "",
                            notas: m.notas ?? "",
                            ppm: m.ppm ? String(m.ppm) : "",
                            servicio: m.servicio_cada_millones ? String(m.servicio_cada_millones) : "",
                            activoId: m.activo_id ?? "",
                          })
                        }
                      >
                        Editar
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => void alternarActiva(m)}>
                        {m.activo ? "Dar de baja" : "Reactivar"}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        );
      })}

      <Dialog open={!!form} onOpenChange={(a) => !a && setForm(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{form?.id ? "Editar máquina" : "Nueva máquina"}</DialogTitle>
            <DialogDescription>Aparece en la tableta del taller para indicar en qué máquina se hizo el trabajo.</DialogDescription>
          </DialogHeader>
          {form && (
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2 space-y-1">
                <Label htmlFor="mq-nombre">Nombre</Label>
                <Input id="mq-nombre" value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })} placeholder="Tajima 6 cabezas" />
              </div>
              <div className="space-y-1">
                <Label htmlFor="mq-marca">Marca</Label>
                <Input id="mq-marca" value={form.marca} onChange={(e) => setForm({ ...form, marca: e.target.value })} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="mq-modelo">Modelo</Label>
                <Input id="mq-modelo" value={form.modelo} onChange={(e) => setForm({ ...form, modelo: e.target.value })} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="mq-cabezas">Cabezas (bordadoras)</Label>
                <Input
                  id="mq-cabezas"
                  type="number"
                  min={1}
                  max={50}
                  value={form.cabezas}
                  onChange={(e) => setForm({ ...form, cabezas: e.target.value })}
                />
              </div>
              {conMejoras && form.taller_id === tallerBordado && (
                <>
                  <div className="space-y-1">
                    <Label htmlFor="mq-ppm">Velocidad (puntadas/min)</Label>
                    <Input id="mq-ppm" inputMode="numeric" value={form.ppm} onChange={(e) => setForm({ ...form, ppm: e.target.value })} placeholder="700" />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="mq-servicio">Servicio cada (millones de puntadas)</Label>
                    <Input
                      id="mq-servicio"
                      inputMode="decimal"
                      value={form.servicio}
                      onChange={(e) => setForm({ ...form, servicio: e.target.value })}
                      placeholder="50"
                    />
                  </div>
                </>
              )}
              {conActivo && (
                <div className="col-span-2 space-y-1">
                  <Label htmlFor="mq-activo">Activo fijo</Label>
                  <select
                    id="mq-activo"
                    value={form.activoId}
                    onChange={(e) => setForm({ ...form, activoId: e.target.value })}
                    className="w-full rounded-md border border-border bg-secondary px-3 py-2 text-sm"
                  >
                    <option value="">Sin ligar</option>
                    {activos.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.codigo} · {a.nombre}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div className="col-span-2 space-y-1">
                <Label htmlFor="mq-notas">Notas</Label>
                <Input id="mq-notas" value={form.notas} onChange={(e) => setForm({ ...form, notas: e.target.value })} />
              </div>
              {errorForm && <p className="col-span-2 text-sm text-muted-foreground">{errorForm}</p>}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setForm(null)}>Cancelar</Button>
            <Button onClick={() => void guardar()} disabled={!form?.nombre.trim() || !!errorForm || guardando}>Guardar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
    </div>
  );
}
