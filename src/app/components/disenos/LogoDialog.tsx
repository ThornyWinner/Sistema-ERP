/**
 * LogoDialog.tsx — Alta y edición de un logo de la biblioteca del cliente.
 *
 * Captura técnica, ubicación, medidas (cm), posición, colores (Pantone), hilos,
 * puntadas, programa (Corel Draw / Illustrator) y los tres archivos: vista previa,
 * editable (.cdr/.ai/.eps/.svg/.pdf) y ponchado (.dst/.pes/.emb…). Solo diseñadores y
 * el admin primario lo abren (la BD lo exige).
 *
 * Ponchado (sql/bordado_mejoras.sql, lib/lectorPonchado.ts): al elegir un .dst, .pes, .exp
 * o .jef se lee en el navegador y se llenan las puntadas (y las medidas si están vacías);
 * se dibuja el recorrido y se avisa si el número de colores no coincide con los hilos o
 * las medidas con las capturadas. Al guardar, la lectura queda en ponchados_logo. Si el
 * logo ya tenía ponchado, se lee al abrir (y se guarda la lectura si faltaba).
 */
import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";
import PonchadoVista from "./PonchadoVista";
import { diferenciasPonchado, esFormatoLegible, leerPonchado, type ResultadoLectura } from "../../lib/lectorPonchado";
import { buscarHilo } from "../../lib/hilos";
import { cargarPonchados, guardarLecturaPonchado, leerPonchadoGuardado } from "../../lib/ponchados";
import { toast } from "sonner";
import { Download, Save, Trash2 } from "lucide-react";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import LogoMiniatura from "./LogoMiniatura";
import AvisoRevisionArchivo from "./AvisoRevisionArchivo";
import SelectorHilos from "./SelectorHilos";
import ColoresDetectados from "./ColoresDetectados";
import { esImagenLegible, medirCobertura } from "../../lib/coloresLogo";
import { diferenciaPct, estimarPorCobertura, textoBase, useCalibracionPuntadas } from "../../lib/estimadoPuntadas";
import { DENSIDADES, type Densidad } from "../../lib/parametrosDiseno";
import { useCatalogoHilos } from "../../lib/hilos";
import {
  ACCEPT,
  CONCEPTOS_DESARROLLO,
  textoCargo,
  type ConceptoDesarrollo,
  PROGRAMAS,
  TECNICAS,
  UBICACIONES,
  aLista,
  cargarClientesLogos,
  descargarArchivoLogo,
  guardarLogo,
  quitarArchivoLogo,
  validarArchivoLogo,
  type DatosLogo,
  type LogoCliente,
  type ProgramaDiseno,
  type TecnicaLogo,
  type TipoArchivoLogo,
  type UbicacionLogo,
} from "../../lib/logosCliente";

export interface DestinoLogo {
  /** Logo a editar; si falta, se crea uno nuevo. */
  logo?: LogoCliente;
  /** Cliente del logo nuevo (si falta, se elige en el formulario). */
  clienteId?: string;
  clienteNombre?: string;
  /** Datos sugeridos para un logo nuevo (p. ej. los de la personalización de la orden). */
  inicial?: Partial<DatosLogo>;
  /** Vista previa sugerida (p. ej. el boceto aprobado). */
  vistaInicial?: File;
}

interface Props {
  destino: DestinoLogo | null;
  onClose: () => void;
  onGuardado: (logoId: string) => void;
}

const VACIO: DatosLogo = {
  nombre: "",
  tecnica: "bordado",
  ubicacion: "pecho_izq",
  anchoCm: null,
  altoCm: null,
  posicion: "",
  colores: [],
  hilos: [],
  puntadas: null,
  programa: "corel",
  notas: "",
  activo: true,
  cargoDesarrollo: null,
  conceptoDesarrollo: null,
  cobertura: null,
  puntadasEstimadas: null,
  estimadoBase: null,
};

const campo =
  "w-full rounded-md border border-border bg-secondary px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20";
const archivoClase =
  "block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-secondary file:px-3 file:py-2 file:text-sm file:font-medium hover:file:bg-secondary/80";

const numero = (v: string) => (v.trim() === "" ? null : Number(v.replace(",", ".")));

export default function LogoDialog({ destino, onClose, onGuardado }: Props) {
  const [datos, setDatos] = useState<DatosLogo>(VACIO);
  const [colores, setColores] = useState("");
  const [hilos, setHilos] = useState("");
  const [ancho, setAncho] = useState("");
  const [alto, setAlto] = useState("");
  const [puntadas, setPuntadas] = useState("");
  const [cargo, setCargo] = useState("");
  const catalogo = useCatalogoHilos(!!destino);
  const [clienteId, setClienteId] = useState("");
  const [clientes, setClientes] = useState<{ id: string; nombre: string }[]>([]);
  const [archivos, setArchivos] = useState<Partial<Record<TipoArchivoLogo, File | null>>>({});
  const [vistaLocal, setVistaLocal] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  // Lectura del ponchado (el nuevo elegido o el guardado del logo).
  const [lectura, setLectura] = useState<ResultadoLectura | null>(null);
  const [leyendo, setLeyendo] = useState(false);
  // Estimado de puntadas (mejora #5): cobertura medida en la vista previa o supuesta.
  const [cobertura, setCobertura] = useState<number | null>(null);
  const [densidad, setDensidad] = useState<Densidad>("normal");
  const [midiendo, setMidiendo] = useState(false);
  const calibracion = useCalibracionPuntadas(!!destino);

  const logo = destino?.logo;

  // Reinicia el formulario cada vez que se abre.
  useEffect(() => {
    if (!destino) return;
    const base: DatosLogo = logo
      ? {
          nombre: logo.nombre,
          tecnica: logo.tecnica,
          ubicacion: logo.ubicacion,
          anchoCm: logo.anchoCm,
          altoCm: logo.altoCm,
          posicion: logo.posicion ?? "",
          colores: logo.colores,
          hilos: logo.hilos,
          puntadas: logo.puntadas,
          programa: logo.programa,
          notas: logo.notas ?? "",
          activo: logo.activo,
          cargoDesarrollo: logo.cargoDesarrollo,
          conceptoDesarrollo: logo.conceptoDesarrollo,
          cobertura: logo.cobertura,
          puntadasEstimadas: logo.puntadasEstimadas,
          estimadoBase: logo.estimadoBase,
        }
      : { ...VACIO, ...destino.inicial };
    setCargo(base.cargoDesarrollo?.toString() ?? "");
    setDatos(base);
    setColores(base.colores.join(", "));
    setHilos(base.hilos.join(", "));
    setAncho(base.anchoCm?.toString() ?? "");
    setAlto(base.altoCm?.toString() ?? "");
    setPuntadas(base.puntadas?.toString() ?? "");
    setClienteId(logo?.clienteId ?? destino.clienteId ?? "");
    setArchivos(destino.vistaInicial ? { vista: destino.vistaInicial } : {});
    setLectura(null);
    setCobertura(logo?.cobertura ?? null);
    setDensidad("normal");
    if (logo?.archivoPonchado && esFormatoLegible(logo.archivoPonchadoNombre || logo.archivoPonchado)) {
      let vigente = true;
      setLeyendo(true);
      cargarPonchados([logo.id])
        .then((m) => leerPonchadoGuardado(logo, { guardar: true, guardado: m.get(logo.id) ?? null }))
        .then((r) => vigente && setLectura(r))
        .catch(() => undefined)
        .finally(() => vigente && setLeyendo(false));
      return () => {
        vigente = false;
      };
    }
    if (!logo && !destino.clienteId) {
      cargarClientesLogos()
        .then(setClientes)
        .catch((err) => toast.error("No se pudieron cargar los clientes", { description: err?.message }));
    }
  }, [destino, logo]);

  useEffect(() => {
    const f = archivos.vista;
    if (!f || !f.type.startsWith("image/")) {
      setVistaLocal(null);
      return;
    }
    const u = URL.createObjectURL(f);
    setVistaLocal(u);
    return () => URL.revokeObjectURL(u);
  }, [archivos.vista]);

  const set = <K extends keyof DatosLogo>(k: K, v: DatosLogo[K]) => setDatos((d) => ({ ...d, [k]: v }));

  // Colores del logo (mejora #4): de la vista recién elegida (solo) o de la guardada (con botón).
  const vistaNueva = archivos.vista && esImagenLegible(archivos.vista.type || archivos.vista.name) ? archivos.vista : null;
  const vistaGuardada = !archivos.vista && logo?.archivoVista && esImagenLegible(logo.archivoVista) ? logo.archivoVista : null;
  const obtenerVista = async (): Promise<Blob> => {
    if (vistaNueva) return vistaNueva;
    const { data, error } = await supabase.storage.from("logos_clientes").download(vistaGuardada!);
    if (error || !data) throw error ?? new Error("Sin archivo");
    return data;
  };
  const claveVista = vistaNueva
    ? `n:${vistaNueva.name}:${vistaNueva.size}:${vistaNueva.lastModified}`
    : vistaGuardada
    ? `g:${vistaGuardada}`
    : "";

  // Cobertura del bordado: se mide con la vista nueva, o con la guardada si aún no se medía.
  useEffect(() => {
    setMidiendo(false);
    if (!destino || datos.tecnica !== "bordado" || !claveVista) return;
    if (!vistaNueva && logo?.cobertura != null) return;
    let vigente = true;
    setMidiendo(true);
    obtenerVista()
      .then(medirCobertura)
      .then((c) => vigente && c && setCobertura(c.cobertura))
      .catch(() => undefined)
      .finally(() => vigente && setMidiendo(false));
    return () => {
      vigente = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [claveVista, datos.tecnica, destino]);

  // Si el logo ya tenía puntadas reales y un estimado, ese estimado (hecho antes del
  // ponchado) se conserva para compararlo; si no, se guarda el nuevo.
  const congelado = !!logo && logo.puntadas != null && logo.puntadasEstimadas != null;
  const estimadoNuevo =
    datos.tecnica === "bordado"
      ? estimarPorCobertura(numero(ancho), numero(alto), cobertura ?? DENSIDADES[densidad].factor, calibracion.base)
      : 0;
  const estimadoGuardar = datos.tecnica !== "bordado" ? null : congelado ? logo!.puntadasEstimadas : estimadoNuevo || null;
  const baseGuardar = congelado ? logo!.estimadoBase : estimadoNuevo ? calibracion.base : null;
  const puntadasReales = numero(puntadas) ?? 0;

  /** Al elegir el ponchado: se lee y llena puntadas (y medidas si están vacías). */
  const elegirPonchado = async (f: File | null) => {
    setArchivos((a) => ({ ...a, ponchado: f }));
    if (!f) {
      setLectura(null);
      return;
    }
    if (!esFormatoLegible(f.name)) {
      setLectura({ ok: false, error: "Este formato no se puede leer automáticamente: captura las puntadas a mano." });
      return;
    }
    setLeyendo(true);
    const r = await leerPonchado(f, f.name);
    setLeyendo(false);
    setLectura(r);
    if (!r.ok) return;
    setPuntadas(String(r.datos.puntadas));
    if (!ancho.trim() && !alto.trim()) {
      setAncho(String(Math.round(r.datos.anchoMm) / 10));
      setAlto(String(Math.round(r.datos.altoMm) / 10));
    }
  };

  const datosLeidos = lectura?.ok ? lectura.datos : null;
  const avisosPonchado = datosLeidos
    ? diferenciasPonchado(datosLeidos, { hilos: aLista(hilos), anchoCm: numero(ancho), altoCm: numero(alto) })
    : [];

  const errorArchivo = (Object.entries(archivos) as [TipoArchivoLogo, File | null][])
    .map(([t, f]) => (f ? validarArchivoLogo(t, f) : null))
    .find(Boolean);
  const medidasMal = [numero(ancho), numero(alto)].some((n) => n !== null && (isNaN(n) || n <= 0 || n > 200));
  const puntadasMal = numero(puntadas) !== null && (isNaN(numero(puntadas)!) || numero(puntadas)! < 0);
  const cargoNum = numero(cargo.replace(/[$\s]/g, ""));
  const cargoMal = cargoNum !== null && (isNaN(cargoNum) || cargoNum < 0 || cargoNum > 100000);
  // Ya cobrado: el monto no se cambia (queda como constancia de lo que se cobró).
  const cargoCobrado = !!logo?.cargoOrdenId;
  const error = !clienteId
    ? "Elige el cliente."
    : !datos.nombre.trim()
    ? "Ponle un nombre al logo (p. ej. «Logo pecho bordado»)."
    : medidasMal
    ? "Las medidas van en centímetros, entre 0 y 200."
    : puntadasMal
    ? "Las puntadas deben ser un número."
    : cargoMal
    ? "El cargo de desarrollo debe ser un monto entre $0 y $100,000."
    : errorArchivo ?? null;

  const guardar = async () => {
    if (error || !destino) return;
    setGuardando(true);
    try {
      const id = await guardarLogo({
        id: logo?.id,
        clienteId,
        anterior: logo,
        archivos,
        datos: {
          ...datos,
          anchoCm: numero(ancho),
          altoCm: numero(alto),
          puntadas: numero(puntadas) === null ? null : Math.round(numero(puntadas)!),
          colores: aLista(colores),
          hilos: aLista(hilos),
          cargoDesarrollo: cargoCobrado ? logo!.cargoDesarrollo : cargoNum,
          conceptoDesarrollo: cargoCobrado ? logo!.conceptoDesarrollo : datos.conceptoDesarrollo,
          cobertura,
          puntadasEstimadas: estimadoGuardar,
          estimadoBase: baseGuardar,
        },
      });
      // La lectura del ponchado nuevo queda ligada a la ruta con la que se guardó.
      if (archivos.ponchado && datosLeidos) {
        const { data } = await supabase.from("logos_cliente").select("archivo_ponchado").eq("id", id).maybeSingle();
        if (data?.archivo_ponchado) {
          await guardarLecturaPonchado(id, data.archivo_ponchado, datosLeidos).catch((err) =>
            toast.error("El logo se guardó, pero no la lectura del ponchado", { description: err?.message })
          );
        }
      }
      toast.success(logo ? "Logo actualizado" : "Logo guardado en la biblioteca");
      onGuardado(id);
    } catch (err: any) {
      toast.error("No se pudo guardar el logo", { description: err?.message });
    } finally {
      setGuardando(false);
    }
  };

  const quitar = async (tipo: TipoArchivoLogo) => {
    if (!logo) return;
    try {
      await quitarArchivoLogo(logo, tipo);
      toast.success("Archivo quitado");
      onGuardado(logo.id);
    } catch (err: any) {
      toast.error("No se pudo quitar el archivo", { description: err?.message });
    }
  };

  const filaArchivo = (tipo: TipoArchivoLogo, titulo: string, ayuda: string, actual?: string | null) => (
    <div className="space-y-1.5">
      <Label htmlFor={`logo-${tipo}`}>{titulo}</Label>
      {actual && !archivos[tipo] && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>Actual: {actual}</span>
          {tipo !== "vista" && logo && (
            <button type="button" className="inline-flex items-center gap-1 text-primary hover:underline" onClick={() => descargarArchivoLogo(logo, tipo)}>
              <Download className="w-3 h-3" /> Descargar
            </button>
          )}
          <button type="button" className="inline-flex items-center gap-1 hover:text-foreground" onClick={() => quitar(tipo)}>
            <Trash2 className="w-3 h-3" /> Quitar
          </button>
        </div>
      )}
      <input
        id={`logo-${tipo}`}
        type="file"
        accept={ACCEPT[tipo]}
        onChange={(e) => {
          const f = e.target.files?.[0] ?? null;
          if (tipo === "ponchado") void elegirPonchado(f);
          else setArchivos((a) => ({ ...a, [tipo]: f }));
        }}
        className={archivoClase}
      />
      {archivos[tipo] && <p className="text-xs text-muted-foreground">Se subirá: {archivos[tipo]!.name}</p>}
      {tipo !== "ponchado" && (
        <AvisoRevisionArchivo
          archivo={archivos[tipo] ?? null}
          // Para sublimación una imagen grande sí sirve como editable: se revisa su resolución.
          uso={tipo === "vista" ? "boceto" : datos.tecnica === "sublimacion" ? "sublimacion" : "fuente"}
          anchoCm={tipo === "fuente" && datos.tecnica === "sublimacion" ? numero(ancho) : null}
        />
      )}
      <p className="text-xs text-muted-foreground">{ayuda}</p>
    </div>
  );

  return (
    <Dialog open={!!destino} onOpenChange={(o) => !o && !guardando && onClose()}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{logo ? "Editar logo" : "Nuevo logo en la biblioteca"}</DialogTitle>
          <DialogDescription>
            {logo?.cliente || destino?.clienteNombre || "Se reutiliza cada vez que el cliente repite su pedido."}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {!logo && !destino?.clienteId && (
            <div className="space-y-1.5">
              <Label htmlFor="logo-cliente">Cliente</Label>
              <select id="logo-cliente" value={clienteId} onChange={(e) => setClienteId(e.target.value)} className={campo}>
                <option value="">Elige un cliente…</option>
                {clientes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nombre}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="logo-nombre">Nombre</Label>
              <Input id="logo-nombre" value={datos.nombre} maxLength={120} onChange={(e) => set("nombre", e.target.value)} placeholder="Logo pecho izquierdo bordado" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="logo-tecnica">Técnica</Label>
              <select id="logo-tecnica" value={datos.tecnica} onChange={(e) => set("tecnica", e.target.value as TecnicaLogo)} className={campo}>
                {Object.entries(TECNICAS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div className="space-y-1.5 col-span-2">
              <Label htmlFor="logo-ubicacion">Ubicación en la prenda</Label>
              <select
                id="logo-ubicacion"
                value={datos.ubicacion ?? ""}
                onChange={(e) => set("ubicacion", (e.target.value || null) as UbicacionLogo | null)}
                className={campo}
              >
                <option value="">Sin indicar</option>
                {Object.entries(UBICACIONES).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="logo-ancho">Ancho (cm)</Label>
              <Input id="logo-ancho" inputMode="decimal" value={ancho} onChange={(e) => setAncho(e.target.value)} placeholder="9" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="logo-alto">Alto (cm)</Label>
              <Input id="logo-alto" inputMode="decimal" value={alto} onChange={(e) => setAlto(e.target.value)} placeholder="4.5" />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="logo-posicion">Posición exacta</Label>
            <Input
              id="logo-posicion"
              value={datos.posicion ?? ""}
              maxLength={300}
              onChange={(e) => set("posicion", e.target.value)}
              placeholder="Centrado, a 8 cm bajo el hombro y 6 cm de la tapeta"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="logo-colores">Colores (Pantone / CMYK)</Label>
              <textarea id="logo-colores" rows={2} value={colores} onChange={(e) => setColores(e.target.value)} placeholder="Pantone 286 C, Pantone Cool Gray 7 C" className={campo} />
              <p className="text-xs text-muted-foreground">Separados por coma o renglón.</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="logo-hilos">Colores de hilo</Label>
              <textarea id="logo-hilos" rows={2} value={hilos} onChange={(e) => setHilos(e.target.value)} placeholder="Madeira 1147 rojo, Madeira 1001 blanco" className={campo} />
              <SelectorHilos valor={hilos} onChange={setHilos} catalogo={catalogo.hilos} />
              <p className="text-xs text-muted-foreground">Marca, código y color, en el orden de bordado.</p>
            </div>
          </div>

          {(vistaNueva || vistaGuardada) && (
            <ColoresDetectados
              clave={claveVista}
              obtener={obtenerVista}
              auto={!!vistaNueva}
              catalogo={catalogo.hilos}
              catalogoListo={!catalogo.cargando}
              conHilos={datos.tecnica === "bordado"}
              coloresVacios={aLista(colores).length === 0}
              hilosVacios={aLista(hilos).length === 0}
              onAplicar={(c) => {
                if (c.colores) setColores(c.colores.join(", "));
                if (c.hilos) setHilos(c.hilos.join(", "));
              }}
            />
          )}

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="logo-puntadas">Puntadas</Label>
              <Input id="logo-puntadas" inputMode="numeric" value={puntadas} onChange={(e) => setPuntadas(e.target.value)} placeholder="8,500" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="logo-programa">Programa del editable</Label>
              <select
                id="logo-programa"
                value={datos.programa ?? ""}
                onChange={(e) => set("programa", (e.target.value || null) as ProgramaDiseno | null)}
                className={campo}
              >
                <option value="">Sin indicar</option>
                {Object.entries(PROGRAMAS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {datos.tecnica === "bordado" && (
            <div className="space-y-1.5 rounded-lg border border-border p-3 text-sm">
              <p className="font-medium">Estimado antes del ponchado</p>
              {!numero(ancho) || !numero(alto) ? (
                <p className="text-xs text-muted-foreground">Captura el ancho y el alto para estimar las puntadas.</p>
              ) : (
                <p>
                  ≈ <span className="font-semibold tabular-nums">{(congelado ? logo!.puntadasEstimadas! : estimadoNuevo).toLocaleString("es-MX")}</span> puntadas
                  {congelado && <span className="text-xs text-muted-foreground"> (el que se hizo antes del ponchado)</span>}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                {midiendo ? (
                  <span>Midiendo la vista previa…</span>
                ) : cobertura != null ? (
                  <span>El diseño cubre {Math.round(cobertura * 100)} % de su rectángulo (medido en la vista previa).</span>
                ) : (
                  <>
                    <label htmlFor="logo-densidad">Sin vista previa para medir; qué tan lleno es:</label>
                    <select
                      id="logo-densidad"
                      value={densidad}
                      onChange={(e) => setDensidad(e.target.value as Densidad)}
                      className="rounded-md border border-border bg-secondary px-2 py-1 text-xs"
                    >
                      {Object.entries(DENSIDADES).map(([k, d]) => (
                        <option key={k} value={k}>
                          {d.texto}
                        </option>
                      ))}
                    </select>
                  </>
                )}
                <span>Base: {textoBase(calibracion)}.</span>
              </div>
              {puntadasReales > 0 && (congelado ? logo!.puntadasEstimadas! : estimadoNuevo) > 0 && (
                <p className="text-xs">
                  {(() => {
                    const d = diferenciaPct(congelado ? logo!.puntadasEstimadas! : estimadoNuevo, puntadasReales);
                    return d === 0
                      ? "El estimado coincide con las puntadas reales."
                      : `Contra las puntadas reales (${puntadasReales.toLocaleString("es-MX")}) el estimado ${d > 0 ? "se pasó" : "se quedó corto"} ${Math.abs(d)} %.`;
                  })()}
                </p>
              )}
              <p className="text-xs text-muted-foreground">
                Mientras no haya ponchado, Bordado planea su carga con este estimado. Las puntadas reales se capturan arriba.
              </p>
            </div>
          )}

          <div className="rounded-lg border border-border p-4 space-y-4">
            <div className="flex items-start gap-4">
              {vistaLocal ? (
                <img src={vistaLocal} alt="Vista previa" className="h-20 w-20 rounded-md border border-border object-contain bg-white" />
              ) : logo ? (
                <LogoMiniatura logo={logo} className="h-20 w-20" />
              ) : null}
              <div className="flex-1">
                {filaArchivo("vista", "Vista previa (PNG, JPG, WEBP o PDF)", "La que se manda al cliente y sale en la ficha técnica.", logo?.archivoVista ? "vista guardada" : null)}
              </div>
            </div>
            {filaArchivo(
              "fuente",
              "Editable de Corel Draw o Illustrator",
              ".cdr, .ai, .eps, .svg o .pdf (hasta 50 MB). Exporta con textos en curvas.",
              logo?.archivoFuenteNombre ?? (logo?.archivoFuente ? "archivo guardado" : null)
            )}
            {filaArchivo(
              "ponchado",
              "Archivo de ponchado (bordadora)",
              ".dst, .pes, .emb, .exp, .jef, .vp3, .xxx, .hus…",
              logo?.archivoPonchadoNombre ?? (logo?.archivoPonchado ? "archivo guardado" : null)
            )}
            {leyendo && <p className="text-xs text-muted-foreground">Leyendo el ponchado…</p>}
            {lectura && !lectura.ok && !leyendo && <p className="text-xs text-muted-foreground">{lectura.error}</p>}
            {datosLeidos && !leyendo && (
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
                <PonchadoVista
                  datos={datosLeidos}
                  colores={aLista(hilos).map((h) => buscarHilo(h, catalogo.hilos)?.hex ?? null)}
                  className="w-full sm:w-48 h-48 shrink-0"
                />
                <div className="space-y-2 text-xs">
                  <p className="text-muted-foreground">
                    Puntadas por color (orden de bordado):{" "}
                    {datosLeidos.puntadasPorColor.map((p) => p.toLocaleString("es-MX")).join(" · ")}
                  </p>
                  {avisosPonchado.map((a) => (
                    <p key={a} className="text-status-in-progress-text">
                      {a}
                    </p>
                  ))}
                  {(numero(ancho) !== Math.round(datosLeidos.anchoMm) / 10 || numero(alto) !== Math.round(datosLeidos.altoMm) / 10) && (
                    <button
                      type="button"
                      className="text-primary hover:underline"
                      onClick={() => {
                        setAncho(String(Math.round(datosLeidos.anchoMm) / 10));
                        setAlto(String(Math.round(datosLeidos.altoMm) / 10));
                      }}
                    >
                      Usar las medidas del ponchado
                    </button>
                  )}
                  {numero(puntadas) !== datosLeidos.puntadas && (
                    <button type="button" className="block text-primary hover:underline" onClick={() => setPuntadas(String(datosLeidos.puntadas))}>
                      Usar las puntadas del ponchado ({datosLeidos.puntadas.toLocaleString("es-MX")})
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="rounded-lg border border-border p-4 space-y-3">
            <div>
              <p className="text-sm font-medium">Cargo único de desarrollo</p>
              <p className="text-xs text-muted-foreground">
                Si hubo que vectorizar el logo o ponchar uno nuevo, anota el costo: el vendedor lo agrega a la orden una
                sola vez y al repetir el pedido el sistema recuerda que ya se pagó.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="logo-concepto">Concepto</Label>
                <select
                  id="logo-concepto"
                  disabled={cargoCobrado}
                  value={datos.conceptoDesarrollo ?? "vectorizado"}
                  onChange={(e) => set("conceptoDesarrollo", e.target.value as ConceptoDesarrollo)}
                  className={campo}
                >
                  {Object.entries(CONCEPTOS_DESARROLLO).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="logo-cargo">Costo (sin IVA)</Label>
                <Input
                  id="logo-cargo"
                  inputMode="decimal"
                  disabled={cargoCobrado}
                  value={cargo}
                  onChange={(e) => setCargo(e.target.value)}
                  placeholder="Vacío = sin cargo"
                />
              </div>
            </div>
            {logo && textoCargo(logo) && <p className="text-xs text-muted-foreground">{textoCargo(logo)}</p>}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="logo-notas">Notas</Label>
            <textarea
              id="logo-notas"
              rows={2}
              maxLength={2000}
              value={datos.notas ?? ""}
              onChange={(e) => set("notas", e.target.value)}
              placeholder="Usar respaldo tear-away; en prendas oscuras cambiar el negro por gris 1011…"
              className={campo}
            />
          </div>

          {logo && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={!datos.activo} onChange={(e) => set("activo", !e.target.checked)} />
              Archivar (el cliente ya no lo usa; no se copia al repetir pedidos)
            </label>
          )}

          {error && <p className="text-sm text-muted-foreground">{error}</p>}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={guardando}>
            Cancelar
          </Button>
          <Button onClick={guardar} disabled={!!error || guardando} className="gap-2">
            <Save className="w-4 h-4" />
            {guardando ? "Guardando…" : "Guardar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
