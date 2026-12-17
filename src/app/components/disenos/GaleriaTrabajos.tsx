/**
 * GaleriaTrabajos.tsx — Galería de trabajos aprobados (sql/diseno_galeria.sql).
 *
 * - <GaleriaTrabajos />: buscador por giro, técnica y prenda con tarjetas; se usa en la
 *   página /disenos/galeria y dentro de <ElegirBaseDialog />.
 * - <ElegirBaseDialog />: «Partir de un diseño anterior» para un producto: copia el boceto
 *   aprobado como referencia, si el cliente del diseño lo permite.
 */
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { CopyPlus, Eye, EyeOff, FileText, ImageOff, Images, Loader2, Pencil, Search, ShieldCheck } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { formatFecha } from "../../lib/fechas";
import { etiquetaTipoPrenda } from "../../data/modelo";
import {
  PERMISOS_GALERIA,
  TECNICAS_GALERIA,
  clavePermiso,
  esPdfGaleria,
  guardarGaleriaCliente,
  ocultarEnGaleria,
  puedeUsarComoBase,
  usarComoBase,
  useGaleriaDisenos,
  type PermisoGaleria,
  type TecnicaGaleria,
  type TrabajoGaleria,
} from "../../lib/galeria";
import { useAuth } from "../../context/AuthContext";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";

const control =
  "h-9 px-3 bg-secondary rounded-lg border border-transparent text-sm focus:border-primary focus:outline-none";
const POR_PAGINA = 36;

export interface DestinoBase {
  ordenId: string;
  detalleId: string;
  clienteId?: string | null;
  /** «ORD-… · Playera · Cliente» para el título. */
  titulo: string;
}

/** Enlaces firmados (1 h) de los archivos que se muestran, pedidos en lote. */
function useEnlaces(paths: string[]) {
  const [enlaces, setEnlaces] = useState<Map<string, string>>(new Map());
  const [fallidos, setFallidos] = useState<Set<string>>(new Set());
  const clave = paths.join("|");
  useEffect(() => {
    const faltan = paths.filter((p) => !enlaces.has(p) && !fallidos.has(p));
    if (!faltan.length) return;
    let vigente = true;
    void supabase.storage
      .from("disenos")
      .createSignedUrls(faltan, 3600)
      .then(({ data }) => {
        if (!vigente) return;
        const ok = new Map(enlaces);
        const mal = new Set(fallidos);
        for (const p of faltan) {
          const r = data?.find((x) => x.path === p);
          if (r?.signedUrl && !r.error) ok.set(p, r.signedUrl);
          else mal.add(p);
        }
        setEnlaces(ok);
        setFallidos(mal);
      });
    return () => {
      vigente = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clave]);
  return { enlaces, fallidos };
}

function Vista({ t, url, fallo, className }: { t: TrabajoGaleria; url?: string; fallo: boolean; className: string }) {
  const base = `${className} flex items-center justify-center overflow-hidden bg-secondary`;
  if (fallo) return <div className={base}><ImageOff className="w-6 h-6 text-muted-foreground" /></div>;
  if (!url) return <div className={`${base} animate-pulse`} />;
  if (esPdfGaleria(t))
    return (
      <div className={`${base} flex-col gap-1 text-xs text-muted-foreground`}>
        <FileText className="w-8 h-8" /> PDF
      </div>
    );
  return <img src={url} alt={`${t.producto} · ${t.cliente}`} loading="lazy" className={`${className} object-contain bg-white`} />;
}

function Permiso({ p }: { p: PermisoGaleria }) {
  const info = PERMISOS_GALERIA[clavePermiso(p)];
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${info.clase}`} title={info.ayuda}>
      {info.texto}
    </span>
  );
}

/** Giro y permiso del cliente (administración y ventas). */
function ClienteGaleriaDialog({
  trabajo,
  giros,
  onClose,
  onGuardado,
}: {
  trabajo: TrabajoGaleria | null;
  giros: string[];
  onClose: () => void;
  onGuardado: () => void;
}) {
  const [giro, setGiro] = useState("");
  const [permiso, setPermiso] = useState<PermisoGaleria>(null);
  const [guardando, setGuardando] = useState(false);
  useEffect(() => {
    if (!trabajo) return;
    setGiro(trabajo.giro ?? "");
    setPermiso(trabajo.permiso);
  }, [trabajo]);

  const guardar = async () => {
    if (!trabajo?.clienteId) return;
    setGuardando(true);
    try {
      await guardarGaleriaCliente(trabajo.clienteId, giro, permiso);
      toast.success("Cliente actualizado");
      onGuardado();
      onClose();
    } catch (err: any) {
      toast.error("No se pudo guardar", { description: err?.message });
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Dialog open={!!trabajo} onOpenChange={(o) => !o && !guardando && onClose()}>
      <DialogContent className="sm:max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{trabajo?.cliente}</DialogTitle>
          <DialogDescription>Aplica a todos los diseños de este cliente en la galería.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="gal-giro">Giro o industria</Label>
            <Input id="gal-giro" list="gal-giros" value={giro} maxLength={60} onChange={(e) => setGiro(e.target.value)} placeholder="Ej. Construcción, Restaurante, Escuela…" />
            <datalist id="gal-giros">
              {giros.map((g) => (
                <option key={g} value={g} />
              ))}
            </datalist>
          </div>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium mb-1">¿El cliente permite enseñar sus diseños?</legend>
            {(["permitido", "privado", null] as PermisoGaleria[]).map((p) => {
              const info = PERMISOS_GALERIA[clavePermiso(p)];
              return (
                <label key={String(p)} className="flex items-start gap-2 rounded-md border border-border p-2.5 cursor-pointer has-[:checked]:border-primary has-[:checked]:bg-primary/5">
                  <input type="radio" name="gal-permiso" className="mt-1" checked={permiso === p} onChange={() => setPermiso(p)} />
                  <span>
                    <span className="block text-sm font-medium">{p === null ? "Aún no se le pregunta" : info.texto}</span>
                    <span className="block text-xs text-muted-foreground">{info.ayuda}</span>
                  </span>
                </label>
              );
            })}
          </fieldset>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={guardando}>
            Cancelar
          </Button>
          <Button onClick={guardar} disabled={guardando}>
            {guardando && <Loader2 className="animate-spin" />} Guardar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function GaleriaTrabajos({ destino, onUsado }: { destino?: DestinoBase; onUsado?: () => void }) {
  const { user } = useAuth();
  const rol = user?.rol;
  const { trabajos, cargando, disponible, recargar } = useGaleriaDisenos();
  const [buscar, setBuscar] = useState("");
  const [giro, setGiro] = useState("");
  const [tecnica, setTecnica] = useState<"" | TecnicaGaleria | "ninguna">("");
  const [prenda, setPrenda] = useState("");
  const [soloEnsenables, setSoloEnsenables] = useState(false);
  const [verOcultos, setVerOcultos] = useState(false);
  const [mostrar, setMostrar] = useState(POR_PAGINA);
  const [ampliado, setAmpliado] = useState<TrabajoGaleria | null>(null);
  const [editandoCliente, setEditandoCliente] = useState<TrabajoGaleria | null>(null);
  const [usando, setUsando] = useState<string | null>(null);

  const puedeEditarCliente = rol === "admin_primario" || rol === "admin_secundario" || rol === "vendedor";
  const puedeOcultar = rol === "admin_primario" || rol === "disenador";

  const giros = useMemo(
    () => [...new Set(trabajos.map((t) => t.giro).filter((g): g is string => !!g))].sort((a, b) => a.localeCompare(b, "es")),
    [trabajos]
  );
  const prendas = useMemo(
    () => [...new Set(trabajos.map((t) => t.prenda).filter((p): p is string => !!p))].sort(),
    [trabajos]
  );

  const termino = buscar.trim().toLowerCase();
  const visibles = trabajos.filter(
    (t) =>
      (verOcultos || !t.oculta) &&
      (!giro || (giro === "__sin" ? !t.giro : t.giro === giro)) &&
      (!tecnica || (tecnica === "ninguna" ? t.tecnicas.length === 0 : t.tecnicas.includes(tecnica))) &&
      (!prenda || t.prenda === prenda) &&
      (!soloEnsenables || t.permiso === "permitido") &&
      (!termino ||
        [t.cliente, t.giro, t.producto, t.folio, t.color, t.notas, t.disenador].some((v) => v?.toLowerCase().includes(termino)))
  );
  // Al elegir base: primero los del mismo cliente y luego los que se pueden usar.
  const ordenados = destino
    ? [...visibles].sort(
        (a, b) =>
          Number(b.clienteId === destino.clienteId) - Number(a.clienteId === destino.clienteId) ||
          Number(puedeUsarComoBase(b, destino.clienteId)) - Number(puedeUsarComoBase(a, destino.clienteId))
      )
    : visibles;
  const pagina = ordenados.slice(0, mostrar);
  const { enlaces, fallidos } = useEnlaces(pagina.map((t) => t.archivoPath));

  useEffect(() => setMostrar(POR_PAGINA), [buscar, giro, tecnica, prenda, soloEnsenables, verOcultos]);

  const usar = async (t: TrabajoGaleria) => {
    if (!destino) return;
    setUsando(t.propuestaId);
    try {
      await usarComoBase(t, destino);
      toast.success("Diseño copiado como referencia del producto", {
        description: `${t.folio} v${t.version} · ${t.cliente}`,
      });
      onUsado?.();
    } catch (err: any) {
      toast.error("No se pudo usar como base", { description: err?.message });
    } finally {
      setUsando(null);
    }
  };

  const alternarOculto = async (t: TrabajoGaleria) => {
    try {
      await ocultarEnGaleria(t.propuestaId, !t.oculta);
      toast.success(t.oculta ? "Vuelve a aparecer en la galería" : "Se quitó de la galería");
      setAmpliado(null);
      void recargar();
    } catch (err: any) {
      toast.error("No se pudo cambiar", { description: err?.message });
    }
  };

  if (!disponible) {
    return (
      <p className="text-muted-foreground">
        Falta aplicar el script sql/diseno_galeria.sql en la base de datos para usar la galería.
      </p>
    );
  }

  const botonUsar = (t: TrabajoGaleria, grande = false) => {
    if (!destino) return null;
    const permitido = puedeUsarComoBase(t, destino.clienteId);
    return (
      <Button
        size={grande ? "default" : "sm"}
        className="gap-1.5 w-full"
        disabled={!permitido || !!usando}
        title={permitido ? undefined : "El cliente de este diseño no dio permiso para usarlo en otros clientes"}
        onClick={() => void usar(t)}
      >
        {usando === t.propuestaId ? <Loader2 className="w-4 h-4 animate-spin" /> : <CopyPlus className="w-4 h-4" />}
        {permitido ? "Usar como base" : "Sin permiso del cliente"}
      </Button>
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col lg:flex-row gap-2">
        <div className="flex-1 relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <input
            type="search"
            value={buscar}
            onChange={(e) => setBuscar(e.target.value)}
            placeholder="Buscar por cliente, producto, color, orden o diseñador…"
            aria-label="Buscar en la galería"
            className={`${control} w-full pl-9`}
          />
        </div>
        <select aria-label="Filtrar por giro" value={giro} onChange={(e) => setGiro(e.target.value)} className={control}>
          <option value="">Todos los giros</option>
          {giros.map((g) => (
            <option key={g} value={g}>
              {g}
            </option>
          ))}
          <option value="__sin">Sin giro registrado</option>
        </select>
        <select aria-label="Filtrar por técnica" value={tecnica} onChange={(e) => setTecnica(e.target.value as typeof tecnica)} className={control}>
          <option value="">Todas las técnicas</option>
          {Object.entries(TECNICAS_GALERIA).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
          <option value="ninguna">Sin sublimación ni bordado</option>
        </select>
        <select aria-label="Filtrar por prenda" value={prenda} onChange={(e) => setPrenda(e.target.value)} className={control}>
          <option value="">Todas las prendas</option>
          {prendas.map((p) => (
            <option key={p} value={p}>
              {etiquetaTipoPrenda(p)}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={soloEnsenables} onChange={(e) => setSoloEnsenables(e.target.checked)} />
          Solo los que se pueden enseñar
        </label>
        {puedeOcultar && (
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={verOcultos} onChange={(e) => setVerOcultos(e.target.checked)} />
            Ver los quitados de la galería
          </label>
        )}
        <span className="text-muted-foreground ml-auto">
          {cargando ? "Cargando…" : `${visibles.length} ${visibles.length === 1 ? "trabajo" : "trabajos"}`}
        </span>
      </div>

      {!cargando && visibles.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border py-12 text-center space-y-2">
          <Images className="w-10 h-10 mx-auto text-muted-foreground" />
          <p className="font-medium">{trabajos.length === 0 ? "Aún no hay diseños aprobados" : "Ningún trabajo coincide con el filtro"}</p>
          <p className="text-sm text-muted-foreground">Aquí aparece la última versión aprobada de cada producto.</p>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
          {pagina.map((t) => (
            <div key={t.propuestaId} className={`rounded-lg border border-border bg-card overflow-hidden flex flex-col ${t.oculta ? "opacity-60" : ""}`}>
              <button type="button" className="block" onClick={() => setAmpliado(t)} aria-label={`Ampliar ${t.producto} de ${t.cliente}`}>
                <Vista t={t} url={enlaces.get(t.archivoPath)} fallo={fallidos.has(t.archivoPath)} className="h-40 w-full" />
              </button>
              <div className="p-2.5 space-y-1.5 flex-1 flex flex-col">
                <p className="text-sm font-medium leading-tight line-clamp-1" title={t.cliente}>
                  {t.cliente}
                </p>
                <p className="text-xs text-muted-foreground line-clamp-1">
                  {t.giro ?? "Sin giro"} · {t.producto}
                </p>
                <div className="flex flex-wrap gap-1">
                  {t.tecnicas.map((x) => (
                    <span key={x} className="rounded-full bg-secondary px-2 py-0.5 text-[11px]">
                      {TECNICAS_GALERIA[x]}
                    </span>
                  ))}
                  <Permiso p={t.permiso} />
                  {t.oculta && <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px]">Quitado</span>}
                </div>
                <div className="mt-auto pt-1">{botonUsar(t)}</div>
              </div>
            </div>
          ))}
        </div>
      )}
      {ordenados.length > mostrar && (
        <div className="text-center">
          <Button variant="outline" onClick={() => setMostrar((m) => m + POR_PAGINA)}>
            Ver más ({ordenados.length - mostrar})
          </Button>
        </div>
      )}

      <Dialog open={!!ampliado} onOpenChange={(o) => !o && setAmpliado(null)}>
        <DialogContent className="sm:max-w-3xl max-h-[92vh] overflow-y-auto">
          {ampliado && (
            <>
              <DialogHeader>
                <DialogTitle>
                  {ampliado.cliente} · {ampliado.producto}
                </DialogTitle>
                <DialogDescription>
                  {ampliado.folio} · versión {ampliado.version} · aprobada el{" "}
                  {formatFecha(ampliado.aprobadaAt, { day: "numeric", month: "short", year: "numeric" }, "—")}
                </DialogDescription>
              </DialogHeader>
              <a href={enlaces.get(ampliado.archivoPath)} target="_blank" rel="noreferrer" title="Abrir en otra pestaña">
                <Vista t={ampliado} url={enlaces.get(ampliado.archivoPath)} fallo={fallidos.has(ampliado.archivoPath)} className="max-h-[55vh] w-full rounded-md border border-border" />
              </a>
              <dl className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-2 text-sm">
                <div>
                  <dt className="text-xs text-muted-foreground">Giro</dt>
                  <dd>{ampliado.giro ?? "Sin registrar"}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Técnica</dt>
                  <dd>{ampliado.tecnicas.map((x) => TECNICAS_GALERIA[x]).join(", ") || "Sin sublimación ni bordado"}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Prenda</dt>
                  <dd>
                    {ampliado.prenda ? etiquetaTipoPrenda(ampliado.prenda) : "—"}
                    {ampliado.color ? ` · ${ampliado.color}` : ""}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Piezas</dt>
                  <dd>{ampliado.cantidad}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Diseñó</dt>
                  <dd>{ampliado.disenador ?? "—"}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Usado como base</dt>
                  <dd>{ampliado.usos ? `${ampliado.usos} ${ampliado.usos === 1 ? "vez" : "veces"}` : "Nunca"}</dd>
                </div>
              </dl>
              {ampliado.notas && <p className="text-sm rounded-md bg-secondary/60 px-3 py-2 whitespace-pre-line">{ampliado.notas}</p>}
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <ShieldCheck className="w-4 h-4 text-muted-foreground" />
                <Permiso p={ampliado.permiso} />
                <span className="text-muted-foreground">{PERMISOS_GALERIA[clavePermiso(ampliado.permiso)].ayuda}</span>
              </div>
              <DialogFooter className="flex-wrap gap-2">
                {puedeEditarCliente && ampliado.clienteId && (
                  <Button variant="outline" className="gap-1.5" onClick={() => setEditandoCliente(ampliado)}>
                    <Pencil className="w-4 h-4" /> Giro y permiso del cliente
                  </Button>
                )}
                {puedeOcultar && (
                  <Button variant="outline" className="gap-1.5" onClick={() => void alternarOculto(ampliado)}>
                    {ampliado.oculta ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
                    {ampliado.oculta ? "Volver a mostrar" : "Quitar de la galería"}
                  </Button>
                )}
                {destino && <div className="sm:w-56">{botonUsar(ampliado, true)}</div>}
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      <ClienteGaleriaDialog
        trabajo={editandoCliente}
        giros={giros}
        onClose={() => setEditandoCliente(null)}
        onGuardado={() => {
          setAmpliado(null);
          void recargar();
        }}
      />
    </div>
  );
}

/** «Partir de un diseño anterior» para un producto. */
export function ElegirBaseDialog({ destino, onClose, onUsado }: { destino: DestinoBase | null; onClose: () => void; onUsado?: () => void }) {
  return (
    <Dialog open={!!destino} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-6xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Partir de un diseño anterior</DialogTitle>
          <DialogDescription>
            {destino?.titulo}. El diseño elegido se copia a los archivos de referencia del producto. Los de otros clientes solo se
            pueden usar si ese cliente dio permiso.
          </DialogDescription>
        </DialogHeader>
        {destino && (
          <GaleriaTrabajos
            destino={destino}
            onUsado={() => {
              onUsado?.();
              onClose();
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
