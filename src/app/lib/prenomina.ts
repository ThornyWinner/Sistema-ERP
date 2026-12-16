/**
 * prenomina.ts — Prenómina semanal a partir de checadas, incidencias y vacaciones.
 *
 * Por persona y por día de la semana se decide si el día se paga y qué extras genera;
 * luego se arma el desglose. Reglas (Ley Federal del Trabajo):
 *  - El salario semanal son 7 días: los días laborables del horario más el descanso
 *    semanal. El descanso se paga en proporción a los días pagados de la semana (Art. 72).
 *  - No se pagan: falta injustificada, falta justificada, permiso sin goce, suspensión
 *    (Art. 423 fr. X) ni incapacidad (la cubre el IMSS).
 *  - Sí se pagan: días de descanso obligatorio (Art. 74), vacaciones con su prima (Arts.
 *    76 y 80) y permisos con goce.
 *  - Domingo trabajado: prima dominical de 25 % (Art. 71).
 *  - Descanso semanal trabajado: salario doble además del día (Art. 73).
 *  - Descanso obligatorio trabajado: salario doble además del día (Art. 75).
 *  - Jornada máxima semanal según el año (reforma de 2026: 46 h en 2027 … 40 h en 2030;
 *    ver lib/jornadaLegal.ts). Si el horario de la persona la rebasa, las horas de más
 *    de los días trabajados son extra y se pagan siempre.
 *  - Horas extra: hasta el tope del año (9 h en 2026-2027, 10 en 2028, 11 en 2029, 12
 *    desde 2030) al doble y el excedente al triple (Arts. 66 y 68). Las que se detectan
 *    con las checadas solo se pagan si el administrador las incluye.
 *  - Valor de la hora: salario diario ÷ horas efectivas de la jornada diaria del horario
 *    (con la comida, que es parte de la jornada), sin pasar del máximo legal.
 *  - Se avisa si el salario queda bajo el mínimo del año o si las extras pasan de 4 h al
 *    día o de 4 días a la semana.
 *  - Los retardos no se descuentan (Art. 107: no se permiten multas); se informan.
 *
 * Importes brutos: no se calcula ISR ni cuotas obreras del IMSS.
 */
import { fechaISO, parseFecha } from "./fechas";
import type { TipoIncidencia } from "./laboral";
import {
  EXTRA_MAX_DIAS_SEMANA,
  EXTRA_MAX_HORAS_DIA,
  horasSemanaHorario,
  jornadaMaximaSemanal,
  minutosEfectivosDia,
  repartirHorasExtra,
  salarioMinimoVigente,
  type DiaHorarioLegal,
} from "./jornadaLegal";

// ---------------------------------------------------------------------------
// Datos de entrada
// ---------------------------------------------------------------------------

export interface EmpleadoNomina {
  id: string;
  nombre: string;
  puesto: string | null;
  salario_diario: number;
  porcentaje_prima: number;
  fecha_ingreso: string;
  fecha_baja: string | null;
  activo: boolean;
  horario_id: string | null;
  asistencia_desde: string | null;
}

export interface HorarioNomina {
  id: string;
  nombre: string;
  horario_dias: DiaHorarioLegal[];
}

export interface ChecadaNomina {
  empleado_id: string;
  tipo: "entrada" | "salida";
  fecha: string;
  fecha_hora: string;
}

export interface IncidenciaNomina {
  empleado_id: string;
  tipo: TipoIncidencia;
  fecha_inicio: string;
  fecha_fin: string;
  minutos_retardo: number | null;
}

export interface VacacionNomina {
  empleado_id: string;
  fecha_inicio: string;
  fecha_fin: string;
}

export interface DatosNomina {
  empleados: EmpleadoNomina[];
  horarios: HorarioNomina[];
  checadas: ChecadaNomina[];
  incidencias: IncidenciaNomina[];
  vacaciones: VacacionNomina[];
  /** fecha → descripción */
  inhabiles: Map<string, string>;
}

// ---------------------------------------------------------------------------
// Resultado
// ---------------------------------------------------------------------------

export type EstadoDiaNomina =
  | "fuera"          // antes del ingreso o después de la baja
  | "trabajado"
  | "sin_control"    // laborable, sin control de asistencia: se paga
  | "futuro"         // laborable, aún no llega: se paga (proyección)
  | "sin_registro"   // laborable pasado sin checada ni incidencia: falta por procesar
  | "descanso"
  | "descanso_trabajado"
  | "inhabil"
  | "inhabil_trabajado"
  | "vacaciones"
  | TipoIncidencia;

export interface DiaNomina {
  fecha: string;
  estado: EstadoDiaNomina;
  laborable: boolean;
  pagado: boolean;
  retardoMin: number;
  minutosTrabajados: number | null;
  minutosExtra: number;
}

export interface ConceptoNomina {
  clave: string;
  concepto: string;
  dias?: number;
  importe: number;
}

export interface FilaNomina {
  empleado: EmpleadoNomina;
  horario: HorarioNomina | null;
  dias: DiaNomina[];
  laborables: number;
  pagados: number;
  descansos: number;
  faltas: number;
  noPagados: number;
  vacaciones: number;
  retardos: number;
  minutosRetardo: number;
  /** Horas extra detectadas con las checadas (se pagan solo si se incluyen). */
  horasExtra: number;
  /** Horas del horario trabajadas por encima de la jornada legal (se pagan siempre). */
  horasExcesoJornada: number;
  sinRegistro: number;
  conceptos: ConceptoNomina[];
  /** Avisos legales de la semana (salario bajo el mínimo, extras de más, horario largo). */
  avisos: string[];
  /** Sin horas extra ni ajuste. */
  subtotal: number;
  importeHorasExtra: number;
}

const NO_PAGADOS: TipoIncidencia[] = ["falta_injustificada", "falta_justificada", "permiso_sin_goce", "suspension", "incapacidad"];
const PRIORIDAD: TipoIncidencia[] = ["suspension", "incapacidad", "falta_injustificada", "falta_justificada", "permiso_sin_goce", "permiso_con_goce"];
/** Saltillo (America/Monterrey) está en UTC-6 todo el año. */
const OFFSET_LOCAL = "-06:00";
const MIN_EXTRA = 30;

const r2 = (n: number) => Math.round(n * 100) / 100;

export function diasDelPeriodo(inicio: string, dias = 7): string[] {
  const d = parseFecha(inicio)!;
  return Array.from({ length: dias }, (_, i) => fechaISO(new Date(d.getFullYear(), d.getMonth(), d.getDate() + i)));
}

export const isoDow = (fecha: string) => {
  const d = parseFecha(fecha)!.getDay();
  return d === 0 ? 7 : d;
};

const minutosDe = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};

export function calcularPrenomina(datos: DatosNomina, inicio: string, hoy: string, opciones: { pagarHorasExtra: boolean }): FilaNomina[] {
  const fechas = diasDelPeriodo(inicio);
  const fin = fechas[fechas.length - 1];
  // La semana se rige por el año de su día central (una semana que cruza el 1 de enero
  // toma las reglas del año en que cae la mayor parte).
  const fechaRegla = fechas[3];
  const jornadaMax = jornadaMaximaSemanal(fechaRegla);
  const minimo = salarioMinimoVigente(fechaRegla);

  return datos.empleados
    // Sin salario (p. ej. el dueño, que tiene acceso pero no cobra nómina) no entra.
    .filter((e) => e.salario_diario > 0)
    .filter((e) => (e.activo || !!e.fecha_baja) && e.fecha_ingreso <= fin && (!e.fecha_baja || e.fecha_baja >= inicio))
    .map((e) => {
      const horario = datos.horarios.find((h) => h.id === e.horario_id) ?? null;
      const checadas = datos.checadas.filter((c) => c.empleado_id === e.id);
      const incidencias = datos.incidencias.filter((i) => i.empleado_id === e.id);
      const vacaciones = datos.vacaciones.filter((v) => v.empleado_id === e.id);
      const conControl = !!horario && !!e.asistencia_desde;

      const dias: DiaNomina[] = fechas.map((fecha) => {
        const base = { fecha, retardoMin: 0, minutosTrabajados: null as number | null, minutosExtra: 0 };
        if (fecha < e.fecha_ingreso || (e.fecha_baja && fecha > e.fecha_baja)) {
          return { ...base, estado: "fuera", laborable: false, pagado: false };
        }
        const dow = isoDow(fecha);
        const turno = horario?.horario_dias.find((d) => d.dia_semana === dow) ?? null;
        const laborable = horario ? !!turno : dow !== 7;
        const propias = checadas.filter((c) => c.fecha === fecha);
        const entrada = propias.find((c) => c.tipo === "entrada");
        const salidas = propias.filter((c) => c.tipo === "salida");
        const salida = salidas[salidas.length - 1];

        let minutosTrabajados: number | null = null;
        let minutosExtra = 0;
        if (entrada && salida) {
          minutosTrabajados = Math.max(0, Math.round((new Date(salida.fecha_hora).getTime() - new Date(entrada.fecha_hora).getTime()) / 60000));
          if (turno) {
            // Extra = lo trabajado después de la hora de salida del turno.
            const salidaTurno = new Date(`${fecha}T${turno.hora_salida.slice(0, 5)}:00${OFFSET_LOCAL}`).getTime();
            const despues = Math.round((new Date(salida.fecha_hora).getTime() - salidaTurno) / 60000);
            const jornada = minutosDe(turno.hora_salida) - minutosDe(turno.hora_entrada);
            minutosExtra = Math.max(0, Math.min(despues, minutosTrabajados - jornada));
            if (minutosExtra < MIN_EXTRA) minutosExtra = 0;
          }
        }
        const retardo = incidencias.find((i) => i.tipo === "retardo" && i.fecha_inicio <= fecha && i.fecha_fin >= fecha);
        const comun = { ...base, laborable, retardoMin: retardo?.minutos_retardo ?? (retardo ? 1 : 0), minutosTrabajados, minutosExtra };

        const inhabil = datos.inhabiles.has(fecha);
        if (inhabil) return { ...comun, estado: entrada ? "inhabil_trabajado" : "inhabil", pagado: true, minutosExtra: 0 };
        if (vacaciones.some((v) => v.fecha_inicio <= fecha && v.fecha_fin >= fecha) && laborable) {
          return { ...comun, estado: "vacaciones", pagado: true, minutosExtra: 0 };
        }
        const inc = PRIORIDAD.map((t) => incidencias.find((i) => i.tipo === t && i.fecha_inicio <= fecha && i.fecha_fin >= fecha)).find(Boolean);
        if (inc && laborable) return { ...comun, estado: inc.tipo, pagado: !NO_PAGADOS.includes(inc.tipo) };
        if (!laborable) return { ...comun, estado: entrada ? "descanso_trabajado" : "descanso", pagado: false, minutosExtra: 0 };
        if (entrada) return { ...comun, estado: "trabajado", pagado: true };
        if (!conControl || fecha < (e.asistencia_desde ?? "")) return { ...comun, estado: "sin_control", pagado: true };
        if (fecha >= hoy) return { ...comun, estado: "futuro", pagado: true };
        return { ...comun, estado: "sin_registro", pagado: true };
      });

      const sd = Number(e.salario_diario);
      const laborables = dias.filter((d) => d.laborable).length;
      const pagados = dias.filter((d) => d.laborable && d.pagado).length;
      const descansos = dias.filter((d) => d.estado !== "fuera" && !d.laborable).length;
      const vacacionesDias = dias.filter((d) => d.estado === "vacaciones").length;
      const domingos = dias.filter((d) => isoDow(d.fecha) === 7 && (d.estado === "trabajado" || d.estado === "descanso_trabajado" || d.estado === "inhabil_trabajado")).length;
      const descTrab = dias.filter((d) => d.estado === "descanso_trabajado").length;
      const inhTrab = dias.filter((d) => d.estado === "inhabil_trabajado").length;
      const minExtra = dias.reduce((a, d) => a + d.minutosExtra, 0);
      const horasExtra = Math.floor(minExtra / 30) / 2;

      const conceptos: ConceptoNomina[] = [];
      const agregar = (clave: string, concepto: string, importe: number, diasC?: number) => {
        if (importe > 0) conceptos.push({ clave, concepto, importe: r2(importe), dias: diasC });
      };
      agregar("sueldo", "Sueldo (días pagados)", pagados * sd, pagados);
      if (descansos > 0 && laborables > 0) {
        const proporcion = pagados / laborables;
        agregar("septimo", proporcion < 1 ? `Descanso semanal proporcional (${pagados}/${laborables})` : "Descanso semanal", descansos * sd * proporcion, r2(descansos * proporcion));
      }
      agregar("prima_vacacional", `Prima vacacional (${e.porcentaje_prima} %)`, vacacionesDias * sd * (Number(e.porcentaje_prima) / 100), vacacionesDias);
      agregar("prima_dominical", "Prima dominical (25 %)", domingos * sd * 0.25, domingos);
      agregar("descanso_laborado", "Descanso trabajado (doble, Art. 73)", descTrab * sd * 2, descTrab);
      agregar("festivo_laborado", "Descanso obligatorio trabajado (doble, Art. 75)", inhTrab * sd * 2, inhTrab);

      // Valor de la hora: salario diario ÷ horas ordinarias por día del horario.
      const diasHorario = horario?.horario_dias.length ?? 0;
      const horasSemana = horario && diasHorario ? horasSemanaHorario(horario.horario_dias) : jornadaMax;
      const horasDia = Math.min(horasSemana, jornadaMax) / (diasHorario || 6);
      const salarioHora = horasDia > 0 ? sd / horasDia : sd / 8;

      // Horas del horario por encima de la jornada legal, en los días que sí se trabajaron.
      const minProgramados = dias.reduce((a, d) => {
        // Los días por venir cuentan como proyección (se pagan como trabajados).
        if (d.estado !== "trabajado" && d.estado !== "futuro") return a;
        const t = horario?.horario_dias.find((x) => x.dia_semana === isoDow(d.fecha));
        return a + (t ? minutosEfectivosDia(t) : 0);
      }, 0);
      const horasExcesoJornada = Math.floor(Math.max(0, minProgramados / 60 - jornadaMax) * 2) / 2;

      const importeExtras = (horas: number) => {
        const r = repartirHorasExtra(horas, fechaRegla);
        return r2(r.dobles * salarioHora * 2 + r.triples * salarioHora * 3);
      };
      const tope = repartirHorasExtra(0, fechaRegla).tope;
      const importeExceso = importeExtras(horasExcesoJornada);
      if (importeExceso > 0) {
        conceptos.push({ clave: "exceso_jornada", concepto: `Horas sobre la jornada legal de ${jornadaMax} h (${horasExcesoJornada} h, Arts. 61 y 66)`, importe: importeExceso });
      }
      // Las detectadas se apilan sobre el exceso: el tope de dobles es uno solo por semana.
      const importeHorasExtra = r2(importeExtras(horasExcesoJornada + horasExtra) - importeExceso);
      const totalExtra = horasExcesoJornada + horasExtra;
      if (opciones.pagarHorasExtra && importeHorasExtra > 0) {
        conceptos.push({
          clave: "horas_extra",
          concepto: `Horas extra (${horasExtra} h${totalExtra > tope ? `; pasando de ${tope} h a la semana, al triple` : ", al doble"})`,
          importe: importeHorasExtra,
        });
      }

      const avisos: string[] = [];
      if (sd < minimo) avisos.push(`Salario diario por debajo del mínimo vigente (${minimo.toFixed(2)}).`);
      if (horario && horasSemana > jornadaMax) {
        avisos.push(`Su horario suma ${horasSemana} h efectivas y la jornada máxima es de ${jornadaMax} h: ajústalo o paga la diferencia como extra.`);
      }
      const diasConExtra = dias.filter((d) => d.minutosExtra > 0);
      if (diasConExtra.some((d) => d.minutosExtra > EXTRA_MAX_HORAS_DIA * 60)) avisos.push(`Algún día pasó de ${EXTRA_MAX_HORAS_DIA} h extra.`);
      if (diasConExtra.length > EXTRA_MAX_DIAS_SEMANA) avisos.push(`Hubo horas extra en ${diasConExtra.length} días (máximo ${EXTRA_MAX_DIAS_SEMANA} a la semana).`);
      if (totalExtra > tope) avisos.push(`${totalExtra} h extra en la semana: pasan del tope de ${tope} h y el excedente se paga al triple.`);

      return {
        empleado: e,
        horario,
        dias,
        laborables,
        pagados,
        descansos,
        faltas: dias.filter((d) => d.estado === "falta_injustificada").length,
        noPagados: dias.filter((d) => d.laborable && !d.pagado).length,
        vacaciones: vacacionesDias,
        retardos: dias.filter((d) => d.retardoMin > 0).length,
        minutosRetardo: dias.reduce((a, d) => a + d.retardoMin, 0),
        horasExtra,
        horasExcesoJornada,
        avisos,
        sinRegistro: dias.filter((d) => d.estado === "sin_registro").length,
        conceptos,
        subtotal: r2(conceptos.filter((c) => c.clave !== "horas_extra").reduce((a, c) => a + c.importe, 0)),
        importeHorasExtra,
      };
    })
    .sort((a, b) => a.empleado.nombre.localeCompare(b.empleado.nombre, "es"));
}

/** Total de la fila con o sin horas extra y con el ajuste manual. */
export function totalFila(f: FilaNomina, pagarHorasExtra: boolean, ajuste: number): number {
  return r2(f.subtotal + (pagarHorasExtra ? f.importeHorasExtra : 0) + ajuste);
}

export const ESTADO_DIA: Record<EstadoDiaNomina, { corto: string; texto: string; clase: string }> = {
  fuera: { corto: "·", texto: "Fuera de su periodo laboral", clase: "bg-transparent text-muted-foreground" },
  trabajado: { corto: "A", texto: "Asistió", clase: "bg-status-completed-bg text-status-completed-text" },
  sin_control: { corto: "A", texto: "Sin control de asistencia (se paga)", clase: "bg-secondary text-muted-foreground" },
  futuro: { corto: "…", texto: "Aún no llega (se paga)", clase: "bg-secondary text-muted-foreground" },
  sin_registro: { corto: "?", texto: "Sin checada ni incidencia: procesa las faltas", clase: "bg-amber-500/15 text-amber-700 dark:text-amber-300" },
  descanso: { corto: "D", texto: "Descanso", clase: "bg-secondary text-muted-foreground" },
  descanso_trabajado: { corto: "DT", texto: "Trabajó en su descanso", clase: "bg-violet-500/15 text-violet-700 dark:text-violet-300" },
  inhabil: { corto: "F", texto: "Descanso obligatorio", clase: "bg-blue-500/10 text-blue-700 dark:text-blue-300" },
  inhabil_trabajado: { corto: "FT", texto: "Trabajó en descanso obligatorio", clase: "bg-violet-500/15 text-violet-700 dark:text-violet-300" },
  vacaciones: { corto: "V", texto: "Vacaciones", clase: "bg-blue-500/10 text-blue-700 dark:text-blue-300" },
  retardo: { corto: "R", texto: "Retardo", clase: "bg-status-in-progress-bg text-status-in-progress-text" },
  falta_injustificada: { corto: "FI", texto: "Falta injustificada", clase: "bg-status-pending-bg text-status-pending-text" },
  falta_justificada: { corto: "FJ", texto: "Falta justificada (sin pago)", clase: "bg-status-pending-bg/60 text-status-pending-text" },
  incapacidad: { corto: "I", texto: "Incapacidad (la paga el IMSS)", clase: "bg-blue-500/10 text-blue-700 dark:text-blue-300" },
  permiso_con_goce: { corto: "PG", texto: "Permiso con goce", clase: "bg-secondary text-foreground" },
  permiso_sin_goce: { corto: "PS", texto: "Permiso sin goce", clase: "bg-status-pending-bg/60 text-status-pending-text" },
  suspension: { corto: "S", texto: "Suspensión", clase: "bg-status-pending-bg text-status-pending-text" },
};
