/**
 * MaquetaDialog.tsx — Maqueta automática: el logo sobre la silueta de la prenda.
 *
 * Todo en el navegador (canvas). Se elige la prenda y su color, se agregan logos (los
 * ligados al producto desde la biblioteca o una imagen de la computadora), cada uno cae
 * en su ubicación (pecho, espalda, manga…) a su medida en cm, y se puede arrastrar y
 * cambiar de tamaño. Opción para quitar el fondo blanco del logo.
 *
 * Al final se descarga el PNG o se sube como versión nueva del boceto (con las vistas
 * que tienen logo lado a lado y la lista de ubicaciones y medidas).
 */
import { useEffect, useMemo, useRef, useState, type PointerEvent as EventoPuntero } from "react";
import { toast } from "sonner";
import { Download, ImagePlus, Loader2, Shirt, Trash2, Upload } from "lucide-react";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { UBICACIONES, enlaceLogo, type LogoCliente, type UbicacionLogo } from "../../lib/logosCliente";
import { subirPropuesta } from "../../lib/disenos";
import {
  ALTO_VISTA,
  ANCHO_VISTA,
  NOMBRE_VISTA,
  PRENDAS_MAQUETA,
  colorDeNombre,
  esOscuro,
  prendaDeProducto,
  silueta,
  tono,
  vistasDe,
  zonaDe,
  type PrendaMaqueta,
  type VistaMaqueta,
} from "../../lib/maqueta";

export interface DatosMaqueta {
  ordenId: string;
  detalleId: string;
  titulo: string;
  producto: string;
  tipoPrenda: string;
  color: string;
  versionNueva: number;
  logos: LogoCliente[];
  /** Puede subir la maqueta como boceto (diseñador o admin primario). */
  puedeSubir: boolean;
}

interface Capa {
  id: string;
  nombre: string;
  original: ImageBitmap;
  sinFondo: ImageBitmap | null;
  quitarFondo: boolean;
  ubicacion: UbicacionLogo;
  vista: VistaMaqueta;
  x: number;
  y: number;
  anchoCm: number;
}

const ESCALA_EXPORTAR = 2;

/** Hace transparente lo casi blanco (fondos de JPG), con borde suave. */
async function sinFondoBlanco(img: ImageBitmap): Promise<ImageBitmap> {
  const c = document.createElement("canvas");
  c.width = img.width;
  c.height = img.height;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) return img;
  ctx.drawImage(img, 0, 0);
  const datos = ctx.getImageData(0, 0, c.width, c.height);
  const p = datos.data;
  for (let i = 0; i < p.length; i += 4) {
    const min = Math.min(p[i], p[i + 1], p[i + 2]);
    if (min >= 245) p[i + 3] = 0;
    else if (min >= 225) p[i + 3] = Math.round(p[i + 3] * ((245 - min) / 20));
  }
  ctx.putImageData(datos, 0, 0);
  return createImageBitmap(c);
}

async function imagenDeBlob(blob: Blob): Promise<ImageBitmap> {
  if (!blob.type.startsWith("image/")) throw new Error("El archivo no es una imagen (PNG, JPG, WEBP o SVG).");
  if (blob.type === "image/svg+xml") {
    // createImageBitmap no siempre acepta SVG: se pasa por <img>.
    const url = URL.createObjectURL(blob);
    try {
      const el = new Image();
      el.src = url;
      await el.decode();
      return await createImageBitmap(el);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  return createImageBitmap(blob);
}

function dibujarVista(
  ctx: CanvasRenderingContext2D,
  prenda: PrendaMaqueta,
  vista: VistaMaqueta,
  color: string,
  capas: Capa[],
  elegida: string | null
) {
  const s = silueta(prenda, vista);
  const borde = esOscuro(color) ? tono(color, 0.35) : tono(color, -0.35);
  ctx.save();
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  for (const pieza of s.piezas) {
    const path = new Path2D(pieza.d);
    ctx.fillStyle = pieza.tono ? tono(color, pieza.tono) : color;
    ctx.fill(path);
    // Sombra suave a los lados para dar volumen.
    ctx.save();
    ctx.clip(path);
    const g = ctx.createLinearGradient(0, 0, ANCHO_VISTA, 0);
    g.addColorStop(0, "rgba(0,0,0,0.14)");
    g.addColorStop(0.3, "rgba(0,0,0,0)");
    g.addColorStop(0.7, "rgba(0,0,0,0)");
    g.addColorStop(1, "rgba(0,0,0,0.14)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, ANCHO_VISTA, ALTO_VISTA);
    ctx.restore();
    ctx.strokeStyle = borde;
    ctx.lineWidth = 2.5;
    ctx.stroke(path);
  }
  ctx.strokeStyle = borde;
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([5, 4]);
  for (const c of s.costuras) ctx.stroke(new Path2D(c));
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;

  for (const capa of capas.filter((c) => c.vista === vista)) {
    const img = capa.quitarFondo && capa.sinFondo ? capa.sinFondo : capa.original;
    const w = capa.anchoCm * s.pxPorCm;
    const h = (w * img.height) / img.width;
    ctx.drawImage(img, capa.x - w / 2, capa.y - h / 2, w, h);
    if (capa.id === elegida) {
      ctx.strokeStyle = "#2563eb";
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(capa.x - w / 2 - 3, capa.y - h / 2 - 3, w + 6, h + 6);
      ctx.setLineDash([]);
    }
  }
  ctx.restore();
}

export default function MaquetaDialog({
  datos,
  onClose,
  onSubido,
}: {
  datos: DatosMaqueta | null;
  onClose: () => void;
  onSubido: () => void;
}) {
  const [prenda, setPrenda] = useState<PrendaMaqueta>("playera");
  const [color, setColor] = useState("#f8f8f6");
  const [vista, setVista] = useState<VistaMaqueta>("frente");
  const [capas, setCapas] = useState<Capa[]>([]);
  const [elegida, setElegida] = useState<string | null>(null);
  const [cargando, setCargando] = useState<string | null>(null);
  const [subiendo, setSubiendo] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const arrastre = useRef<{ id: string; dx: number; dy: number } | null>(null);

  const abierto = !!datos;
  // Al abrir: prenda y color del producto, sin capas.
  useEffect(() => {
    if (!datos) return;
    const p = datos.logos.some((l) => l.ubicacion?.startsWith("gorra")) ? "gorra" : prendaDeProducto(datos.tipoPrenda, datos.producto);
    setPrenda(p);
    setVista(vistasDe(p)[0]);
    setColor(colorDeNombre(datos.color));
    setCapas([]);
    setElegida(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierto]);

  const vistas = vistasDe(prenda);
  const capa = capas.find((c) => c.id === elegida) ?? null;
  const pxPorCm = useMemo(() => silueta(prenda, vista).pxPorCm, [prenda, vista]);

  // Redibuja la vista actual.
  useEffect(() => {
    const c = canvasRef.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.scale(c.width / ANCHO_VISTA, c.height / ALTO_VISTA);
    dibujarVista(ctx, prenda, vista, color, capas, elegida);
  }, [prenda, vista, color, capas, elegida, abierto]);

  // Si cambia la prenda, cada logo vuelve a la zona de su ubicación.
  const cambiarPrenda = (p: PrendaMaqueta) => {
    setPrenda(p);
    setVista(vistasDe(p)[0]);
    setCapas((lista) => lista.map((c) => ({ ...c, ...zonaDe(c.ubicacion, p), anchoCm: c.anchoCm })));
  };

  const agregar = async (nombre: string, obtener: () => Promise<Blob>, ubicacion: UbicacionLogo, anchoCm: number | null) => {
    setCargando(nombre);
    try {
      const original = await imagenDeBlob(await obtener());
      const zona = zonaDe(ubicacion, prenda);
      const nueva: Capa = {
        id: crypto.randomUUID(),
        nombre,
        original,
        sinFondo: await sinFondoBlanco(original).catch(() => null),
        quitarFondo: true,
        ubicacion,
        vista: zona.vista,
        x: zona.x,
        y: zona.y,
        anchoCm: anchoCm && anchoCm > 0 ? anchoCm : zona.anchoCm,
      };
      setCapas((l) => [...l, nueva]);
      setElegida(nueva.id);
      setVista(zona.vista);
    } catch (err: any) {
      toast.error("No se pudo agregar el logo", { description: err?.message });
    } finally {
      setCargando(null);
    }
  };

  const agregarLogo = (l: LogoCliente) =>
    void agregar(
      l.nombre,
      async () => {
        if (!l.archivoVista) throw new Error("El logo no tiene vista previa.");
        const r = await fetch(await enlaceLogo(l.archivoVista));
        if (!r.ok) throw new Error("No se pudo descargar la vista del logo.");
        return r.blob();
      },
      l.ubicacion && l.ubicacion !== "otra" ? l.ubicacion : prenda === "gorra" ? "gorra_frente" : "pecho_izq",
      l.anchoCm
    );

  const actualizar = (id: string, cambios: Partial<Capa>) => setCapas((l) => l.map((c) => (c.id === id ? { ...c, ...cambios } : c)));

  // ---------------------------------------------------------------- arrastrar
  const coords = (e: EventoPuntero<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * ANCHO_VISTA, y: ((e.clientY - r.top) / r.height) * ALTO_VISTA };
  };
  const tocada = (x: number, y: number) =>
    [...capas]
      .reverse()
      .find((c) => {
        if (c.vista !== vista) return false;
        const img = c.original;
        const w = c.anchoCm * pxPorCm;
        const h = (w * img.height) / img.width;
        return Math.abs(x - c.x) <= w / 2 + 6 && Math.abs(y - c.y) <= h / 2 + 6;
      });
  const alPresionar = (e: EventoPuntero<HTMLCanvasElement>) => {
    const { x, y } = coords(e);
    const c = tocada(x, y);
    setElegida(c?.id ?? null);
    if (c) {
      arrastre.current = { id: c.id, dx: x - c.x, dy: y - c.y };
      e.currentTarget.setPointerCapture(e.pointerId);
    }
  };
  const alMover = (e: EventoPuntero<HTMLCanvasElement>) => {
    const a = arrastre.current;
    if (!a) return;
    const { x, y } = coords(e);
    actualizar(a.id, {
      x: Math.round(Math.min(ANCHO_VISTA, Math.max(0, x - a.dx))),
      y: Math.round(Math.min(ALTO_VISTA, Math.max(0, y - a.dy))),
    });
  };
  const alSoltar = () => {
    arrastre.current = null;
  };

  // ---------------------------------------------------------------- exportar
  const generarPng = async (): Promise<Blob> => {
    if (!datos) throw new Error("Sin datos");
    const usadas = vistas.filter((v) => capas.some((c) => c.vista === v));
    const conVistas = usadas.length ? usadas : [vista];
    const cabecera = 70;
    const renglones = capas.length;
    const pie = 26 + renglones * 22;
    const c = document.createElement("canvas");
    c.width = conVistas.length * ANCHO_VISTA * ESCALA_EXPORTAR;
    c.height = (cabecera + ALTO_VISTA + pie) * ESCALA_EXPORTAR;
    const ctx = c.getContext("2d");
    if (!ctx) throw new Error("El navegador no permite generar la imagen.");
    ctx.scale(ESCALA_EXPORTAR, ESCALA_EXPORTAR);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.fillStyle = "#111827";
    ctx.font = "600 20px system-ui, sans-serif";
    ctx.fillText(datos.titulo.slice(0, 90), 20, 32);
    ctx.fillStyle = "#6b7280";
    ctx.font = "14px system-ui, sans-serif";
    ctx.fillText(`Maqueta ilustrativa · medidas aproximadas en talla M · ${new Date().toLocaleDateString("es-MX")}`, 20, 54);
    conVistas.forEach((v, i) => {
      ctx.save();
      ctx.translate(i * ANCHO_VISTA, cabecera);
      dibujarVista(ctx, prenda, v, color, capas, null);
      ctx.fillStyle = "#6b7280";
      ctx.font = "600 14px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(NOMBRE_VISTA[v].toUpperCase(), ANCHO_VISTA / 2, ALTO_VISTA - 4);
      ctx.restore();
    });
    ctx.fillStyle = "#111827";
    ctx.font = "14px system-ui, sans-serif";
    capas.forEach((capa, i) => {
      ctx.fillText(`${i + 1}. ${capa.nombre} — ${UBICACIONES[capa.ubicacion]} · ${capa.anchoCm} cm de ancho`, 20, cabecera + ALTO_VISTA + 28 + i * 22);
    });
    return new Promise((ok, mal) => c.toBlob((b) => (b ? ok(b) : mal(new Error("No se pudo generar la imagen."))), "image/png"));
  };

  const descargar = async () => {
    try {
      const b = await generarPng();
      const url = URL.createObjectURL(b);
      const a = document.createElement("a");
      a.href = url;
      a.download = `maqueta-${(datos?.titulo ?? "").split(" · ")[0] || "diseno"}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err: any) {
      toast.error("No se pudo descargar", { description: err?.message });
    }
  };

  const subir = async () => {
    if (!datos) return;
    setSubiendo(true);
    try {
      const b = await generarPng();
      const archivo = new File([b], `maqueta-${Date.now()}.png`, { type: "image/png" });
      const notas = capas.map((c) => `${UBICACIONES[c.ubicacion]}: ${c.nombre}, ${c.anchoCm} cm`).join(" · ");
      const r = await subirPropuesta(datos.ordenId, datos.detalleId, archivo, `Maqueta automática. ${notas}`.slice(0, 1000));
      toast.success(`Maqueta subida como boceto v${r.version}`, { description: "Se avisó al vendedor para que la mande al cliente." });
      onSubido();
    } catch (err: any) {
      toast.error("No se pudo subir la maqueta", { description: err?.message });
    } finally {
      setSubiendo(false);
    }
  };

  const conVista = datos?.logos.filter((l) => l.archivoVista) ?? [];

  return (
    <Dialog open={abierto} onOpenChange={(o) => !o && !subiendo && onClose()}>
      <DialogContent className="sm:max-w-5xl max-h-[94vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Shirt className="h-5 w-5 text-primary" /> Maqueta automática
          </DialogTitle>
          <DialogDescription>{datos?.titulo}</DialogDescription>
        </DialogHeader>

        <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_18rem]">
          {/* Lienzo */}
          <div className="space-y-2">
            {vistas.length > 1 && (
              <div className="flex gap-1.5" role="group" aria-label="Vista de la prenda">
                {vistas.map((v) => (
                  <button
                    key={v}
                    type="button"
                    aria-pressed={vista === v}
                    onClick={() => setVista(v)}
                    className={`min-h-9 rounded-full border px-3 text-sm ${vista === v ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-secondary"}`}
                  >
                    {NOMBRE_VISTA[v]}
                    {capas.some((c) => c.vista === v) && <span className="ml-1.5 inline-block h-1.5 w-1.5 rounded-full bg-current align-middle" aria-hidden />}
                  </button>
                ))}
              </div>
            )}
            <div className="rounded-lg border border-border bg-[repeating-conic-gradient(#f3f4f6_0_25%,#fff_0_50%)] bg-[length:20px_20px] p-2">
              <canvas
                ref={canvasRef}
                width={ANCHO_VISTA * 2}
                height={ALTO_VISTA * 2}
                onPointerDown={alPresionar}
                onPointerMove={alMover}
                onPointerUp={alSoltar}
                onPointerCancel={alSoltar}
                aria-label={`Maqueta, vista de ${NOMBRE_VISTA[vista].toLowerCase()}. Arrastra el logo para moverlo.`}
                className="mx-auto block w-full max-w-[460px] touch-none cursor-move"
              />
            </div>
            <p className="text-xs text-muted-foreground">Arrastra el logo para moverlo. Medidas aproximadas sobre una talla M.</p>
          </div>

          {/* Controles */}
          <div className="space-y-4 text-sm">
            <div className="grid grid-cols-[1fr_auto] items-end gap-2">
              <label className="space-y-1">
                <span className="text-xs font-medium text-muted-foreground">Prenda</span>
                <select value={prenda} onChange={(e) => cambiarPrenda(e.target.value as PrendaMaqueta)} className="w-full rounded-md border border-border bg-secondary px-2 py-2">
                  {PRENDAS_MAQUETA.map((p) => (
                    <option key={p.valor} value={p.valor}>
                      {p.texto}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-xs font-medium text-muted-foreground">Color</span>
                <input type="color" value={color} onChange={(e) => setColor(e.target.value)} className="block h-9 w-14 cursor-pointer rounded-md border border-border bg-secondary" />
              </label>
            </div>
            {datos?.color && <p className="-mt-2 text-xs text-muted-foreground">Color del pedido: {datos.color}</p>}

            <div className="space-y-2">
              <p className="text-xs font-medium text-muted-foreground">Agregar logo</p>
              {conVista.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  disabled={!!cargando}
                  onClick={() => agregarLogo(l)}
                  className="flex w-full items-center gap-2 rounded-md border border-border px-2.5 py-2 text-left hover:bg-secondary disabled:opacity-60"
                >
                  {cargando === l.nombre ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-4 w-4 shrink-0 text-primary" />}
                  <span className="min-w-0 flex-1 truncate">{l.nombre}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {l.ubicacion ? UBICACIONES[l.ubicacion] : ""}
                    {l.anchoCm ? ` · ${l.anchoCm} cm` : ""}
                  </span>
                </button>
              ))}
              <label className="flex w-full cursor-pointer items-center gap-2 rounded-md border border-dashed border-border px-2.5 py-2 hover:bg-secondary">
                <Upload className="h-4 w-4 text-muted-foreground" />
                <span>Imagen de la computadora…</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/svg+xml"
                  className="sr-only"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (f) void agregar(f.name.replace(/\.[^.]+$/, ""), async () => f, prenda === "gorra" ? "gorra_frente" : "pecho_izq", null);
                  }}
                />
              </label>
              {conVista.length === 0 && (
                <p className="text-xs text-muted-foreground">Liga logos de la biblioteca al producto (botón «Logos») para tenerlos aquí con su medida.</p>
              )}
            </div>

            {capas.length > 0 && (
              <ol className="space-y-1">
                {capas.map((c, i) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setElegida(c.id);
                        setVista(c.vista);
                      }}
                      className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left ${elegida === c.id ? "bg-primary/10 text-primary" : "hover:bg-secondary"}`}
                    >
                      <span className="text-xs tabular-nums">{i + 1}.</span>
                      <span className="min-w-0 flex-1 truncate">{c.nombre}</span>
                      <span className="text-xs text-muted-foreground">{NOMBRE_VISTA[c.vista]}</span>
                    </button>
                  </li>
                ))}
              </ol>
            )}

            {capa && (
              <div className="space-y-3 rounded-lg border border-border p-3">
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-muted-foreground">Ubicación</span>
                  <select
                    value={capa.ubicacion}
                    onChange={(e) => {
                      const u = e.target.value as UbicacionLogo;
                      const z = zonaDe(u, prenda);
                      actualizar(capa.id, { ubicacion: u, vista: z.vista, x: z.x, y: z.y, anchoCm: z.anchoCm });
                      setVista(z.vista);
                    }}
                    className="w-full rounded-md border border-border bg-secondary px-2 py-2"
                  >
                    {(Object.keys(UBICACIONES) as UbicacionLogo[])
                      .filter((u) => (prenda === "gorra" ? u.startsWith("gorra") || u === "otra" : !u.startsWith("gorra")))
                      .map((u) => (
                        <option key={u} value={u}>
                          {UBICACIONES[u]}
                        </option>
                      ))}
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                    Ancho
                    <span className="flex items-center gap-1">
                      <input
                        type="number"
                        min={2}
                        max={40}
                        step={0.5}
                        value={capa.anchoCm}
                        onChange={(e) => actualizar(capa.id, { anchoCm: Math.min(40, Math.max(2, Number(e.target.value) || 2)) })}
                        className="w-16 rounded border border-border bg-secondary px-1.5 py-0.5 text-right text-foreground"
                        aria-label="Ancho en centímetros"
                      />
                      cm
                    </span>
                  </span>
                  <input
                    type="range"
                    min={2}
                    max={40}
                    step={0.5}
                    value={capa.anchoCm}
                    onChange={(e) => actualizar(capa.id, { anchoCm: Number(e.target.value) })}
                    className="w-full accent-primary"
                  />
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={capa.quitarFondo}
                    disabled={!capa.sinFondo}
                    onChange={(e) => actualizar(capa.id, { quitarFondo: e.target.checked })}
                    className="h-4 w-4"
                  />
                  Quitar fondo blanco
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setCapas((l) => l.filter((x) => x.id !== capa.id));
                    setElegida(null);
                  }}
                  className="inline-flex items-center gap-1.5 text-sm text-status-pending-text hover:underline"
                >
                  <Trash2 className="h-4 w-4" /> Quitar este logo
                </button>
              </div>
            )}
          </div>
        </div>

        <DialogFooter className="gap-2 sm:gap-2">
          <Button variant="outline" onClick={onClose} disabled={subiendo}>
            Cerrar
          </Button>
          <Button variant="outline" onClick={() => void descargar()} disabled={capas.length === 0 || subiendo} className="gap-2">
            <Download className="h-4 w-4" /> Descargar PNG
          </Button>
          {datos?.puedeSubir && (
            <Button onClick={() => void subir()} disabled={capas.length === 0 || subiendo} className="gap-2">
              {subiendo ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
              Subir como boceto v{datos.versionNueva}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
