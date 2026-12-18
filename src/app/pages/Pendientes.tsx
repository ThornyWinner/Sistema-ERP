/**
 * Pendientes.tsx — "Mis pendientes del día" (ruta /pendientes).
 *
 * Una sola bandeja con todo lo que el vendedor tiene que atender: seguimientos a
 * clientes, cotizaciones que el cliente aceptó o pidió cambiar en línea, cotizaciones
 * por vencer o sin respuesta, autorizaciones aprobadas sin usar, saldos vencidos,
 * órdenes listas o atrasadas, diseños por enviar, listas de tallas por cerrar y
 * facturas rechazadas. Se agrupa por urgencia y cada renglón lleva un botón que abre
 * el lugar donde se atiende. Lo arma public.mis_pendientes() (sql/herramientas_vendedor.sql).
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useCambiosEnVivo } from "../lib/enVivo";
import { toast } from "sonner";
import { CheckCircle2, Loader2, RefreshCw } from "lucide-react";
import { Card, CardContent } from "../components/Card";
import { Button } from "../components/ui/button";
import { CLASE_PRIORIDAD, RenglonPendiente } from "../components/dashboard/PendientesCard";
import {
  CATEGORIA_LABEL,
  PRIORIDAD_LABEL,
  TIPO_PENDIENTE,
  cargarPendientes,
  type CategoriaPendiente,
  type Pendiente,
  type Prioridad,
} from "../lib/pendientes";
import { formatFecha } from "../lib/fechas";

export default function Pendientes() {
  const [pendientes, setPendientes] = useState<Pendiente[]>([]);
  const [cargando, setCargando] = useState(true);
  const [categoria, setCategoria] = useState<CategoriaPendiente | "todas">("todas");

  const cargar = useCallback(async () => {
    setCargando(true);
    try {
      setPendientes(await cargarPendientes());
    } catch (err: any) {
      toast.error("No se pudieron cargar tus pendientes", {
        description: `${err?.message ?? err}. ¿Ya se aplicó sql/herramientas_vendedor.sql?`,
      });
    } finally {
      setCargando(false);
    }
  }, []);

  // En vivo: lo que otros cambian se ve sin recargar (sql/sistema_en_vivo.sql).
  useCambiosEnVivo("pendientes", [{ tabla: "ordenes" }, { tabla: "pagos" }, { tabla: "produccion_taller" }, { tabla: "cotizaciones" }, { tabla: "muestras_prestadas" }, { tabla: "autorizaciones_venta" }, { tabla: "prospectos" }, { tabla: "solicitudes_factura" }, { tabla: "comprobantes_pago" }], () => void cargar());
  useEffect(() => {
    void cargar();
  }, [cargar]);

  const conteo = useMemo(() => {
    const c: Record<string, number> = {};
    for (const p of pendientes) {
      const cat = TIPO_PENDIENTE[p.tipo]?.categoria;
      if (cat) c[cat] = (c[cat] ?? 0) + 1;
    }
    return c;
  }, [pendientes]);

  const grupos = useMemo(() => {
    const visibles = pendientes.filter((p) => categoria === "todas" || TIPO_PENDIENTE[p.tipo]?.categoria === categoria);
    return ([1, 2, 3] as Prioridad[])
      .map((prioridad) => ({ prioridad, items: visibles.filter((p) => p.prioridad === prioridad) }))
      .filter((g) => g.items.length > 0);
  }, [pendientes, categoria]);

  const hoy = formatFecha(new Date().toISOString().slice(0, 10), { weekday: "long", day: "numeric", month: "long" });

  return (
    <div className="p-6 space-y-6 max-w-4xl">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1>Mis pendientes</h1>
          <p className="text-muted-foreground mt-1 first-letter:uppercase">{hoy}</p>
        </div>
        <Button variant="outline" onClick={() => void cargar()} disabled={cargando}>
          {cargando ? <Loader2 className="animate-spin" /> : <RefreshCw />} Actualizar
        </Button>
      </div>

      {pendientes.length > 0 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrar por tipo">
          {(["todas", ...(Object.keys(CATEGORIA_LABEL) as CategoriaPendiente[])] as const).map((c) => {
            const n = c === "todas" ? pendientes.length : conteo[c] ?? 0;
            if (c !== "todas" && n === 0) return null;
            return (
              <button
                key={c}
                type="button"
                aria-pressed={categoria === c}
                onClick={() => setCategoria(c)}
                className={`px-3 py-1.5 rounded-full text-sm border ${
                  categoria === c ? "bg-primary text-primary-foreground border-transparent" : "border-border hover:bg-secondary"
                }`}
              >
                {c === "todas" ? "Todos" : CATEGORIA_LABEL[c]} <span className="opacity-70">{n}</span>
              </button>
            );
          })}
        </div>
      )}

      {cargando && pendientes.length === 0 ? (
        <p className="flex items-center gap-2 text-muted-foreground">
          <Loader2 className="w-4 h-4 animate-spin" /> Revisando tus pendientes…
        </p>
      ) : grupos.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center space-y-2">
            <CheckCircle2 className="w-10 h-10 mx-auto text-status-completed" />
            <p className="font-medium">¡Todo al día!</p>
            <p className="text-sm text-muted-foreground">No tienes seguimientos, cotizaciones ni órdenes por atender.</p>
          </CardContent>
        </Card>
      ) : (
        grupos.map((g) => (
          <section key={g.prioridad} className="space-y-2" aria-labelledby={`prioridad-${g.prioridad}`}>
            <h2 id={`prioridad-${g.prioridad}`} className="flex items-center gap-2 text-base font-semibold">
              <span className={`w-2 h-2 rounded-full ${CLASE_PRIORIDAD[g.prioridad].punto}`} />
              {PRIORIDAD_LABEL[g.prioridad]}
              <span className="text-sm font-normal text-muted-foreground">({g.items.length})</span>
            </h2>
            <Card>
              <CardContent className="pt-4 sm:pt-6">
                <ul className="divide-y divide-border">
                  {g.items.map((p, i) => (
                    <RenglonPendiente key={`${p.tipo}-${p.enlace}-${i}`} p={p} />
                  ))}
                </ul>
              </CardContent>
            </Card>
          </section>
        ))
      )}
    </div>
  );
}
