/**
 * CampoAutocompletar.tsx — Campo de texto con sugerencias desplegables (combobox).
 *
 * Se escribe libremente (el valor es el texto) y, mientras tanto, se muestran las
 * sugerencias que coinciden, agrupadas (p. ej. "Clientes del catálogo", "Lo que ha
 * pedido este cliente"). Con el mouse, el dedo o el teclado (↑ ↓ Enter, Esc para
 * cerrar) se elige una y el formulario llena los demás campos con `onElegir`.
 *
 * La búsqueda ignora mayúsculas y acentos y busca cada palabra por separado
 * ("cam azul" encuentra "Camisa Oxford · Azul").
 */
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";

export interface Sugerencia<T = unknown> {
  key: string;
  titulo: string;
  detalle?: string;
  /** Texto a la derecha (precio, fecha…). */
  extra?: string;
  /** Encabezado del grupo; las sugerencias se muestran en el orden en que llegan. */
  grupo?: string;
  /** Texto adicional en el que también se busca (teléfono, RFC, SKU…). */
  buscarEn?: string;
  dato: T;
}

/** Texto comparable: minúsculas y sin acentos. */
export const normalizar = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

interface Props<T> {
  id?: string;
  value: string;
  onChange: (texto: string) => void;
  onElegir: (s: Sugerencia<T>) => void;
  sugerencias: Sugerencia<T>[];
  /** Máximo de sugerencias visibles (por omisión 8). */
  max?: number;
  /** Mostrar sugerencias con el campo vacío al enfocarlo (por omisión sí). */
  mostrarVacio?: boolean;
  placeholder?: string;
  required?: boolean;
  type?: string;
  className?: string;
  /** Pie del desplegable (ayuda). */
  pie?: ReactNode;
  "aria-label"?: string;
}

export default function CampoAutocompletar<T>({
  id,
  value,
  onChange,
  onElegir,
  sugerencias,
  max = 8,
  mostrarVacio = true,
  placeholder,
  required,
  type = "text",
  className = "",
  pie,
  ...resto
}: Props<T>) {
  const idLista = useId();
  const [abierto, setAbierto] = useState(false);
  const [activa, setActiva] = useState(0);
  const contenedor = useRef<HTMLDivElement>(null);
  const lista = useRef<HTMLUListElement>(null);

  const visibles = useMemo(() => {
    const palabras = normalizar(value).split(" ").filter(Boolean);
    if (!palabras.length && !mostrarVacio) return [];
    const coinciden = palabras.length
      ? sugerencias.filter((s) => {
          const texto = normalizar(`${s.titulo} ${s.detalle ?? ""} ${s.buscarEn ?? ""}`);
          return palabras.every((p) => texto.includes(p));
        })
      : sugerencias;
    // Si lo escrito ya es exactamente la única opción, no estorba el desplegable.
    if (coinciden.length === 1 && normalizar(coinciden[0].titulo) === normalizar(value)) return [];
    return coinciden.slice(0, max);
  }, [value, sugerencias, max, mostrarVacio]);

  useEffect(() => setActiva(0), [value]);

  // Cierra al hacer clic fuera.
  useEffect(() => {
    if (!abierto) return;
    const fuera = (e: PointerEvent) => {
      if (!contenedor.current?.contains(e.target as Node)) setAbierto(false);
    };
    document.addEventListener("pointerdown", fuera);
    return () => document.removeEventListener("pointerdown", fuera);
  }, [abierto]);

  // Mantiene visible la opción activa al navegar con el teclado.
  useEffect(() => {
    lista.current?.querySelector<HTMLElement>(`[data-indice="${activa}"]`)?.scrollIntoView({ block: "nearest" });
  }, [activa]);

  const mostrar = abierto && visibles.length > 0;

  const elegir = (s: Sugerencia<T>) => {
    onElegir(s);
    setAbierto(false);
  };

  const teclas = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!abierto) setAbierto(true);
      else setActiva((i) => Math.min(i + 1, visibles.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiva((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter" && mostrar && visibles[activa]) {
      // Enter elige la sugerencia en vez de enviar el formulario.
      e.preventDefault();
      elegir(visibles[activa]);
    } else if (e.key === "Escape" && mostrar) {
      e.preventDefault();
      e.stopPropagation();
      setAbierto(false);
    } else if (e.key === "Tab") {
      setAbierto(false);
    }
  };

  return (
    <div ref={contenedor} className="relative">
      <input
        id={id}
        type={type}
        value={value}
        required={required}
        placeholder={placeholder}
        autoComplete="off"
        role="combobox"
        aria-expanded={mostrar}
        aria-controls={idLista}
        aria-autocomplete="list"
        aria-activedescendant={mostrar ? `${idLista}-${activa}` : undefined}
        aria-label={resto["aria-label"]}
        onChange={(e) => {
          onChange(e.target.value);
          setAbierto(true);
        }}
        onFocus={() => setAbierto(true)}
        onClick={() => setAbierto(true)}
        onKeyDown={teclas}
        className={className}
      />
      {mostrar && (
        <div className="absolute left-0 right-0 top-full mt-1 z-50 bg-popover text-popover-foreground border border-border rounded-lg shadow-lg overflow-hidden">
          <ul ref={lista} id={idLista} role="listbox" className="max-h-72 overflow-y-auto py-1">
            {visibles.map((s, i) => {
              const nuevoGrupo = s.grupo && s.grupo !== visibles[i - 1]?.grupo;
              return (
                <li key={s.key} role="presentation">
                  {nuevoGrupo && (
                    <p className="px-3 pt-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{s.grupo}</p>
                  )}
                  <div
                    id={`${idLista}-${i}`}
                    data-indice={i}
                    role="option"
                    aria-selected={i === activa}
                    // pointerdown: se elige antes de que el campo pierda el foco.
                    onPointerDown={(e) => {
                      e.preventDefault();
                      elegir(s);
                    }}
                    onMouseEnter={() => setActiva(i)}
                    className={`flex items-center justify-between gap-3 px-3 py-2 cursor-pointer ${
                      i === activa ? "bg-primary/10" : ""
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium truncate">{s.titulo}</p>
                      {s.detalle && <p className="text-xs text-muted-foreground truncate">{s.detalle}</p>}
                    </div>
                    {s.extra && <span className="text-xs text-muted-foreground whitespace-nowrap shrink-0">{s.extra}</span>}
                  </div>
                </li>
              );
            })}
          </ul>
          {pie && <div className="border-t border-border px-3 py-1.5 text-[11px] text-muted-foreground">{pie}</div>}
        </div>
      )}
    </div>
  );
}
