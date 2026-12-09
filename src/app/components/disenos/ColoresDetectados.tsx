/**
 * ColoresDetectados.tsx — Colores principales de la vista previa del logo, con el hilo
 * más cercano del catálogo y el Pantone aproximado (lib/coloresLogo.ts).
 *
 * Con una vista nueva se analiza sola y, si los campos de colores (y de hilos, en
 * bordado) están vacíos, los llena; si ya tenían algo, solo los sugiere. Con la vista ya
 * guardada se analiza al pulsar el botón.
 */
import { useEffect, useState } from "react";
import { AlertTriangle, Pipette } from "lucide-react";
import { Button } from "../ui/button";
import { MuestraHilo } from "./SelectorHilos";
import { ESTADO_HILO, textoHilo, type Hilo } from "../../lib/hilos";
import {
  extraerColores,
  sugerirParaColores,
  textoParecido,
  textosParaCampos,
  type ColorDetectado,
} from "../../lib/coloresLogo";

interface Props {
  /** Cambia cuando cambia la imagen (vuelve a analizar si `auto`). */
  clave: string;
  obtener: () => Promise<Blob>;
  /** Analiza en cuanto hay imagen (vista recién elegida). */
  auto: boolean;
  catalogo: Hilo[];
  /** El catálogo ya cargó (el análisis automático lo espera). */
  catalogoListo: boolean;
  /** En bordado también se sugieren y llenan los hilos. */
  conHilos: boolean;
  coloresVacios: boolean;
  hilosVacios: boolean;
  onAplicar: (campos: { colores?: string[]; hilos?: string[] }) => void;
}

export default function ColoresDetectados({ clave, obtener, auto, catalogo, catalogoListo, conHilos, coloresVacios, hilosVacios, onAplicar }: Props) {
  const [detectados, setDetectados] = useState<ColorDetectado[] | null>(null);
  const [usar, setUsar] = useState<boolean[]>([]);
  const [leyendo, setLeyendo] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [llenado, setLlenado] = useState<string | null>(null);

  const analizar = async (llenar: boolean) => {
    setLeyendo(true);
    setError(null);
    setLlenado(null);
    try {
      const colores = await extraerColores(await obtener());
      const d = sugerirParaColores(colores, catalogo);
      setDetectados(d);
      setUsar(d.map(() => true));
      if (!d.length) {
        setError("No se encontraron colores (¿la imagen está vacía o es todo fondo?).");
        return;
      }
      if (llenar) {
        const t = textosParaCampos(d, textoHilo);
        const campos: { colores?: string[]; hilos?: string[] } = {};
        if (coloresVacios && t.colores.length) campos.colores = t.colores;
        if (conHilos && hilosVacios && t.hilos.length) campos.hilos = t.hilos;
        if (campos.colores || campos.hilos) {
          onAplicar(campos);
          setLlenado(
            `Se llenaron ${[campos.colores && "los colores", campos.hilos && "los hilos"].filter(Boolean).join(" y ")} con lo detectado. Revísalos con la guía física.`
          );
        }
      }
    } catch {
      setDetectados(null);
      setError("No se pudo leer la imagen para sacar sus colores.");
    } finally {
      setLeyendo(false);
    }
  };

  useEffect(() => {
    setDetectados(null);
    setError(null);
    setLlenado(null);
    if (auto && catalogoListo) void analizar(true);
    // Solo al cambiar la imagen (o cuando termina de cargar el catálogo).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clave, auto, catalogoListo]);

  const elegidos = (detectados ?? []).filter((_, i) => usar[i]);
  const campos = textosParaCampos(elegidos, textoHilo);

  return (
    <div className="space-y-2 rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">Colores del logo</p>
        {!auto && (
          <Button type="button" size="sm" variant="outline" onClick={() => void analizar(false)} disabled={leyendo}>
            <Pipette className="w-4 h-4 mr-1.5" />
            {detectados ? "Volver a analizar" : "Sacar colores de la vista previa"}
          </Button>
        )}
      </div>
      {leyendo && <p className="text-xs text-muted-foreground">Analizando la imagen…</p>}
      {error && <p className="text-xs text-muted-foreground">{error}</p>}
      {llenado && <p className="text-xs text-status-completed-text">{llenado}</p>}

      {detectados && detectados.length > 0 && (
        <>
          <ul className="divide-y divide-border text-xs">
            {detectados.map((d, i) => {
              const pp = d.pantone ? textoParecido(d.pantone.de) : null;
              const ph = d.hilo ? textoParecido(d.hilo.de) : null;
              const alerta = d.hilo && (d.hilo.item.estado === "agotado" || d.hilo.item.estado === "bajo");
              return (
                <li key={d.hex + i} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-1.5">
                  <label className="flex min-w-28 items-center gap-2">
                    <input
                      type="checkbox"
                      checked={usar[i] ?? true}
                      onChange={(e) => setUsar((u) => u.map((v, j) => (j === i ? e.target.checked : v)))}
                      aria-label={`Usar el color ${d.hex}`}
                    />
                    <MuestraHilo hex={d.hex} className="h-5 w-5" />
                    <span className="tabular-nums text-muted-foreground">{Math.round(d.porcentaje)} %</span>
                  </label>
                  <span className="flex items-center gap-1.5" title={pp ? `Diferencia ΔE ${d.pantone!.de.toFixed(1)}` : undefined}>
                    {d.neutro ? (
                      <span>{d.neutro}</span>
                    ) : d.pantone ? (
                      <>
                        <MuestraHilo hex={d.pantone.item.hex} />
                        <span>Pantone {d.pantone.item.codigo}</span>
                        <span className={pp!.aproximado ? "text-status-in-progress-text" : "text-muted-foreground"}>({pp!.texto})</span>
                      </>
                    ) : null}
                  </span>
                  {conHilos && (
                    <span className="flex items-center gap-1.5" title={ph ? `Diferencia ΔE ${d.hilo!.de.toFixed(1)}` : undefined}>
                      {d.hilo ? (
                        <>
                          <MuestraHilo hex={d.hilo.item.hex} />
                          <span>{textoHilo(d.hilo.item)}</span>
                          <span className={ph!.aproximado ? "text-status-in-progress-text" : "text-muted-foreground"}>({ph!.texto})</span>
                          {alerta && (
                            <span className={`inline-flex items-center gap-1 rounded-full px-1.5 ${ESTADO_HILO[d.hilo.item.estado].clase}`}>
                              <AlertTriangle className="w-3 h-3" />
                              {d.hilo.item.estado === "agotado" ? "agotado" : "bajo"}
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="text-muted-foreground">Sin hilos con muestra en el catálogo</span>
                      )}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" disabled={!campos.colores.length} onClick={() => onAplicar({ colores: campos.colores })}>
              Usar en colores
            </Button>
            {conHilos && (
              <Button type="button" size="sm" variant="outline" disabled={!campos.hilos.length} onClick={() => onAplicar({ hilos: campos.hilos })}>
                Usar en hilos
              </Button>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            Del color que más cubre al que menos{conHilos ? "; acomoda los hilos en el orden de bordado" : ""}. El Pantone es aproximado
            (pantalla); confírmalo con la guía.
          </p>
        </>
      )}
    </div>
  );
}
