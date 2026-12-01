/**
 * PadronTallasCard.tsx — Padrón de tallas de un cliente (en su historial).
 *
 * Personas del cliente y la talla que eligieron de cada prenda en sus listas de tallas.
 * Se llena solo (cada respuesta del enlace actualiza a la persona) y sirve para precargar
 * la siguiente lista: la gente solo confirma o cambia su talla. Aquí se consulta y se
 * quita a quien ya no trabaja con el cliente (sql/herramientas_vendedor.sql).
 */
import { useEffect, useMemo, useState } from "react";
import { Ruler, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle } from "../Card";
import { confirmar } from "../Confirmar";
import { cargarPadron, eliminarPersonaPadron, tallasLegibles, type PersonaPadron } from "../../lib/listasTallas";
import { formatFecha } from "../../lib/fechas";

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export default function PadronTallasCard({ clienteId, puedeEditar }: { clienteId: string; puedeEditar: boolean }) {
  const [personas, setPersonas] = useState<PersonaPadron[] | null>(null);
  const [filtro, setFiltro] = useState("");

  useEffect(() => {
    let vivo = true;
    cargarPadron(clienteId)
      .then((p) => vivo && setPersonas(p))
      .catch(() => vivo && setPersonas([]));
    return () => {
      vivo = false;
    };
  }, [clienteId]);

  const visibles = useMemo(
    () => (personas ?? []).filter((p) => !filtro.trim() || norm(`${p.nombre} ${p.area ?? ""}`).includes(norm(filtro.trim()))),
    [personas, filtro]
  );

  if (!personas) return null;

  const quitar = async (p: PersonaPadron) => {
    if (
      !(await confirmar({
        titulo: `¿Quitar a ${p.nombre} del padrón?`,
        mensaje: "Ya no se precargará en las siguientes listas de tallas. Sus respuestas en listas anteriores no cambian.",
        confirmar: "Quitar",
        peligro: true,
      }))
    )
      return;
    try {
      await eliminarPersonaPadron(p.id);
      setPersonas((lista) => (lista ?? []).filter((x) => x.id !== p.id));
      toast.success(`${p.nombre} se quitó del padrón`);
    } catch (e) {
      toast.error("No se pudo quitar", { description: (e as Error).message });
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
        <CardTitle className="flex items-center gap-2">
          <Ruler className="w-5 h-5 text-primary" />
          Padrón de tallas
          {personas.length > 0 && <span className="text-sm font-normal text-muted-foreground">({personas.length} personas)</span>}
        </CardTitle>
        {personas.length > 8 && (
          <div className="relative w-full sm:w-64">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input
              value={filtro}
              onChange={(e) => setFiltro(e.target.value)}
              placeholder="Buscar persona o área"
              aria-label="Buscar en el padrón"
              className="w-full pl-9 pr-3 py-2 bg-input-background border border-border rounded-lg text-sm focus:border-primary focus:outline-none"
            />
          </div>
        )}
      </CardHeader>
      <CardContent className={personas.length ? "p-0" : undefined}>
        {personas.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Aún no hay tallas guardadas. Se llena sola cuando el personal del cliente captura en una lista de tallas, y con ella
            puedes precargar la siguiente.
          </p>
        ) : (
          <ul className="divide-y divide-border max-h-[420px] overflow-y-auto">
            {visibles.map((p) => {
              const tallas = tallasLegibles(p.tallas);
              return (
                <li key={p.id} className="flex items-start gap-3 px-6 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">
                      {p.nombre}
                      {p.area && <span className="font-normal text-muted-foreground"> · {p.area}</span>}
                    </p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {tallas.length
                        ? tallas.map((t) => (
                            <span key={t.prenda} className="mr-3 inline-block">
                              {t.prenda}: <strong className="text-foreground">{t.talla}</strong>
                            </span>
                          ))
                        : "Sin tallas"}
                    </p>
                    <p className="text-[11px] text-muted-foreground mt-0.5">Actualizado {formatFecha(p.actualizadoAt.slice(0, 10))}</p>
                  </div>
                  {puedeEditar && (
                    <button
                      type="button"
                      onClick={() => void quitar(p)}
                      className="p-1.5 rounded hover:bg-secondary text-red-600 dark:text-red-400 shrink-0"
                      aria-label={`Quitar a ${p.nombre} del padrón`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </li>
              );
            })}
            {visibles.length === 0 && <li className="px-6 py-4 text-sm text-muted-foreground">Nadie coincide con «{filtro}».</li>}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
