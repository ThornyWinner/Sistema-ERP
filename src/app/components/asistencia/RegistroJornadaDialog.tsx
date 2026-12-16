/**
 * RegistroJornadaDialog.tsx — Exporta el registro electrónico de la jornada
 * (LFT Art. 132 fr. XXXIV, exigible desde el 1 de enero de 2027).
 *
 * Una fila por persona y día con checadas: hora de inicio y de fin, horas efectivas
 * (la comida es parte de la jornada), sede, si fue por QR o manual (y su nota) y las horas
 * semanales que permite la ley ese año. Es el respaldo que se entrega a la autoridad
 * si lo solicita; las checadas no se borran ni se editan (solo se agregan manuales).
 */
import { useState } from "react";
import { toast } from "sonner";
import { Download } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { hoyISO } from "../../lib/fechas";
import { descargarArchivo, escribirCsv } from "../../lib/facturacion";
import { COMIDA_ES_TIEMPO_EFECTIVO, jornadaMaximaSemanal } from "../../lib/jornadaLegal";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../ui/dialog";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";

type DiaHorario = {
  dia_semana: number;
  hora_entrada: string;
  hora_salida: string;
  comida_inicio?: string | null;
  comida_fin?: string | null;
};
type Props = {
  abierto: boolean;
  onCerrar: () => void;
  empleados: { id: string; nombre: string; puesto: string | null; horario_id: string | null }[];
  horarios: { id: string; nombre: string; horario_dias: DiaHorario[] }[];
  sedes: { id: string; nombre: string }[];
};

const OFFSET_LOCAL = "-06:00";
const horaLocal = (iso: string) =>
  new Date(iso).toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "America/Monterrey" });
const isoDow = (fecha: string) => {
  const d = new Date(`${fecha}T12:00:00`).getDay();
  return d === 0 ? 7 : d;
};
const primeroDelMes = () => `${hoyISO().slice(0, 8)}01`;

export default function RegistroJornadaDialog({ abierto, onCerrar, empleados, horarios, sedes }: Props) {
  const [desde, setDesde] = useState(primeroDelMes);
  const [hasta, setHasta] = useState(hoyISO);
  const [generando, setGenerando] = useState(false);

  const exportar = async () => {
    if (!desde || !hasta || desde > hasta) return toast.error("Revisa el periodo");
    setGenerando(true);
    try {
      // Se piden por páginas: el servidor regresa como máximo 1,000 filas por consulta.
      const checadas: any[] = [];
      for (let i = 0; ; i += 1000) {
        const { data, error } = await supabase
          .from("checadas")
          .select("empleado_id,tipo,fecha,fecha_hora,sede_id,origen,notas")
          .gte("fecha", desde)
          .lte("fecha", hasta)
          .order("fecha_hora")
          .range(i, i + 999);
        if (error) throw error;
        checadas.push(...(data ?? []));
        if (!data || data.length < 1000) break;
      }
      const nombreSede = (id: string | null) => sedes.find((s) => s.id === id)?.nombre ?? "";
      const grupos = new Map<string, any[]>();
      for (const c of checadas) {
        const k = `${c.empleado_id}|${c.fecha}`;
        grupos.set(k, [...(grupos.get(k) ?? []), c]);
      }
      const filas = [...grupos.entries()]
        .map(([k, cs]) => {
          const [empleadoId, fecha] = k.split("|");
          const e = empleados.find((x) => x.id === empleadoId);
          const entrada = cs.find((c) => c.tipo === "entrada");
          const salidas = cs.filter((c) => c.tipo === "salida");
          const salida = salidas[salidas.length - 1];
          const dia = horarios.find((h) => h.id === e?.horario_id)?.horario_dias.find((d) => d.dia_semana === isoDow(fecha));
          let horas: number | "" = "";
          if (entrada && salida) {
            const ini = new Date(entrada.fecha_hora).getTime();
            const fin = new Date(salida.fecha_hora).getTime();
            let ms = fin - ini;
            if (!COMIDA_ES_TIEMPO_EFECTIVO && dia?.comida_inicio && dia.comida_fin) {
              const ci = new Date(`${fecha}T${dia.comida_inicio.slice(0, 5)}:00${OFFSET_LOCAL}`).getTime();
              const cf = new Date(`${fecha}T${dia.comida_fin.slice(0, 5)}:00${OFFSET_LOCAL}`).getTime();
              const traslape = Math.min(fin, cf) - Math.max(ini, ci);
              if (traslape > 0) ms -= traslape;
            }
            horas = Math.round((Math.max(ms, 0) / 3600000) * 100) / 100;
          }
          const manual = cs.filter((c) => c.origen === "manual");
          return [
            fecha,
            e?.nombre ?? empleadoId,
            e?.puesto ?? "",
            entrada ? horaLocal(entrada.fecha_hora) : "",
            salida ? horaLocal(salida.fecha_hora) : "",
            horas,
            dia ? `${dia.hora_entrada.slice(0, 5)}-${dia.hora_salida.slice(0, 5)}` : "",
            nombreSede(entrada?.sede_id ?? salida?.sede_id ?? null),
            manual.length ? "Manual" : "QR",
            manual.map((c) => c.notas).filter(Boolean).join(" / "),
            jornadaMaximaSemanal(fecha),
          ] as (string | number)[];
        })
        .sort((a, b) => String(a[1]).localeCompare(String(b[1]), "es") || String(a[0]).localeCompare(String(b[0])));
      if (!filas.length) return toast.info("No hay checadas en ese periodo");
      descargarArchivo(
        `registro_jornada_${desde}_${hasta}.csv`,
        escribirCsv(
          ["Fecha", "Empleado", "Puesto", "Inicio", "Fin", "Horas efectivas", "Horario del día", "Sede", "Registro", "Nota de la checada manual", "Jornada máxima semanal (h)"],
          filas
        )
      );
      toast.success(`Registro exportado: ${filas.length} jornada(s)`);
    } catch (e) {
      toast.error("No se pudo exportar el registro", { description: (e as Error).message });
    } finally {
      setGenerando(false);
    }
  };

  return (
    <Dialog open={abierto} onOpenChange={(a) => !a && onCerrar()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Registro electrónico de jornada</DialogTitle>
          <DialogDescription>
            Inicio y fin de la jornada de cada persona (LFT Art. 132 fr. XXXIV, obligatorio desde enero de 2027). Guarda
            el archivo: es el que se entrega a la autoridad laboral si lo pide.
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="rj-desde">Desde</Label>
            <Input id="rj-desde" type="date" value={desde} max={hasta} onChange={(e) => setDesde(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="rj-hasta">Hasta</Label>
            <Input id="rj-hasta" type="date" value={hasta} min={desde} onChange={(e) => setHasta(e.target.value)} />
          </div>
        </div>
        <div className="flex justify-end">
          <Button onClick={exportar} disabled={generando}>
            <Download className="w-4 h-4" />
            {generando ? "Generando…" : "Descargar CSV"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
