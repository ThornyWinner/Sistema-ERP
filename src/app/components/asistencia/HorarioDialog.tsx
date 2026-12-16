/**
 * HorarioDialog.tsx — Alta y edición de un horario (Asistencia → Horarios y personal).
 *
 * Por horario: nombre, sede, tolerancia de entrada y, por cada día de la semana, si se
 * trabaja, la entrada y la salida, la comida (opcional, dentro de la jornada) y la sede
 * de ese día si es otra (horario mixto). Mientras se captura muestra las horas a la
 * semana contra la jornada máxima de este año y del siguiente (lib/jornadaLegal.ts).
 *
 * Al guardar: se crea o actualiza el horario, se guardan los días que se trabajan y se
 * quitan los demás. Lo hace solo el administrador primario (RLS de horarios).
 */
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, Copy } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { hoyISO } from "../../lib/fechas";
import { horasSemanaHorario, jornadaMaximaSemanal } from "../../lib/jornadaLegal";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../ui/dialog";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";

export type HorarioEditable = {
  id: string;
  nombre: string;
  sede_id: string;
  tolerancia_min: number;
  horario_dias: {
    dia_semana: number;
    hora_entrada: string;
    hora_salida: string;
    sede_id?: string | null;
    comida_inicio?: string | null;
    comida_fin?: string | null;
  }[];
};

type DiaForm = {
  activo: boolean;
  entrada: string;
  salida: string;
  conComida: boolean;
  comidaInicio: string;
  comidaFin: string;
  sedeId: string; // "" = la del horario
};

const NOMBRES_DIA = ["", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];
const hhmm = (t?: string | null) => (t ? t.slice(0, 5) : "");
const CLASE_SELECT = "h-9 w-full rounded-md border border-input bg-input-background px-3 text-sm";

function diasIniciales(h: HorarioEditable | null): Record<number, DiaForm> {
  const r: Record<number, DiaForm> = {};
  for (let d = 1; d <= 7; d++) {
    const x = h?.horario_dias.find((y) => y.dia_semana === d);
    r[d] = x
      ? {
          activo: true,
          entrada: hhmm(x.hora_entrada),
          salida: hhmm(x.hora_salida),
          conComida: !!x.comida_inicio,
          comidaInicio: hhmm(x.comida_inicio) || "13:00",
          comidaFin: hhmm(x.comida_fin) || "14:00",
          sedeId: x.sede_id ?? "",
        }
      : {
          // Horario nuevo: de lunes a viernes de 8 a 17 con comida; sábado y domingo libres.
          activo: !h && d <= 5,
          entrada: "08:00",
          salida: d === 6 ? "12:00" : "17:00",
          conComida: d <= 5,
          comidaInicio: "13:00",
          comidaFin: "14:00",
          sedeId: "",
        };
  }
  return r;
}

type Props = {
  /** null = cerrado; "nuevo" = alta; o el horario a editar. */
  horario: HorarioEditable | "nuevo" | null;
  sedes: { id: string; nombre: string }[];
  onCerrar: () => void;
  onGuardado: () => void;
};

export default function HorarioDialog({ horario, sedes, onCerrar, onGuardado }: Props) {
  const editando = horario && horario !== "nuevo" ? horario : null;
  const [nombre, setNombre] = useState("");
  const [sedeId, setSedeId] = useState("");
  const [tolerancia, setTolerancia] = useState("15");
  const [dias, setDias] = useState<Record<number, DiaForm>>(() => diasIniciales(null));
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    if (!horario) return;
    setNombre(editando?.nombre ?? "");
    setSedeId(editando?.sede_id ?? sedes[0]?.id ?? "");
    setTolerancia(String(editando?.tolerancia_min ?? 15));
    setDias(diasIniciales(editando));
  }, [horario]); // eslint-disable-line react-hooks/exhaustive-deps

  const cambiarDia = (d: number, cambio: Partial<DiaForm>) => setDias((x) => ({ ...x, [d]: { ...x[d], ...cambio } }));

  /** Copia el horario del lunes a los demás días que se trabajan. */
  const copiarLunes = () =>
    setDias((x) => {
      const n = { ...x };
      for (let d = 2; d <= 7; d++) if (n[d].activo) n[d] = { ...x[1], sedeId: n[d].sedeId };
      return n;
    });

  const activos = useMemo(
    () => Object.entries(dias).filter(([, d]) => d.activo).map(([k, d]) => ({ dia: Number(k), ...d })),
    [dias]
  );

  const errores = useMemo(() => {
    const e: string[] = [];
    if (!nombre.trim()) e.push("Escribe el nombre del horario.");
    if (!sedeId) e.push("Elige la sede.");
    const t = Number(tolerancia);
    if (!Number.isInteger(t) || t < 0 || t > 120) e.push("La tolerancia va de 0 a 120 minutos.");
    if (!activos.length) e.push("Marca al menos un día de trabajo.");
    for (const d of activos) {
      const n = NOMBRES_DIA[d.dia];
      if (!d.entrada || !d.salida || d.salida <= d.entrada) e.push(`${n}: la salida debe ser después de la entrada.`);
      else if (d.conComida && !(d.entrada < d.comidaInicio && d.comidaInicio < d.comidaFin && d.comidaFin <= d.salida)) {
        e.push(`${n}: la comida debe quedar dentro de la jornada.`);
      }
    }
    return e;
  }, [nombre, sedeId, tolerancia, activos]);

  const anio = Number(hoyISO().slice(0, 4));
  const horas = horasSemanaHorario(
    activos.map((d) => ({
      dia_semana: d.dia,
      hora_entrada: d.entrada,
      hora_salida: d.salida > d.entrada ? d.salida : d.entrada,
      comida_inicio: d.conComida ? d.comidaInicio : null,
      comida_fin: d.conComida ? d.comidaFin : null,
    }))
  );
  const maxHoy = jornadaMaximaSemanal(anio);
  const maxProximo = jornadaMaximaSemanal(anio + 1);

  const guardar = async () => {
    if (errores.length) return toast.error(errores[0]);
    setGuardando(true);
    try {
      const datos = { nombre: nombre.trim(), sede_id: sedeId, tolerancia_min: Number(tolerancia) };
      let id = editando?.id;
      if (id) {
        const { error } = await supabase.from("horarios").update(datos).eq("id", id);
        if (error) throw error;
      } else {
        const { data, error } = await supabase.from("horarios").insert(datos).select("id").single();
        if (error) throw error;
        id = data.id as string;
      }
      const filas = activos.map((d) => ({
        horario_id: id,
        dia_semana: d.dia,
        hora_entrada: d.entrada,
        hora_salida: d.salida,
        sede_id: d.sedeId || null,
        comida_inicio: d.conComida ? d.comidaInicio : null,
        comida_fin: d.conComida ? d.comidaFin : null,
      }));
      const { error: e1 } = await supabase.from("horario_dias").upsert(filas, { onConflict: "horario_id,dia_semana" });
      if (e1) throw e1;
      const libres = [1, 2, 3, 4, 5, 6, 7].filter((d) => !dias[d].activo);
      if (libres.length) {
        const { error: e2 } = await supabase.from("horario_dias").delete().eq("horario_id", id).in("dia_semana", libres);
        if (e2) throw e2;
      }
      toast.success(editando ? "Horario actualizado" : "Horario creado", { description: `${datos.nombre}: ${horas} h a la semana` });
      onGuardado();
      onCerrar();
    } catch (e) {
      const err = e as { message: string; code?: string };
      toast.error("No se guardó el horario", {
        description: err.code === "23505" ? "Ya existe un horario con ese nombre." : err.message,
      });
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Dialog open={!!horario} onOpenChange={(a) => !a && onCerrar()}>
      <DialogContent className="sm:max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{editando ? `Editar horario: ${editando.nombre}` : "Nuevo horario"}</DialogTitle>
          <DialogDescription>
            La comida es parte de la jornada y cuenta en las horas de la semana. Los cambios aplican desde hoy: las checadas
            anteriores no se recalculan.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-1.5 sm:col-span-1">
            <Label htmlFor="hd-nombre">Nombre</Label>
            <Input id="hd-nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Ej. Taller de Costura" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="hd-sede">Sede</Label>
            <select id="hd-sede" value={sedeId} onChange={(e) => setSedeId(e.target.value)} className={CLASE_SELECT}>
              {sedes.map((s) => (
                <option key={s.id} value={s.id}>{s.nombre}</option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="hd-tol">Tolerancia de entrada (min)</Label>
            <Input id="hd-tol" type="number" min={0} max={120} value={tolerancia} onChange={(e) => setTolerancia(e.target.value)} />
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-sm font-semibold">Días</p>
            <Button type="button" variant="ghost" size="sm" onClick={copiarLunes} disabled={!dias[1].activo}>
              <Copy className="w-4 h-4" />
              Copiar el lunes a los demás días
            </Button>
          </div>
          <div className="divide-y divide-border rounded-lg border border-border">
            {[1, 2, 3, 4, 5, 6, 7].map((d) => {
              const x = dias[d];
              return (
                <div key={d} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2">
                  <label className="flex w-28 items-center gap-2 text-sm font-medium">
                    <input type="checkbox" checked={x.activo} onChange={(e) => cambiarDia(d, { activo: e.target.checked })} />
                    {NOMBRES_DIA[d]}
                  </label>
                  {x.activo ? (
                    <>
                      <div className="flex items-center gap-1 text-sm">
                        <Input type="time" value={x.entrada} onChange={(e) => cambiarDia(d, { entrada: e.target.value })} className="h-8 w-28" aria-label={`Entrada ${NOMBRES_DIA[d]}`} />
                        <span>a</span>
                        <Input type="time" value={x.salida} onChange={(e) => cambiarDia(d, { salida: e.target.value })} className="h-8 w-28" aria-label={`Salida ${NOMBRES_DIA[d]}`} />
                      </div>
                      <label className="flex items-center gap-1.5 text-sm">
                        <input type="checkbox" checked={x.conComida} onChange={(e) => cambiarDia(d, { conComida: e.target.checked })} />
                        Comida
                      </label>
                      {x.conComida && (
                        <div className="flex items-center gap-1 text-sm">
                          <Input type="time" value={x.comidaInicio} onChange={(e) => cambiarDia(d, { comidaInicio: e.target.value })} className="h-8 w-28" aria-label={`Inicio de comida ${NOMBRES_DIA[d]}`} />
                          <span>a</span>
                          <Input type="time" value={x.comidaFin} onChange={(e) => cambiarDia(d, { comidaFin: e.target.value })} className="h-8 w-28" aria-label={`Fin de comida ${NOMBRES_DIA[d]}`} />
                        </div>
                      )}
                      <select value={x.sedeId} onChange={(e) => cambiarDia(d, { sedeId: e.target.value })}
                        className="h-8 rounded-md border border-input bg-input-background px-2 text-sm" aria-label={`Sede del ${NOMBRES_DIA[d]}`}>
                        <option value="">Sede del horario</option>
                        {sedes.filter((s) => s.id !== sedeId).map((s) => (
                          <option key={s.id} value={s.id}>{s.nombre}</option>
                        ))}
                      </select>
                    </>
                  ) : (
                    <span className="text-sm text-muted-foreground">Descanso</span>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <div
          className={`flex items-start gap-2 rounded-lg px-4 py-3 text-sm ${
            horas > maxHoy
              ? "bg-status-pending-bg text-status-pending-text"
              : horas > maxProximo
                ? "bg-amber-50 text-amber-800 dark:bg-amber-500/10 dark:text-amber-300"
                : "bg-secondary/60"
          }`}
        >
          {horas > maxProximo && <AlertTriangle className="mt-0.5 w-4 h-4 shrink-0" />}
          <span>
            <strong>{horas} h a la semana.</strong> Jornada máxima: {maxHoy} h en {anio} y {maxProximo} h en {anio + 1}.
            {horas > maxHoy
              ? ` Pasa el máximo por ${Math.round((horas - maxHoy) * 100) / 100} h: esas horas se pagan como extra.`
              : horas > maxProximo
                ? ` Desde el 1 de enero de ${anio + 1} sobran ${Math.round((horas - maxProximo) * 100) / 100} h, que se pagarían como extra.`
                : " Dentro del límite."}
          </span>
        </div>

        {errores.length > 0 && (
          <ul className="list-disc pl-5 text-sm text-status-pending">
            {errores.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        )}

        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onCerrar}>Cancelar</Button>
          <Button onClick={guardar} disabled={guardando || errores.length > 0}>
            {guardando ? "Guardando…" : editando ? "Guardar cambios" : "Crear horario"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
