/**
 * useFichaTaller.tsx — Ficha técnica, logos y archivos finales en los tableros de Corte,
 * Sublimación, Costura y Bordado. Carga una sola vez los bocetos, logos y archivos finales
 * que el taller puede ver (RLS) y da:
 *  - `boton(orden, producto, taller?)`: los archivos finales de Diseño para ese taller
 *    (para descargar) y el botón "Ficha técnica", para la tarjeta;
 *  - `logosDe(productoId)`: logos ligados al producto (p. ej. para descargar el ponchado);
 *  - `dialogo`: el diálogo, para ponerlo una vez en la página.
 * Junto a la ficha va la conversación del producto (mejora #6), que también se abre desde
 * el enlace del aviso (?conversacion=<partida>).
 * Los archivos finales se actualizan en vivo (sql/diseno_archivos_estampado.sql).
 */
import { useState } from "react";
import { toast } from "sonner";
import { Copy, Download, Eye, FileCheck2, FileText, HardDrive } from "lucide-react";
import FichaTecnicaDialog from "./FichaTecnicaDialog";
import { useConversacionPartidas } from "./ConversacionPartida";
import { useErpData } from "../../context/ErpDataContext";
import { usePropuestasDiseno } from "../../lib/disenos";
import { idsGrupoDiseno, primeroConDatos, todosDelGrupo } from "../../lib/grupoDiseno";
import { useLogosOrden } from "../../lib/logosCliente";
import {
  copiarUbicacion,
  descargarArchivoProduccion,
  textoTamano,
  useArchivosProduccion,
  verVistaArchivo,
  type TallerDestino,
} from "../../lib/archivosProduccion";
import { useCambiosEnVivo } from "../../lib/enVivo";
import type { Orden, ProductoOrden } from "../../data/modelo";

export function useFichaTaller() {
  const { porDetalle } = usePropuestasDiseno();
  const logos = useLogosOrden();
  const archivos = useArchivosProduccion();
  const [abierta, setAbierta] = useState<{ orden: Orden; producto: ProductoOrden } | null>(null);
  const { ordenes } = useErpData();
  const conversacion = useConversacionPartidas(ordenes);

  useCambiosEnVivo("archivos-finales-taller", [{ tabla: "archivos_produccion" }], () => void archivos.recargar(), archivos.disponible);

  // Con la orden, los busca en todas las tallas de la misma prenda (lib/grupoDiseno.ts).
  const logosDe = (productoId: string, orden?: Orden, producto?: ProductoOrden) =>
    orden && producto ? primeroConDatos(logos.porDetalle, idsGrupoDiseno(orden, producto)) : logos.porDetalle.get(productoId) ?? [];

  const boton = (orden: Orden, producto: ProductoOrden, taller?: TallerDestino) => {
    // El diseño puede estar guardado en otra talla de la misma prenda (lib/grupoDiseno.ts).
    const ids = idsGrupoDiseno(orden, producto);
    const finales = taller && archivos.disponible ? todosDelGrupo(archivos.porDetalle, ids).filter((a) => a.talleres.includes(taller)) : [];
    return (
      <div className="space-y-2">
        {taller && archivos.disponible && producto.talleres.includes("diseno") && (
          <div className="space-y-1 rounded border border-border p-2 text-xs">
            <p className="flex items-center gap-1 font-medium">
              <FileCheck2 className="w-3 h-3 text-primary" /> Archivo final de Diseño
            </p>
            {finales.length === 0 ? (
              <p className="text-muted-foreground">
                {producto.progreso.diseno === "completed" ? "Diseño no subió archivo para este taller." : "Diseño aún no lo sube."}
              </p>
            ) : (
              finales.map((a) => (
                <div key={a.id}>
                  {a.ruta ? (
                    <button
                      type="button"
                      onClick={() =>
                        descargarArchivoProduccion(a).catch((err) => toast.error("No se pudo descargar", { description: err?.message }))
                      }
                      className="inline-flex max-w-full items-center gap-1 text-left text-primary hover:underline"
                    >
                      <Download className="w-3 h-3 shrink-0" />
                      <span className="truncate">{a.nombre}</span>
                      {a.tamano ? <span className="shrink-0 text-muted-foreground">({textoTamano(a.tamano)})</span> : null}
                    </button>
                  ) : (
                    // Archivo pesado: se quedó en la PC de Diseño (sql/diseno_archivos_pesados.sql).
                    <div className="space-y-0.5">
                      <p className="flex max-w-full items-center gap-1">
                        <HardDrive className="w-3 h-3 shrink-0 text-primary" aria-hidden />
                        <span className="truncate font-medium">{a.nombre}</span>
                        {a.tamano ? <span className="shrink-0 text-muted-foreground">({textoTamano(a.tamano)})</span> : null}
                      </p>
                      <p className="text-muted-foreground">En la PC de Diseño</p>
                      <div className="flex flex-wrap gap-x-3 gap-y-0.5">
                        {a.vista && (
                          <button
                            type="button"
                            onClick={() =>
                              verVistaArchivo(a).catch((err) => toast.error("No se pudo abrir la vista previa", { description: err?.message }))
                            }
                            className="inline-flex items-center gap-1 text-primary hover:underline"
                          >
                            <Eye className="w-3 h-3" /> Ver vista previa
                          </button>
                        )}
                        {a.ubicacion && (
                          <button
                            type="button"
                            title={a.ubicacion}
                            onClick={() =>
                              copiarUbicacion(a).then(
                                () => toast.success("Ruta copiada", { description: a.ubicacion ?? undefined }),
                                () => toast.error("No se pudo copiar la ruta")
                              )
                            }
                            className="inline-flex items-center gap-1 text-primary hover:underline"
                          >
                            <Copy className="w-3 h-3" /> Copiar ruta
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                  {a.notas && <p className="text-muted-foreground">{a.notas}</p>}
                </div>
              ))
            )}
          </div>
        )}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setAbierta({ orden, producto })}
            className="flex-1 flex items-center justify-center gap-1 px-2 py-1.5 bg-secondary rounded text-xs font-medium hover:bg-secondary/70 transition-colors"
          >
            <FileText className="w-3 h-3" /> Ficha técnica
          </button>
          {conversacion.boton(orden, producto, true)}
        </div>
      </div>
    );
  };

  const dialogo = (
    <>
      {conversacion.dialogo}
      <FichaTecnicaDialog
        datos={
          abierta
            ? {
                ...abierta,
                versiones: primeroConDatos(porDetalle, idsGrupoDiseno(abierta.orden, abierta.producto)),
                logos: primeroConDatos(logos.porDetalle, idsGrupoDiseno(abierta.orden, abierta.producto)),
                editable: false,
              }
            : null
        }
        onClose={() => setAbierta(null)}
      />
    </>
  );

  return { boton, logosDe, dialogo, logosDisponibles: logos.disponible };
}
