/**
 * RecursosDiseno.tsx — Biblioteca de recursos internos de Diseño (ruta /disenos/recursos).
 *
 * Fuentes autorizadas (con vista previa en el navegador y su licencia) y elementos
 * frecuentes (escudos, banderas, seguridad industrial, iconos, texturas) para que cada
 * diseñador no los tenga solo en su computadora. Las plantillas de prenda tienen su
 * propia página (/disenos/plantillas). Diseño y el admin primario suben, editan y
 * archivan; el admin secundario consulta (lib/recursosDiseno.ts, sql/diseno_recursos.sql).
 */
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { Archive, ArchiveRestore, Download, FileStack, Loader2, Pencil, Plus, Search, Shapes, Trash2, Type, X } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../components/ui/dialog";
import { confirmar } from "../../components/Confirmar";
import { textoTamano } from "../../lib/archivosProduccion";
import { cargarClientesLogos } from "../../lib/logosCliente";
import { useCambiosEnVivo } from "../../lib/enVivo";
import {
  EXT_ELEMENTOS,
  EXT_FUENTES,
  LICENCIAS,
  SUBCATEGORIAS,
  archivarRecurso,
  borrarRecurso,
  RECURSO_BORRADO,
  cargarFuente,
  crearRecurso,
  descargarRecurso,
  editarRecurso,
  enlacesRecursos,
  esFuenteCargable,
  esImagenRecurso,
  etiquetasDeTexto,
  useRecursosDiseno,
  validarRecurso,
  type CategoriaRecurso,
  type LicenciaFuente,
  type RecursoDiseno,
  type SubcategoriaElemento,
} from "../../lib/recursosDiseno";

const campo =
  "w-full rounded-lg border border-border bg-input-background px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20";
const sinAcentos = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

type Edicion = { modo: "nuevo"; categoria: CategoriaRecurso } | { modo: "editar"; r: RecursoDiseno };

export default function RecursosDiseno() {
  const { user } = useAuth();
  const editable = user?.rol === "admin_primario" || user?.rol === "disenador";
  const esPrimario = user?.rol === "admin_primario";
  const { recursos, disponible, cargando, recargar } = useRecursosDiseno();
  const [pestana, setPestana] = useState<CategoriaRecurso>("fuente");
  const [busqueda, setBusqueda] = useState("");
  const [sub, setSub] = useState<SubcategoriaElemento | "todas">("todas");
  const [verArchivados, setVerArchivados] = useState(false);
  const [muestra, setMuestra] = useState("Uniformes del Norte 0123");
  const [edicion, setEdicion] = useState<Edicion | null>(null);
  const [clientes, setClientes] = useState<Map<string, string>>(new Map());
  // Si otro usuario sube, edita, archiva o borra un recurso, la lista se actualiza sola
  // (sql/diseno_recursos_en_vivo.sql agrega la tabla a la publicación de Realtime).
  useCambiosEnVivo("recursos-diseno", [{ tabla: "recursos_diseno" }], () => void recargar(), disponible);
  // Lo que se está editando se borró: se cierra la ventana en lugar de dejar guardar en el aire.
  const editandoId = edicion?.modo === "editar" ? edicion.r.id : null;
  useEffect(() => {
    if (!editandoId || cargando || recursos.some((r) => r.id === editandoId)) return;
    toast.warning("Ese recurso ya no existe", { description: "Alguien lo borró mientras lo editabas." });
    setEdicion(null);
  }, [editandoId, recursos, cargando]);
  const [enlaces, setEnlaces] = useState<Map<string, string>>(new Map());

  useEffect(() => {
    cargarClientesLogos()
      .then((l) => setClientes(new Map(l.map((c) => [c.id, c.nombre]))))
      .catch(() => setClientes(new Map()));
  }, []);

  const texto = sinAcentos(busqueda.trim());
  const deLaPestana = recursos.filter((r) => r.categoria === pestana && r.activo !== verArchivados);
  const visibles = deLaPestana.filter(
    (r) =>
      (pestana === "fuente" || sub === "todas" || r.subcategoria === sub) &&
      (!texto ||
        sinAcentos(
          [r.nombre, r.notas, r.nombreArchivo, r.formato, ...r.etiquetas, r.clienteId ? clientes.get(r.clienteId) : ""].join(" ")
        ).includes(texto))
  );
  const archivados = recursos.filter((r) => r.categoria === pestana && !r.activo).length;
  const conteo = (c: CategoriaRecurso) => recursos.filter((r) => r.categoria === c && r.activo).length;

  // Vistas previas: imágenes y fuentes que el navegador puede cargar.
  const rutasPrevia = useMemo(
    () => visibles.filter((r) => esImagenRecurso(r) || esFuenteCargable(r)).map((r) => r.ruta).filter((r) => !enlaces.has(r)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [visibles.map((r) => r.ruta).join("|"), enlaces]
  );
  useEffect(() => {
    if (!rutasPrevia.length) return;
    let vigente = true;
    void enlacesRecursos(rutasPrevia).then((m) => vigente && setEnlaces((a) => new Map([...a, ...m])));
    return () => {
      vigente = false;
    };
  }, [rutasPrevia]);

  const descargar = (r: RecursoDiseno) => descargarRecurso(r).catch((err) => toast.error("No se pudo descargar", { description: err?.message }));

  const archivar = async (r: RecursoDiseno, activo: boolean) => {
    if (
      !activo &&
      !(await confirmar({
        titulo: `¿Archivar «${r.nombre}»?`,
        mensaje: "Deja de salir en la lista. Se puede volver a activar desde «Archivados».",
        confirmar: "Archivar",
      }))
    )
      return;
    try {
      await archivarRecurso(r, activo);
      toast.success(activo ? "Recurso activado" : "Recurso archivado");
      void recargar();
    } catch (err: any) {
      toast.error("No se pudo cambiar", { description: err?.message });
      void recargar();
    }
  };

  const borrar = async (r: RecursoDiseno) => {
    if (
      !(await confirmar({
        titulo: `¿Borrar «${r.nombre}» para siempre?`,
        mensaje: "Se borra el archivo. Si solo ya no se usa, mejor archívalo.",
        confirmar: "Borrar",
        peligro: true,
      }))
    )
      return;
    try {
      await borrarRecurso(r);
      toast.success("Recurso borrado");
      void recargar();
    } catch (err: any) {
      toast.error("No se pudo borrar", { description: err?.message });
    }
  };

  const acciones = (r: RecursoDiseno) => (
    <div className="flex flex-wrap gap-1.5">
      <Button size="sm" className="gap-1.5" onClick={() => void descargar(r)}>
        <Download className="h-4 w-4" /> Descargar
      </Button>
      {editable && (
        <>
          <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setEdicion({ modo: "editar", r })}>
            <Pencil className="h-4 w-4" /> Editar
          </Button>
          <Button size="sm" variant="ghost" className="gap-1.5" onClick={() => void archivar(r, !r.activo)}>
            {r.activo ? <Archive className="h-4 w-4" /> : <ArchiveRestore className="h-4 w-4" />}
            {r.activo ? "Archivar" : "Activar"}
          </Button>
        </>
      )}
      {esPrimario && !r.activo && (
        <Button size="sm" variant="ghost" className="gap-1.5 text-destructive" onClick={() => void borrar(r)}>
          <Trash2 className="h-4 w-4" /> Borrar
        </Button>
      )}
    </div>
  );

  return (
    <div className="p-4 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1>Recursos de diseño</h1>
          <p className="mt-1 text-muted-foreground">
            Fuentes autorizadas y elementos que se usan seguido, en un solo lugar: descárgalos de aquí en lugar de buscarlos en cada
            computadora.
          </p>
        </div>
        {editable && disponible && (
          <Button className="gap-2" onClick={() => setEdicion({ modo: "nuevo", categoria: pestana })}>
            <Plus className="h-4 w-4" /> {pestana === "fuente" ? "Subir fuente" : "Subir elemento"}
          </Button>
        )}
      </div>

      {!disponible ? (
        <p className="rounded-lg bg-secondary p-4 text-sm text-muted-foreground">Falta ejecutar sql/diseno_recursos.sql.</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 border-b border-border" role="tablist">
            {(
              [
                ["fuente", "Fuentes autorizadas", Type],
                ["elemento", "Elementos frecuentes", Shapes],
              ] as const
            ).map(([c, t, Icono]) => (
              <button
                key={c}
                type="button"
                role="tab"
                aria-selected={pestana === c}
                onClick={() => {
                  setPestana(c);
                  setVerArchivados(false);
                }}
                className={`-mb-px inline-flex items-center gap-2 border-b-2 px-3 py-2 text-sm font-medium ${
                  pestana === c ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground"
                }`}
              >
                <Icono className="h-4 w-4" /> {t} <span className="text-xs opacity-80">{conteo(c)}</span>
              </button>
            ))}
            <Link
              to="/disenos/plantillas"
              className="ml-auto inline-flex items-center gap-1.5 px-3 py-2 text-sm text-muted-foreground hover:text-foreground"
            >
              <FileStack className="h-4 w-4" /> Plantillas de prenda →
            </Link>
          </div>

          <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
            <label className="relative block lg:w-80">
              <span className="sr-only">Buscar</span>
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input
                type="search"
                value={busqueda}
                onChange={(e) => setBusqueda(e.target.value)}
                placeholder={pestana === "fuente" ? "Buscar fuente o cliente" : "Buscar por nombre o etiqueta (casco, EPP…)"}
                className={`${campo} pl-9`}
              />
            </label>
            {pestana === "fuente" ? (
              <label className="flex flex-1 items-center gap-2 text-sm">
                <span className="whitespace-nowrap text-muted-foreground">Texto de prueba</span>
                <input value={muestra} maxLength={60} onChange={(e) => setMuestra(e.target.value)} className={campo} />
              </label>
            ) : (
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filtrar por tipo de elemento">
                {[["todas", "Todos"] as const, ...(Object.entries(SUBCATEGORIAS) as [SubcategoriaElemento, string][])].map(([v, t]) => (
                  <button
                    key={v}
                    type="button"
                    aria-pressed={sub === v}
                    onClick={() => setSub(v)}
                    className={`inline-flex min-h-9 items-center rounded-full border px-3 text-sm ${
                      sub === v ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-secondary"
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
            )}
            {(archivados > 0 || verArchivados) && (
              <button
                type="button"
                onClick={() => setVerArchivados((v) => !v)}
                className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground lg:ml-auto"
              >
                {verArchivados ? <X className="h-4 w-4" /> : <Archive className="h-4 w-4" />}
                {verArchivados ? "Ver vigentes" : `Archivados (${archivados})`}
              </button>
            )}
          </div>

          {cargando ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Cargando…
            </p>
          ) : visibles.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border p-10 text-center">
              {pestana === "fuente" ? <Type className="mx-auto h-10 w-10 text-muted-foreground" /> : <Shapes className="mx-auto h-10 w-10 text-muted-foreground" />}
              <p className="mt-2 font-medium">{deLaPestana.length ? "Nada coincide con la búsqueda" : verArchivados ? "No hay archivados" : "Aún no hay nada aquí"}</p>
              {editable && !deLaPestana.length && !verArchivados && (
                <p className="text-sm text-muted-foreground">
                  {pestana === "fuente"
                    ? "Sube las fuentes que se pueden usar (TTF, OTF o ZIP) y marca su licencia."
                    : "Sube los escudos, banderas e iconos que se repiten (SVG, AI, CDR, EPS, PNG…)."}
                </p>
              )}
            </div>
          ) : pestana === "fuente" ? (
            <ul className="divide-y divide-border rounded-xl border border-border bg-card">
              {visibles.map((r) => (
                <li key={r.id} className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center">
                  <div className="min-w-0 flex-1 space-y-1">
                    <MuestraFuente r={r} url={enlaces.get(r.ruta)} texto={muestra || r.nombre} />
                    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                      <span className="font-semibold">{r.nombre}</span>
                      {r.licencia && (
                        <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${LICENCIAS[r.licencia].clase}`} title={LICENCIAS[r.licencia].ayuda}>
                          {LICENCIAS[r.licencia].texto}
                          {r.licencia === "cliente" && r.clienteId ? `: ${clientes.get(r.clienteId) ?? "cliente"}` : ""}
                        </span>
                      )}
                      <span className="text-xs text-muted-foreground">
                        {r.formato.toUpperCase()}
                        {r.tamano ? ` · ${textoTamano(r.tamano)}` : ""}
                        {r.subidoPor ? ` · ${r.subidoPor}` : ""}
                      </span>
                    </p>
                    {r.notas && <p className="text-sm text-muted-foreground">{r.notas}</p>}
                  </div>
                  {acciones(r)}
                </li>
              ))}
            </ul>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {visibles.map((r) => (
                <article key={r.id} className="flex flex-col overflow-hidden rounded-xl border border-border bg-card">
                  <div className="flex h-36 items-center justify-center bg-[repeating-conic-gradient(#f1f5f9_0_25%,#fff_0_50%)] bg-[length:16px_16px] dark:bg-secondary">
                    {esImagenRecurso(r) && enlaces.get(r.ruta) ? (
                      <img src={enlaces.get(r.ruta)} alt={r.nombre} loading="lazy" className="max-h-full max-w-full object-contain p-2" />
                    ) : (
                      <span className="flex h-14 w-14 items-center justify-center rounded-lg bg-primary/10 text-xs font-bold uppercase text-primary">
                        {r.formato}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-1 flex-col gap-2 p-3">
                    <div>
                      <h3 className="font-semibold leading-snug">{r.nombre}</h3>
                      <p className="text-xs text-muted-foreground">
                        {r.subcategoria ? SUBCATEGORIAS[r.subcategoria] : ""} · {r.formato.toUpperCase()}
                        {r.tamano ? ` · ${textoTamano(r.tamano)}` : ""}
                        {r.clienteId ? ` · ${clientes.get(r.clienteId) ?? "Cliente"}` : ""}
                      </p>
                    </div>
                    {r.etiquetas.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {r.etiquetas.map((e) => (
                          <button key={e} type="button" onClick={() => setBusqueda(e)} className="rounded-full bg-secondary px-2 py-0.5 text-[11px] hover:bg-secondary/70">
                            {e}
                          </button>
                        ))}
                      </div>
                    )}
                    {r.notas && <p className="text-xs text-muted-foreground">{r.notas}</p>}
                    <div className="mt-auto pt-1">{acciones(r)}</div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </>
      )}

      <RecursoDialog edicion={edicion} clientes={clientes} onClose={() => setEdicion(null)} onGuardado={() => void recargar()} />
    </div>
  );
}

/** El texto de prueba escrito con la fuente (si el navegador la puede cargar). */
function MuestraFuente({ r, url, texto }: { r: RecursoDiseno; url?: string; texto: string }) {
  const [familia, setFamilia] = useState<string | null>(null);
  useEffect(() => {
    if (!url) return;
    let vigente = true;
    void cargarFuente(r, url).then((f) => vigente && setFamilia(f));
    return () => {
      vigente = false;
    };
  }, [r, url]);
  if (!esFuenteCargable(r)) return <p className="text-sm text-muted-foreground italic">Sin vista previa ({r.formato.toUpperCase()}): descárgala para verla.</p>;
  return (
    <p className={`truncate text-2xl leading-tight ${familia ? "" : "text-muted-foreground/60"}`} style={familia ? { fontFamily: `"${familia}"` } : undefined}>
      {texto}
    </p>
  );
}

function RecursoDialog({
  edicion,
  clientes,
  onClose,
  onGuardado,
}: {
  edicion: Edicion | null;
  clientes: Map<string, string>;
  onClose: () => void;
  onGuardado: () => void;
}) {
  const [categoria, setCategoria] = useState<CategoriaRecurso>("fuente");
  const [nombre, setNombre] = useState("");
  const [subcategoria, setSubcategoria] = useState<SubcategoriaElemento>("seguridad");
  const [licencia, setLicencia] = useState<LicenciaFuente>("libre");
  const [clienteId, setClienteId] = useState("");
  const [etiquetas, setEtiquetas] = useState("");
  const [notas, setNotas] = useState("");
  const [archivo, setArchivo] = useState<File | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [abiertoPara, setAbiertoPara] = useState<Edicion | null>(null);

  if (edicion !== abiertoPara) {
    setAbiertoPara(edicion);
    const r = edicion?.modo === "editar" ? edicion.r : null;
    setCategoria(r?.categoria ?? (edicion?.modo === "nuevo" ? edicion.categoria : "fuente"));
    setNombre(r?.nombre ?? "");
    setSubcategoria(r?.subcategoria ?? "seguridad");
    setLicencia(r?.licencia ?? "libre");
    setClienteId(r?.clienteId ?? "");
    setEtiquetas(r?.etiquetas.join(", ") ?? "");
    setNotas(r?.notas ?? "");
    setArchivo(null);
  }

  const nuevo = edicion?.modo === "nuevo";
  const errorArchivo = archivo ? validarRecurso(archivo, categoria) : null;
  const error = !nombre.trim()
    ? "Escribe el nombre."
    : nuevo && !archivo
      ? "Elige el archivo."
      : categoria === "fuente" && licencia === "cliente" && !clienteId
        ? "Elige de qué cliente es la fuente."
        : errorArchivo;

  const elegirArchivo = (f: File | null) => {
    setArchivo(f);
    // El nombre del archivo (sin extensión) como nombre sugerido.
    if (f && !nombre.trim()) setNombre(f.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").slice(0, 120));
  };

  const guardar = async () => {
    if (!edicion || error) return;
    const datos = {
      categoria,
      subcategoria: categoria === "elemento" ? subcategoria : null,
      nombre,
      etiquetas: etiquetasDeTexto(etiquetas),
      licencia: categoria === "fuente" ? licencia : null,
      clienteId: clienteId || null,
      notas,
    };
    setGuardando(true);
    try {
      if (edicion.modo === "nuevo") await crearRecurso(datos, archivo!);
      else await editarRecurso(edicion.r, datos);
      toast.success(edicion.modo === "nuevo" ? "Recurso subido" : "Cambios guardados");
      onGuardado();
      onClose();
    } catch (err: any) {
      toast.error("No se pudo guardar", { description: err?.message });
      if (err?.message === RECURSO_BORRADO) onGuardado(); // recarga la lista y la ventana se cierra
    } finally {
      setGuardando(false);
    }
  };

  const listaClientes = [...clientes.entries()].sort((a, b) => a[1].localeCompare(b[1], "es"));

  return (
    <Dialog open={!!edicion} onOpenChange={(o) => !o && !guardando && onClose()}>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {nuevo ? (categoria === "fuente" ? "Subir fuente" : "Subir elemento") : `Editar «${edicion?.modo === "editar" ? edicion.r.nombre : ""}»`}
          </DialogTitle>
          <DialogDescription>
            {categoria === "fuente"
              ? "Marca la licencia para que todos sepan si la pueden usar en cualquier pedido."
              : "Agrega etiquetas para encontrarlo rápido (casco, chaleco, EPP…)."}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {nuevo && (
            <div className="space-y-1">
              <label htmlFor="rc-archivo" className="text-sm font-medium">
                Archivo
              </label>
              <input
                id="rc-archivo"
                type="file"
                accept={(categoria === "fuente" ? EXT_FUENTES : EXT_ELEMENTOS).map((e) => `.${e}`).join(",")}
                onChange={(e) => elegirArchivo(e.target.files?.[0] ?? null)}
                className="block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-secondary file:px-3 file:py-1.5 file:text-sm"
              />
              <p className="text-xs text-muted-foreground">
                {categoria === "fuente" ? "TTF, OTF, WOFF o ZIP (familia completa)" : "SVG, AI, CDR, EPS, PDF, PNG, JPG, PSD o ZIP"} · hasta 50 MB.
              </p>
            </div>
          )}
          <div className="space-y-1">
            <label htmlFor="rc-nombre" className="text-sm font-medium">
              Nombre
            </label>
            <input
              id="rc-nombre"
              value={nombre}
              maxLength={120}
              onChange={(e) => setNombre(e.target.value)}
              placeholder={categoria === "fuente" ? "Montserrat (familia completa)" : "Pictograma uso obligatorio de casco"}
              className={campo}
            />
          </div>
          {categoria === "fuente" ? (
            <>
              <fieldset className="space-y-1.5">
                <legend className="text-sm font-medium mb-1">Licencia</legend>
                {(Object.entries(LICENCIAS) as [LicenciaFuente, (typeof LICENCIAS)[LicenciaFuente]][]).map(([k, v]) => (
                  <label key={k} className="flex items-start gap-2 rounded-md border border-border p-2 cursor-pointer has-[:checked]:border-primary has-[:checked]:bg-primary/5">
                    <input type="radio" name="rc-licencia" className="mt-1" checked={licencia === k} onChange={() => setLicencia(k)} />
                    <span>
                      <span className="block text-sm font-medium">{v.texto}</span>
                      <span className="block text-xs text-muted-foreground">{v.ayuda}</span>
                    </span>
                  </label>
                ))}
              </fieldset>
              {licencia === "cliente" && (
                <div className="space-y-1">
                  <label htmlFor="rc-cliente" className="text-sm font-medium">
                    Cliente
                  </label>
                  <select id="rc-cliente" value={clienteId} onChange={(e) => setClienteId(e.target.value)} className={campo}>
                    <option value="">Elige el cliente…</option>
                    {listaClientes.map(([id, n]) => (
                      <option key={id} value={id}>
                        {n}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1">
                  <label htmlFor="rc-sub" className="text-sm font-medium">
                    Tipo
                  </label>
                  <select id="rc-sub" value={subcategoria} onChange={(e) => setSubcategoria(e.target.value as SubcategoriaElemento)} className={campo}>
                    {Object.entries(SUBCATEGORIAS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label htmlFor="rc-cliente-el" className="text-sm font-medium">
                    Cliente <span className="font-normal text-muted-foreground">(opcional)</span>
                  </label>
                  <select id="rc-cliente-el" value={clienteId} onChange={(e) => setClienteId(e.target.value)} className={campo}>
                    <option value="">De uso general</option>
                    {listaClientes.map(([id, n]) => (
                      <option key={id} value={id}>
                        {n}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="space-y-1">
                <label htmlFor="rc-etiquetas" className="text-sm font-medium">
                  Etiquetas <span className="font-normal text-muted-foreground">(separadas por coma)</span>
                </label>
                <input id="rc-etiquetas" value={etiquetas} onChange={(e) => setEtiquetas(e.target.value)} placeholder="casco, EPP, obligatorio" className={campo} />
              </div>
            </>
          )}
          <div className="space-y-1">
            <label htmlFor="rc-notas" className="text-sm font-medium">
              Notas <span className="font-normal text-muted-foreground">(opcional)</span>
            </label>
            <input
              id="rc-notas"
              value={notas}
              maxLength={300}
              onChange={(e) => setNotas(e.target.value)}
              placeholder={categoria === "fuente" ? "Usar en nombres de espalda; no sirve para bordado chico" : "Colores oficiales NOM-026"}
              className={campo}
            />
          </div>
          {error && (archivo || !nuevo || nombre) && <p className="text-sm text-status-pending-text">{error}</p>}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={guardando}>
            Cancelar
          </Button>
          <Button onClick={() => void guardar()} disabled={!!error || guardando} className="gap-2">
            {guardando && <Loader2 className="h-4 w-4 animate-spin" />}
            {guardando ? "Guardando…" : "Guardar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
