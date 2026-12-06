/**
 * MantenimientoBordado.tsx — Contador de puntadas y servicio de las bordadoras
 * (pestaña Máquinas de Producción por persona; lib/mantenimientoMaquinas.ts).
 *
 * Una tarjeta por bordadora: puntadas desde el último servicio contra el límite de
 * servicio (barra y aviso al 80 % y al pasarse), puntadas totales, horas paradas en los
 * últimos 30 días y piezas que no suman porque su logo no tiene puntadas. El admin
 * primario registra servicios (cambio de agujas, reparación…) y ve la bitácora.
 */
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { History, Wrench } from "lucide-react";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { confirmar } from "../Confirmar";
import { formatFecha, hoyISO } from "../../lib/fechas";
import {
  TIPOS_SERVICIO,
  avisoServicio,
  borrarServicio,
  cargarEstadoMaquinas,
  cargarServicios,
  registrarServicio,
  textoPuntadas,
  type EstadoMaquina,
  type ServicioMaquina,
  type TipoServicio,
} from "../../lib/mantenimientoMaquinas";

const campo =
  "w-full rounded-md border border-border bg-secondary px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20";
const pesos = (n: number) => `$${n.toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function MantenimientoBordado({ editable, recargarClave }: { editable: boolean; recargarClave?: unknown }) {
  const [estado, setEstado] = useState<EstadoMaquina[] | null | undefined>(undefined);
  const [registrar, setRegistrar] = useState<EstadoMaquina | null>(null);
  const [bitacora, setBitacora] = useState<{ maquina: EstadoMaquina; servicios: ServicioMaquina[] } | null>(null);

  const cargar = useCallback(async () => {
    try {
      setEstado(await cargarEstadoMaquinas());
    } catch (err: any) {
      toast.error("No se pudo cargar el estado de las bordadoras", { description: err?.message });
      setEstado([]);
    }
  }, []);

  useEffect(() => {
    void cargar();
  }, [cargar, recargarClave]);

  const abrirBitacora = async (m: EstadoMaquina) => {
    try {
      setBitacora({ maquina: m, servicios: await cargarServicios(m.maquinaId) });
    } catch (err: any) {
      toast.error("No se pudo cargar la bitácora", { description: err?.message });
    }
  };

  if (estado === undefined) return null;
  if (estado === null) {
    return (
      <p className="rounded-lg bg-secondary p-3 text-sm text-muted-foreground">
        Para el contador de puntadas y la bitácora de servicio falta ejecutar sql/bordado_mejoras.sql.
      </p>
    );
  }
  if (estado.length === 0) return null;

  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-lg font-semibold flex items-center gap-2">
          <Wrench className="w-5 h-5 text-primary" /> Mantenimiento de bordadoras
        </h2>
        <p className="text-sm text-muted-foreground">
          Puntadas de cada máquina según lo reportado en la tableta (piezas × puntadas del logo ÷ cabezas, como su contador).
        </p>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {estado.map((m) => {
          const a = avisoServicio(m);
          const barra =
            a.nivel === "vencido" ? "bg-status-pending" : a.nivel === "cerca" ? "bg-status-in-progress" : "bg-status-completed";
          return (
            <div key={m.maquinaId} className={`rounded-lg border border-border bg-card p-4 space-y-3 ${m.activo ? "" : "opacity-60"}`}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-medium">{m.nombre}</p>
                  <p className="text-xs text-muted-foreground">
                    {[m.cabezas && `${m.cabezas} cabeza${m.cabezas === 1 ? "" : "s"}`, m.ppm && `${m.ppm.toLocaleString("es-MX")} ppm`]
                      .filter(Boolean)
                      .join(" · ") || "—"}
                    {!m.activo && " · fuera de servicio"}
                  </p>
                </div>
                {a.nivel === "vencido" && (
                  <span className="rounded-full bg-status-pending-bg text-status-pending-text px-2 py-0.5 text-xs font-medium">Toca servicio</span>
                )}
                {a.nivel === "cerca" && (
                  <span className="rounded-full bg-status-in-progress-bg text-status-in-progress-text px-2 py-0.5 text-xs font-medium">
                    Servicio pronto
                  </span>
                )}
              </div>

              <div className="space-y-1">
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">Desde el último servicio</span>
                  <span className="font-medium tabular-nums">{textoPuntadas(m.puntadasDesdeServicio)}</span>
                </div>
                {m.servicioCadaMillones ? (
                  <>
                    <div className="h-2 rounded-full bg-secondary overflow-hidden" role="progressbar" aria-valuenow={a.pct} aria-valuemin={0} aria-valuemax={100}>
                      <div className={`h-full ${barra}`} style={{ width: `${Math.min(a.pct, 100)}%` }} />
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {a.pct} % de {m.servicioCadaMillones.toLocaleString("es-MX")} M
                      {m.ultimoServicio ? ` · último servicio ${formatFecha(m.ultimoServicio, { day: "numeric", month: "short", year: "numeric" })}` : ""}
                    </p>
                  </>
                ) : (
                  <p className="text-xs text-muted-foreground">Sin límite de servicio (se pone al editar la máquina).</p>
                )}
              </div>

              <dl className="grid grid-cols-2 gap-2 text-xs">
                <div>
                  <dt className="text-muted-foreground">Puntadas totales</dt>
                  <dd className="font-medium tabular-nums">{textoPuntadas(m.puntadasTotal)}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Parada (30 días)</dt>
                  <dd className="font-medium tabular-nums">{m.horasParo30d ? `${m.horasParo30d.toLocaleString("es-MX")} h` : "—"}</dd>
                </div>
              </dl>
              {m.piezasSinPuntadas > 0 && (
                <p className="text-xs text-muted-foreground">
                  {m.piezasSinPuntadas.toLocaleString("es-MX")} pieza(s) no suman: su logo no tiene puntadas en la biblioteca.
                </p>
              )}

              <div className="flex gap-2">
                <Button size="sm" variant="outline" disabled={!editable} onClick={() => setRegistrar(m)} title={editable ? undefined : "Solo el administrador primario"}>
                  <Wrench /> Registrar servicio
                </Button>
                <Button size="sm" variant="ghost" onClick={() => void abrirBitacora(m)}>
                  <History /> Bitácora
                </Button>
              </div>
            </div>
          );
        })}
      </div>

      <RegistrarServicioDialog
        maquina={registrar}
        onClose={() => setRegistrar(null)}
        onGuardado={() => {
          setRegistrar(null);
          void cargar();
        }}
      />

      <Dialog open={!!bitacora} onOpenChange={(o) => !o && setBitacora(null)}>
        <DialogContent className="sm:max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Bitácora · {bitacora?.maquina.nombre}</DialogTitle>
            <DialogDescription>Servicios, cambios de agujas y reparaciones (los 50 más recientes).</DialogDescription>
          </DialogHeader>
          {bitacora && bitacora.servicios.length === 0 ? (
            <p className="text-sm text-muted-foreground">Sin servicios registrados.</p>
          ) : (
            <ul className="divide-y divide-border">
              {bitacora?.servicios.map((s) => (
                <li key={s.id} className="py-2 text-sm flex items-start gap-3">
                  <div className="flex-1">
                    <p className="font-medium">
                      {TIPOS_SERVICIO[s.tipo]}
                      {s.reiniciaContador && <span className="ml-2 text-xs text-muted-foreground">(reinició el contador)</span>}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {formatFecha(s.fecha, { day: "numeric", month: "short", year: "numeric" })}
                      {s.horasParo ? ` · ${s.horasParo} h parada` : ""}
                      {s.costo != null ? ` · ${pesos(s.costo)}` : ""}
                    </p>
                    {s.descripcion && <p className="text-xs">{s.descripcion}</p>}
                  </div>
                  {editable && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={async () => {
                        if (!(await confirmar({ titulo: "¿Borrar este registro?", mensaje: "Se quita de la bitácora.", confirmar: "Borrar", peligro: true })))
                          return;
                        try {
                          await borrarServicio(s.id);
                          setBitacora((b) => (b ? { ...b, servicios: b.servicios.filter((x) => x.id !== s.id) } : b));
                          void cargar();
                        } catch (err: any) {
                          toast.error("No se pudo borrar", { description: err?.message });
                        }
                      }}
                    >
                      Borrar
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}

function RegistrarServicioDialog({
  maquina,
  onClose,
  onGuardado,
}: {
  maquina: EstadoMaquina | null;
  onClose: () => void;
  onGuardado: () => void;
}) {
  const [fecha, setFecha] = useState(hoyISO());
  const [tipo, setTipo] = useState<TipoServicio>("agujas");
  const [descripcion, setDescripcion] = useState("");
  const [costo, setCosto] = useState("");
  const [horas, setHoras] = useState("");
  const [reinicia, setReinicia] = useState(false);
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    if (!maquina) return;
    setFecha(hoyISO());
    setTipo("agujas");
    setDescripcion("");
    setCosto("");
    setHoras("");
    setReinicia(false);
  }, [maquina]);

  const num = (s: string) => (s.trim() === "" ? null : Number(s.replace(/[$,\s]/g, "")));
  const error =
    tipo === "otro" && !descripcion.trim()
      ? "Escribe qué se hizo."
      : [num(costo), num(horas)].some((n) => n !== null && (isNaN(n) || n < 0))
      ? "El costo y las horas deben ser números positivos."
      : null;

  const guardar = async () => {
    if (!maquina || error) return;
    setGuardando(true);
    try {
      await registrarServicio({
        maquinaId: maquina.maquinaId,
        fecha,
        tipo,
        descripcion,
        costo: num(costo),
        horasParo: num(horas),
        reiniciaContador: reinicia,
      });
      toast.success("Servicio registrado");
      onGuardado();
    } catch (err: any) {
      toast.error("No se pudo registrar", { description: err?.message });
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Dialog open={!!maquina} onOpenChange={(o) => !o && !guardando && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Registrar servicio</DialogTitle>
          <DialogDescription>{maquina?.nombre}</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1">
            <Label htmlFor="sv-tipo">Tipo</Label>
            <select
              id="sv-tipo"
              value={tipo}
              onChange={(e) => {
                const t = e.target.value as TipoServicio;
                setTipo(t);
                setReinicia(t === "servicio");
              }}
              className={campo}
            >
              {Object.entries(TIPOS_SERVICIO).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="sv-fecha">Fecha</Label>
            <Input id="sv-fecha" type="date" value={fecha} max={hoyISO()} onChange={(e) => setFecha(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="sv-costo">Costo (opcional)</Label>
            <Input id="sv-costo" inputMode="decimal" value={costo} onChange={(e) => setCosto(e.target.value)} placeholder="$0.00" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="sv-horas">Horas parada</Label>
            <Input id="sv-horas" inputMode="decimal" value={horas} onChange={(e) => setHoras(e.target.value)} placeholder="0" />
          </div>
          <div className="col-span-2 space-y-1">
            <Label htmlFor="sv-desc">Qué se hizo {tipo === "otro" ? "" : "(opcional)"}</Label>
            <textarea
              id="sv-desc"
              rows={2}
              maxLength={500}
              value={descripcion}
              onChange={(e) => setDescripcion(e.target.value)}
              placeholder="Cambio de agujas de las 6 cabezas; ajuste de tensión de la cabeza 3"
              className={campo}
            />
          </div>
          <label className="col-span-2 flex items-center gap-2 text-sm">
            <input type="checkbox" checked={reinicia} onChange={(e) => setReinicia(e.target.checked)} />
            Reiniciar el contador para el siguiente servicio
          </label>
          {error && <p className="col-span-2 text-sm text-muted-foreground">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={guardando}>
            Cancelar
          </Button>
          <Button onClick={() => void guardar()} disabled={!!error || guardando}>
            {guardando ? "Guardando…" : "Guardar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
