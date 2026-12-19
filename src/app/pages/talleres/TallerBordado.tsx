/**
 * TallerBordado.tsx — Tablero de supervisión del taller de Bordado (ruta /talleres/bordado).
 *
 * Tablero de supervisión: muestra los productos cuyo flujo incluye "bordado" agrupados
 * por su estado en este taller, con las piezas reportadas en la tableta y quién las hizo,
 * y los datos de personalización de la orden (logotipo y colores de hilo). El estado lo
 * mueve la tableta; solo el administrador primario puede Iniciar / Completar para corregir.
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
 *
 * Y (sql/bordado_mejoras.sql):
 *  - Hoja de máquina por producto: orden de colores con aguja y puntadas (del ponchado
 *    leído), hilo y entretela a gastar contra existencia, y registro del consumo.
 *  - Nombres a bordar: los nombres/números de las listas de tallas, como en Diseño.
 *  - Piezas dañadas: cuántas se reportaron por producto y, arriba, el resumen de los
 *    últimos 30 días por causa (el admin primario puede borrar un reporte equivocado).
 */
import { useMemo, useState } from "react";
import TallerKanban from "../../components/TallerKanban";
import { useErpData } from "../../context/ErpDataContext";
import { useOrdenesTaller } from "../../hooks/useOrdenesTaller";
import { useAuth } from "../../context/AuthContext";
import { AlertTriangle, Camera, ClipboardList, Download, Lock, ShieldAlert, Sparkles, Trash2, Type, Waypoints as Spool } from "lucide-react";
import { toast } from "sonner";
import { useFichaTaller } from "../../components/disenos/useFichaTaller";
import LogoMiniatura from "../../components/disenos/LogoMiniatura";
import { MuestraHilo } from "../../components/disenos/SelectorHilos";
import MuestraBordadoDialog, { type DatosMuestra } from "../../components/disenos/MuestraBordadoDialog";
import CatalogoHilosDialog from "../../components/disenos/CatalogoHilosDialog";
import { descargarArchivoLogo, resumenMedidas } from "../../lib/logosCliente";
import { buscarHilo, textoProblemasHilo, useCatalogoHilos } from "../../lib/hilos";
import { ESTADO_MUESTRA, useMuestrasBordado } from "../../lib/muestraBordado";
import { useSupervisionTaller } from "../../components/SupervisionTaller";
import type { Orden, ProductoOrden, TallerEstado } from "../../data/modelo";
import HojaBordadoDialog, { type DatosHojaBordado } from "../../components/disenos/HojaBordadoDialog";
import EstampadoDialog from "../../components/disenos/EstampadoDialog";
import { confirmar } from "../../components/Confirmar";
import { useOrdenesConEstampado } from "../../lib/estampado";
import { usePonchados } from "../../lib/ponchados";
import { useConsumosBordado } from "../../lib/consumoBordado";
import { borrarMerma, resumenPorCausa, textoCausa, useMermas } from "../../lib/mermas";
import { formatFecha } from "../../lib/fechas";

export default function TallerBordado() {
  const { user } = useAuth();
  const { actualizarProgresoTaller } = useErpData();
  // Solo órdenes activas: las canceladas no aparecen en el tablero.
  const ordenes = useOrdenesTaller();
  const ficha = useFichaTaller();
  const hilos = useCatalogoHilos();
  const muestras = useMuestrasBordado();
  const supervision = useSupervisionTaller("bordado");
  const [muestra, setMuestra] = useState<DatosMuestra | null>(null);
  const [catalogo, setCatalogo] = useState(false);
  const [hoja, setHoja] = useState<DatosHojaBordado | null>(null);
  const [estampado, setEstampado] = useState<{ orden: Orden; producto: ProductoOrden } | null>(null);
  const [verMermas, setVerMermas] = useState(false);
  const conEstampado = useOrdenesConEstampado();
  const consumos = useConsumosBordado();
  const mermas = useMermas("bordado");
  const esAdminPrimario = user?.rol === "admin_primario";

  // Lecturas de los ponchados de todos los logos en el tablero (colores y recortes en la tarjeta).
  const idsLogos = useMemo(
    () =>
      ordenes.flatMap((o) =>
        o.productos.filter((p) => p.talleres.includes("bordado")).flatMap((p) => ficha.logosDe(p.id, o, p).map((l) => l.id))
      ),
    [ordenes, ficha]
  );
  const ponchados = usePonchados(idsLogos);

  // Piezas dañadas por producto (últimos 30 días).
  const danadasPorDetalle = useMemo(() => {
    const m = new Map<string, number>();
    for (const x of mermas.mermas) if (x.ordenDetalleId) m.set(x.ordenDetalleId, (m.get(x.ordenDetalleId) ?? 0) + x.cantidad);
    return m;
  }, [mermas.mermas]);
  const puedeSubirMuestra = ["admin_primario", "bordador", "disenador"].includes(user?.rol ?? "");

  // Una tarjeta por cada producto (de cualquier orden) que pasa por Bordado.
  const ordenesTaller = ordenes.flatMap((orden) =>
    orden.productos
      .filter((producto) => producto.talleres.includes("bordado"))
      .map((producto) => {
        const estado = producto.progreso.bordado || "pending";
        const logos = ficha.logosDe(producto.id, orden, producto);
        const textosHilo = [...(producto.personalizacion?.coloresHilo ?? []), ...logos.flatMap((l) => l.hilos)];
        const problemas = hilos.problemas(textosHilo);
        const m = muestras.porDetalle.get(producto.id);
        const requiere = muestras.requieren.has(producto.id) || !!m;
        const danadas = danadasPorDetalle.get(producto.id) ?? 0;
        const consumo = consumos.porDetalle.get(producto.id);
        const conLogosBordado = logos.some((l) => l.tecnica === "bordado");
        return {
          // Id compuesto "ordenId::productoId".
          id: `${orden.id}::${producto.id}`,
          numero: `${orden.numero} - ${producto.nombre}`,
          cliente: orden.cliente,
          producto: producto.nombre,
          cantidad: producto.cantidad,
          fechaEntrega: orden.fechaEntrega,
          estado,
          avance: supervision.avanceDe(producto),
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
                      {(() => {
                        const pon = ponchados.porLogo.get(l.id);
                        return pon ? (
                          <p className="text-muted-foreground">
                            Ponchado: {pon.colores} color{pon.colores === 1 ? "" : "es"} · {pon.recortes} recorte{pon.recortes === 1 ? "" : "s"}
                            {pon.colores !== l.hilos.length && l.hilos.length > 0 && (
                              <span className="text-status-pending-text"> · no coincide con los {l.hilos.length} hilos</span>
                            )}
                          </p>
                        ) : null;
                      })()}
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
              {danadas > 0 && (
                <p className="flex items-center gap-1 text-xs font-medium text-status-pending-text">
                  <ShieldAlert className="w-3 h-3" /> {danadas} pieza{danadas === 1 ? "" : "s"} dañada{danadas === 1 ? "" : "s"} reportada
                  {danadas === 1 ? "" : "s"}
                </p>
              )}
              <div className="grid grid-cols-2 gap-1 text-xs">
                <button
                  type="button"
                  disabled={!conLogosBordado}
                  title={conLogosBordado ? undefined : "El producto no tiene logos de bordado en la biblioteca"}
                  onClick={() =>
                    setHoja({
                      ordenId: orden.id,
                      detalleId: producto.id,
                      folio: orden.numero,
                      cliente: orden.cliente,
                      producto: producto.nombre,
                      piezas: producto.cantidad,
                      logos,
                    })
                  }
                  className="flex items-center justify-center gap-1 px-2 py-1.5 bg-secondary rounded font-medium hover:bg-secondary/70 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <ClipboardList className="w-3 h-3" /> Hoja de máquina{consumo ? " ✓" : ""}
                </button>
                <button
                  type="button"
                  disabled={!conEstampado.has(orden.id)}
                  title={conEstampado.has(orden.id) ? undefined : "La orden no tiene nombres ni números en sus listas de tallas"}
                  onClick={() => setEstampado({ orden, producto })}
                  className="flex items-center justify-center gap-1 px-2 py-1.5 bg-secondary rounded font-medium hover:bg-secondary/70 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Type className="w-3 h-3" /> Nombres a bordar
                </button>
              </div>
              {ficha.boton(orden, producto, "bordado")}
            </div>
          ),
          ordenId: orden.id,
          productoId: producto.id,
        };
      })
  );

  // Extrae el id del producto y guarda el nuevo estado de Bordado (la BD exige la muestra aprobada).
  const handleChangeEstado = async (itemId: string, nuevoEstado: TallerEstado) => {
    const [, productoId] = itemId.split("::");
    try {
      await actualizarProgresoTaller(productoId, "bordado", nuevoEstado);
    } catch (err: any) {
      toast.error("No se pudo actualizar", { description: err?.message });
    }
  };

  const encabezado = (
    <div className="space-y-3">
      {supervision.aviso}
      {mermas.disponible && mermas.mermas.length > 0 && (
        <div className="rounded-lg border border-border p-3 text-sm space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-status-pending-text" />
            <span className="font-medium">
              Piezas dañadas (30 días): {mermas.mermas.reduce((s, x) => s + x.cantidad, 0).toLocaleString("es-MX")}
            </span>
            {resumenPorCausa(mermas.mermas).map((r) => (
              <span key={r.causa} className="rounded-full bg-secondary px-2 py-0.5 text-xs">
                {textoCausa(r.causa)}: {r.piezas}
              </span>
            ))}
            <button type="button" onClick={() => setVerMermas((v) => !v)} className="ml-auto text-xs text-primary hover:underline">
              {verMermas ? "Ocultar" : "Ver reportes"}
            </button>
          </div>
          {verMermas && (
            <ul className="divide-y divide-border text-xs">
              {mermas.mermas.map((x) => {
                const o = ordenes.find((o) => o.id === x.ordenId);
                const p = o?.productos.find((p) => p.id === x.ordenDetalleId);
                return (
                  <li key={x.id} className="flex items-center gap-2 py-1.5">
                    <span className="w-16 text-muted-foreground">{formatFecha(x.fecha, { day: "numeric", month: "short" })}</span>
                    <span className="flex-1 min-w-0 truncate">
                      {x.cantidad} × {o ? `${o.numero} · ${p?.nombre ?? ""}` : "Orden no visible"} — {textoCausa(x.causa)}
                      {x.prendaCliente ? " (prenda del cliente)" : ""}
                      {x.descripcion ? ` · ${x.descripcion}` : ""}
                    </span>
                    {esAdminPrimario && (
                      <button
                        type="button"
                        aria-label="Borrar reporte"
                        className="text-muted-foreground hover:text-destructive"
                        onClick={async () => {
                          if (!(await confirmar({ titulo: "¿Borrar el reporte?", mensaje: "Úsalo solo si se reportó por error.", peligro: true }))) return;
                          try {
                            await borrarMerma(x.id);
                            void mermas.recargar();
                          } catch (err: any) {
                            toast.error("No se pudo borrar", { description: err?.message });
                          }
                        }}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
      {hilos.disponible && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setCatalogo(true)}
            className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm hover:bg-secondary"
          >
            <Spool className="w-4 h-4" /> Catálogo de hilos
          </button>
        </div>
      )}
    </div>
  );

  return (
    <>
      <TallerKanban
        titulo="Taller de Bordado"
        descripcion="Bordado de logos y detalles personalizados"
        ordenes={ordenesTaller}
        onChangeEstado={supervision.puedeCambiar ? handleChangeEstado : undefined}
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
      <HojaBordadoDialog
        datos={hoja}
        onClose={() => setHoja(null)}
        registro={hoja ? consumos.porDetalle.get(hoja.detalleId) ?? null : null}
        puedeRegistrar={esAdminPrimario && consumos.disponible}
        onCambio={() => void consumos.recargar()}
      />
      <EstampadoDialog datos={estampado} onClose={() => setEstampado(null)} />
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
