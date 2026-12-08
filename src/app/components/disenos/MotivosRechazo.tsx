/**
 * MotivosRechazo.tsx — Botones para elegir por qué el cliente pide cambios a un boceto
 * (uno o varios). Se usa en el enlace de aprobación del cliente y al registrar la
 * respuesta desde la orden (sql/diseno_motivos_rechazo.sql).
 */
import { MOTIVOS_RECHAZO, type MotivoRechazo } from "../../lib/disenos";

export default function MotivosRechazo({
  valor,
  onChange,
  grande = false,
  etiqueta,
}: {
  valor: MotivoRechazo[];
  onChange: (v: MotivoRechazo[]) => void;
  /** Botones más grandes (celular, página del cliente). */
  grande?: boolean;
  etiqueta: string;
}) {
  return (
    <fieldset className="space-y-1.5">
      <legend className="text-sm font-medium mb-1.5">{etiqueta}</legend>
      <div className="flex flex-wrap gap-2">
        {MOTIVOS_RECHAZO.map((m) => {
          const activo = valor.includes(m.valor);
          return (
            <button
              key={m.valor}
              type="button"
              aria-pressed={activo}
              onClick={() => onChange(activo ? valor.filter((x) => x !== m.valor) : [...valor, m.valor])}
              className={`rounded-full border transition-colors ${grande ? "min-h-11 px-4 text-base" : "min-h-8 px-3 text-sm"} ${
                activo ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-secondary"
              }`}
            >
              {m.texto}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
