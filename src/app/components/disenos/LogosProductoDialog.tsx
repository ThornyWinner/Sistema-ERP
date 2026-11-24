/**
 * LogosProductoDialog.tsx — Logos de la biblioteca que lleva un producto de la orden.
 *
 *  - Ligar un logo guardado del cliente (o quitarlo).
 *  - Diseñador / admin primario: crear un logo nuevo (con los datos de bordado de la
 *    orden ya puestos), guardar el boceto aprobado en la biblioteca, editar un logo y
 *    usar su vista como boceto del producto (pedido repetido: el vendedor solo pide
 *    el visto bueno del cliente).
 *  - Todos los que ven la orden: descargar el editable (Corel / Illustrator) y el
 *    archivo de ponchado.
 */
import { useState } from "react";
import { toast } from "sonner";
import { BookmarkPlus, CircleDollarSign, Download, Link2, Palette, Pencil, Plus, Unlink, Upload } from "lucide-react";
import KitMarcaDialog, { type DestinoKit } from "./KitMarcaDialog";
import type { Orden, ProductoOrden } from "../../data/mockData";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import LogoMiniatura from "./LogoMiniatura";
import LogoDialog, { type DestinoLogo } from "./LogoDialog";
import type { PropuestaDiseno } from "../../lib/disenos";
import {
  TECNICAS,
  UBICACION_DESDE_BORDADO,
  agregarCargoDesarrollo,
  archivoDesdeBoceto,
  cargoPendiente,
  textoCargo,
  descargarArchivoLogo,
  desvincularLogo,
  resumenMedidas,
  useBibliotecaLogos,
  usarLogoComoBoceto,
  vincularLogo,
  type LogoCliente,
} from "../../lib/logosCliente";

export interface DatosLogosProducto {
  orden: Orden;
  producto: ProductoOrden;
  ligados: LogoCliente[];
  aprobada?: PropuestaDiseno;
  /** Puede crear y editar logos (diseñador, admin primario). */
  editaLogos: boolean;
  /** Puede ligar / quitar logos del producto. */
  puedeLigar: boolean;
  /** Puede subir el logo como boceto (Diseño aún no termina el producto). */
  puedeSubirBoceto: boolean;
  /** Puede agregar a la orden el cargo único de desarrollo (quien edita la orden). */
  puedeCobrar?: boolean;
}

export default function LogosProductoDialog({
  datos,
  onClose,
  onCambio,
}: {
  datos: DatosLogosProducto | null;
  onClose: () => void;
  /** Cambió algo (logos ligados o se subió un boceto): recargar. */
  onCambio: () => void;
}) {
  const clienteId = datos?.orden.clienteId;
  const { logos, recargar } = useBibliotecaLogos(clienteId ?? null, !!datos);
  const [editando, setEditando] = useState<DestinoLogo | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [kit, setKit] = useState<DestinoKit | null>(null);

  if (!datos) return null;
  const { orden, producto, ligados } = datos;
  const idsLigados = new Set(ligados.map((l) => l.id));
  const disponibles = logos.filter((l) => l.activo && !idsLigados.has(l.id));

  const accion = async (clave: string, fn: () => Promise<unknown>, ok: string) => {
    setOcupado(clave);
    try {
      await fn();
      toast.success(ok);
      onCambio();
      void recargar();
    } catch (err: any) {
      toast.error("No se pudo completar", { description: err?.message });
    } finally {
      setOcupado(null);
    }
  };

  const nuevoLogo = async (desdeBoceto: boolean) => {
    const pers = producto.personalizacion;
    const destino: DestinoLogo = {
      clienteId,
      clienteNombre: orden.cliente,
      inicial: {
        nombre: `${producto.nombre}${pers?.lugarBordado ? ` · ${pers.lugarBordado}` : ""}`.slice(0, 120),
        tecnica: producto.talleres.includes("bordado") || pers?.coloresHilo?.length ? "bordado" : producto.talleres.includes("sublimacion") ? "sublimacion" : "otro",
        ubicacion: pers?.lugarBordado ? UBICACION_DESDE_BORDADO[pers.lugarBordado] ?? "otra" : "pecho_izq",
        hilos: pers?.coloresHilo ?? [],
        notas: [pers?.notas, datos.aprobada?.notas].filter(Boolean).join("\n") || "",
      },
    };
    if (desdeBoceto && datos.aprobada) {
      try {
        destino.vistaInicial = await archivoDesdeBoceto(datos.aprobada.archivoPath);
      } catch (err: any) {
        toast.error("No se pudo copiar el boceto", { description: err?.message });
        return;
      }
    }
    setEditando(destino);
  };

  return (
    <>
      <Dialog open={!!datos && !editando && !kit} onOpenChange={(o) => !o && !ocupado && onClose()}>
        <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Logos del producto</DialogTitle>
            <DialogDescription>
              {orden.numero} · {producto.cantidad} × {producto.nombre} · {orden.cliente}
            </DialogDescription>
          </DialogHeader>

          {!clienteId ? (
            <p className="text-sm text-muted-foreground">
              La orden no está ligada a un cliente del catálogo, así que no tiene biblioteca de logos.
            </p>
          ) : (
            <div className="space-y-5">
              <section className="space-y-2">
                <h3 className="text-sm font-medium">Lleva ({ligados.length})</h3>
                {ligados.length === 0 && (
                  <p className="text-sm text-muted-foreground">Ningún logo ligado todavía.</p>
                )}
                {ligados.map((l) => (
                  <FilaLogo key={l.id} logo={l}>
                    <Button size="sm" variant="ghost" className="gap-1" disabled={!l.archivoFuente} onClick={() => descargarArchivoLogo(l, "fuente")} title="Editable de Corel / Illustrator">
                      <Download className="w-4 h-4" /> Editable
                    </Button>
                    <Button size="sm" variant="ghost" className="gap-1" disabled={!l.archivoPonchado} onClick={() => descargarArchivoLogo(l, "ponchado")}>
                      <Download className="w-4 h-4" /> Ponchado
                    </Button>
                    {datos.puedeCobrar && cargoPendiente(l) && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="gap-1"
                        disabled={!!ocupado}
                        title="Se agrega una sola vez; al repetir el pedido ya no se cobra"
                        onClick={() =>
                          accion(`cobro-${l.id}`, () => agregarCargoDesarrollo(l.id, orden.id), "Cargo agregado a la orden")
                        }
                      >
                        <CircleDollarSign className="w-4 h-4" /> Cobrar en esta orden
                      </Button>
                    )}
                    {datos.editaLogos && (
                      <Button size="sm" variant="ghost" className="gap-1" onClick={() => setEditando({ logo: l })}>
                        <Pencil className="w-4 h-4" /> Editar
                      </Button>
                    )}
                    {datos.puedeSubirBoceto && l.archivoVista && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="gap-1"
                        disabled={!!ocupado}
                        onClick={() =>
                          accion(`boceto-${l.id}`, () => usarLogoComoBoceto(l, orden.id, producto.id), "Boceto creado con el logo guardado; se avisó al vendedor")
                        }
                      >
                        <Upload className="w-4 h-4" /> Usar como boceto
                      </Button>
                    )}
                    {datos.puedeLigar && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="gap-1"
                        disabled={!!ocupado}
                        onClick={() => accion(`quitar-${l.id}`, () => desvincularLogo(producto.id, l.id), "Logo quitado del producto")}
                      >
                        <Unlink className="w-4 h-4" /> Quitar
                      </Button>
                    )}
                  </FilaLogo>
                ))}
              </section>

              {datos.puedeLigar && (
                <section className="space-y-2 border-t border-border pt-4">
                  <h3 className="text-sm font-medium">Biblioteca de {orden.cliente}</h3>
                  {disponibles.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      {logos.length === 0 ? "El cliente aún no tiene logos guardados." : "Todos sus logos activos ya están ligados."}
                    </p>
                  ) : (
                    disponibles.map((l) => (
                      <FilaLogo key={l.id} logo={l}>
                        <Button
                          size="sm"
                          variant="outline"
                          className="gap-1"
                          disabled={!!ocupado}
                          onClick={() => accion(`ligar-${l.id}`, () => vincularLogo(producto.id, l.id), "Logo ligado al producto")}
                        >
                          <Link2 className="w-4 h-4" /> Ligar
                        </Button>
                      </FilaLogo>
                    ))
                  )}
                </section>
              )}
            </div>
          )}

          <DialogFooter className="flex-wrap gap-2">
            {clienteId && (
              <Button
                variant="outline"
                className="gap-2"
                onClick={() => setKit({ clienteId, cliente: orden.cliente, editable: datos.editaLogos })}
              >
                <Palette className="w-4 h-4" /> Kit de marca
              </Button>
            )}
            {clienteId && datos.editaLogos && datos.aprobada && (
              <Button variant="outline" className="gap-2" onClick={() => nuevoLogo(true)}>
                <BookmarkPlus className="w-4 h-4" /> Guardar boceto aprobado como logo
              </Button>
            )}
            {clienteId && datos.editaLogos && (
              <Button variant="outline" className="gap-2" onClick={() => nuevoLogo(false)}>
                <Plus className="w-4 h-4" /> Nuevo logo
              </Button>
            )}
            <Button onClick={onClose}>Listo</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <LogoDialog
        destino={editando}
        onClose={() => setEditando(null)}
        onGuardado={async (id) => {
          const nuevo = !editando?.logo;
          setEditando(null);
          if (nuevo && datos.puedeLigar) {
            try {
              await vincularLogo(producto.id, id);
            } catch (err: any) {
              toast.error("El logo se guardó pero no se pudo ligar", { description: err?.message });
            }
          }
          onCambio();
          void recargar();
        }}
      />
      <KitMarcaDialog destino={kit} onClose={() => setKit(null)} />
    </>
  );
}

function FilaLogo({ logo, children }: { logo: LogoCliente; children: React.ReactNode }) {
  const medidas = resumenMedidas(logo);
  const colores = logo.tecnica === "bordado" ? logo.hilos : logo.colores;
  return (
    <div className="flex flex-wrap items-start gap-3 rounded-lg border border-border p-3">
      <LogoMiniatura logo={logo} className="h-14 w-14" />
      <div className="flex-1 min-w-[180px] text-sm space-y-0.5">
        <p className="font-medium">{logo.nombre}</p>
        <p className="text-xs text-muted-foreground">
          {TECNICAS[logo.tecnica]}
          {medidas && ` · ${medidas}`}
          {logo.puntadas ? ` · ${logo.puntadas.toLocaleString("es-MX")} puntadas` : ""}
        </p>
        {colores.length > 0 && <p className="text-xs text-muted-foreground">{colores.join(", ")}</p>}
        {logo.posicion && <p className="text-xs text-muted-foreground">{logo.posicion}</p>}
        {textoCargo(logo) && (
          <p className={`text-xs ${cargoPendiente(logo) ? "text-status-pending-text font-medium" : "text-muted-foreground"}`}>
            {textoCargo(logo)}
          </p>
        )}
      </div>
      <div className="flex flex-wrap gap-1">{children}</div>
    </div>
  );
}
