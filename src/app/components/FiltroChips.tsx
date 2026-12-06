/**
 * FiltroChips.tsx — Filtro rápido de una lista con botones tipo "píldora" y su conteo
 * ("Activas 3 · Por cobrar 2 · Todas 12"). Reemplaza a un <select> cuando las opciones
 * son pocas: se ven todas de un vistazo y se cambia con un clic.
 *
 * Ejemplo:
 *   <FiltroChips etiqueta="Estado" valor={filtro} onCambio={setFiltro}
 *     opciones={[{ valor: "activas", texto: "Activas", conteo: 3 }, …]} />
 */
export interface OpcionChip<T extends string> {
  valor: T;
  texto: string;
  conteo?: number;
  /** Resalta el conteo en rojo/ámbar cuando es distinto de cero (algo que atender). */
  alerta?: boolean;
}

export default function FiltroChips<T extends string>({
  opciones,
  valor,
  onCambio,
  etiqueta,
  className = "",
}: {
  opciones: OpcionChip<T>[];
  valor: T;
  onCambio: (v: T) => void;
  /** Nombre del grupo para lectores de pantalla. */
  etiqueta: string;
  className?: string;
}) {
  return (
    <div role="group" aria-label={etiqueta} className={`flex flex-wrap gap-2 ${className}`}>
      {opciones.map((o) => {
        const activo = o.valor === valor;
        return (
          <button
            key={o.valor}
            type="button"
            aria-pressed={activo}
            onClick={() => onCambio(o.valor)}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              activo
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-card text-foreground hover:bg-secondary"
            }`}
          >
            {o.texto}
            {o.conteo !== undefined && (
              <span
                className={`min-w-5 rounded-full px-1.5 text-xs tabular-nums ${
                  activo
                    ? "bg-primary-foreground/20"
                    : o.alerta && o.conteo > 0
                    ? "bg-status-pending-bg text-status-pending-text"
                    : "bg-secondary text-muted-foreground"
                }`}
              >
                {o.conteo}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
