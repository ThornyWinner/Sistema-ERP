/**
 * ArchivosProduccionDialog.tsx — Archivos finales de un producto (lib/archivosProduccion.ts).
 *
 * Diseño (y el admin primario) sube el archivo listo para producir y marca a qué taller
 * va; los demás lo consultan y descargan. Cada taller lo ve en su tablero.
 * Al elegir el archivo se revisa solo (AvisoRevisionArchivo): resolución al ancho de
 * impresión (Sublimación pide 150 ppp) y si un PDF/AI/SVG/EPS es una foto y no vector.
 *
 * Archivos pesados (más de 50 MB, p. ej. .cdr de varios GB): se registran «en la PC de
 * Diseño» con su ruta y, si se quiere, una vista previa ligera; no se suben. Al elegir uno
 * pesado, la ventana cambia sola a ese modo.
 */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Copy, Download, Eye, FileCheck2, HardDrive, Loader2, Trash2, Upload } from "lucide-react";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../ui/dialog";
import { confirmar } from "../Confirmar";
import AvisoRevisionArchivo from "./AvisoRevisionArchivo";
import {
  EXTENSIONES_FINAL,
  EXTENSIONES_VISTA,
  TALLERES_DESTINO,
  borrarArchivoProduccion,
  copiarUbicacion,
  descargarArchivoProduccion,
  esPesado,
  formatoFinalValido,
  limpiarUbicacion,
  registrarArchivoLocal,
  subirArchivoProduccion,
  textoTamano,
  validarArchivoFinal,
  validarVista,
  verVistaArchivo,
  type ArchivoProduccion,
  type TallerDestino,
} from "../../lib/archivosProduccion";
import { tiempoRelativo } from "../../lib/notificaciones";
import type { Orden, ProductoOrden } from "../../data/modelo";

export interface DatosArchivosProduccion {
  orden: Orden;
  producto: ProductoOrden;
  archivos: ArchivoProduccion[];
  editable: boolean;
}

export default function ArchivosProduccionDialog({
  datos,
  onClose,
  onCambio,
}: {
  datos: DatosArchivosProduccion | null;
  onClose: () => void;
  onCambio: () => void;
}) {
  const destinos = TALLERES_DESTINO.filter((t) => datos?.producto.talleres.includes(t.valor));
  const [talleres, setTalleres] = useState<TallerDestino[]>([]);
  const [notas, setNotas] = useState("");
  const [archivos, setArchivos] = useState<File[]>([]);
  const [subiendo, setSubiendo] = useState(false);
  // Ancho al que se imprimirá (para revisar la resolución); opcional.
  const [anchoImpresion, setAnchoImpresion] = useState("");
  const [borrando, setBorrando] = useState<string | null>(null);
  // Archivo que se queda en la PC de Diseño (pesado).
  const [modo, setModo] = useState<"subir" | "pc">("subir");
  const [enPc, setEnPc] = useState<{ nombre: string; tamano: number | null; ubicacion: string }>({ nombre: "", tamano: null, ubicacion: "" });
  const [vista, setVista] = useState<File | null>(null);

  const detalleId = datos?.producto.id;
  useEffect(() => {
    // Por omisión va a todos los talleres del producto menos Costura (trabaja con la prenda cortada).
    const porOmision = destinos.map((d) => d.valor).filter((t) => t !== "costura");
    setTalleres(porOmision.length ? porOmision : destinos.map((d) => d.valor));
    setNotas("");
    setArchivos([]);
    setAnchoImpresion("");
    setModo("subir");
    setEnPc({ nombre: "", tamano: null, ubicacion: "" });
    setVista(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detalleId]);

  if (!datos) return null;
  const { orden, producto } = datos;

  /** Pasa un archivo pesado al modo «en la PC de Diseño» con su nombre y tamaño. */
  const pasarAPc = (f: File) => {
    setModo("pc");
    setEnPc((p) => ({ ...p, nombre: f.name, tamano: f.size }));
  };

  const elegir = (lista: FileList | null) => {
    const nuevos = [...(lista ?? [])];
    const pesados = nuevos.filter((f) => esPesado(f) && formatoFinalValido(f.name));
    const ligeros = nuevos.filter((f) => !esPesado(f));
    const error = ligeros.map(validarArchivoFinal).find(Boolean);
    if (error) toast.error(error);
    if (pesados.length === 1 && ligeros.length === 0) {
      pasarAPc(pesados[0]);
      toast.info(`«${pesados[0].name}» pesa ${textoTamano(pesados[0].size)}`, {
        description: "No se sube: regístralo con su ruta en la PC de Diseño.",
      });
      setArchivos([]);
      return;
    }
    if (pesados.length) toast.error(`${pesados.length === 1 ? "Un archivo pasa" : `${pesados.length} archivos pasan`} de 50 MB`, {
      description: "Regístralos uno por uno como archivo en la PC de Diseño.",
    });
    setArchivos(ligeros.filter((f) => !validarArchivoFinal(f)));
  };

  const elegirEnPc = (f: File | undefined) => {
    if (!f) return;
    if (!formatoFinalValido(f.name)) {
      toast.error(`Formato no válido (${f.name}).`);
      return;
    }
    setEnPc((p) => ({ ...p, nombre: f.name, tamano: f.size }));
  };

  const cambiarUbicacion = (texto: string) => {
    const { ubicacion, nombre } = limpiarUbicacion(texto);
    setEnPc((p) => ({ ...p, ubicacion, nombre: p.nombre || nombre || "" }));
  };

  const elegirVista = (f: File | undefined) => {
    if (!f) return setVista(null);
    const err = validarVista(f);
    if (err) {
      toast.error(err);
      return;
    }
    setVista(f);
  };

  const enPcValido = enPc.ubicacion.trim().length >= 3 && enPc.nombre.trim().length >= 1;

  const registrarEnPc = async () => {
    if (!enPcValido || talleres.length === 0) return;
    setSubiendo(true);
    try {
      await registrarArchivoLocal(orden.id, producto.id, enPc, talleres, notas, vista);
      toast.success("Archivo registrado", { description: "Los talleres verán dónde está en la PC de Diseño." });
      setEnPc({ nombre: "", tamano: null, ubicacion: "" });
      setVista(null);
      setNotas("");
    } catch (err: any) {
      toast.error("No se pudo registrar", { description: err?.message });
    } finally {
      setSubiendo(false);
      onCambio();
    }
  };

  const subir = async () => {
    if (archivos.length === 0 || talleres.length === 0) return;
    setSubiendo(true);
    let ok = 0;
    try {
      for (const f of archivos) {
        await subirArchivoProduccion(orden.id, producto.id, f, talleres, notas);
        ok++;
      }
      toast.success(ok === 1 ? "Archivo final subido" : `${ok} archivos finales subidos`);
      setArchivos([]);
      setNotas("");
    } catch (err: any) {
      toast.error(ok ? `Se subieron ${ok}; los demás fallaron` : "No se pudo subir", { description: err?.message });
    } finally {
      setSubiendo(false);
      onCambio();
    }
  };

  const borrar = async (a: ArchivoProduccion) => {
    if (!(await confirmar({ titulo: `¿Borrar «${a.nombre}»?`, mensaje: "Los talleres ya no lo podrán descargar.", confirmar: "Borrar", peligro: true })))
      return;
    setBorrando(a.id);
    try {
      await borrarArchivoProduccion(a);
      onCambio();
    } catch (err: any) {
      toast.error("No se pudo borrar", { description: err?.message });
    } finally {
      setBorrando(null);
    }
  };

  const descargar = (a: ArchivoProduccion) =>
    descargarArchivoProduccion(a).catch((err) => toast.error("No se pudo descargar", { description: err?.message }));
  const abrirVista = (a: ArchivoProduccion) =>
    verVistaArchivo(a).catch((err) => toast.error("No se pudo abrir la vista previa", { description: err?.message }));
  const copiar = (a: ArchivoProduccion) =>
    copiarUbicacion(a).then(
      () => toast.success("Ruta copiada", { description: "Pégala en el Explorador de archivos de la PC de Diseño." }),
      () => toast.error("No se pudo copiar la ruta")
    );

  return (
    <Dialog open onOpenChange={(o) => !o && !subiendo && onClose()}>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileCheck2 className="w-5 h-5 text-primary" /> Archivos finales para producción
          </DialogTitle>
          <DialogDescription>
            {orden.numero} · {producto.cantidad} × {producto.nombre} · {orden.cliente}
          </DialogDescription>
        </DialogHeader>

        {datos.archivos.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border p-4 text-center text-sm text-muted-foreground">
            Aún no hay archivos finales.{datos.editable ? " Sube el archivo con el que va a trabajar cada taller." : ""}
          </p>
        ) : (
          <ul className="space-y-2">
            {datos.archivos.map((a) => (
              <li key={a.id} className="flex items-start gap-2 rounded-lg border border-border p-2.5 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-medium break-all">{a.nombre}</p>
                  <p className="text-xs text-muted-foreground">
                    Para {a.talleres.map((t) => TALLERES_DESTINO.find((d) => d.valor === t)?.texto ?? t).join(", ")}
                    {a.tamano ? ` · ${textoTamano(a.tamano)}` : ""} · {tiempoRelativo(a.createdAt)}
                  </p>
                  {a.ubicacion && (
                    <p className="mt-1 flex items-start gap-1 text-xs">
                      <HardDrive className="mt-0.5 h-3 w-3 shrink-0 text-primary" aria-hidden />
                      <span>
                        <span className="font-medium">En la PC de Diseño:</span>{" "}
                        <span className="break-all font-mono text-muted-foreground">{a.ubicacion}</span>
                      </span>
                    </p>
                  )}
                  {a.notas && <p className="text-xs text-muted-foreground mt-0.5">{a.notas}</p>}
                </div>
                {a.ruta && (
                  <button type="button" onClick={() => void descargar(a)} className="rounded p-1.5 hover:bg-secondary" aria-label={`Descargar ${a.nombre}`}>
                    <Download className="w-4 h-4" />
                  </button>
                )}
                {a.vista && (
                  <button type="button" onClick={() => void abrirVista(a)} className="rounded p-1.5 hover:bg-secondary" aria-label={`Ver vista previa de ${a.nombre}`} title="Ver vista previa">
                    <Eye className="w-4 h-4" />
                  </button>
                )}
                {a.ubicacion && (
                  <button type="button" onClick={() => void copiar(a)} className="rounded p-1.5 hover:bg-secondary" aria-label={`Copiar la ruta de ${a.nombre}`} title="Copiar la ruta">
                    <Copy className="w-4 h-4" />
                  </button>
                )}
                {datos.editable && (
                  <button
                    type="button"
                    onClick={() => void borrar(a)}
                    disabled={borrando === a.id}
                    className="rounded p-1.5 text-red-600 hover:bg-secondary disabled:opacity-50 dark:text-red-400"
                    aria-label={`Borrar ${a.nombre}`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}

        {datos.editable && (
          <div className="space-y-3 border-t border-border pt-4">
            <p className="text-sm font-medium">Agregar archivo final</p>
            {destinos.length === 0 ? (
              <p className="text-sm text-muted-foreground">Este producto no pasa por ningún taller después de Diseño.</p>
            ) : (
              <>
                <fieldset>
                  <legend className="mb-1.5 text-xs text-muted-foreground">¿Para qué taller es?</legend>
                  <div className="flex flex-wrap gap-2">
                    {destinos.map((d) => {
                      const activo = talleres.includes(d.valor);
                      return (
                        <label
                          key={d.valor}
                          className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-sm ${
                            activo ? "border-primary bg-primary/10" : "border-border"
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={activo}
                            onChange={() => setTalleres(activo ? talleres.filter((t) => t !== d.valor) : [...talleres, d.valor])}
                          />
                          {d.texto}
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
                <div role="radiogroup" aria-label="Dónde queda el archivo" className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { valor: "subir", icono: Upload, titulo: "Subirlo al ERP", texto: "Hasta 50 MB; el taller lo descarga." },
                      { valor: "pc", icono: HardDrive, titulo: "Está en la PC de Diseño", texto: "Archivos pesados: solo se registra su ruta." },
                    ] as const
                  ).map((o) => {
                    const Icono = o.icono;
                    const activo = modo === o.valor;
                    return (
                      <button
                        key={o.valor}
                        type="button"
                        role="radio"
                        aria-checked={activo}
                        onClick={() => setModo(o.valor)}
                        className={`rounded-lg border p-2.5 text-left text-sm ${activo ? "border-primary bg-primary/10" : "border-border hover:bg-secondary/50"}`}
                      >
                        <span className="flex items-center gap-1.5 font-medium">
                          <Icono className="h-4 w-4" aria-hidden /> {o.titulo}
                        </span>
                        <span className="mt-0.5 block text-xs text-muted-foreground">{o.texto}</span>
                      </button>
                    );
                  })}
                </div>
                {modo === "subir" ? (
                <>
                <input
                  type="file"
                  multiple
                  accept={EXTENSIONES_FINAL.map((e) => `.${e}`).join(",")}
                  onChange={(e) => elegir(e.target.files)}
                  className="block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-secondary file:px-3 file:py-1.5 file:text-sm"
                />
                <p className="text-xs text-muted-foreground">
                  PDF, TIFF, PNG, AI, CDR, EPS, SVG, DXF/PLT (trazos), ponchado o ZIP · hasta 50 MB por archivo. Si eliges uno
                  más pesado, se registra como archivo en la PC de Diseño.
                </p>
                {archivos.length > 0 && (
                  <div className="space-y-2 rounded-lg bg-secondary/50 p-2.5">
                    <label className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      Ancho de impresión
                      <input
                        type="number"
                        inputMode="decimal"
                        min={1}
                        max={300}
                        step={0.5}
                        value={anchoImpresion}
                        onChange={(e) => setAnchoImpresion(e.target.value)}
                        placeholder="cm"
                        className="w-20 rounded border border-border bg-background px-2 py-1 text-sm text-foreground"
                      />
                      cm (opcional, para revisar la resolución)
                    </label>
                    {archivos.map((f) => (
                      <AvisoRevisionArchivo
                        key={`${f.name}-${f.size}-${f.lastModified}`}
                        archivo={f}
                        uso={talleres.includes("sublimacion") ? "sublimacion" : "produccion"}
                        anchoCm={Number(anchoImpresion) > 0 ? Number(anchoImpresion) : null}
                        mostrarNombre={archivos.length > 1}
                      />
                    ))}
                  </div>
                )}
                </>
                ) : (
                  <div className="space-y-3">
                    <div className="space-y-1">
                      <label htmlFor="ap-ubicacion" className="text-xs font-medium">
                        Ruta en la PC de Diseño *
                      </label>
                      <input
                        id="ap-ubicacion"
                        value={enPc.ubicacion}
                        onChange={(e) => cambiarUbicacion(e.target.value)}
                        maxLength={400}
                        placeholder="D:\Disenos\2026\Diciembre\pedido.cdr"
                        className="w-full rounded-lg border border-border bg-input-background px-3 py-2 font-mono text-xs"
                      />
                      <p className="text-xs text-muted-foreground">
                        En el Explorador: <span className="font-medium">Shift + clic derecho</span> sobre el archivo →{" "}
                        <span className="font-medium">«Copiar como ruta»</span> y pégala aquí.
                      </p>
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <label htmlFor="ap-nombre" className="text-xs font-medium">
                          Nombre del archivo *
                        </label>
                        <input
                          id="ap-nombre"
                          value={enPc.nombre}
                          onChange={(e) => setEnPc((p) => ({ ...p, nombre: e.target.value }))}
                          maxLength={200}
                          className="w-full rounded-lg border border-border bg-input-background px-3 py-2 text-sm"
                        />
                      </div>
                      <div className="space-y-1">
                        <label htmlFor="ap-tomar" className="text-xs font-medium">
                          Tomar nombre y tamaño del archivo
                        </label>
                        <input
                          id="ap-tomar"
                          type="file"
                          accept={EXTENSIONES_FINAL.map((e) => `.${e}`).join(",")}
                          onChange={(e) => elegirEnPc(e.target.files?.[0])}
                          className="block w-full text-xs file:mr-2 file:rounded-md file:border-0 file:bg-secondary file:px-2 file:py-1 file:text-xs"
                        />
                        <p className="text-xs text-muted-foreground">
                          Opcional; no se sube.{enPc.tamano ? ` Pesa ${textoTamano(enPc.tamano)}.` : ""}
                        </p>
                      </div>
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="ap-vista" className="text-xs font-medium">
                        Vista previa (opcional)
                      </label>
                      <input
                        id="ap-vista"
                        type="file"
                        accept={EXTENSIONES_VISTA.map((e) => `.${e}`).join(",")}
                        onChange={(e) => elegirVista(e.target.files?.[0])}
                        className="block w-full text-xs file:mr-2 file:rounded-md file:border-0 file:bg-secondary file:px-2 file:py-1 file:text-xs"
                      />
                      <p className="text-xs text-muted-foreground">
                        Un JPG, PNG o PDF ligero exportado del diseño, para que el taller vea qué se imprimió o cortó.
                        {vista ? ` Elegida: ${vista.name} (${textoTamano(vista.size)}).` : ""}
                      </p>
                    </div>
                    <p className="rounded-md bg-secondary/50 p-2 text-xs text-muted-foreground">
                      La impresora de sublimación y el plotter están conectados a la PC de Diseño, así que para Sublimación y
                      Corte basta con registrar dónde quedó el archivo.
                    </p>
                  </div>
                )}
                <input
                  value={notas}
                  onChange={(e) => setNotas(e.target.value)}
                  maxLength={300}
                  placeholder="Indicaciones (opcional): p. ej. imprimir en espejo, escala 100 %"
                  className="w-full rounded-lg border border-border bg-input-background px-3 py-2 text-sm"
                  aria-label="Indicaciones del archivo"
                />
                <div className="flex justify-end">
                  {modo === "subir" ? (
                    <Button onClick={() => void subir()} disabled={subiendo || archivos.length === 0 || talleres.length === 0} className="gap-2">
                      {subiendo ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                      {subiendo ? "Subiendo…" : archivos.length > 1 ? `Subir ${archivos.length} archivos` : "Subir"}
                    </Button>
                  ) : (
                    <Button onClick={() => void registrarEnPc()} disabled={subiendo || !enPcValido || talleres.length === 0} className="gap-2">
                      {subiendo ? <Loader2 className="w-4 h-4 animate-spin" /> : <HardDrive className="w-4 h-4" />}
                      {subiendo ? "Registrando…" : "Registrar"}
                    </Button>
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
