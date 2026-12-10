/**
 * CalculadoraBordadoDialog.tsx — Precio y tiempo del bordado por puntadas
 * (lib/parametrosDiseno.ts; parámetros en «Ajustes de Diseño»).
 *
 * Se capturan las ubicaciones (pecho, espalda, manga…) con sus puntadas; si no se
 * conocen, se estiman por tamaño: ancho × alto × qué tanto cubre el logo (medido en su
 * imagen o supuesto) × la base de puntadas por cm², que se ajusta con los ponchados reales
 * (lib/estimadoPuntadas.ts, mejora #5). Muestra el
 * precio por pieza con el descuento por volumen, los minutos por pieza y las horas de
 * máquina del pedido; a los administradores también el costo y el margen.
 * Con `onAplicar` (formulario de orden o cotización) suma el bordado al precio unitario.
 *
 * Si hay bordadoras registradas (Producción por persona → Máquinas), el tiempo del pedido
 * se muestra por máquina (sus cabezas y su velocidad); si no, con las cabezas de Ajustes.
 */
import { useEffect, useMemo, useState } from "react";
import { Calculator, Plus, Ruler, Trash2 } from "lucide-react";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { medirCobertura } from "../../lib/coloresLogo";
import { estimarPorCobertura, textoBase, useCalibracionPuntadas } from "../../lib/estimadoPuntadas";
import {
  DENSIDADES,
  calcularBordado,
  pesos,
  textoHoras,
  textoMinutos,
  tiemposPorMaquina,
  useMaquinasBordado,
  useParametrosDiseno,
  type Densidad,
} from "../../lib/parametrosDiseno";

interface Ubicacion {
  nombre: string;
  puntadas: string;
  /** Estimación por tamaño abierta. */
  estimar?: boolean;
  ancho?: string;
  alto?: string;
  densidad?: Densidad;
  /** Cobertura medida en la imagen (0–1); si falta, se usa la densidad supuesta. */
  cobertura?: number;
  midiendo?: boolean;
  /** Las puntadas vienen del estimado guardado en el logo. */
  estimadoLogo?: boolean;
}

export interface DatosCalculadora {
  titulo?: string;
  cantidad: number;
  /** Ubicaciones conocidas (p. ej. de los logos ligados). */
  ubicaciones?: { nombre: string; puntadas: number | null; estimado?: boolean }[];
}

const campo =
  "w-full rounded-lg border border-border bg-input-background px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20";

const numero = (s: string | undefined) => {
  const n = parseFloat((s ?? "").replace(/,/g, ""));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

export default function CalculadoraBordadoDialog({
  datos,
  onClose,
  onAplicar,
}: {
  datos: DatosCalculadora | null;
  onClose: () => void;
  /** Suma el bordado al precio de la partida (precio por pieza, una nota con el detalle y las puntadas). */
  onAplicar?: (precioPieza: number, resumen: string, puntadas: number) => void;
}) {
  const { parametros, cargando } = useParametrosDiseno();
  const maquinas = useMaquinasBordado(!!datos);
  const [ubicaciones, setUbicaciones] = useState<Ubicacion[]>([]);
  const [cantidad, setCantidad] = useState("1");
  const calibracion = useCalibracionPuntadas(!!datos);

  // Se llena al abrir (no en cada render del formulario de atrás).
  const abierto = !!datos;
  useEffect(() => {
    if (!datos) return;
    setCantidad(String(Math.max(1, datos.cantidad || 1)));
    setUbicaciones(
      datos.ubicaciones?.length
        ? datos.ubicaciones.map((u) => ({
            nombre: u.nombre,
            puntadas: u.puntadas ? String(u.puntadas) : "",
            estimar: !u.puntadas,
            estimadoLogo: !!u.puntadas && !!u.estimado,
            densidad: "normal",
          }))
        : [{ nombre: "Pecho", puntadas: "", densidad: "normal" }]
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierto]);

  const cambiar = (i: number, c: Partial<Ubicacion>) =>
    setUbicaciones((prev) =>
      prev.map((u, j) => {
        if (j !== i) return u;
        const n = { ...u, ...c };
        // Al estimar por tamaño, las puntadas se calculan solas.
        if (n.estimar && ("ancho" in c || "alto" in c || "densidad" in c || "estimar" in c || "cobertura" in c)) {
          const est = estimarPorCobertura(
            numero(n.ancho),
            numero(n.alto),
            n.cobertura ?? DENSIDADES[n.densidad ?? "normal"].factor,
            calibracion.base
          );
          n.puntadas = est ? String(est) : "";
        }
        if ("puntadas" in c) n.estimadoLogo = false;
        return n;
      })
    );

  /** Mide qué tanto cubre el logo en su imagen; si falta el alto, lo saca de la proporción. */
  const medirImagen = async (i: number, f: File | null) => {
    if (!f) return;
    cambiar(i, { midiendo: true });
    try {
      const m = await medirCobertura(f);
      if (!m) throw new Error();
      const u = ubicaciones[i];
      const alto = !numero(u?.alto) && numero(u?.ancho) ? String(Math.round((numero(u!.ancho) / m.proporcion) * 10) / 10) : undefined;
      cambiar(i, { midiendo: false, cobertura: m.cobertura, ...(alto ? { alto } : {}) });
    } catch {
      cambiar(i, { midiendo: false });
    }
  };

  const totalPuntadas = ubicaciones.reduce((s, u) => s + numero(u.puntadas), 0);
  const piezas = Math.max(1, Math.round(numero(cantidad)) || 1);
  const r = useMemo(() => (parametros ? calcularBordado(parametros, totalPuntadas, piezas) : null), [parametros, totalPuntadas, piezas]);
  const estimado = ubicaciones.some((u) => (u.estimar || u.estimadoLogo) && numero(u.puntadas) > 0);
  const porMaquina = useMemo(
    () => (parametros ? tiemposPorMaquina(parametros, totalPuntadas, piezas, maquinas) : []),
    [parametros, totalPuntadas, piezas, maquinas]
  );

  const resumen = () =>
    `Bordado: ${ubicaciones
      .filter((u) => numero(u.puntadas) > 0)
      .map((u) => `${u.nombre || "ubicación"} ${numero(u.puntadas).toLocaleString("es-MX")}`)
      .join(" + ")} puntadas${estimado ? " (estimado)" : ""} · ${pesos(r?.precioPieza ?? 0)}/pza`;

  return (
    <Dialog open={!!datos} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Calculator className="w-5 h-5 text-primary" /> Calculadora de bordado
          </DialogTitle>
          <DialogDescription>{datos?.titulo ?? "Precio y tiempo por pieza según las puntadas del logo."}</DialogDescription>
        </DialogHeader>

        {!parametros ? (
          <p className="rounded-lg bg-secondary p-3 text-sm text-muted-foreground">
            {cargando ? "Cargando parámetros…" : "Falta ejecutar sql/diseno_rondas_bordado_plantillas.sql para usar la calculadora."}
          </p>
        ) : (
          <div className="space-y-4">
            <div className="space-y-3">
              {ubicaciones.map((u, i) => (
                <div key={i} className="space-y-2 rounded-lg border border-border p-3">
                  <div className="flex gap-2">
                    <input
                      value={u.nombre}
                      onChange={(e) => cambiar(i, { nombre: e.target.value })}
                      placeholder="Ubicación (pecho, espalda…)"
                      aria-label="Ubicación"
                      className={`${campo} flex-1`}
                      maxLength={40}
                    />
                    <input
                      value={u.puntadas}
                      onChange={(e) => cambiar(i, { puntadas: e.target.value.replace(/[^\d]/g, ""), estimar: false })}
                      inputMode="numeric"
                      placeholder="Puntadas"
                      aria-label={`Puntadas de ${u.nombre || "la ubicación"}`}
                      className={`${campo} w-32 text-right tabular-nums`}
                    />
                    {ubicaciones.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setUbicaciones(ubicaciones.filter((_, j) => j !== i))}
                        className="rounded-lg p-2 text-muted-foreground hover:bg-secondary"
                        aria-label={`Quitar ${u.nombre || "ubicación"}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                  {u.estimar ? (
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_1fr_2fr]">
                      <label className="text-xs text-muted-foreground">
                        Ancho (cm)
                        <input value={u.ancho ?? ""} onChange={(e) => cambiar(i, { ancho: e.target.value })} inputMode="decimal" className={campo} />
                      </label>
                      <label className="text-xs text-muted-foreground">
                        Alto (cm)
                        <input value={u.alto ?? ""} onChange={(e) => cambiar(i, { alto: e.target.value })} inputMode="decimal" className={campo} />
                      </label>
                      {u.cobertura != null ? (
                        <div className="col-span-2 text-xs text-muted-foreground sm:col-span-1">
                          ¿Qué tan lleno?
                          <p className="py-2 text-foreground">
                            Cubre {Math.round(u.cobertura * 100)} % (medido){" "}
                            <button type="button" className="text-primary hover:underline" onClick={() => cambiar(i, { cobertura: undefined })}>
                              quitar
                            </button>
                          </p>
                        </div>
                      ) : (
                        <label className="col-span-2 text-xs text-muted-foreground sm:col-span-1">
                          ¿Qué tan lleno?
                          <select value={u.densidad ?? "normal"} onChange={(e) => cambiar(i, { densidad: e.target.value as Densidad })} className={campo}>
                            {Object.entries(DENSIDADES).map(([k, d]) => (
                              <option key={k} value={k}>
                                {d.texto}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                      <label className="col-span-2 text-xs text-muted-foreground sm:col-span-3">
                        {u.midiendo ? "Midiendo la imagen…" : "¿Tienes la imagen del logo? Mídela para un estimado más fino:"}
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
                          onChange={(e) => void medirImagen(i, e.target.files?.[0] ?? null)}
                          className="mt-1 block w-full text-xs file:mr-2 file:rounded-md file:border-0 file:bg-secondary file:px-2 file:py-1"
                        />
                      </label>
                      <p className="col-span-2 text-xs text-muted-foreground sm:col-span-3">Base: {textoBase(calibracion)}.</p>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => cambiar(i, { estimar: true })}
                      className="inline-flex items-center gap-1.5 text-xs text-primary hover:underline"
                    >
                      <Ruler className="w-3.5 h-3.5" /> No sé las puntadas: estimar por tamaño
                    </button>
                  )}
                </div>
              ))}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="gap-1.5"
                  onClick={() => setUbicaciones([...ubicaciones, { nombre: "", puntadas: "", densidad: "normal" }])}
                  disabled={ubicaciones.length >= 6}
                >
                  <Plus className="w-4 h-4" /> Otra ubicación
                </Button>
                <label className="flex items-center gap-2 text-sm">
                  Piezas
                  <input
                    value={cantidad}
                    onChange={(e) => setCantidad(e.target.value.replace(/[^\d]/g, ""))}
                    inputMode="numeric"
                    className={`${campo} w-24 text-right tabular-nums`}
                    aria-label="Piezas"
                  />
                </label>
              </div>
            </div>

            {r && totalPuntadas > 0 ? (
              <div className="space-y-3 rounded-xl border border-primary/30 bg-primary/5 p-4">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <p className="text-sm text-muted-foreground">Precio del bordado por pieza</p>
                    <p className="text-3xl font-bold tabular-nums text-foreground">{pesos(r.precioPieza)}</p>
                    <p className="text-xs text-muted-foreground">+ IVA · {r.puntadas.toLocaleString("es-MX")} puntadas{estimado ? " (estimadas)" : ""}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-sm text-muted-foreground">Total del bordado</p>
                    <p className="text-xl font-semibold tabular-nums">{pesos(r.total)}</p>
                    <p className="text-xs text-muted-foreground">{piezas} pzas</p>
                  </div>
                </div>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-1 border-t border-border pt-3 text-sm sm:grid-cols-3">
                  <div>
                    <dt className="text-xs text-muted-foreground">Tiempo por pieza</dt>
                    <dd className="font-medium">{textoMinutos(r.minutosPieza)}</dd>
                  </div>
                  {porMaquina.length === 0 && (
                    <div>
                      <dt className="text-xs text-muted-foreground">Máquina para el pedido</dt>
                      <dd className="font-medium">
                        {textoHoras(r.horasPedido)}
                        {parametros.bordadoCabezas > 1 ? ` (${parametros.bordadoCabezas} cabezas)` : ""}
                      </dd>
                    </div>
                  )}
                  <div>
                    <dt className="text-xs text-muted-foreground">Descuento por volumen</dt>
                    <dd className="font-medium">{r.descuentoPct ? `${r.descuentoPct} %` : "—"}</dd>
                  </div>
                  {r.costoPieza != null && (
                    <>
                      <div>
                        <dt className="text-xs text-muted-foreground">Costo de máquina / pza</dt>
                        <dd className="font-medium">{pesos(r.costoPieza)}</dd>
                      </div>
                      <div>
                        <dt className="text-xs text-muted-foreground">Margen</dt>
                        <dd className={`font-medium ${r.margenPct != null && r.margenPct < 30 ? "text-status-pending-text" : ""}`}>
                          {r.margenPct != null ? `${r.margenPct} %` : "—"}
                        </dd>
                      </div>
                    </>
                  )}
                </dl>
                {porMaquina.length > 0 && (
                  <div className="border-t border-border pt-3">
                    <p className="text-xs text-muted-foreground mb-1">Tiempo del pedido en cada bordadora</p>
                    <ul className="space-y-0.5 text-sm">
                      {porMaquina.map((t, i) => (
                        <li key={t.maquina.id} className="flex justify-between gap-3">
                          <span>
                            {t.maquina.nombre}
                            <span className="text-xs text-muted-foreground">
                              {" "}
                              · {t.ciclos} vuelta{t.ciclos === 1 ? "" : "s"} de {textoMinutos(t.minutosCiclo)}
                            </span>
                          </span>
                          <span className={`tabular-nums ${i === 0 ? "font-semibold" : ""}`}>{textoHoras(t.horas)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <p className="text-xs text-muted-foreground">
                  {r.aplicaMinimo ? `Se aplica el precio mínimo por pieza (${pesos(parametros.bordadoPrecioMinimo)}). ` : ""}
                  {pesos(parametros.bordadoPrecioMillar)} por cada 1,000 puntadas
                  {parametros.bordadoDescuentos.length
                    ? ` · descuentos: ${parametros.bordadoDescuentos.map((d) => `${d.desde}+ pzas ${d.pct} %`).join(", ")}`
                    : ""}
                  . El ponchado del logo se cobra aparte (cargo único de desarrollo).
                </p>
              </div>
            ) : (
              <p className="rounded-lg border border-dashed border-border p-4 text-center text-sm text-muted-foreground">
                Escribe las puntadas de cada ubicación (vienen en la ficha del logo o en el ponchado), o estímalas por tamaño.
              </p>
            )}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cerrar
          </Button>
          {onAplicar && r && totalPuntadas > 0 && (
            <Button
              onClick={() => {
                onAplicar(r.precioPieza, resumen(), totalPuntadas);
                onClose();
              }}
            >
              Sumar {pesos(r.precioPieza)} al precio
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
