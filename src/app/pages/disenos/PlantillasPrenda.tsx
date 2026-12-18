/**
 * PlantillasPrenda.tsx — Biblioteca de plantillas de prenda (ruta /disenos/plantillas).
 *
 * Una sola copia oficial de cada plantilla (CDR, AI, PDF, trazos DXF/PLT…) por tipo de
 * prenda y tallas, para que todos los diseñadores usen las mismas medidas. Diseño y el
 * admin primario suben, editan, archivan y suben versiones nuevas (la anterior se
 * conserva); admins y talleres consultan y descargan (lib/plantillas.ts).
 */
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Archive, ArchiveRestore, Download, FileStack, History, Loader2, Pencil, Plus, Search, Upload, X } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { TIPOS_PRENDA, etiquetaTipoPrenda } from "../../data/modelo";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../components/ui/dialog";
import { confirmar } from "../../components/Confirmar";
import { useCambiosEnVivo } from "../../lib/enVivo";
import {
  EXTENSIONES_PLANTILLA,
  PROGRAMA_FORMATO,
  archivarPlantilla,
  crearPlantilla,
  descargarPlantilla,
  editarPlantilla,
  reemplazarPlantilla,
  usePlantillas,
  validarPlantilla,
  type PlantillaPrenda,
} from "../../lib/plantillas";
import { textoTamano } from "../../lib/archivosProduccion";
import { formatFecha } from "../../lib/fechas";

type Edicion = { modo: "nueva" } | { modo: "editar"; p: PlantillaPrenda } | { modo: "version"; p: PlantillaPrenda };

const campo =
  "w-full rounded-lg border border-border bg-input-background px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20";

const sinAcentos = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export default function PlantillasPrenda() {
  const { user } = useAuth();
  const editable = user?.rol === "admin_primario" || user?.rol === "disenador";
  const { plantillas, vigentes, disponible, cargando, recargar } = usePlantillas();
  const [busqueda, setBusqueda] = useState("");
  const [tipo, setTipo] = useState<string>("todas");
  const [verArchivadas, setVerArchivadas] = useState(false);
  const [historial, setHistorial] = useState<Set<string>>(new Set());
  const [edicion, setEdicion] = useState<Edicion | null>(null);
  // Si otro usuario sube, edita o archiva una plantilla, la lista se actualiza sola
  // (sql/diseno_recursos_en_vivo.sql agrega la tabla a la publicación de Realtime).
  useCambiosEnVivo("plantillas-prenda", [{ tabla: "plantillas_prenda" }], () => void recargar(), disponible);

  // Versiones anteriores de cada vigente (cadena por anterior_id).
  const anterioresDe = useMemo(() => {
    const porId = new Map(plantillas.map((p) => [p.id, p]));
    return (p: PlantillaPrenda) => {
      const lista: PlantillaPrenda[] = [];
      let a = p.anteriorId ? porId.get(p.anteriorId) : undefined;
      while (a && lista.length < 50) {
        lista.push(a);
        a = a.anteriorId ? porId.get(a.anteriorId) : undefined;
      }
      return lista;
    };
  }, [plantillas]);
  // Archivadas a mano: inactivas que nadie reemplazó.
  const reemplazadas = useMemo(() => new Set(plantillas.map((p) => p.anteriorId).filter(Boolean)), [plantillas]);
  const archivadas = plantillas.filter((p) => !p.activa && !reemplazadas.has(p.id));

  const texto = sinAcentos(busqueda.trim());
  const base = verArchivadas ? archivadas : vigentes;
  const visibles = base.filter(
    (p) =>
      (tipo === "todas" || p.tipoPrenda === tipo) &&
      (!texto || sinAcentos(`${p.nombre} ${p.tallas ?? ""} ${etiquetaTipoPrenda(p.tipoPrenda)} ${p.formato}`).includes(texto))
  );
  const grupos = TIPOS_PRENDA.map((t) => ({ ...t, lista: visibles.filter((p) => p.tipoPrenda === t.valor) })).filter((g) => g.lista.length);
  const conteo = (valor: string) => base.filter((p) => p.tipoPrenda === valor).length;

  const descargar = (p: PlantillaPrenda) =>
    descargarPlantilla(p).catch((err) => toast.error("No se pudo descargar", { description: err?.message }));

  const archivar = async (p: PlantillaPrenda, activa: boolean) => {
    if (
      !activa &&
      !(await confirmar({
        titulo: `¿Archivar «${p.nombre}»?`,
        mensaje: "Deja de salir en la lista y en las tarjetas de Diseño. Se puede volver a activar desde «Archivadas».",
        confirmar: "Archivar",
      }))
    )
      return;
    try {
      await archivarPlantilla(p, activa);
      toast.success(activa ? "Plantilla activada" : "Plantilla archivada");
      void recargar();
    } catch (err: any) {
      toast.error("No se pudo cambiar", { description: err?.message });
      void recargar();
    }
  };

  return (
    <div className="p-4 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2">
            <FileStack className="h-6 w-6 text-primary" /> Plantillas de prenda
          </h1>
          <p className="mt-1 text-muted-foreground">La copia oficial de cada plantilla: descarga siempre de aquí para usar las medidas correctas.</p>
        </div>
        {editable && disponible && (
          <Button className="gap-2" onClick={() => setEdicion({ modo: "nueva" })}>
            <Plus className="h-4 w-4" /> Subir plantilla
          </Button>
        )}
      </div>

      {!disponible ? (
        <p className="rounded-lg bg-secondary p-4 text-sm text-muted-foreground">Falta ejecutar sql/diseno_rondas_bordado_plantillas.sql.</p>
      ) : (
        <>
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
            <label className="relative block lg:w-80">
              <span className="sr-only">Buscar plantilla</span>
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input
                type="search"
                value={busqueda}
                onChange={(e) => setBusqueda(e.target.value)}
                placeholder="Buscar por nombre, talla o formato"
                className={`${campo} pl-9`}
              />
            </label>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filtrar por tipo de prenda">
              {[{ valor: "todas", etiqueta: "Todas" }, ...TIPOS_PRENDA.filter((t) => conteo(t.valor) > 0)].map((t) => (
                <button
                  key={t.valor}
                  type="button"
                  aria-pressed={tipo === t.valor}
                  onClick={() => setTipo(t.valor)}
                  className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-sm ${
                    tipo === t.valor ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-secondary"
                  }`}
                >
                  {t.etiqueta}
                  {t.valor !== "todas" && <span className="text-xs opacity-80">{conteo(t.valor)}</span>}
                </button>
              ))}
            </div>
            {archivadas.length > 0 && (
              <button
                type="button"
                onClick={() => setVerArchivadas((v) => !v)}
                className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground lg:ml-auto"
              >
                {verArchivadas ? <X className="h-4 w-4" /> : <Archive className="h-4 w-4" />}
                {verArchivadas ? "Ver vigentes" : `Archivadas (${archivadas.length})`}
              </button>
            )}
          </div>

          {cargando ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Cargando…
            </p>
          ) : grupos.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border p-10 text-center">
              <FileStack className="mx-auto h-10 w-10 text-muted-foreground" />
              <p className="mt-2 font-medium">{base.length ? "Ninguna plantilla coincide" : verArchivadas ? "No hay plantillas archivadas" : "Aún no hay plantillas"}</p>
              {editable && !base.length && !verArchivadas && (
                <p className="text-sm text-muted-foreground">Sube la plantilla de cada prenda (CDR, AI o PDF) para que todos usen la misma.</p>
              )}
            </div>
          ) : (
            grupos.map((g) => (
              <section key={g.valor} className="space-y-2">
                <h2 className="text-base font-semibold">
                  {g.plural} <span className="font-normal text-muted-foreground">· {g.lista.length}</span>
                </h2>
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {g.lista.map((p) => {
                    const anteriores = anterioresDe(p);
                    const abierto = historial.has(p.id);
                    return (
                      <article key={p.id} className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
                        <div className="flex items-start gap-3">
                          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-xs font-bold uppercase text-primary">
                            {p.formato}
                          </span>
                          <div className="min-w-0 flex-1">
                            <h3 className="font-semibold leading-snug">{p.nombre}</h3>
                            <p className="text-sm text-muted-foreground">
                              {p.tallas ? `Tallas ${p.tallas}` : "Todas las tallas"} · {PROGRAMA_FORMATO[p.formato] ?? p.formato.toUpperCase()}
                            </p>
                            <p className="text-xs text-muted-foreground">
                              v{p.version} · {formatFecha(p.createdAt)}
                              {p.subidoPor ? ` · ${p.subidoPor}` : ""}
                              {p.tamano ? ` · ${textoTamano(p.tamano)}` : ""}
                            </p>
                          </div>
                        </div>
                        {p.notas && <p className="rounded-lg bg-secondary px-3 py-2 text-sm">{p.notas}</p>}
                        <div className="mt-auto flex flex-wrap gap-1.5">
                          <Button size="sm" className="gap-1.5" onClick={() => void descargar(p)}>
                            <Download className="h-4 w-4" /> Descargar
                          </Button>
                          {editable && p.activa && (
                            <>
                              <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setEdicion({ modo: "version", p })}>
                                <Upload className="h-4 w-4" /> Nueva versión
                              </Button>
                              <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setEdicion({ modo: "editar", p })}>
                                <Pencil className="h-4 w-4" /> Editar
                              </Button>
                              <Button size="sm" variant="ghost" className="gap-1.5" onClick={() => void archivar(p, false)}>
                                <Archive className="h-4 w-4" /> Archivar
                              </Button>
                            </>
                          )}
                          {editable && !p.activa && (
                            <Button size="sm" variant="outline" className="gap-1.5" onClick={() => void archivar(p, true)}>
                              <ArchiveRestore className="h-4 w-4" /> Activar
                            </Button>
                          )}
                        </div>
                        {anteriores.length > 0 && (
                          <div className="border-t border-border pt-2">
                            <button
                              type="button"
                              aria-expanded={abierto}
                              onClick={() =>
                                setHistorial((s) => {
                                  const n = new Set(s);
                                  if (n.has(p.id)) n.delete(p.id);
                                  else n.add(p.id);
                                  return n;
                                })
                              }
                              className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
                            >
                              <History className="h-3.5 w-3.5" /> Versiones anteriores ({anteriores.length})
                            </button>
                            {abierto && (
                              <ul className="mt-1.5 space-y-1">
                                {anteriores.map((a) => (
                                  <li key={a.id} className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                                    <span className="truncate">
                                      v{a.version} · {formatFecha(a.createdAt)} · {a.nombreArchivo}
                                    </span>
                                    <button type="button" onClick={() => void descargar(a)} className="rounded p-1 hover:bg-secondary" aria-label={`Descargar versión ${a.version}`}>
                                      <Download className="h-3.5 w-3.5" />
                                    </button>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              </section>
            ))
          )}
        </>
      )}

      <PlantillaDialog edicion={edicion} onClose={() => setEdicion(null)} onGuardado={() => void recargar()} />
    </div>
  );
}

function PlantillaDialog({ edicion, onClose, onGuardado }: { edicion: Edicion | null; onClose: () => void; onGuardado: () => void }) {
  const [nombre, setNombre] = useState("");
  const [tipoPrenda, setTipoPrenda] = useState<string>("playera");
  const [tallas, setTallas] = useState("");
  const [notas, setNotas] = useState("");
  const [archivo, setArchivo] = useState<File | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [abiertoPara, setAbiertoPara] = useState<Edicion | null>(null);

  if (edicion !== abiertoPara) {
    setAbiertoPara(edicion);
    const p = edicion && edicion.modo !== "nueva" ? edicion.p : null;
    setNombre(p?.nombre ?? "");
    setTipoPrenda(p?.tipoPrenda ?? "playera");
    setTallas(p?.tallas ?? "");
    setNotas(edicion?.modo === "editar" ? p?.notas ?? "" : "");
    setArchivo(null);
  }

  const modo = edicion?.modo;
  const errorArchivo = archivo ? validarPlantilla(archivo) : null;
  const error =
    modo !== "version" && !nombre.trim()
      ? "Escribe el nombre de la plantilla."
      : modo !== "editar" && !archivo
        ? "Elige el archivo."
        : errorArchivo;

  const guardar = async () => {
    if (!edicion || error) return;
    setGuardando(true);
    try {
      if (edicion.modo === "nueva") await crearPlantilla({ nombre, tipoPrenda, tallas, notas, archivo: archivo! });
      else if (edicion.modo === "editar") await editarPlantilla(edicion.p, { nombre, tipoPrenda, tallas, notas });
      else await reemplazarPlantilla(edicion.p, archivo!, notas);
      toast.success(edicion.modo === "version" ? `Versión ${edicion.p.version + 1} publicada` : "Plantilla guardada");
      onGuardado();
      onClose();
    } catch (err: any) {
      toast.error("No se pudo guardar", { description: err?.message });
      onGuardado(); // recarga: lo que se veía pudo cambiar o ya no existir
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Dialog open={!!edicion} onOpenChange={(o) => !o && !guardando && onClose()}>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {modo === "nueva" ? "Subir plantilla" : modo === "editar" ? "Editar plantilla" : `Nueva versión de «${edicion?.modo === "version" ? edicion.p.nombre : ""}»`}
          </DialogTitle>
          <DialogDescription>
            {modo === "version"
              ? `Será la versión ${edicion?.modo === "version" ? edicion.p.version + 1 : ""}; la actual queda guardada en «Versiones anteriores».`
              : "Una plantilla por prenda (y tallas, si cambian las medidas)."}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {modo !== "version" && (
            <>
              <div className="space-y-1">
                <label htmlFor="pl-nombre" className="text-sm font-medium">
                  Nombre
                </label>
                <input id="pl-nombre" value={nombre} maxLength={120} onChange={(e) => setNombre(e.target.value)} placeholder="Polo caballero frente y espalda" className={campo} />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1">
                  <label htmlFor="pl-tipo" className="text-sm font-medium">
                    Tipo de prenda
                  </label>
                  <select id="pl-tipo" value={tipoPrenda} onChange={(e) => setTipoPrenda(e.target.value)} className={campo}>
                    {TIPOS_PRENDA.map((t) => (
                      <option key={t.valor} value={t.valor}>
                        {t.etiqueta}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label htmlFor="pl-tallas" className="text-sm font-medium">
                    Tallas <span className="font-normal text-muted-foreground">(opcional)</span>
                  </label>
                  <input id="pl-tallas" value={tallas} maxLength={80} onChange={(e) => setTallas(e.target.value)} placeholder="CH a XG" className={campo} />
                </div>
              </div>
            </>
          )}
          {modo !== "editar" && (
            <div className="space-y-1">
              <label htmlFor="pl-archivo" className="text-sm font-medium">
                Archivo
              </label>
              <input
                id="pl-archivo"
                type="file"
                accept={EXTENSIONES_PLANTILLA.map((e) => `.${e}`).join(",")}
                onChange={(e) => setArchivo(e.target.files?.[0] ?? null)}
                className="block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-secondary file:px-3 file:py-1.5 file:text-sm"
              />
              <p className="text-xs text-muted-foreground">CDR, AI, PDF, EPS, SVG, DXF/PLT o ZIP · hasta 50 MB.</p>
            </div>
          )}
          <div className="space-y-1">
            <label htmlFor="pl-notas" className="text-sm font-medium">
              {modo === "version" ? "¿Qué cambió?" : "Notas"} <span className="font-normal text-muted-foreground">(opcional)</span>
            </label>
            <input
              id="pl-notas"
              value={notas}
              maxLength={300}
              onChange={(e) => setNotas(e.target.value)}
              placeholder={modo === "version" ? "Se corrigió el largo de manga en XG" : "Medidas en cm, sin costuras"}
              className={campo}
            />
          </div>
          {error && (archivo || modo === "editar" || nombre) && <p className="text-sm text-status-pending-text">{error}</p>}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={guardando}>
            Cancelar
          </Button>
          <Button onClick={() => void guardar()} disabled={!!error || guardando} className="gap-2">
            {guardando && <Loader2 className="h-4 w-4 animate-spin" />}
            {guardando ? "Guardando…" : modo === "version" ? "Publicar versión" : "Guardar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
