/**
 * Prenomina.tsx — Prenómina semanal (ruta /prenomina, solo administrador primario).
 *
 * Toma las checadas, las incidencias (retardos y faltas que registra el reloj checador,
 * más las capturadas a mano), las vacaciones y los días inhábiles de la semana y arma,
 * por persona: días pagados, descanso proporcional, primas, extras y total bruto.
 * Las horas extra detectadas se pagan solo si se activan. La semana se guarda en la base
 * de datos (tabla prenominas) como borrador con sus ajustes (bonos, préstamos…) o se
 * cierra con la foto de lo pagado; cerrada ya no se edita salvo que se reabra. Si la
 * tabla no existe aún, el ajuste se guarda en este navegador. Exporta CSV e imprime.
 *
 * Reglas en lib/prenomina.ts. No calcula ISR ni cuotas del IMSS.
 *
 * Bono de productividad de Bordado (sql/bordado_mejoras.sql): tarjeta con las puntadas
 * reportadas en la tableta por persona; el bono se suma al ajuste con un botón.
 */
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, ChevronDown, Clock, Download, Lock, LockOpen, Printer, Save, Shield, UserX, Users, Wallet } from "lucide-react";
import { supabase } from "../lib/supabase";
import { useAuth } from "../context/AuthContext";
import { fechaISO, formatFecha, hoyISO, parseFecha } from "../lib/fechas";
import { formatMonto } from "../lib/pagos";
import { descargarArchivo, escribirCsv } from "../lib/facturacion";
import { escaparHtml, imprimirHtml } from "../lib/impresion";
import {
  ESTADO_DIA,
  calcularPrenomina,
  diasDelPeriodo,
  totalFila,
  type DatosNomina,
  type FilaNomina,
} from "../lib/prenomina";
import {
  SinTablaPrenominas,
  cargarHistorialPrenominas,
  cargarPrenomina,
  fotoFilas,
  guardarPrenomina,
  reabrirPrenomina,
  type PrenominaGuardada,
} from "../lib/prenominaGuardada";
import { confirmar } from "../components/Confirmar";
import BonoBordadoCard from "../components/nomina/BonoBordadoCard";
import { jornadaMaximaSemanal } from "../lib/jornadaLegal";
import StatCard from "../components/StatCard";
import { Card, CardContent } from "../components/Card";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../components/ui/table";

const DIAS_SEMANA = ["", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];
const CLAVE_INICIO = "prenomina.inicioSemana";
const claveAjustes = (inicio: string) => `prenomina.ajustes.${inicio}`;

/** Primer día de la semana (según el día de inicio elegido) que contiene `fecha`. */
function inicioDeSemana(fecha: string, diaInicio: number): string {
  const d = parseFecha(fecha)!;
  const dow = d.getDay() === 0 ? 7 : d.getDay();
  const atras = (dow - diaInicio + 7) % 7;
  return fechaISO(new Date(d.getFullYear(), d.getMonth(), d.getDate() - atras));
}

/** Ajustes que quedaron en este navegador (antes de existir la tabla prenominas). */
function ajustesLocales(semana: string): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(claveAjustes(semana)) ?? "{}");
  } catch {
    return {};
  }
}

function moverSemana(inicio: string, semanas: number): string {
  const d = parseFecha(inicio)!;
  return fechaISO(new Date(d.getFullYear(), d.getMonth(), d.getDate() + semanas * 7));
}

export default function Prenomina() {
  const { user } = useAuth();
  const esAdmin = user?.rol === "admin_primario";
  const hoy = hoyISO();
  const [diaInicio, setDiaInicio] = useState(() => Number(localStorage.getItem(CLAVE_INICIO)) || 1);
  const [inicio, setInicio] = useState(() => inicioDeSemana(hoy, Number(localStorage.getItem(CLAVE_INICIO)) || 1));
  const [datos, setDatos] = useState<DatosNomina | null>(null);
  const [cargando, setCargando] = useState(true);
  const [pagarExtra, setPagarExtra] = useState(false);
  const [ajustes, setAjustes] = useState<Record<string, string>>({});
  const [abierta, setAbierta] = useState<string | null>(null);
  const [procesando, setProcesando] = useState(false);
  // Prenómina guardada de la semana (null si no hay); `enBd` es false si falta la tabla.
  const [guardada, setGuardada] = useState<PrenominaGuardada | null>(null);
  const [enBd, setEnBd] = useState(true);
  const [sinGuardar, setSinGuardar] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [historial, setHistorial] = useState<PrenominaGuardada[]>([]);
  const cerrada = guardada?.estado === "cerrada";

  const fechas = useMemo(() => diasDelPeriodo(inicio), [inicio]);
  const fin = fechas[6];

  const cargar = useCallback(async () => {
    setCargando(true);
    const [e, h, c, i, v, d] = await Promise.all([
      supabase.from("empleados")
        .select("id,nombre,puesto,salario_diario,porcentaje_prima,fecha_ingreso,fecha_baja,activo,horario_id,asistencia_desde")
        .order("nombre"),
      supabase.from("horarios").select("id,nombre,horario_dias(dia_semana,hora_entrada,hora_salida,comida_inicio,comida_fin)"),
      supabase.from("checadas").select("empleado_id,tipo,fecha,fecha_hora").gte("fecha", inicio).lte("fecha", fin).order("fecha_hora"),
      supabase.from("incidencias").select("empleado_id,tipo,fecha_inicio,fecha_fin,minutos_retardo").lte("fecha_inicio", fin).gte("fecha_fin", inicio),
      supabase.from("vacaciones").select("empleado_id,fecha_inicio,fecha_fin").lte("fecha_inicio", fin).gte("fecha_fin", inicio),
      supabase.from("dias_inhabiles").select("fecha,descripcion").gte("fecha", inicio).lte("fecha", fin),
    ]);
    setCargando(false);
    const error = e.error || h.error || c.error || i.error || v.error || d.error;
    if (error) return toast.error("No se pudo cargar la prenómina", { description: error.message });
    setDatos({
      empleados: ((e.data ?? []) as any[]).map((x) => ({ ...x, salario_diario: Number(x.salario_diario), porcentaje_prima: Number(x.porcentaje_prima) })),
      horarios: (h.data ?? []) as any[],
      checadas: (c.data ?? []) as any[],
      incidencias: (i.data ?? []) as any[],
      vacaciones: (v.data ?? []) as any[],
      inhabiles: new Map(((d.data ?? []) as any[]).map((x) => [x.fecha, x.descripcion])),
    });
  }, [inicio, fin]);

  useEffect(() => {
    if (esAdmin) void cargar();
  }, [esAdmin, cargar]);

  const cargarHistorial = useCallback(async () => {
    try {
      setHistorial(await cargarHistorialPrenominas());
    } catch {
      setHistorial([]);
    }
  }, []);

  // Al cambiar de semana: se toma lo guardado en la base; si no hay, lo que hubiera en
  // este navegador (de antes de que existiera la tabla), para no perderlo.
  useEffect(() => {
    if (!esAdmin) return;
    let vivo = true;
    setSinGuardar(false);
    cargarPrenomina(inicio)
      .then((g) => {
        if (!vivo) return;
        setEnBd(true);
        setGuardada(g);
        if (g) {
          setAjustes(Object.fromEntries(Object.entries(g.ajustes).map(([k, v]) => [k, String(v)])));
          setPagarExtra(g.pagarHorasExtra);
        } else {
          const locales = ajustesLocales(inicio);
          setAjustes(locales);
          setPagarExtra(false);
          if (Object.keys(locales).length) setSinGuardar(true);
        }
      })
      .catch((e) => {
        if (!vivo) return;
        setGuardada(null);
        setAjustes(ajustesLocales(inicio));
        if (e instanceof SinTablaPrenominas) setEnBd(false);
        else toast.error("No se pudo leer la prenómina guardada", { description: (e as Error).message });
      });
    return () => {
      vivo = false;
    };
  }, [inicio, esAdmin]);

  useEffect(() => {
    if (esAdmin && enBd) void cargarHistorial();
  }, [esAdmin, enBd, cargarHistorial]);

  const cambiarAjuste = (empleadoId: string, valor: string) => {
    if (cerrada) return;
    const n = { ...ajustes, [empleadoId]: valor };
    if (!valor.trim()) delete n[empleadoId];
    setAjustes(n);
    if (enBd) setSinGuardar(true);
    else localStorage.setItem(claveAjustes(inicio), JSON.stringify(n));
  };

  const cambiarPagarExtra = (v: boolean) => {
    if (cerrada) return;
    setPagarExtra(v);
    if (enBd) setSinGuardar(true);
  };

  const filas = useMemo(
    () => (datos ? calcularPrenomina(datos, inicio, hoy, { pagarHorasExtra: pagarExtra }) : []),
    [datos, inicio, hoy, pagarExtra]
  );

  if (!esAdmin) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="text-center">
          <Shield className="w-16 h-16 text-neutral-300 dark:text-neutral-600 mx-auto mb-4" />
          <h2 className="text-2xl mb-2">Acceso Restringido</h2>
          <p className="text-muted-foreground">Solo el administrador primario prepara la nómina</p>
        </div>
      </div>
    );
  }

  const ajusteDe = (id: string) => {
    const n = Number(ajustes[id]);
    return Number.isFinite(n) ? n : 0;
  };
  const total = filas.reduce((a, f) => a + totalFila(f, pagarExtra, ajusteDe(f.empleado.id)), 0);
  const sinRegistro = filas.reduce((a, f) => a + f.sinRegistro, 0);
  const horasExtra = filas.reduce((a, f) => a + f.horasExtra, 0);
  const faltas = filas.reduce((a, f) => a + f.faltas, 0);
  const semanaEnCurso = fin >= hoy;
  const conAvisos = filas.filter((f) => f.avisos.length > 0);
  // Si después del cierre cambiaron checadas o incidencias, el total de hoy no coincide.
  const difiereDelCierre = cerrada && !!guardada && Math.abs(guardada.total - total) >= 0.5;

  const ajustesNumericos = () =>
    Object.fromEntries(filas.map((f) => [f.empleado.id, ajusteDe(f.empleado.id)] as const).filter(([, v]) => v !== 0));

  const guardar = async (cerrar: boolean) => {
    if (cerrar) {
      const avisos = [
        semanaEnCurso ? "La semana todavía no termina." : "",
        sinRegistro ? `Hay ${sinRegistro} día(s) sin checada que se están pagando.` : "",
      ].filter(Boolean).join(" ");
      const ok = await confirmar({
        titulo: "Cerrar la prenómina de la semana",
        mensaje: `Se guarda lo que se va a pagar (${formatMonto(Math.round(total * 100) / 100)} para ${filas.length} personas) y la semana ya no se podrá editar hasta reabrirla. ${avisos}`.trim(),
        confirmar: "Cerrar semana",
      });
      if (!ok) return;
    }
    setGuardando(true);
    try {
      const g = await guardarPrenomina({
        inicio,
        pagarHorasExtra: pagarExtra,
        ajustes: ajustesNumericos(),
        filas: fotoFilas(filas, pagarExtra, ajusteDe),
        notas: guardada?.notas ?? null,
        cerrar,
      });
      setGuardada(g);
      setSinGuardar(false);
      localStorage.removeItem(claveAjustes(inicio));
      toast.success(cerrar ? "Semana cerrada" : "Prenómina guardada");
      void cargarHistorial();
    } catch (e) {
      if (e instanceof SinTablaPrenominas) setEnBd(false);
      toast.error("No se guardó la prenómina", { description: (e as Error).message });
    } finally {
      setGuardando(false);
    }
  };

  const reabrir = async () => {
    const ok = await confirmar({
      titulo: "Reabrir la semana",
      mensaje: "La prenómina vuelve a borrador para corregirla. Lo cerrado se reemplaza al volver a cerrarla.",
      confirmar: "Reabrir",
    });
    if (!ok) return;
    setGuardando(true);
    try {
      setGuardada(await reabrirPrenomina(inicio));
      toast.success("La semana quedó en borrador");
      void cargarHistorial();
    } catch (e) {
      toast.error("No se pudo reabrir", { description: (e as Error).message });
    } finally {
      setGuardando(false);
    }
  };

  const cambiarDiaInicio = (dia: number) => {
    localStorage.setItem(CLAVE_INICIO, String(dia));
    setDiaInicio(dia);
    setInicio(inicioDeSemana(inicio, dia));
  };

  const procesarFaltas = async () => {
    const ayer = fechaISO(new Date(Date.now() - 86_400_000));
    const hasta = fin < hoy ? fin : ayer;
    if (hasta < inicio) return;
    setProcesando(true);
    const { data, error } = await supabase.rpc("procesar_faltas", { p_desde: inicio, p_hasta: hasta });
    setProcesando(false);
    if (error) return toast.error("No se pudieron procesar las faltas", { description: error.message });
    toast.success(data ? `Se registraron ${data} falta(s)` : "No hubo faltas que registrar");
    void cargar();
  };

  const filasExport = () =>
    filas.map((f) => {
      const c = (clave: string) => f.conceptos.find((x) => x.clave === clave)?.importe ?? 0;
      return {
        f,
        valores: [
          f.empleado.nombre, f.empleado.puesto ?? "", f.empleado.salario_diario, f.laborables, f.pagados, f.faltas,
          f.noPagados - f.faltas, f.vacaciones, f.retardos, f.minutosRetardo, f.horasExtra,
          c("sueldo"), c("septimo"), c("prima_vacacional"), c("prima_dominical"), c("descanso_laborado") + c("festivo_laborado"),
          f.horasExcesoJornada, c("exceso_jornada"),
          pagarExtra ? f.importeHorasExtra : 0, ajusteDe(f.empleado.id), totalFila(f, pagarExtra, ajusteDe(f.empleado.id)),
        ] as (string | number)[],
      };
    });

  const COLUMNAS = [
    "Empleado", "Puesto", "Salario diario", "Días laborables", "Días pagados", "Faltas injustificadas",
    "Otros días sin pago", "Vacaciones", "Retardos", "Minutos de retardo", "Horas extra detectadas",
    "Sueldo", "Descanso semanal", "Prima vacacional", "Prima dominical", "Descansos trabajados",
    "Horas sobre la jornada legal", "Pago por horas sobre la jornada legal",
    "Horas extra pagadas", "Ajuste", "Total bruto",
  ];

  const exportar = () =>
    descargarArchivo(`prenomina_${inicio}_${fin}.csv`, escribirCsv(COLUMNAS, filasExport().map((x) => x.valores)));

  const imprimir = () => {
    const filasHtml = filasExport()
      .map(({ f }) => {
        const ajuste = ajusteDe(f.empleado.id);
        const conceptos = [
          ...f.conceptos.filter((c) => c.clave !== "horas_extra" || pagarExtra),
          ...(ajuste ? [{ concepto: "Ajuste", importe: ajuste }] : []),
        ];
        return `<tr>
          <td><strong>${escaparHtml(f.empleado.nombre)}</strong><br><small>${escaparHtml(f.empleado.puesto ?? "")} · SD ${formatMonto(f.empleado.salario_diario)}</small></td>
          <td>${f.pagados}/${f.laborables}${f.faltas ? `<br><small>${f.faltas} falta(s)</small>` : ""}</td>
          <td>${conceptos.map((c) => `${escaparHtml(c.concepto)}: ${formatMonto(c.importe)}`).join("<br>")}</td>
          <td class="num"><strong>${formatMonto(totalFila(f, pagarExtra, ajuste))}</strong></td>
          <td class="firma"></td>
        </tr>`;
      })
      .join("");
    imprimirHtml(`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Prenómina ${inicio}</title>
      <style>body{font-family:system-ui,sans-serif;font-size:11px;margin:24px}h1{font-size:16px;margin:0 0 4px}
      table{width:100%;border-collapse:collapse;margin-top:12px}td,th{border:1px solid #bbb;padding:6px;vertical-align:top;text-align:left}
      .num{text-align:right;white-space:nowrap}.firma{width:140px}small{color:#555}</style></head><body>
      <h1>Prenómina del ${escaparHtml(formatFecha(inicio, { day: "numeric", month: "long" }))} al ${escaparHtml(formatFecha(fin, { day: "numeric", month: "long", year: "numeric" }))}</h1>
      <div>Importes brutos, sin ISR ni cuotas del IMSS. Total: <strong>${formatMonto(Math.round(total * 100) / 100)}</strong></div>
      <table><thead><tr><th>Empleado</th><th>Días pagados</th><th>Conceptos</th><th class="num">Total</th><th>Firma de recibido</th></tr></thead>
      <tbody>${filasHtml}</tbody></table></body></html>`);
  };

  return (
    <div className="p-6 space-y-6">
      <div>
        <h1>Prenómina semanal</h1>
        <p className="text-muted-foreground mt-1">
          Sale de las checadas, retardos, faltas, permisos, incapacidades y vacaciones de la semana; revisa y ajusta antes de pagar
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="pn-inicio">Semana que empieza el</Label>
          <div className="flex items-center gap-1">
            <Button variant="outline" size="icon" onClick={() => setInicio(moverSemana(inicio, -1))} aria-label="Semana anterior">‹</Button>
            <Input id="pn-inicio" type="date" value={inicio} onChange={(e) => e.target.value && setInicio(inicioDeSemana(e.target.value, diaInicio))} className="w-40" />
            <Button variant="outline" size="icon" onClick={() => setInicio(moverSemana(inicio, 1))} aria-label="Semana siguiente">›</Button>
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="pn-dia">La semana de pago empieza en</Label>
          <select id="pn-dia" value={diaInicio} onChange={(e) => cambiarDiaInicio(Number(e.target.value))}
            className="h-9 rounded-md border border-input bg-input-background px-3 text-sm">
            {DIAS_SEMANA.slice(1).map((d, i) => (
              <option key={d} value={i + 1}>{d}</option>
            ))}
          </select>
        </div>
        <label className="flex h-9 items-center gap-2 text-sm">
          <input type="checkbox" checked={pagarExtra} disabled={cerrada} onChange={(e) => cambiarPagarExtra(e.target.checked)} />
          Pagar horas extra detectadas
        </label>
        <div className="ml-auto flex flex-wrap gap-2">
          {enBd && !cerrada && (
            <>
              <Button variant="outline" onClick={() => guardar(false)} disabled={guardando || cargando || !filas.length}>
                <Save className="w-4 h-4" />
                {sinGuardar ? "Guardar cambios" : "Guardar borrador"}
              </Button>
              <Button onClick={() => guardar(true)} disabled={guardando || cargando || !filas.length}>
                <Lock className="w-4 h-4" />
                Cerrar semana
              </Button>
            </>
          )}
          {enBd && cerrada && (
            <Button variant="outline" onClick={reabrir} disabled={guardando}>
              <LockOpen className="w-4 h-4" />
              Reabrir
            </Button>
          )}
          <Button variant="outline" onClick={procesarFaltas} disabled={procesando || inicio >= hoy || cerrada}>
            <UserX className="w-4 h-4" />
            {procesando ? "Procesando…" : "Procesar faltas"}
          </Button>
          <Button variant="outline" onClick={exportar} disabled={!filas.length}>
            <Download className="w-4 h-4" />
            CSV
          </Button>
          <Button variant="outline" onClick={imprimir} disabled={!filas.length}>
            <Printer className="w-4 h-4" />
            Imprimir
          </Button>
        </div>
      </div>

      <p className="text-sm text-muted-foreground">
        Del <strong className="text-foreground">{formatFecha(inicio, { weekday: "long", day: "numeric", month: "long" })}</strong> al{" "}
        <strong className="text-foreground">{formatFecha(fin, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</strong>
        {semanaEnCurso && " · semana en curso: los días que faltan se cuentan como trabajados"}
      </p>

      {cerrada && guardada && (
        <div className="flex items-start gap-2 rounded-lg bg-status-completed-bg px-4 py-3 text-sm text-status-completed-text">
          <Lock className="mt-0.5 w-4 h-4 shrink-0" />
          <div>
            Semana cerrada
            {guardada.cerradaAt ? ` el ${formatFecha(guardada.cerradaAt, { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}` : ""} por{" "}
            <strong>{formatMonto(guardada.total)}</strong> ({guardada.personas} personas). Los ajustes ya no se editan; reábrela para corregir.
            {difiereDelCierre && (
              <strong className="block">
                Ojo: con las checadas e incidencias de hoy el total sería {formatMonto(Math.round(total * 100) / 100)}; algo cambió después del cierre.
              </strong>
            )}
          </div>
        </div>
      )}
      {!cerrada && sinGuardar && (
        <p className="flex items-start gap-2 rounded-lg bg-status-in-progress-bg px-4 py-3 text-sm text-status-in-progress-text">
          <AlertTriangle className="mt-0.5 w-4 h-4 shrink-0" />
          Hay ajustes sin guardar en esta semana.
        </p>
      )}
      {!enBd && (
        <p className="flex items-start gap-2 rounded-lg bg-secondary px-4 py-3 text-sm text-muted-foreground">
          <AlertTriangle className="mt-0.5 w-4 h-4 shrink-0" />
          Para guardar y cerrar semanas falta aplicar sql/entradas_material_prenomina.sql; mientras, el ajuste se guarda solo en este navegador.
        </p>
      )}

      {conAvisos.length > 0 && (
        <div className="flex items-start gap-2 rounded-lg bg-status-pending-bg px-4 py-3 text-sm text-status-pending-text">
          <AlertTriangle className="mt-0.5 w-4 h-4 shrink-0" />
          <div>
            <p className="font-medium">
              Revisa {conAvisos.length} persona(s) contra la LFT (jornada máxima de {jornadaMaximaSemanal(fechas[3])} h a la semana
              en {fechas[3].slice(0, 4)}):
            </p>
            <ul className="mt-1 list-disc pl-5">
              {conAvisos.map((f) => (
                <li key={f.empleado.id}>
                  <strong>{f.empleado.nombre}:</strong> {f.avisos.join(" ")}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {sinRegistro > 0 && !cerrada && (
        <p className="flex items-start gap-2 rounded-lg bg-status-in-progress-bg px-4 py-3 text-sm text-status-in-progress-text">
          <AlertTriangle className="mt-0.5 w-4 h-4 shrink-0" />
          {sinRegistro} día(s) sin checada ni incidencia se están pagando. Usa "Procesar faltas" para registrarlas, o
          captura el permiso o la checada manual en Asistencia.
        </p>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard title="Total bruto" value={formatMonto(Math.round(total))} icon={Wallet} color="primary" footer={`${filas.length} personas`} />
        <StatCard title="Faltas injustificadas" value={faltas} icon={UserX} color={faltas ? "danger" : "success"} footer="Se descuenta el día y su parte del descanso" />
        <StatCard title="Retardos" value={filas.reduce((a, f) => a + f.retardos, 0)} icon={Clock} color="warning" footer="No se descuentan (Art. 107 LFT)" />
        <StatCard title="Horas extra detectadas" value={horasExtra.toLocaleString("es-MX")} icon={Users} color="warning" footer={pagarExtra ? "Incluidas en el total" : "No incluidas: actívalas si se autorizaron"} />
      </div>

      <Card>
        <CardContent className="overflow-x-auto pt-6">
          {cargando ? (
            <p className="py-12 text-center text-muted-foreground">Cargando…</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Empleado</TableHead>
                  <TableHead>Semana</TableHead>
                  <TableHead className="text-right">Días pagados</TableHead>
                  <TableHead className="text-right">Percepciones</TableHead>
                  <TableHead className="w-32">Ajuste</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filas.map((f) => (
                  <Fragment key={f.empleado.id}>
                    <FilaEmpleado f={f} fechas={fechas} pagarExtra={pagarExtra} ajuste={ajustes[f.empleado.id] ?? ""} bloqueado={cerrada}
                      onAjuste={(v) => cambiarAjuste(f.empleado.id, v)} abierta={abierta === f.empleado.id}
                      onAbrir={() => setAbierta(abierta === f.empleado.id ? null : f.empleado.id)} total={totalFila(f, pagarExtra, ajusteDe(f.empleado.id))} />
                    {abierta === f.empleado.id && (
                      <TableRow className="bg-secondary/30 hover:bg-secondary/30">
                        <TableCell colSpan={6}>
                          <Desglose f={f} pagarExtra={pagarExtra} ajuste={ajusteDe(f.empleado.id)} inhabiles={datos?.inhabiles ?? new Map()} />
                        </TableCell>
                      </TableRow>
                    )}
                  </Fragment>
                ))}
              </TableBody>
            </Table>
          )}
          {!cargando && !filas.length && <p className="py-8 text-center text-sm text-muted-foreground">No hay empleados en la semana.</p>}
          <p className="mt-3 text-xs text-muted-foreground">
            Importes brutos: no incluyen retención de ISR ni cuotas obreras del IMSS. El ajuste (bonos, préstamos, destajo) se
            guarda con la semana{enBd ? "" : " (por ahora, solo en este navegador)"}.
          </p>
        </CardContent>
      </Card>

      <BonoBordadoCard
        desde={inicio}
        hasta={fin}
        bloqueado={cerrada}
        onSumar={(empleadoId, monto) =>
          cambiarAjuste(empleadoId, String(Math.round((ajusteDe(empleadoId) + monto) * 100) / 100))
        }
      />

      {enBd && historial.length > 0 && (
        <Card>
          <CardContent className="pt-6">
            <p className="mb-3 text-sm font-semibold">Semanas guardadas</p>
            <div className="flex flex-wrap gap-2">
              {historial.map((h) => (
                <button key={h.id} type="button" onClick={() => setInicio(h.inicio)}
                  className={`rounded-lg border px-3 py-2 text-left text-sm transition-colors hover:bg-secondary ${
                    h.inicio === inicio ? "border-primary" : "border-border"
                  }`}>
                  <span className="flex items-center gap-1.5 font-medium">
                    {h.estado === "cerrada" ? <Lock className="w-3.5 h-3.5" /> : <Save className="w-3.5 h-3.5 text-muted-foreground" />}
                    {formatFecha(h.inicio, { day: "numeric", month: "short" })} – {formatFecha(h.fin, { day: "numeric", month: "short" })}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {h.estado === "cerrada" ? "Cerrada" : "Borrador"} · {formatMonto(h.total)}
                  </span>
                </button>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function FilaEmpleado({ f, fechas, pagarExtra, ajuste, bloqueado, onAjuste, abierta, onAbrir, total }: {
  f: FilaNomina; fechas: string[]; pagarExtra: boolean; ajuste: string; bloqueado: boolean; onAjuste: (v: string) => void;
  abierta: boolean; onAbrir: () => void; total: number;
}) {
  const percepciones = f.subtotal + (pagarExtra ? f.importeHorasExtra : 0);
  return (
    <TableRow>
      <TableCell>
        <button type="button" onClick={onAbrir} aria-expanded={abierta} className="flex items-start gap-1.5 text-left">
          <ChevronDown className={`mt-0.5 w-4 h-4 shrink-0 text-muted-foreground transition-transform ${abierta ? "rotate-180" : ""}`} />
          <span>
            <span className="font-medium">{f.empleado.nombre}</span>
            <span className="block text-xs text-muted-foreground">
              {[f.empleado.puesto, `SD ${formatMonto(f.empleado.salario_diario)}`, f.horario?.nombre ?? "Sin horario"].filter(Boolean).join(" · ")}
            </span>
          </span>
        </button>
      </TableCell>
      <TableCell>
        <div className="flex gap-1">
          {f.dias.map((d, i) => {
            const info = ESTADO_DIA[d.estado];
            const retardo = d.retardoMin > 0 ? ` · retardo ${d.retardoMin} min` : "";
            const extra = d.minutosExtra > 0 ? ` · ${Math.round(d.minutosExtra / 6) / 10} h extra` : "";
            return (
              <span key={d.fecha} title={`${formatFecha(fechas[i], { weekday: "long", day: "numeric", month: "short" })}: ${info.texto}${retardo}${extra}`}
                className={`relative inline-flex h-7 w-8 items-center justify-center rounded text-[11px] font-semibold ${info.clase}`}>
                {info.corto}
                {d.retardoMin > 0 && <span className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-amber-500" aria-hidden />}
              </span>
            );
          })}
        </div>
      </TableCell>
      <TableCell className="text-right tabular-nums">
        {f.pagados}/{f.laborables}
        {f.avisos.length > 0 && (
          <AlertTriangle className="ml-1 inline w-3.5 h-3.5 text-status-pending" aria-label={f.avisos.join(" ")}>
            <title>{f.avisos.join(" ")}</title>
          </AlertTriangle>
        )}
        {(f.faltas > 0 || f.retardos > 0) && (
          <span className="block text-xs text-muted-foreground">
            {[f.faltas ? `${f.faltas} falta(s)` : "", f.retardos ? `${f.retardos} retardo(s)` : ""].filter(Boolean).join(" · ")}
          </span>
        )}
      </TableCell>
      <TableCell className="text-right tabular-nums">
        {formatMonto(Math.round(percepciones * 100) / 100)}
        {f.horasExtra > 0 && <span className="block text-xs text-muted-foreground">{f.horasExtra} h extra{pagarExtra ? "" : " sin pagar"}</span>}
      </TableCell>
      <TableCell>
        <Input type="number" step="0.01" inputMode="decimal" value={ajuste} disabled={bloqueado} onChange={(e) => onAjuste(e.target.value)}
          placeholder="0" aria-label={`Ajuste de ${f.empleado.nombre} (negativo para descontar)`} className="h-8 w-28 tabular-nums" />
      </TableCell>
      <TableCell className="text-right tabular-nums font-semibold">{formatMonto(total)}</TableCell>
    </TableRow>
  );
}

function Desglose({ f, pagarExtra, ajuste, inhabiles }: { f: FilaNomina; pagarExtra: boolean; ajuste: number; inhabiles: Map<string, string> }) {
  const conceptos = f.conceptos.filter((c) => c.clave !== "horas_extra" || pagarExtra);
  return (
    <div className="grid gap-4 py-2 md:grid-cols-2">
      <div>
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Días</p>
        <ul className="space-y-1 text-sm">
          {f.dias.map((d) => (
            <li key={d.fecha} className="flex items-center gap-2">
              <span className={`inline-flex h-6 w-8 items-center justify-center rounded text-[11px] font-semibold ${ESTADO_DIA[d.estado].clase}`}>{ESTADO_DIA[d.estado].corto}</span>
              <span className="w-28 capitalize">{formatFecha(d.fecha, { weekday: "short", day: "numeric", month: "short" })}</span>
              <span className="text-muted-foreground">
                {ESTADO_DIA[d.estado].texto}
                {inhabiles.get(d.fecha) ? ` (${inhabiles.get(d.fecha)})` : ""}
                {d.minutosTrabajados != null ? ` · ${Math.floor(d.minutosTrabajados / 60)} h ${d.minutosTrabajados % 60} min` : ""}
                {d.retardoMin > 0 ? ` · retardo ${d.retardoMin} min` : ""}
                {d.minutosExtra > 0 ? ` · ${Math.round(d.minutosExtra / 6) / 10} h extra` : ""}
              </span>
            </li>
          ))}
        </ul>
      </div>
      <div>
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Percepciones</p>
        <table className="w-full text-sm">
          <tbody>
            {conceptos.map((c) => (
              <tr key={c.clave}>
                <td className="py-0.5">{c.concepto}{c.dias != null ? <span className="text-muted-foreground"> · {c.dias} día(s)</span> : null}</td>
                <td className="py-0.5 text-right tabular-nums">{formatMonto(c.importe)}</td>
              </tr>
            ))}
            {!pagarExtra && f.importeHorasExtra > 0 && (
              <tr className="text-muted-foreground">
                <td className="py-0.5">Horas extra detectadas sin pagar ({f.horasExtra} h)</td>
                <td className="py-0.5 text-right tabular-nums">{formatMonto(f.importeHorasExtra)}</td>
              </tr>
            )}
            {ajuste !== 0 && (
              <tr>
                <td className="py-0.5">Ajuste manual</td>
                <td className="py-0.5 text-right tabular-nums">{formatMonto(ajuste)}</td>
              </tr>
            )}
            <tr className="border-t border-border font-semibold">
              <td className="pt-1">Total bruto</td>
              <td className="pt-1 text-right tabular-nums">{formatMonto(totalFila(f, pagarExtra, ajuste))}</td>
            </tr>
          </tbody>
        </table>
        {f.noPagados > 0 && (
          <p className="mt-2 text-xs text-muted-foreground">
            {f.noPagados} día(s) sin pago; el descanso semanal se paga en proporción a los días pagados (Art. 72 LFT).
          </p>
        )}
      </div>
    </div>
  );
}
