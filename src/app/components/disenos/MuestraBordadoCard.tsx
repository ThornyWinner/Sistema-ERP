/**
 * MuestraBordadoCard.tsx — Sección "Muestra de bordado" del detalle de la orden.
 *
 * Solo aparece en pedidos grandes (50 piezas o más del mismo producto y color que
 * pasan por Bordado; sql/diseno_organizacion.sql). Muestra la foto de la muestra cosida
 * y el vendedor registra el visto bueno del cliente: sin él no se borda la serie.
 */
import { useState } from "react";
import { Camera, Scissors } from "lucide-react";
import type { Orden } from "../../data/mockData";
import { useAuth } from "../../context/AuthContext";
import { Card, CardContent, CardHeader, CardTitle } from "../Card";
import { Button } from "../ui/button";
import MuestraBordadoDialog, { type DatosMuestra } from "./MuestraBordadoDialog";
import { ESTADO_MUESTRA, PIEZAS_MUESTRA, useMuestrasBordado } from "../../lib/muestraBordado";

export default function MuestraBordadoCard({ orden, puedeEditar }: { orden: Orden; puedeEditar: boolean }) {
  const { user } = useAuth();
  const conBordado = (orden.productos ?? []).filter((p) => p.talleres.includes("bordado"));
  const muestras = useMuestrasBordado(orden.id, conBordado.length > 0);
  const [abierta, setAbierta] = useState<DatosMuestra | null>(null);
  const puedeSubir = ["admin_primario", "bordador", "disenador"].includes(user?.rol ?? "");

  const productos = conBordado.filter((p) => muestras.requieren.has(p.id) || muestras.porDetalle.has(p.id));
  if (!muestras.disponible || productos.length === 0) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Scissors className="w-5 h-5 text-primary" /> Muestra de bordado
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">
          Con {PIEZAS_MUESTRA} piezas o más, Bordado cose una muestra y el cliente la aprueba antes de producir toda la serie.
        </p>
        {productos.map((p) => {
          const m = muestras.porDetalle.get(p.id);
          return (
            <div key={p.id} className="flex flex-wrap items-center gap-3 rounded-lg border border-border p-3">
              <div className="flex-1 min-w-[200px]">
                <p className="font-medium">
                  {p.cantidad} × {p.nombre}
                  {p.color ? ` · ${p.color}` : ""}
                </p>
                <p className="text-xs text-muted-foreground">
                  {m
                    ? m.estado === "por_aprobar"
                      ? "Bordado subió la foto: mándasela al cliente y registra su respuesta."
                      : m.estado === "rechazada"
                      ? `El cliente pidió cambios: ${m.respuestaComentarios ?? ""}`
                      : `Aprobada${m.respuestaQuien ? ` por ${m.respuestaQuien}` : ""}.`
                    : "Bordado aún no sube la foto de la muestra."}
                </p>
              </div>
              <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${m ? ESTADO_MUESTRA[m.estado].clase : "bg-secondary text-muted-foreground"}`}>
                {m ? ESTADO_MUESTRA[m.estado].texto : "Sin muestra"}
              </span>
              <Button
                size="sm"
                variant={m?.estado === "por_aprobar" && puedeEditar ? "default" : "outline"}
                className="gap-2"
                onClick={() =>
                  setAbierta({
                    ordenId: orden.id,
                    detalleId: p.id,
                    titulo: `${orden.numero} · ${p.cantidad} × ${p.nombre}`,
                    muestra: m,
                    puedeSubir: puedeSubir && p.progreso.bordado !== "completed",
                    puedeResponder: puedeEditar,
                    clienteDefecto: orden.cliente,
                  })
                }
              >
                <Camera className="w-4 h-4" /> {m?.estado === "por_aprobar" && puedeEditar ? "Registrar respuesta" : m ? "Ver muestra" : "Abrir"}
              </Button>
            </div>
          );
        })}
      </CardContent>
      <MuestraBordadoDialog
        datos={abierta}
        onClose={() => setAbierta(null)}
        onGuardado={() => {
          setAbierta(null);
          void muestras.recargar();
        }}
      />
    </Card>
  );
}
