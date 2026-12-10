/**
 * HojaBordadoDialog.tsx — Hoja de máquina y consumo de material de un producto bordado
 * (tablero de Bordado; sql/bordado_mejoras.sql).
 *
 *  - Hoja de máquina: por cada logo de bordado, la secuencia de colores con la aguja
 *    sugerida (un hilo repetido usa la misma aguja), el hilo con su muestra, las
 *    puntadas y los metros de cada color. Sale del ponchado leído; si el logo no tiene
 *    ponchado leído, las puntadas se reparten entre sus hilos (se marca «estimado»).
 *    Se puede ver el recorrido del ponchado e imprimir la hoja para la máquina.
 *  - Hilo y entretela: lo que gasta el pedido (lib/consumoBordado.ts) contra la
 *    existencia, para avisar antes de empezar. El admin primario lo registra como salida
 *    del inventario (una vez por producto; el costeo lo toma solo) o lo anula.
 */
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, Eye, Loader2, PackageMinus, Printer, Undo2 } from "lucide-react";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { confirmar } from "../Confirmar";
import { MuestraHilo } from "./SelectorHilos";
import PonchadoVista from "./PonchadoVista";
import { resumenMedidas, type LogoCliente } from "../../lib/logosCliente";
import { buscarHilo, useCatalogoHilos } from "../../lib/hilos";
import { leerPonchadoGuardado, puntadasPorHilo, usePonchados } from "../../lib/ponchados";
import type { DatosPonchado } from "../../lib/lectorPonchado";
import { useParametrosDiseno } from "../../lib/parametrosDiseno";
import {
  anularConsumoBordado,
  cargarEntretela,
  estimarConsumo,
  registrarConsumoBordado,
  type MaterialEntretela,
  type RegistroConsumo,
} from "../../lib/consumoBordado";
import { escaparHtml, imprimirHtml } from "../../lib/impresion";

export interface DatosHojaBordado {
  ordenId: string;
  detalleId: string;
  folio: string;
  cliente: string;
  producto: string;
  piezas: number;
  logos: LogoCliente[];
}

const n0 = (n: number) => n.toLocaleString("es-MX", { maximumFractionDigits: 0 });
const n2 = (n: number) => n.toLocaleString("es-MX", { maximumFractionDigits: 2 });

export default function HojaBordadoDialog({
  datos,
  onClose,
  registro,
  puedeRegistrar,
  onCambio,
}: {
  datos: DatosHojaBordado | null;
  onClose: () => void;
  /** Consumo ya registrado de este producto. */
  registro?: RegistroConsumo | null;
  /** Admin primario: registra o anula el consumo. */
  puedeRegistrar: boolean;
  onCambio: () => void;
}) {
  const abierto = !!datos;
  const logos = useMemo(() => (datos?.logos ?? []).filter((l) => l.tecnica === "bordado"), [datos]);
  const { porLogo } = usePonchados(
    logos.map((l) => l.id),
    abierto
  );
  const { parametros } = useParametrosDiseno();
  const catalogo = useCatalogoHilos(abierto);
  const [entretela, setEntretela] = useState<MaterialEntretela | null>(null);
  const [dibujos, setDibujos] = useState<Record<string, DatosPonchado | string | "cargando">>({});
  const [trabajando, setTrabajando] = useState(false);

  useEffect(() => {
    if (!abierto) return;
    setDibujos({});
    cargarEntretela(parametros?.bordadoEntretelaMaterial ?? null)
      .then(setEntretela)
      .catch(() => setEntretela(null));
  }, [abierto, parametros?.bordadoEntretelaMaterial]);

  const lineas = useMemo(
    () =>
      datos && parametros
        ? estimarConsumo({ logos, ponchados: porLogo, piezas: datos.piezas, parametros, catalogo: catalogo.hilos, entretela })
        : [],
    [datos, parametros, logos, porLogo, catalogo.hilos, entretela]
  );
  const faltantes = lineas.filter((l) => l.alcanza === false);
  const sinInventario = lineas.filter((l) => !l.materialId);
  const registrables = lineas.filter((l) => l.materialId && (l.cantidad ?? 0) > 0);

  const verDibujo = async (l: LogoCliente) => {
    setDibujos((d) => ({ ...d, [l.id]: "cargando" }));
    const r = await leerPonchadoGuardado(l);
    setDibujos((d) => ({ ...d, [l.id]: r.ok ? r.datos : r.error }));
  };

  const imprimir = () => {
    if (!datos || !parametros) return;
    const bloques = logos
      .map((l) => {
        const pasos = puntadasPorHilo(l, porLogo.get(l.id));
        const filas = pasos
          .map((p) => {
            const hex = buscarHilo(p.hilo, catalogo.hilos)?.hex;
            const metros = ((p.puntadas * datos.piezas) / 1000) * parametros.bordadoMetrosMillar;
            return `<tr><td class="n">${p.paso}</td><td class="n"><b>${p.aguja}</b></td><td>${
              hex ? `<span class="m" style="background:${hex}"></span>` : ""
            }${escaparHtml(p.hilo)}</td><td class="n">${n0(p.puntadas)}</td><td class="n">${n0(metros)} m</td></tr>`;
          })
          .join("");
        return `<h2>${escaparHtml(l.nombre)}</h2><p>${escaparHtml(resumenMedidas(l) || "Sin medidas")}${
          l.puntadas
            ? ` · ${n0(l.puntadas)} puntadas`
            : l.puntadasEstimadas
            ? ` · ≈ ${n0(l.puntadasEstimadas)} puntadas (estimado, sin ponchado)`
            : ""
        }${l.archivoPonchadoNombre ? ` · ponchado: ${escaparHtml(l.archivoPonchadoNombre)}` : ""}${
          pasos.estimado ? " · <i>puntadas por color estimadas</i>" : ""
        }</p>${l.posicion ? `<p>Posición: ${escaparHtml(l.posicion)}</p>` : ""}${
          l.notas ? `<p>Notas: ${escaparHtml(l.notas)}</p>` : ""
        }<table><thead><tr><th>Paso</th><th>Aguja</th><th>Hilo</th><th>Puntadas</th><th>Hilo del pedido</th></tr></thead><tbody>${filas}</tbody></table>`;
      })
      .join("");
    imprimirHtml(`<!doctype html><html><head><meta charset="utf-8"><title>Hoja de máquina ${escaparHtml(datos.folio)}</title>
<style>body{font-family:Arial,sans-serif;font-size:12px;color:#111;margin:24px}h1{font-size:18px;margin:0 0 4px}h2{font-size:14px;margin:18px 0 4px}
table{width:100%;border-collapse:collapse;margin-top:6px}th,td{border:1px solid #999;padding:5px 6px;text-align:left}th{background:#eee}
.n{text-align:right;font-variant-numeric:tabular-nums}.m{display:inline-block;width:12px;height:12px;border:1px solid #555;margin-right:6px;vertical-align:-2px}</style>
</head><body><h1>Hoja de máquina · ${escaparHtml(datos.folio)}</h1><p>${escaparHtml(datos.cliente)} · ${escaparHtml(datos.producto)} · ${n0(
      datos.piezas
    )} piezas</p>${bloques}</body></html>`);
  };

  const registrar = async () => {
    if (!datos) return;
    const ok = await confirmar({
      titulo: "¿Registrar el consumo?",
      mensaje: `Se descuenta del inventario y se carga a ${datos.folio}: ${registrables
        .map((l) => `${l.descripcion} ${n2(l.cantidad ?? 0)} ${l.unidad ?? ""}`)
        .join(", ")}.`,
      confirmar: "Registrar",
    });
    if (!ok) return;
    setTrabajando(true);
    try {
      await registrarConsumoBordado(datos.detalleId, registrables);
      toast.success("Consumo registrado en el inventario");
      onCambio();
    } catch (err: any) {
      toast.error("No se pudo registrar el consumo", { description: err?.message });
    } finally {
      setTrabajando(false);
    }
  };

  const anular = async () => {
    if (!datos) return;
    const ok = await confirmar({
      titulo: "¿Anular el consumo?",
      mensaje: "El material regresa al almacén y se puede volver a registrar.",
      confirmar: "Anular",
      peligro: true,
    });
    if (!ok) return;
    setTrabajando(true);
    try {
      await anularConsumoBordado(datos.detalleId);
      toast.success("Consumo anulado");
      onCambio();
    } catch (err: any) {
      toast.error("No se pudo anular", { description: err?.message });
    } finally {
      setTrabajando(false);
    }
  };

  return (
    <Dialog open={abierto} onOpenChange={(o) => !o && !trabajando && onClose()}>
      <DialogContent className="sm:max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Hoja de máquina y consumo</DialogTitle>
          <DialogDescription>
            {datos ? `${datos.folio} · ${datos.cliente} · ${n0(datos.piezas)} × ${datos.producto}` : ""}
          </DialogDescription>
        </DialogHeader>

        {logos.length === 0 ? (
          <p className="rounded-lg bg-secondary p-3 text-sm text-muted-foreground">
            Este producto no tiene logos de bordado de la biblioteca. Diseño los liga desde su tablero (con sus hilos y
            puntadas o el archivo de ponchado).
          </p>
        ) : (
          <div className="space-y-6">
            {logos.map((l) => {
              const pasos = puntadasPorHilo(l, porLogo.get(l.id));
              const dibujo = dibujos[l.id];
              return (
                <section key={l.id} className="space-y-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="font-semibold">{l.nombre}</h3>
                      <p className="text-xs text-muted-foreground">
                        {resumenMedidas(l) || "Sin medidas"}
                        {l.puntadas
                          ? ` · ${n0(l.puntadas)} puntadas`
                          : l.puntadasEstimadas
                          ? ` · ≈ ${n0(l.puntadasEstimadas)} puntadas (estimado, sin ponchado)`
                          : " · sin puntadas"}
                        {porLogo.get(l.id) ? ` · ${porLogo.get(l.id)!.recortes} recortes` : ""}
                      </p>
                    </div>
                    {l.archivoPonchado && !dibujo && (
                      <Button size="sm" variant="ghost" onClick={() => void verDibujo(l)}>
                        <Eye /> Ver recorrido
                      </Button>
                    )}
                  </div>
                  {dibujo === "cargando" && <p className="text-xs text-muted-foreground">Leyendo el ponchado…</p>}
                  {typeof dibujo === "string" && dibujo !== "cargando" && <p className="text-xs text-muted-foreground">{dibujo}</p>}
                  {dibujo && typeof dibujo === "object" && (
                    <PonchadoVista
                      datos={dibujo}
                      colores={pasos.map((p) => buscarHilo(p.hilo, catalogo.hilos)?.hex ?? null)}
                      className="w-full max-w-xs h-56"
                    />
                  )}
                  {pasos.length === 0 ? (
                    <p className="text-sm text-muted-foreground">El logo no tiene hilos ni puntadas capturados.</p>
                  ) : (
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-border text-left text-xs text-muted-foreground">
                          <th className="py-1 pr-2 font-medium">Paso</th>
                          <th className="py-1 pr-2 font-medium">Aguja</th>
                          <th className="py-1 pr-2 font-medium">Hilo</th>
                          <th className="py-1 pr-2 font-medium text-right">Puntadas</th>
                          <th className="py-1 font-medium text-right">Hilo del pedido</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pasos.map((p) => (
                          <tr key={p.paso} className="border-b border-border/60">
                            <td className="py-1 pr-2 tabular-nums">{p.paso}</td>
                            <td className="py-1 pr-2 font-semibold tabular-nums">{p.aguja}</td>
                            <td className="py-1 pr-2">
                              <span className="inline-flex items-center gap-1.5">
                                <MuestraHilo hex={buscarHilo(p.hilo, catalogo.hilos)?.hex ?? null} />
                                {p.hilo}
                              </span>
                            </td>
                            <td className="py-1 pr-2 text-right tabular-nums">{n0(p.puntadas)}</td>
                            <td className="py-1 text-right tabular-nums">
                              {parametros && datos ? `${n0(((p.puntadas * datos.piezas) / 1000) * parametros.bordadoMetrosMillar)} m` : "—"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                  {pasos.estimado && pasos.length > 0 && (
                    <p className="text-xs text-muted-foreground">
                      Puntadas por color estimadas (repartidas entre los hilos): sube el ponchado .dst del logo para tenerlas exactas.
                    </p>
                  )}
                </section>
              );
            })}

            <section className="space-y-2 rounded-lg border border-border p-4">
              <h3 className="font-semibold">Hilo y entretela del pedido</h3>
              {!parametros ? (
                <p className="text-sm text-muted-foreground">Cargando parámetros…</p>
              ) : lineas.length === 0 ? (
                <p className="text-sm text-muted-foreground">Sin datos para calcular (faltan hilos o puntadas en los logos).</p>
              ) : (
                <ul className="divide-y divide-border text-sm">
                  {lineas.map((l) => (
                    <li key={l.clave} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
                      <span className="inline-flex flex-1 min-w-48 items-center gap-1.5">
                        {l.tipo === "hilo" && <MuestraHilo hex={l.hex} />}
                        {l.tipo === "entretela" ? `Entretela: ${l.descripcion}` : l.descripcion}
                      </span>
                      <span className="tabular-nums text-muted-foreground">
                        {l.tipo === "hilo" ? `${n0(l.base)} m` : `${n2(l.base / 10000)} m²`}
                      </span>
                      <span className="w-28 text-right tabular-nums font-medium">
                        {l.cantidad != null ? `${n2(l.cantidad)} ${l.unidad ?? ""}` : "—"}
                      </span>
                      <span className="w-40 text-right text-xs">
                        {!l.materialId ? (
                          <span className="text-muted-foreground">Sin ligar al inventario</span>
                        ) : l.alcanza === false ? (
                          <span className="text-status-pending-text font-medium">
                            No alcanza (hay {n2(l.stock ?? 0)})
                          </span>
                        ) : (
                          <span className="text-muted-foreground">Hay {n2(l.stock ?? 0)}</span>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {faltantes.length > 0 && !registro && (
                <p className="flex items-start gap-1.5 text-sm text-status-pending-text">
                  <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" /> No alcanza: {faltantes.map((l) => l.descripcion).join(", ")}. Pide
                  material antes de empezar.
                </p>
              )}
              {sinInventario.length > 0 && (
                <p className="text-xs text-muted-foreground">
                  Los hilos sin ligar no se descuentan: lígalos a un material en el Catálogo de hilos.
                </p>
              )}
              <p className="text-xs text-muted-foreground">
                {parametros
                  ? `${n2(parametros.bordadoMetrosMillar)} m de hilo por cada 1,000 puntadas y ${n0(parametros.bordadoMetrosCono)} m por cono (Ajustes de Diseño).`
                  : ""}
                {!entretela && " Sin entretela configurada (o sin acceso al inventario)."}
              </p>
              {registro ? (
                <div className="rounded-md bg-status-completed-bg text-status-completed-text p-2 text-sm">
                  Consumo registrado: {registro.detalle.map((d) => `${d.material} ${n2(d.cantidad)} ${d.unidad}`).join(", ")}.
                </div>
              ) : null}
            </section>
          </div>
        )}

        <DialogFooter className="flex-wrap gap-2">
          {logos.length > 0 && (
            <Button variant="outline" onClick={imprimir} disabled={!parametros}>
              <Printer /> Imprimir hoja de máquina
            </Button>
          )}
          {registro ? (
            <Button
              variant="outline"
              onClick={() => void anular()}
              disabled={!puedeRegistrar || trabajando}
              title={puedeRegistrar ? undefined : "Solo el administrador primario"}
            >
              <Undo2 /> Anular consumo
            </Button>
          ) : (
            logos.length > 0 && (
              <Button
                onClick={() => void registrar()}
                disabled={!puedeRegistrar || trabajando || registrables.length === 0}
                title={puedeRegistrar ? undefined : "Solo el administrador primario registra salidas del inventario"}
              >
                {trabajando ? <Loader2 className="animate-spin" /> : <PackageMinus />} Registrar consumo
              </Button>
            )
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
