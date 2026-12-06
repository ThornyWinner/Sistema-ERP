/**
 * AjustesDisenoDialog.tsx — Parámetros de Diseño (solo el admin primario):
 * rondas de cambios incluidas y precio de la extra, y los datos de la calculadora de
 * bordado (sql/diseno_rondas_bordado_plantillas.sql).
 *
 * Con sql/bordado_mejoras.sql, además «Producción y consumo de Bordado»: jornada y
 * eficiencia (capacidad del taller en horas de cabeza), puntadas supuestas cuando el logo
 * no las tiene, metros de hilo por millar y por cono, y la entretela (material del
 * inventario, margen alrededor del logo y ancho del rollo).
 */
import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";
import { toast } from "sonner";
import { Plus, Settings2, Trash2 } from "lucide-react";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { calcularBordado, guardarParametrosDiseno, pesos, textoMinutos, useParametrosDiseno } from "../../lib/parametrosDiseno";

const campo =
  "w-full rounded-lg border border-border bg-input-background px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20";

type Form = Record<
  | "rondasIncluidas"
  | "precioRondaExtra"
  | "bordadoPpm"
  | "bordadoMinutosManejo"
  | "bordadoCabezas"
  | "bordadoPrecioMillar"
  | "bordadoPrecioMinimo"
  | "bordadoCostoMinuto"
  | "bordadoHorasJornada"
  | "bordadoEficienciaPct"
  | "bordadoPuntadasOmision"
  | "bordadoMetrosMillar"
  | "bordadoMetrosCono"
  | "bordadoEntretelaMaterial"
  | "bordadoEntretelaMargenCm"
  | "bordadoEntretelaAnchoCm",
  string
>;

function Campo({ id, etiqueta, ayuda, valor, onChange, sufijo }: { id: string; etiqueta: string; ayuda?: string; valor: string; onChange: (v: string) => void; sufijo?: string }) {
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="text-sm font-medium">
        {etiqueta}
      </label>
      <div className="flex items-center gap-2">
        <input id={id} value={valor} onChange={(e) => onChange(e.target.value)} inputMode="decimal" className={`${campo} tabular-nums`} />
        {sufijo && <span className="shrink-0 text-xs text-muted-foreground">{sufijo}</span>}
      </div>
      {ayuda && <p className="text-xs text-muted-foreground">{ayuda}</p>}
    </div>
  );
}

export default function AjustesDisenoDialog({ abierto, onClose }: { abierto: boolean; onClose: () => void }) {
  const { parametros } = useParametrosDiseno();
  const [f, setF] = useState<Form | null>(null);
  const [descuentos, setDescuentos] = useState<{ desde: string; pct: string }[]>([]);
  const [guardando, setGuardando] = useState(false);
  const [materiales, setMateriales] = useState<{ id: string; nombre: string; unidad: string }[]>([]);

  useEffect(() => {
    if (!abierto || !parametros?.bordadoAmpliado) return;
    supabase
      .from("materiales")
      .select("id,nombre,unidad")
      .order("nombre")
      .then(({ data }) => setMateriales((data as any[]) ?? []));
  }, [abierto, parametros?.bordadoAmpliado]);

  useEffect(() => {
    if (!abierto || !parametros) return;
    setF({
      rondasIncluidas: String(parametros.rondasIncluidas),
      precioRondaExtra: String(parametros.precioRondaExtra),
      bordadoPpm: String(parametros.bordadoPpm),
      bordadoMinutosManejo: String(parametros.bordadoMinutosManejo),
      bordadoCabezas: String(parametros.bordadoCabezas),
      bordadoPrecioMillar: String(parametros.bordadoPrecioMillar),
      bordadoPrecioMinimo: String(parametros.bordadoPrecioMinimo),
      bordadoCostoMinuto: String(parametros.bordadoCostoMinuto ?? 0),
      bordadoHorasJornada: String(parametros.bordadoHorasJornada),
      bordadoEficienciaPct: String(parametros.bordadoEficienciaPct),
      bordadoPuntadasOmision: String(parametros.bordadoPuntadasOmision),
      bordadoMetrosMillar: String(parametros.bordadoMetrosMillar),
      bordadoMetrosCono: String(parametros.bordadoMetrosCono),
      bordadoEntretelaMaterial: parametros.bordadoEntretelaMaterial ?? "",
      bordadoEntretelaMargenCm: String(parametros.bordadoEntretelaMargenCm),
      bordadoEntretelaAnchoCm: String(parametros.bordadoEntretelaAnchoCm),
    });
    setDescuentos(parametros.bordadoDescuentos.map((d) => ({ desde: String(d.desde), pct: String(d.pct) })));
  }, [abierto, parametros]);

  const n = (s: string) => Number(s.replace(/,/g, ""));
  const set = (k: keyof Form) => (v: string) => setF((prev) => (prev ? { ...prev, [k]: v } : prev));

  const error = (() => {
    if (!f) return null;
    const r = n(f.rondasIncluidas);
    if (!Number.isInteger(r) || r < 0 || r > 10) return "Las rondas incluidas van de 0 a 10.";
    if (!(n(f.bordadoPpm) >= 100 && n(f.bordadoPpm) <= 2000)) return "Las puntadas por minuto van de 100 a 2,000.";
    if (!Number.isInteger(n(f.bordadoCabezas)) || n(f.bordadoCabezas) < 1 || n(f.bordadoCabezas) > 30) return "Las cabezas van de 1 a 30.";
    for (const k of ["precioRondaExtra", "bordadoMinutosManejo", "bordadoPrecioMillar", "bordadoPrecioMinimo", "bordadoCostoMinuto"] as const)
      if (!(n(f[k]) >= 0)) return "Revisa que todos los importes sean números.";
    if (parametros?.bordadoAmpliado) {
      if (!(n(f.bordadoHorasJornada) >= 1 && n(f.bordadoHorasJornada) <= 24)) return "La jornada va de 1 a 24 horas.";
      if (!(n(f.bordadoEficienciaPct) >= 10 && n(f.bordadoEficienciaPct) <= 100)) return "La eficiencia va de 10 a 100 %.";
      if (!(n(f.bordadoPuntadasOmision) >= 0 && n(f.bordadoPuntadasOmision) <= 200000)) return "Las puntadas supuestas van de 0 a 200,000.";
      if (!(n(f.bordadoMetrosMillar) >= 0.5 && n(f.bordadoMetrosMillar) <= 50)) return "Los metros por millar van de 0.5 a 50.";
      if (!(n(f.bordadoMetrosCono) >= 100 && n(f.bordadoMetrosCono) <= 100000)) return "Los metros por cono van de 100 a 100,000.";
      if (!(n(f.bordadoEntretelaMargenCm) >= 0 && n(f.bordadoEntretelaMargenCm) <= 20)) return "El margen de la entretela va de 0 a 20 cm.";
      if (!(n(f.bordadoEntretelaAnchoCm) >= 10 && n(f.bordadoEntretelaAnchoCm) <= 500)) return "El ancho del rollo va de 10 a 500 cm.";
    }
    for (const d of descuentos) {
      if (!Number.isInteger(n(d.desde)) || n(d.desde) < 2) return "Cada descuento empieza en 2 piezas o más.";
      if (!(n(d.pct) >= 0 && n(d.pct) <= 90)) return "Los descuentos van de 0 a 90 %.";
    }
    if (new Set(descuentos.map((d) => n(d.desde))).size !== descuentos.length) return "Hay dos descuentos con la misma cantidad.";
    return null;
  })();

  const guardar = async () => {
    if (!f || error) return;
    setGuardando(true);
    try {
      await guardarParametrosDiseno({
        rondasIncluidas: n(f.rondasIncluidas),
        precioRondaExtra: n(f.precioRondaExtra),
        bordadoPpm: Math.round(n(f.bordadoPpm)),
        bordadoMinutosManejo: n(f.bordadoMinutosManejo),
        bordadoCabezas: n(f.bordadoCabezas),
        bordadoPrecioMillar: n(f.bordadoPrecioMillar),
        bordadoPrecioMinimo: n(f.bordadoPrecioMinimo),
        bordadoCostoMinuto: n(f.bordadoCostoMinuto),
        bordadoDescuentos: descuentos.map((d) => ({ desde: n(d.desde), pct: n(d.pct) })),
        bordadoHorasJornada: n(f.bordadoHorasJornada),
        bordadoEficienciaPct: Math.round(n(f.bordadoEficienciaPct)),
        bordadoPuntadasOmision: Math.round(n(f.bordadoPuntadasOmision)),
        bordadoMetrosMillar: n(f.bordadoMetrosMillar),
        bordadoMetrosCono: Math.round(n(f.bordadoMetrosCono)),
        bordadoEntretelaMaterial: f.bordadoEntretelaMaterial || null,
        bordadoEntretelaMargenCm: n(f.bordadoEntretelaMargenCm),
        bordadoEntretelaAnchoCm: n(f.bordadoEntretelaAnchoCm),
      });
      toast.success("Ajustes de Diseño guardados");
      onClose();
    } catch (err: any) {
      toast.error("No se pudieron guardar", { description: err?.message });
    } finally {
      setGuardando(false);
    }
  };

  // Ejemplo en vivo: logo de pecho de 8,000 puntadas, 50 piezas.
  const ejemplo =
    f && !error
      ? calcularBordado(
          {
            rondasIncluidas: 0,
            precioRondaExtra: 0,
            bordadoPpm: n(f.bordadoPpm),
            bordadoMinutosManejo: n(f.bordadoMinutosManejo),
            bordadoCabezas: n(f.bordadoCabezas),
            bordadoPrecioMillar: n(f.bordadoPrecioMillar),
            bordadoPrecioMinimo: n(f.bordadoPrecioMinimo),
            bordadoCostoMinuto: n(f.bordadoCostoMinuto),
            bordadoDescuentos: descuentos.map((d) => ({ desde: n(d.desde), pct: n(d.pct) })),
            bordadoHorasJornada: 8,
            bordadoEficienciaPct: 70,
            bordadoPuntadasOmision: 8000,
            bordadoMetrosMillar: 5,
            bordadoMetrosCono: 5000,
            bordadoEntretelaMaterial: null,
            bordadoEntretelaMargenCm: 2,
            bordadoEntretelaAnchoCm: 100,
            bordadoAmpliado: false,
          },
          8000,
          50
        )
      : null;

  return (
    <Dialog open={abierto} onOpenChange={(o) => !o && !guardando && onClose()}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Settings2 className="w-5 h-5 text-primary" /> Ajustes de Diseño
          </DialogTitle>
          <DialogDescription>Rondas de cambios incluidas y datos de la calculadora de bordado.</DialogDescription>
        </DialogHeader>

        {!f ? (
          <p className="rounded-lg bg-secondary p-3 text-sm text-muted-foreground">
            {parametros === null ? "Falta ejecutar sql/diseno_rondas_bordado_plantillas.sql." : "Cargando…"}
          </p>
        ) : (
          <div className="space-y-6">
            <section className="space-y-3">
              <h3 className="font-semibold">Rondas de cambios</h3>
              <div className="grid gap-4 sm:grid-cols-2">
                <Campo
                  id="aj-rondas"
                  etiqueta="Rondas incluidas en el precio"
                  ayuda={`Desde la ${n(f.rondasIncluidas) + 1}.ª ronda se propone el cargo extra.`}
                  valor={f.rondasIncluidas}
                  onChange={set("rondasIncluidas")}
                />
                <Campo
                  id="aj-precio-ronda"
                  etiqueta="Precio por ronda extra"
                  ayuda="Sin IVA. En $0 no se cobra ni se avisa."
                  valor={f.precioRondaExtra}
                  onChange={set("precioRondaExtra")}
                  sufijo="MXN"
                />
              </div>
            </section>

            <section className="space-y-3">
              <h3 className="font-semibold">Calculadora de bordado</h3>
              <div className="grid gap-4 sm:grid-cols-3">
                <Campo id="aj-ppm" etiqueta="Puntadas por minuto" ayuda="Velocidad real promedio de la máquina." valor={f.bordadoPpm} onChange={set("bordadoPpm")} />
                <Campo
                  id="aj-manejo"
                  etiqueta="Manejo por pieza"
                  ayuda="Enmarcar, cambiar aro y recortar."
                  valor={f.bordadoMinutosManejo}
                  onChange={set("bordadoMinutosManejo")}
                  sufijo="min"
                />
                <Campo
                  id="aj-cabezas"
                  etiqueta="Cabezas"
                  ayuda="Solo si no hay bordadoras registradas en Producción por persona → Máquinas."
                  valor={f.bordadoCabezas}
                  onChange={set("bordadoCabezas")}
                />
                <Campo id="aj-millar" etiqueta="Precio por 1,000 puntadas" valor={f.bordadoPrecioMillar} onChange={set("bordadoPrecioMillar")} sufijo="MXN" />
                <Campo id="aj-minimo" etiqueta="Precio mínimo por pieza" valor={f.bordadoPrecioMinimo} onChange={set("bordadoPrecioMinimo")} sufijo="MXN" />
                <Campo
                  id="aj-costo"
                  etiqueta="Costo por minuto de máquina"
                  ayuda="Solo lo ven los administradores."
                  valor={f.bordadoCostoMinuto}
                  onChange={set("bordadoCostoMinuto")}
                  sufijo="MXN"
                />
              </div>

              <div className="space-y-2">
                <p className="text-sm font-medium">Descuento por volumen</p>
                {descuentos.map((d, i) => (
                  <div key={i} className="flex items-center gap-2 text-sm">
                    <span className="text-muted-foreground">Desde</span>
                    <input
                      value={d.desde}
                      onChange={(e) => setDescuentos(descuentos.map((x, j) => (j === i ? { ...x, desde: e.target.value } : x)))}
                      inputMode="numeric"
                      aria-label="Desde cuántas piezas"
                      className={`${campo} w-24 tabular-nums`}
                    />
                    <span className="text-muted-foreground">piezas,</span>
                    <input
                      value={d.pct}
                      onChange={(e) => setDescuentos(descuentos.map((x, j) => (j === i ? { ...x, pct: e.target.value } : x)))}
                      inputMode="decimal"
                      aria-label="Porcentaje de descuento"
                      className={`${campo} w-20 tabular-nums`}
                    />
                    <span className="text-muted-foreground">% menos</span>
                    <button
                      type="button"
                      onClick={() => setDescuentos(descuentos.filter((_, j) => j !== i))}
                      className="rounded p-1.5 text-muted-foreground hover:bg-secondary"
                      aria-label="Quitar descuento"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
                {descuentos.length < 10 && (
                  <Button type="button" size="sm" variant="outline" className="gap-1.5" onClick={() => setDescuentos([...descuentos, { desde: "", pct: "" }])}>
                    <Plus className="w-4 h-4" /> Agregar escalón
                  </Button>
                )}
              </div>

              {ejemplo && (
                <p className="rounded-lg bg-secondary px-3 py-2 text-sm">
                  Ejemplo: logo de pecho de 8,000 puntadas, 50 piezas → <strong>{pesos(ejemplo.precioPieza)}</strong> por pieza,{" "}
                  {textoMinutos(ejemplo.minutosPieza)} cada una
                  {ejemplo.costoPieza != null ? ` · costo ${pesos(ejemplo.costoPieza)} (margen ${ejemplo.margenPct ?? 0} %)` : ""}.
                </p>
              )}
            </section>

            {parametros?.bordadoAmpliado && (
              <section className="space-y-3">
                <h3 className="font-semibold">Producción y consumo de Bordado</h3>
                <div className="grid gap-4 sm:grid-cols-3">
                  <Campo id="aj-jornada" etiqueta="Jornada" ayuda="Horas de trabajo al día." valor={f.bordadoHorasJornada} onChange={set("bordadoHorasJornada")} sufijo="h" />
                  <Campo
                    id="aj-eficiencia"
                    etiqueta="Eficiencia"
                    ayuda="Parte de la jornada en que las máquinas sí bordan."
                    valor={f.bordadoEficienciaPct}
                    onChange={set("bordadoEficienciaPct")}
                    sufijo="%"
                  />
                  <Campo
                    id="aj-omision"
                    etiqueta="Puntadas supuestas"
                    ayuda="Para productos cuyo logo aún no tiene puntadas."
                    valor={f.bordadoPuntadasOmision}
                    onChange={set("bordadoPuntadasOmision")}
                  />
                  <Campo
                    id="aj-metros-millar"
                    etiqueta="Hilo por 1,000 puntadas"
                    ayuda="Hilo de arriba, con desperdicio."
                    valor={f.bordadoMetrosMillar}
                    onChange={set("bordadoMetrosMillar")}
                    sufijo="m"
                  />
                  <Campo id="aj-metros-cono" etiqueta="Metros por cono" valor={f.bordadoMetrosCono} onChange={set("bordadoMetrosCono")} sufijo="m" />
                </div>
                <div className="grid gap-4 sm:grid-cols-3">
                  <div className="space-y-1">
                    <label htmlFor="aj-entretela" className="text-sm font-medium">
                      Entretela (pellón)
                    </label>
                    <select
                      id="aj-entretela"
                      value={f.bordadoEntretelaMaterial}
                      onChange={(e) => set("bordadoEntretelaMaterial")(e.target.value)}
                      className={campo}
                    >
                      <option value="">Sin descontar entretela</option>
                      {materiales.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.nombre} ({m.unidad})
                        </option>
                      ))}
                    </select>
                    <p className="text-xs text-muted-foreground">Material del inventario. Unidad m², m (rollo) o pieza.</p>
                  </div>
                  <Campo
                    id="aj-margen"
                    etiqueta="Margen alrededor del logo"
                    valor={f.bordadoEntretelaMargenCm}
                    onChange={set("bordadoEntretelaMargenCm")}
                    sufijo="cm"
                  />
                  <Campo
                    id="aj-ancho-rollo"
                    etiqueta="Ancho del rollo"
                    ayuda="Para convertir el área a metros de rollo."
                    valor={f.bordadoEntretelaAnchoCm}
                    onChange={set("bordadoEntretelaAnchoCm")}
                    sufijo="cm"
                  />
                </div>
                <p className="rounded-lg bg-secondary px-3 py-2 text-sm">
                  Capacidad: cabezas activas × {f.bordadoHorasJornada || "?"} h × {f.bordadoEficienciaPct || "?"} %. Un logo de 8,000 puntadas gasta unos{" "}
                  {Math.round(8 * n(f.bordadoMetrosMillar))} m de hilo por pieza.
                </p>
              </section>
            )}
            {error && <p className="text-sm text-status-pending-text">{error}</p>}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={guardando}>
            Cancelar
          </Button>
          <Button onClick={() => void guardar()} disabled={!f || !!error || guardando}>
            {guardando ? "Guardando…" : "Guardar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
