/**
 * jornadaLegal.ts — Límites legales que cambian por año: jornada semanal, horas extra
 * y salario mínimo. Un solo lugar para actualizarlos cada enero.
 *
 * Reforma de reducción de la jornada laboral:
 *  - Art. 123 A fr. IV y XI CPEUM (DOF 3 de marzo de 2026) y LFT Arts. 59, 61, 66, 68,
 *    132 fr. XXXIV y 994 fr. IV Bis (DOF 1 de mayo de 2026).
 *  - Jornada máxima semanal: 48 h en 2026, 46 en 2027, 44 en 2028, 42 en 2029 y 40
 *    desde 2030 (baja 2 h cada 1 de enero). No puede reducirse el salario por ello.
 *  - Horas extra (Arts. 66 y 68): las que caben en el tope semanal se pagan al doble
 *    y las que lo excedan al triple. Tope semanal (transitorio): 9 h en 2026 y 2027,
 *    10 en 2028, 11 en 2029 y 12 desde 2030; hasta 4 h al día en no más de 4 días.
 *  - Registro electrónico de la jornada de cada persona (Art. 132 fr. XXXIV),
 *    exigible desde el 1 de enero de 2027; multa de 250 a 5,000 UMA (Art. 994 IV Bis).
 *
 * Salario mínimo general (zona general; Saltillo): 315.04 en 2026 y 348.12 en 2027
 * (CONASAMI, 7 de diciembre de 2026, vigente desde el 1 de enero de 2027).
 */

/** Año desde el que rige cada valor (el último cuyo año sea ≤ al consultado). */
type TablaAnual = [anio: number, valor: number][];

const JORNADA_SEMANAL: TablaAnual = [
  [0, 48],
  [2027, 46],
  [2028, 44],
  [2029, 42],
  [2030, 40],
];

/* Tope de horas extra que se pagan al doble */
const TOPE_EXTRA_DOBLE: TablaAnual = [
  [0, 9],
  [2028, 10],
  [2029, 11],
  [2030, 12],
];

/** Salario mínimo general diario (zona general; Saltillo) */
const SALARIO_MINIMO: TablaAnual = [
  [0, 315.04],
  [2027, 348.12],
];

/** Horas extra por día y días con extra por semana a partir de los que se avisa. */
export const EXTRA_MAX_HORAS_DIA = 4;
export const EXTRA_MAX_DIAS_SEMANA = 4;

/** Convierte fecha a año (string "YYYY-MM-DD" o número YYYY). */
const anioDe = (fecha: string | number) => (typeof fecha === "number" ? fecha : Number(fecha.slice(0, 4)));

/** Busca el valor vigente en la tabla para la fecha o año dados. */
function valor(tabla: TablaAnual, fecha: string | number): number {
  const anio = anioDe(fecha);
  let v = tabla[0][1];
  for (const [desde, x] of tabla) if (anio >= desde) v = x;
  return v;
}

/** Jornada máxima semanal (horas) vigente en la fecha o el año dados. */
export const jornadaMaximaSemanal = (fecha: string | number) => valor(JORNADA_SEMANAL, fecha);

/** Horas extra semanales que se pagan al doble; las demás van al triple. */
export const topeHorasExtraDobles = (fecha: string | number) => valor(TOPE_EXTRA_DOBLE, fecha);

/** Salario mínimo general diario vigente en la fecha o el año dados. */
export const salarioMinimoVigente = (fecha: string | number) => valor(SALARIO_MINIMO, fecha);

/** true si aún no se ha capturado el salario mínimo de ese año (se usa el anterior). */
export const salarioMinimoPendiente = (fecha: string | number) =>
  !SALARIO_MINIMO.some(([desde]) => desde === anioDe(fecha));

export interface DiaHorarioLegal {
  dia_semana: number;
  hora_entrada: string;
  hora_salida: string;
  comida_inicio?: string | null;
  comida_fin?: string | null;
}

const minutos = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
};

/**
 * La comida es parte de la jornada (se paga y cuenta como tiempo trabajado, Art. 64):
 * así es en este negocio. Aunque alguien salga a comer algún día, sigue siendo tiempo
 * de la jornada. Si algún día la empresa decide que la comida no cuenta, poner false.
 */
export const COMIDA_ES_TIEMPO_EFECTIVO = true;

/** Minutos efectivos de un día del horario: de la entrada a la salida (con la comida). */
export function minutosEfectivosDia(d: DiaHorarioLegal): number {
  const total = minutos(d.hora_salida) - minutos(d.hora_entrada);
  const comida =
    !COMIDA_ES_TIEMPO_EFECTIVO && d.comida_inicio && d.comida_fin ? minutos(d.comida_fin) - minutos(d.comida_inicio) : 0;
  return Math.max(0, total - comida);
}

/** Horas efectivas a la semana de un horario. */
export const horasSemanaHorario = (dias: DiaHorarioLegal[]) =>
  Math.round((dias.reduce((a, d) => a + minutosEfectivosDia(d), 0) / 60) * 100) / 100;

/** Reparte horas extra semanales en dobles y triples según el tope del año. */
export function repartirHorasExtra(horas: number, fecha: string | number) {
  const tope = topeHorasExtraDobles(fecha);
  return { tope, dobles: Math.min(horas, tope), triples: Math.max(horas - tope, 0) };
}
