/**
 * Reportes.tsx — Reportes y análisis de producción (ruta /reportes).
 *
 * Todo se calcula con datos reales para el periodo elegido (esta semana, este mes, este
 * trimestre o este año, hasta hoy) y se compara contra el periodo anterior de la misma
 * duración:
 *  - Producción total: piezas reportadas en la tableta de los talleres (todas las áreas).
 *  - Órdenes completadas: órdenes entregadas en el periodo (fecha del cambio a
 *    "Entregada" en el historial; las ventas que nacen entregadas usan su fecha de alta).
 *  - Entregas a tiempo: de esas, cuántas se entregaron en o antes de su fecha compromiso.
 *  - Ingresos cobrados: pagos registrados en el periodo (los reembolsos restan).
 *  - Producción por día (por semana en el trimestre y por mes en el año).
 *  - Consumo de materiales: salidas del kárdex de materiales.
 *  - Productos más vendidos: piezas de las órdenes creadas en el periodo (sin canceladas).
 *  - Cumplimiento por taller: trabajos terminados en el periodo antes de la fecha de
 *    entrega de su orden.
 *  - Resumen de inventario: materiales y productos actuales.
 *
 * Sin registros en el periodo, cada tarjeta muestra su estado vacío.
 */
import { Card, CardContent, CardHeader, CardTitle } from "../components/Card";
import { useErpData } from "../context/ErpDataContext";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  LineChart,
  Line,
  PieChart,
  Pie,
  Cell,
} from "recharts";
import { TrendingUp, TrendingDown, Package, Shirt, DollarSign, Calendar, Loader2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { supabase } from "../lib/supabase";
import { fechaISO, hoyISO, parseFecha } from "../lib/fechas";
import { FLUJO_TALLERES, NOMBRE_TALLER } from "../lib/avanceProduccion";
import type { Orden } from "../data/modelo";

type Periodo = "semana" | "mes" | "trimestre" | "año";

const COLORES = ["#059669", "#3B82F6", "#F59E0B", "#8B5CF6", "#EF4444", "#9CA3AF"];
const MESES = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];
const DIAS = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];

const moneda = (n: number) =>
  n.toLocaleString("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 0 });

const sumarDias = (iso: string, dias: number) => {
  const d = parseFecha(iso)!;
  d.setDate(d.getDate() + dias);
  return fechaISO(d);
};

/** Fecha local "AAAA-MM-DD" de un timestamp ISO. */
const diaLocal = (ts: string) => fechaISO(new Date(ts));

/** Inicio a medianoche local de un día, como timestamp para filtrar columnas timestamptz. */
const inicioDia = (iso: string) => parseFecha(iso)!.toISOString();

/** Rango del periodo (hasta hoy) y el periodo anterior de la misma duración. */
function rangos(periodo: Periodo) {
  const hoy = hoyISO();
  const d = parseFecha(hoy)!;
  let inicio: Date;
  if (periodo === "semana") {
    inicio = new Date(d);
    inicio.setDate(d.getDate() - ((d.getDay() + 6) % 7)); // lunes
  } else if (periodo === "mes") {
    inicio = new Date(d.getFullYear(), d.getMonth(), 1);
  } else if (periodo === "trimestre") {
    inicio = new Date(d.getFullYear(), Math.floor(d.getMonth() / 3) * 3, 1);
  } else {
    inicio = new Date(d.getFullYear(), 0, 1);
  }
  const desde = fechaISO(inicio);
  const dias = Math.round((d.getTime() - inicio.getTime()) / 86_400_000);
  const antesHasta = sumarDias(desde, -1);
  return { desde, hasta: hoy, antesDesde: sumarDias(antesHasta, -dias), antesHasta };
}

/** Agrupación de la gráfica de producción: por día, por semana o por mes. */
function cubetas(periodo: Periodo, desde: string, hasta: string) {
  const lista: { clave: string; etiqueta: string }[] = [];
  const claveDe = (iso: string): string => {
    if (periodo === "año") return iso.slice(0, 7);
    if (periodo === "trimestre") {
      const d = parseFecha(iso)!;
      d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
      return fechaISO(d);
    }
    return iso;
  };
  for (let f = desde; f <= hasta; f = sumarDias(f, 1)) {
    const clave = claveDe(f);
    if (lista.some((c) => c.clave === clave)) continue;
    const d = parseFecha(clave.length === 7 ? `${clave}-01` : clave)!;
    const etiqueta =
      periodo === "año"
        ? MESES[d.getMonth()]
        : periodo === "trimestre"
        ? `${d.getDate()}/${d.getMonth() + 1}`
        : periodo === "semana"
        ? DIAS[d.getDay()]
        : String(d.getDate());
    lista.push({ clave, etiqueta });
  }
  return { lista, claveDe };
}

interface DatosPeriodo {
  /** Piezas reportadas en la tableta por día. */
  piezas: { fecha: string; cantidad: number }[];
  /** Salidas de material. */
  salidas: { material: string; unidad: string; cantidad: number; fecha: string }[];
  /** Fecha (local) en que cada orden pasó a "Entregada". */
  entregas: Record<string, string>;
}

const SIN_DATOS: DatosPeriodo = { piezas: [], salidas: [], entregas: {} };

async function cargarDatos(desde: string, hasta: string): Promise<DatosPeriodo> {
  const desdeTs = inicioDia(desde);
  const hastaTs = inicioDia(sumarDias(hasta, 1));
  const [reportes, movimientos, entregada] = await Promise.all([
    supabase
      .from("reportes_produccion")
      .select("fecha, reporte_produccion_partidas(cantidad, tipo)")
      .gte("fecha", desde)
      .lte("fecha", hasta),
    supabase
      .from("movimientos_material")
      .select("cantidad, created_at, materiales(nombre, unidad)")
      .eq("tipo_movimiento", "salida")
      .gte("created_at", desdeTs)
      .lt("created_at", hastaTs),
    supabase.from("estados_orden").select("id").eq("nombre", "Entregada").maybeSingle(),
  ]);
  if (reportes.error) throw reportes.error;
  if (movimientos.error) throw movimientos.error;
  if (entregada.error) throw entregada.error;

  const entregas: Record<string, string> = {};
  if (entregada.data) {
    const { data, error } = await supabase
      .from("historial_ordenes")
      .select("orden_id, created_at")
      .eq("estado_nuevo_id", entregada.data.id)
      .gte("created_at", desdeTs)
      .lt("created_at", hastaTs);
    if (error) throw error;
    for (const h of data ?? []) {
      const dia = diaLocal(h.created_at);
      if (!entregas[h.orden_id] || entregas[h.orden_id] < dia) entregas[h.orden_id] = dia;
    }
  }

  type FilaReporte = { fecha: string; reporte_produccion_partidas: { cantidad: number; tipo: string }[] | null };
  type FilaMovimiento = {
    cantidad: number;
    created_at: string;
    materiales: { nombre: string; unidad: string } | { nombre: string; unidad: string }[] | null;
  };
  return {
    piezas: ((reportes.data ?? []) as FilaReporte[]).map((r) => ({
      fecha: r.fecha,
      cantidad: (r.reporte_produccion_partidas ?? [])
        .filter((p) => p.tipo === "piezas")
        .reduce((s, p) => s + p.cantidad, 0),
    })),
    salidas: ((movimientos.data ?? []) as FilaMovimiento[]).map((m) => {
      const mat = Array.isArray(m.materiales) ? m.materiales[0] : m.materiales;
      return {
        material: mat?.nombre ?? "Material",
        unidad: mat?.unidad ?? "",
        cantidad: Math.abs(Number(m.cantidad)),
        fecha: diaLocal(m.created_at),
      };
    }),
    entregas,
  };
}

/** Órdenes entregadas entre dos fechas, con la fecha real de entrega. */
function entregadasEn(ordenes: Orden[], entregas: Record<string, string>, desde: string, hasta: string) {
  return ordenes
    .filter((o) => o.estadoNombre === "Entregada")
    .map((o) => ({ orden: o, fecha: entregas[o.id] ?? o.fechaCreacion }))
    .filter((e) => e.fecha && e.fecha >= desde && e.fecha <= hasta);
}

/** Variación contra el periodo anterior, o null si antes no hubo nada con qué comparar. */
const variacion = (actual: number, anterior: number) =>
  anterior > 0 ? Math.round(((actual - anterior) / anterior) * 100) : null;

function Tendencia({ valor }: { valor: number | null }) {
  if (valor === null) return <p className="text-sm text-muted-foreground mt-2">Sin periodo anterior para comparar</p>;
  const sube = valor >= 0;
  return (
    <p className={`text-sm mt-2 ${sube ? "text-status-completed" : "text-status-pending"}`}>
      {sube ? "+" : ""}
      {valor}% vs. periodo anterior
    </p>
  );
}

function Vacio({ texto }: { texto: string }) {
  return (
    <div className="h-[250px] flex items-center justify-center text-sm text-muted-foreground text-center px-6">
      {texto}
    </div>
  );
}

const estiloTooltip = { backgroundColor: "#fff", border: "1px solid #E5E7EB", borderRadius: "8px" };

export default function Reportes() {
  const { materiales, productos, ordenes } = useErpData();
  const [periodo, setPeriodo] = useState<Periodo>("mes");
  const [datos, setDatos] = useState<DatosPeriodo>(SIN_DATOS);
  const [cargando, setCargando] = useState(true);

  const r = useMemo(() => rangos(periodo), [periodo]);

  // Se carga el periodo actual y el anterior juntos (para las comparaciones).
  useEffect(() => {
    let vigente = true;
    setCargando(true);
    cargarDatos(r.antesDesde, r.hasta)
      .then((d) => vigente && setDatos(d))
      .catch((e) => {
        if (!vigente) return;
        setDatos(SIN_DATOS);
        toast.error("No se pudieron cargar los reportes", { description: e?.message ?? String(e) });
      })
      .finally(() => vigente && setCargando(false));
    return () => {
      vigente = false;
    };
  }, [r]);

  const enPeriodo = (f: string) => f >= r.desde && f <= r.hasta;
  const enAnterior = (f: string) => f >= r.antesDesde && f <= r.antesHasta;

  // --- Indicadores ---
  const produccion = datos.piezas.filter((p) => enPeriodo(p.fecha)).reduce((s, p) => s + p.cantidad, 0);
  const produccionAntes = datos.piezas.filter((p) => enAnterior(p.fecha)).reduce((s, p) => s + p.cantidad, 0);

  const entregadas = entregadasEn(ordenes, datos.entregas, r.desde, r.hasta);
  const entregadasAntes = entregadasEn(ordenes, datos.entregas, r.antesDesde, r.antesHasta);
  const aTiempo = entregadas.filter((e) => !e.orden.fechaEntrega || e.fecha <= e.orden.fechaEntrega).length;

  const pagos = ordenes.flatMap((o) => o.pagos);
  const ingresos = pagos.filter((p) => enPeriodo(p.fecha)).reduce((s, p) => s + p.monto, 0);
  const ingresosAntes = pagos.filter((p) => enAnterior(p.fecha)).reduce((s, p) => s + p.monto, 0);

  // --- Producción por día / semana / mes ---
  const produccionPorDia = useMemo(() => {
    const { lista, claveDe } = cubetas(periodo, r.desde, r.hasta);
    const suma: Record<string, number> = {};
    for (const p of datos.piezas) if (enPeriodo(p.fecha)) suma[claveDe(p.fecha)] = (suma[claveDe(p.fecha)] ?? 0) + p.cantidad;
    return lista.map((c) => ({ dia: c.etiqueta, prendas: suma[c.clave] ?? 0 }));
  }, [datos, periodo, r]);

  // --- Consumo de materiales (los 8 con más salida) ---
  const consumoMateriales = useMemo(() => {
    const suma = new Map<string, { material: string; consumo: number; unidad: string }>();
    for (const s of datos.salidas) {
      if (!enPeriodo(s.fecha)) continue;
      const fila = suma.get(s.material) ?? { material: s.material, consumo: 0, unidad: s.unidad };
      fila.consumo = Math.round((fila.consumo + s.cantidad) * 100) / 100;
      suma.set(s.material, fila);
    }
    return [...suma.values()].sort((a, b) => b.consumo - a.consumo).slice(0, 8);
  }, [datos, r]);

  // --- Productos más vendidos (top 5 + "Otros") ---
  const productosMasVendidos = useMemo(() => {
    const suma = new Map<string, number>();
    for (const o of ordenes) {
      if (o.estadoNombre === "Cancelada" || !enPeriodo(o.fechaCreacion)) continue;
      for (const p of o.productos) suma.set(p.nombre, (suma.get(p.nombre) ?? 0) + p.cantidad);
    }
    const orden = [...suma.entries()].filter(([, c]) => c > 0).sort((a, b) => b[1] - a[1]);
    const top = orden.slice(0, 5).map(([nombre, cantidad]) => ({ nombre, cantidad }));
    const otros = orden.slice(5).reduce((s, [, c]) => s + c, 0);
    if (otros > 0) top.push({ nombre: "Otros", cantidad: otros });
    return top.map((p, i) => ({ ...p, color: COLORES[i % COLORES.length] }));
  }, [ordenes, r]);

  // --- Cumplimiento por taller ---
  const rendimientoTalleres = useMemo(() => {
    const conteo = Object.fromEntries(FLUJO_TALLERES.map((t) => [t, { total: 0, aTiempo: 0 }]));
    for (const o of ordenes) {
      if (o.estadoNombre === "Cancelada") continue;
      for (const p of o.productos) {
        for (const t of p.talleres) {
          const fin = p.fechasTaller?.[t]?.fin;
          if (p.progreso[t] !== "completed" || !fin) continue;
          const dia = diaLocal(fin);
          if (!enPeriodo(dia)) continue;
          conteo[t].total++;
          if (!o.fechaEntrega || dia <= o.fechaEntrega) conteo[t].aTiempo++;
        }
      }
    }
    return FLUJO_TALLERES.filter((t) => conteo[t].total > 0).map((t) => ({
      taller: NOMBRE_TALLER[t],
      ...conteo[t],
      eficiencia: Math.round((conteo[t].aTiempo / conteo[t].total) * 100),
    }));
  }, [ordenes, r]);

  const hayProduccion = produccionPorDia.some((p) => p.prendas > 0);

  return (
    <div className="p-6 space-y-6">
      {/* Encabezado con selector de periodo */}
      <div className="flex items-center justify-between">
        <div>
          <h1>Reportes y Análisis</h1>
          <p className="text-muted-foreground mt-1 flex items-center gap-2">
            Métricas y estadísticas de producción
            {cargando && <Loader2 className="w-4 h-4 animate-spin" aria-label="Cargando" />}
          </p>
        </div>
        <select
          value={periodo}
          onChange={(e) => setPeriodo(e.target.value as Periodo)}
          aria-label="Periodo"
          className="px-4 py-2 bg-card border border-border rounded-lg focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
        >
          <option value="semana">Esta Semana</option>
          <option value="mes">Este Mes</option>
          <option value="trimestre">Este Trimestre</option>
          <option value="año">Este Año</option>
        </select>
      </div>

      {/* Indicadores principales */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
        <Card>
          <CardContent className="p-6">
            <div className="flex items-center justify-between mb-4">
              <div className="p-3 bg-primary/10 rounded-lg">
                <Shirt className="w-6 h-6 text-primary" />
              </div>
              <IconoTendencia valor={variacion(produccion, produccionAntes)} />
            </div>
            <p className="text-sm text-muted-foreground mb-1">Producción Total</p>
            <p className="text-3xl font-semibold">{produccion.toLocaleString("es-MX")}</p>
            <Tendencia valor={variacion(produccion, produccionAntes)} />
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-6">
            <div className="flex items-center justify-between mb-4">
              <div className="p-3 bg-status-completed-bg rounded-lg">
                <Package className="w-6 h-6 text-status-completed" />
              </div>
              <IconoTendencia valor={variacion(entregadas.length, entregadasAntes.length)} />
            </div>
            <p className="text-sm text-muted-foreground mb-1">Órdenes Completadas</p>
            <p className="text-3xl font-semibold">{entregadas.length}</p>
            <Tendencia valor={variacion(entregadas.length, entregadasAntes.length)} />
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-6">
            <div className="flex items-center justify-between mb-4">
              <div className="p-3 bg-status-in-progress-bg rounded-lg">
                <Calendar className="w-6 h-6 text-status-in-progress" />
              </div>
              <span className="text-sm text-muted-foreground">
                {entregadas.length ? `${Math.round((aTiempo / entregadas.length) * 100)}%` : "—"}
              </span>
            </div>
            <p className="text-sm text-muted-foreground mb-1">Entregas a Tiempo</p>
            <p className="text-3xl font-semibold">
              {aTiempo}/{entregadas.length}
            </p>
            <p className="text-sm text-muted-foreground mt-2">órdenes</p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-6">
            <div className="flex items-center justify-between mb-4">
              <div className="p-3 bg-primary/10 rounded-lg">
                <DollarSign className="w-6 h-6 text-primary" />
              </div>
              <IconoTendencia valor={variacion(ingresos, ingresosAntes)} />
            </div>
            <p className="text-sm text-muted-foreground mb-1">Ingresos Cobrados</p>
            <p className="text-3xl font-semibold">{moneda(ingresos)}</p>
            <Tendencia valor={variacion(ingresos, ingresosAntes)} />
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader>
            <CardTitle>
              {periodo === "año" ? "Producción por Mes" : periodo === "trimestre" ? "Producción por Semana" : "Producción por Día"}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {hayProduccion ? (
              <ResponsiveContainer width="100%" height={300}>
                <LineChart data={produccionPorDia}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                  <XAxis dataKey="dia" tick={{ fontSize: 12 }} />
                  <YAxis tick={{ fontSize: 12 }} allowDecimals={false} />
                  <Tooltip contentStyle={estiloTooltip} formatter={(v) => [`${v} piezas`, "Producción"]} />
                  <Line type="monotone" dataKey="prendas" stroke="#059669" strokeWidth={2} dot={{ fill: "#059669", r: 4 }} />
                </LineChart>
              </ResponsiveContainer>
            ) : (
              <Vacio texto="Sin piezas reportadas en la tableta en este periodo." />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Consumo de Materiales</CardTitle>
          </CardHeader>
          <CardContent>
            {consumoMateriales.length ? (
              <ResponsiveContainer width="100%" height={300}>
                {/* layout="vertical": barras horizontales con los materiales en el eje Y */}
                <BarChart data={consumoMateriales} layout="vertical">
                  <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                  <XAxis type="number" tick={{ fontSize: 12 }} />
                  <YAxis dataKey="material" type="category" tick={{ fontSize: 11 }} width={110} />
                  <Tooltip
                    contentStyle={estiloTooltip}
                    formatter={(v, _n, item) => [`${v} ${item?.payload?.unidad ?? ""}`.trim(), "Consumo"]}
                  />
                  <Bar dataKey="consumo" fill="#059669" radius={[0, 8, 8, 0]} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <Vacio texto="Sin salidas de material registradas en este periodo." />
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader>
            <CardTitle>Productos Más Vendidos</CardTitle>
          </CardHeader>
          <CardContent>
            {productosMasVendidos.length ? (
              <div className="flex items-center justify-between">
                <ResponsiveContainer width="50%" height={250}>
                  <PieChart>
                    <Pie data={productosMasVendidos} cx="50%" cy="50%" outerRadius={80} dataKey="cantidad" label={(entry) => entry.cantidad}>
                      {/* Un <Cell> por porción para asignarle su color */}
                      {productosMasVendidos.map((entry, index) => (
                        <Cell key={`producto-vendido-${entry.nombre}-${index}`} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip />
                  </PieChart>
                </ResponsiveContainer>
                {/* Leyenda del pastel */}
                <div className="space-y-3">
                  {productosMasVendidos.map((producto) => (
                    <div key={producto.nombre} className="flex items-center gap-3">
                      <div className="w-4 h-4 rounded" style={{ backgroundColor: producto.color }}></div>
                      <div>
                        <p className="text-sm font-medium">{producto.nombre}</p>
                        <p className="text-xs text-muted-foreground">{producto.cantidad.toLocaleString("es-MX")} unidades</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <Vacio texto="Sin órdenes de venta en este periodo." />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Cumplimiento por Taller</CardTitle>
            <p className="text-sm text-muted-foreground">Trabajos terminados antes de la fecha de entrega de su orden</p>
          </CardHeader>
          <CardContent>
            {rendimientoTalleres.length ? (
              <div className="space-y-4">
                {rendimientoTalleres.map((taller) => (
                  <div key={taller.taller}>
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-sm font-medium">{taller.taller}</span>
                      <span className="text-sm text-foreground">
                        <span className="text-muted-foreground mr-2">
                          {taller.aTiempo} de {taller.total}
                        </span>
                        <span className="font-semibold">{taller.eficiencia}%</span>
                      </span>
                    </div>
                    {/* Color de la barra: verde ≥ 90%, ámbar ≥ 80%, rojo < 80% */}
                    <div className="w-full h-3 bg-secondary rounded-full overflow-hidden">
                      <div
                        className={`h-full transition-all ${
                          taller.eficiencia >= 90
                            ? "bg-status-completed"
                            : taller.eficiencia >= 80
                            ? "bg-status-in-progress"
                            : "bg-status-pending"
                        }`}
                        style={{ width: `${taller.eficiencia}%` }}
                      ></div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <Vacio texto="Ningún taller terminó trabajos en este periodo." />
            )}
          </CardContent>
        </Card>
      </div>

      {/* Resumen de inventario con datos reales.
          Valor total = Σ(stock × precio) de materiales + Σ(stock × precio) de productos */}
      <Card>
        <CardHeader>
          <CardTitle>Resumen de Inventario</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="p-4 bg-secondary rounded-lg">
              <p className="text-sm text-muted-foreground mb-2">Materiales</p>
              <p className="text-2xl font-semibold mb-1">{materiales.length}</p>
              <p className="text-sm text-status-pending">
                {materiales.filter((m) => m.stock < m.stockMinimo).length} con stock bajo
              </p>
            </div>
            <div className="p-4 bg-secondary rounded-lg">
              <p className="text-sm text-muted-foreground mb-2">Productos</p>
              <p className="text-2xl font-semibold mb-1">{productos.length}</p>
              <p className="text-sm text-muted-foreground">
                {productos.reduce((acc, p) => acc + p.stock, 0).toLocaleString("es-MX")} unidades totales
              </p>
            </div>
            <div className="p-4 bg-secondary rounded-lg">
              <p className="text-sm text-muted-foreground mb-2">Valor Total</p>
              <p className="text-2xl font-semibold mb-1">
                {moneda(
                  materiales.reduce((acc, m) => acc + m.stock * m.precio, 0) +
                    productos.reduce((acc, p) => acc + p.stock * p.precio, 0)
                )}
              </p>
              <p className="text-sm text-muted-foreground">Inventario completo</p>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

/** Flecha de subida/bajada junto al ícono del indicador (nada si no hay comparación). */
function IconoTendencia({ valor }: { valor: number | null }) {
  if (valor === null) return null;
  return valor >= 0 ? (
    <TrendingUp className="w-5 h-5 text-status-completed" />
  ) : (
    <TrendingDown className="w-5 h-5 text-status-pending" />
  );
}
