/**
 * EstampadoDialog.tsx — Nombres y números a estampar de la orden (lib/estampado.ts).
 *
 * Muestra, por prenda de las listas de tallas ligadas a la orden, quién lleva qué nombre
 * y número con su talla; avisa si falta alguno o si un número se repite, y descarga el
 * CSV para Combinar impresión de CorelDRAW (o variables de Illustrator). La prenda que
 * coincide con el producto de la tarjeta va primero.
 */
import { useEffect, useState } from "react";
import { AlertTriangle, Download, Loader2, Shirt } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../ui/dialog";
import {
  cargarEstampadoOrden,
  csvPrenda,
  descargarTexto,
  filasPrenda,
  nombreArchivoCsv,
  numerosRepetidos,
  pideEstampado,
  type ListaEstampado,
} from "../../lib/estampado";
import type { Orden, ProductoOrden } from "../../data/modelo";

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();

export default function EstampadoDialog({
  datos,
  onClose,
}: {
  datos: { orden: Orden; producto: ProductoOrden } | null;
  onClose: () => void;
}) {
  const [listas, setListas] = useState<ListaEstampado[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ordenId = datos?.orden.id;

  useEffect(() => {
    if (!ordenId) return;
    let vigente = true;
    setListas(null);
    setError(null);
    cargarEstampadoOrden(ordenId)
      .then((l) => vigente && setListas(l))
      .catch((e) => vigente && setError(e?.message ?? "No se pudo cargar"));
    return () => {
      vigente = false;
    };
  }, [ordenId]);

  if (!datos) return null;
  const { orden, producto } = datos;

  // Prendas con estampado; primero la que coincide con el producto de la tarjeta.
  const prendas = (listas ?? [])
    .flatMap((lista) => lista.productos.filter(pideEstampado).map((prenda) => ({ lista, prenda })))
    .sort((a, b) => Number(norm(b.prenda.nombre) === norm(producto.nombre)) - Number(norm(a.prenda.nombre) === norm(producto.nombre)));

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Shirt className="w-5 h-5 text-primary" /> Nombres y números
          </DialogTitle>
          <DialogDescription>
            {orden.numero} · {orden.cliente} — de la lista de tallas que llenó el cliente
          </DialogDescription>
        </DialogHeader>

        {error ? (
          <p className="text-sm text-red-600 dark:text-red-400">{error}</p>
        ) : !listas ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="w-4 h-4 animate-spin" /> Cargando…
          </p>
        ) : prendas.length === 0 ? (
          <p className="text-sm text-muted-foreground">Esta orden no tiene prendas con nombre o número.</p>
        ) : (
          <div className="space-y-5">
            {prendas.map(({ lista, prenda }) => {
              const filas = filasPrenda(lista, prenda);
              const faltan = filas.filter((f) => (prenda.estampaNombre && !f.nombre) || (prenda.estampaNumero && !f.numero)).length;
              const repetidos = numerosRepetidos(filas);
              return (
                <section key={`${lista.listaId}-${prenda.clave}`} className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-medium">
                      {prenda.nombre}
                      {prenda.color && <span className="font-normal text-muted-foreground"> · {prenda.color}</span>}
                    </h3>
                    <span className="text-xs text-muted-foreground">{filas.length} persona(s)</span>
                    <button
                      type="button"
                      disabled={filas.length === 0}
                      onClick={() => descargarTexto(nombreArchivoCsv(orden.numero, prenda), csvPrenda(prenda, filas))}
                      className="ml-auto inline-flex items-center gap-1 rounded-lg border border-border px-3 py-1.5 text-sm hover:bg-secondary disabled:opacity-50"
                    >
                      <Download className="w-4 h-4" /> CSV para Corel / Illustrator
                    </button>
                  </div>
                  {(faltan > 0 || repetidos.size > 0) && (
                    <p className="flex items-start gap-1 text-xs font-medium text-status-pending-text">
                      <AlertTriangle className="w-3 h-3 mt-0.5 shrink-0" />
                      {[
                        faltan > 0 && `${faltan} persona(s) sin ${prenda.estampaNombre && prenda.estampaNumero ? "nombre o número" : prenda.estampaNombre ? "nombre" : "número"}`,
                        repetidos.size > 0 && `número repetido: ${[...repetidos].join(", ")}`,
                      ]
                        .filter(Boolean)
                        .join(" · ")}{" "}
                      — confírmalo con el vendedor antes de producir.
                    </p>
                  )}
                  <div className="overflow-x-auto rounded-lg border border-border">
                    <table className="w-full text-sm">
                      <thead className="bg-secondary/50 text-left">
                        <tr>
                          <th className="px-3 py-1.5 font-medium">Talla</th>
                          {prenda.estampaNombre && <th className="px-3 py-1.5 font-medium">Nombre</th>}
                          {prenda.estampaNumero && <th className="px-3 py-1.5 font-medium">Número</th>}
                          <th className="px-3 py-1.5 font-medium">Persona</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filas.map((f, i) => (
                          <tr key={i} className="border-t border-border">
                            <td className="px-3 py-1.5">{f.talla}</td>
                            {prenda.estampaNombre && (
                              <td className="px-3 py-1.5 font-medium">{f.nombre || <span className="text-status-pending-text">Falta</span>}</td>
                            )}
                            {prenda.estampaNumero && (
                              <td className={`px-3 py-1.5 font-medium ${repetidos.has(f.numero) ? "text-status-pending-text" : ""}`}>
                                {f.numero || <span className="text-status-pending-text">Falta</span>}
                              </td>
                            )}
                            <td className="px-3 py-1.5 text-muted-foreground">
                              {f.persona}
                              {f.area ? ` · ${f.area}` : ""}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              );
            })}
            <p className="text-xs text-muted-foreground">
              En CorelDRAW: Archivo → Combinar impresión → Crear/cargar combinación → elige el CSV. Los campos se llaman NOMBRE, NUMERO y
              TALLA.
            </p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
