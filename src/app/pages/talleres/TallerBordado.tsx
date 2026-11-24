/**
 * TallerBordado.tsx — Tablero Kanban del taller de Bordado (ruta /talleres/bordado).
 *
 * Muestra los productos cuyo flujo incluye "bordado" agrupados por su estado en este
 * taller; Iniciar/Completar guardan el avance en Supabase. Cada tarjeta muestra los
 * datos de personalización capturados en la orden (logotipo y colores de hilo), más
 * un contador de bordados y una casilla de revisión final (solo visuales).
 *
 * Si el producto tiene logos de la biblioteca (sql/diseno_biblioteca_fichas.sql), se
 * muestran con sus medidas, hilos y puntadas, y se descarga el archivo de ponchado
 * desde la tarjeta. La ficha técnica completa sale del botón "Ficha técnica".
 *
 * Además (sql/diseno_organizacion.sql):
 *  - Hilos: aviso si alguno está agotado o bajo en el inventario (catálogo de hilos).
 *  - Muestra física: con 50 piezas o más del mismo producto y color, Bordado sube la
 *    foto de la muestra cosida y no puede completar hasta que el vendedor registre el
 *    visto bueno del cliente (el admin primario puede saltarlo).
 */
import { useState } from "react";
import TallerKanban from "../../components/TallerKanban";
import { useErpData } from "../../context/ErpDataContext";
import { useAuth } from "../../context/AuthContext";
import { AlertTriangle, Camera, Download, Lock, Sparkles, Waypoints as Spool } from "lucide-react";
import { toast } from "sonner";
import { useFichaTaller } from "../../components/disenos/useFichaTaller";
import LogoMiniatura from "../../components/disenos/LogoMiniatura";
import { MuestraHilo } from "../../components/disenos/SelectorHilos";
import MuestraBordadoDialog, { type DatosMuestra } from "../../components/disenos/MuestraBordadoDialog";
import CatalogoHilosDialog from "../../components/disenos/CatalogoHilosDialog";
import { descargarArchivoLogo, resumenMedidas } from "../../lib/logosCliente";
import { buscarHilo, textoProblemasHilo, useCatalogoHilos } from "../../lib/hilos";
import { ESTADO_MUESTRA, useMuestrasBordado } from "../../lib/muestraBordado";

export default function TallerBordado() {
  const { user } = useAuth();
  const { ordenes, actualizarProgresoTaller } = useErpData();
  const ficha = useFichaTaller();
  const hilos = useCatalogoHilos();
  const muestras = useMuestrasBordado();
  const [muestra, setMuestra] = useState<DatosMuestra | null>(null);
  const [catalogo, setCatalogo] = useState(false);
  const puedeSubirMuestra = ["admin_primario", "bordador", "disenador"].includes(user?.rol ?? "");

  // Una tarjeta por cada producto (de cualquier orden) que pasa por Bordado.
  const ordenesTaller = ordenes.flatMap((orden) =>
    orden.productos
      .filter((producto) => producto.talleres.includes("bordado"))
      .map((producto) => {
        const estado = producto.progreso.bordado || "pending";
        const logos = ficha.logosDe(producto.id);
        const textosHilo = [...(producto.personalizacion?.coloresHilo ?? []), ...logos.flatMap((l) => l.hilos)];
        const problemas = hilos.problemas(textosHilo);
        const m = muestras.porDetalle.get(producto.id);
        const requiere = muestras.requieren.has(producto.id) || !!m;
        return {
          // Id compuesto "ordenId::productoId".
          id: `${orden.id}::${producto.id}`,
          numero: `${orden.numero} - ${producto.nombre}`,
          cliente: orden.cliente,
          producto: producto.nombre,
          cantidad: producto.cantidad,
          fechaEntrega: orden.fechaEntrega,
          estado,
          detalles: (
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-xs">
                <Sparkles className="w-3 h-3 text-primary" />
                <span className="text-muted-foreground">Diseño de bordado:</span>
              </div>
              {/* Logotipo de la personalización o texto genérico si no se especificó */}
              <div className="p-2 bg-secondary rounded text-xs text-center text-foreground">
                {producto.personalizacion?.logotipo || "Logo corporativo"}
              </div>
              {/* Etiquetas con los colores de hilo a utilizar (con su muestra si están en el catálogo) */}
              {producto.personalizacion?.coloresHilo && (
                <div className="flex flex-wrap gap-1 text-xs">
                  {producto.personalizacion.coloresHilo.map((color, i) => (
                    <span key={i} className="inline-flex items-center gap-1 px-2 py-0.5 bg-secondary rounded text-xs">
                      <MuestraHilo hex={buscarHilo(color, hilos.hilos)?.hex ?? null} />
                      {color}
                    </span>
                  ))}
                </div>
              )}
              {problemas.length > 0 && estado !== "completed" && (
                <p className="flex items-start gap-1 text-xs font-medium text-status-pending-text">
                  <AlertTriangle className="w-3 h-3 mt-0.5 shrink-0" /> {textoProblemasHilo(problemas)}
                </p>
              )}
              {/* Logos de la biblioteca: medidas, hilos, puntadas y archivo de ponchado */}
              {logos
                .filter((l) => l.tecnica === "bordado" || l.archivoPonchado)
                .map((l) => (
                  <div key={l.id} className="flex items-start gap-2 rounded border border-border p-2 text-xs">
                    <LogoMiniatura logo={l} className="h-10 w-10" />
                    <div className="flex-1 min-w-0">
                      <p className="font-medium truncate">{l.nombre}</p>
                      <p className="text-muted-foreground">
                        {resumenMedidas(l) || "Sin medidas"}
                        {l.puntadas ? ` · ${l.puntadas.toLocaleString("es-MX")} pts` : ""}
                      </p>
                      {l.hilos.length > 0 && <p className="text-muted-foreground">{l.hilos.join(", ")}</p>}
                      {l.archivoPonchado ? (
                        <button
                          type="button"
                          className="mt-1 inline-flex items-center gap-1 text-primary hover:underline"
                          onClick={() =>
                            descargarArchivoLogo(l, "ponchado").catch((err) =>
                              toast.error("No se pudo descargar el ponchado", { description: err?.message })
                            )
                          }
                        >
                          <Download className="w-3 h-3" /> {l.archivoPonchadoNombre ?? "Ponchado"}
                        </button>
                      ) : (
                        <p className="text-muted-foreground">Sin archivo de ponchado</p>
                      )}
                    </div>
                  </div>
                ))}
              {/* Muestra física (pedidos grandes) */}
              {muestras.disponible && requiere && (
                <div className="space-y-1 rounded border border-border p-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">Muestra física</span>
                    <span className={`rounded-full px-2 py-0.5 ${m ? ESTADO_MUESTRA[m.estado].clase : "bg-status-pending-bg text-status-pending-text"}`}>
                      {m ? ESTADO_MUESTRA[m.estado].texto : "Falta la muestra"}
                    </span>
                  </div>
                  {m?.estado === "rechazada" && m.respuestaComentarios && (
                    <p className="text-status-pending-text">“{m.respuestaComentarios}”</p>
                  )}
                  {estado === "in-progress" && m?.estado !== "aprobada" && (
                    <p className="flex items-center gap-1 text-muted-foreground">
                      <Lock className="w-3 h-3" /> Para completar, el cliente debe aprobar la muestra.
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      setMuestra({
                        ordenId: orden.id,
                        detalleId: producto.id,
                        titulo: `${orden.numero} · ${producto.cantidad} × ${producto.nombre}`,
                        muestra: m,
                        puedeSubir: puedeSubirMuestra && estado !== "completed",
                        puedeResponder: false,
                      })
                    }
                    className="w-full flex items-center justify-center gap-1 px-2 py-1.5 bg-secondary rounded font-medium hover:bg-secondary/70"
                  >
                    <Camera className="w-3 h-3" /> {m ? "Ver muestra" : "Subir foto de la muestra"}
                  </button>
                </div>
              )}
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted-foreground">Bordados completados:</span>
                <input
                  type="number"
                  min="0"
                  max={producto.cantidad}
                  defaultValue={0}
                  className="w-16 px-2 py-1 bg-input-background border border-border rounded text-center"
                />
              </div>
              <div className="pt-2 border-t border-border">
                <label className="flex items-center gap-2 text-xs">
                  <input type="checkbox" className="rounded" />
                  <span className="text-muted-foreground">Revisión final</span>
                </label>
              </div>
              {ficha.boton(orden, producto)}
            </div>
          ),
          ordenId: orden.id,
          productoId: producto.id,
        };
      })
  );

  // Extrae el id del producto y guarda el nuevo estado de Bordado (la BD exige la muestra aprobada).
  const handleChangeEstado = async (itemId: string, nuevoEstado: any) => {
    const [, productoId] = itemId.split("::");
    try {
      await actualizarProgresoTaller(productoId, "bordado", nuevoEstado);
    } catch (err: any) {
      toast.error("No se pudo actualizar", { description: err?.message });
    }
  };

  const encabezado = hilos.disponible ? (
    <div className="flex justify-end">
      <button
        type="button"
        onClick={() => setCatalogo(true)}
        className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm hover:bg-secondary"
      >
        <Spool className="w-4 h-4" /> Catálogo de hilos
      </button>
    </div>
  ) : undefined;

  return (
    <>
      <TallerKanban
        titulo="Taller de Bordado"
        descripcion="Bordado de logos y detalles personalizados"
        ordenes={ordenesTaller}
        onChangeEstado={handleChangeEstado}
        encabezado={encabezado}
      />
      {ficha.dialogo}
      <MuestraBordadoDialog
        datos={muestra}
        onClose={() => setMuestra(null)}
        onGuardado={() => {
          setMuestra(null);
          void muestras.recargar();
        }}
      />
      <CatalogoHilosDialog
        open={catalogo}
        onClose={() => {
          setCatalogo(false);
          void hilos.recargar();
        }}
        editable={user?.rol === "admin_primario" || user?.rol === "disenador"}
      />
    </>
  );
}
