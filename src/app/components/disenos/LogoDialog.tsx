/**
 * LogoDialog.tsx — Alta y edición de un logo de la biblioteca del cliente.
 *
 * Captura técnica, ubicación, medidas (cm), posición, colores (Pantone), hilos,
 * puntadas, programa (Corel Draw / Illustrator) y los tres archivos: vista previa,
 * editable (.cdr/.ai/.eps/.svg/.pdf) y ponchado (.dst/.pes/.emb…). Solo diseñadores y
 * el admin primario lo abren (la BD lo exige).
 */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Download, Save, Trash2 } from "lucide-react";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import LogoMiniatura from "./LogoMiniatura";
import SelectorHilos from "./SelectorHilos";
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
        },
      });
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
        onChange={(e) => setArchivos((a) => ({ ...a, [tipo]: e.target.files?.[0] ?? null }))}
        className={archivoClase}
      />
      {archivos[tipo] && <p className="text-xs text-muted-foreground">Se subirá: {archivos[tipo]!.name}</p>}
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
