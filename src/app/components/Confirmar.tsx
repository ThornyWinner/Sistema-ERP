/**
 * Confirmar.tsx — Diálogo de confirmación con el diseño del sistema (en lugar de
 * window.confirm, cuya ventana es del navegador y no se puede estilizar).
 *
 * Uso, desde cualquier componente o función (no necesita hook):
 *
 *   if (!(await confirmar({ titulo: "¿Borrar la lista?", mensaje: "No se puede deshacer.", peligro: true }))) return;
 *
 * Devuelve true si se confirma, false si se cancela, se cierra con Esc o con clic fuera.
 * <ConfirmarHost /> se monta una sola vez en App.tsx. Funciona también encima de otro
 * diálogo abierto (Radix apila las capas).
 *
 * Con `peligro` el botón es rojo y el foco inicial queda en "Cancelar", para que un
 * Enter distraído no borre nada.
 */
import { useEffect, useRef, useState } from "react";
import { AlertTriangle, HelpCircle } from "lucide-react";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";

export type OpcionesConfirmar = {
  titulo: string;
  mensaje?: string;
  /** Texto del botón que confirma (por omisión "Aceptar", o "Eliminar" con peligro). */
  confirmar?: string;
  cancelar?: string;
  /** Acción destructiva: botón rojo e icono de advertencia. */
  peligro?: boolean;
};

type Pendiente = OpcionesConfirmar & { resolver: (ok: boolean) => void };

// Un solo host escucha; si hubiera una confirmación abierta, la nueva la reemplaza
// (la anterior se resuelve como cancelada).
let mostrar: ((p: Pendiente) => void) | null = null;

export function confirmar(opciones: OpcionesConfirmar): Promise<boolean> {
  return new Promise((resolver) => {
    if (!mostrar) {
      // Sin host montado (no debería pasar): se recurre a la ventana del navegador.
      resolver(window.confirm([opciones.titulo, opciones.mensaje].filter(Boolean).join("\n\n")));
      return;
    }
    mostrar({ ...opciones, resolver });
  });
}

export function ConfirmarHost() {
  const [actual, setActual] = useState<Pendiente | null>(null);
  const [abierto, setAbierto] = useState(false);
  const actualRef = useRef<Pendiente | null>(null);
  const cancelarRef = useRef<HTMLButtonElement>(null);
  const confirmarRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    mostrar = (p) => {
      actualRef.current?.resolver(false);
      actualRef.current = p;
      setActual(p);
      setAbierto(true);
    };
    return () => {
      mostrar = null;
    };
  }, []);

  const cerrar = (ok: boolean) => {
    actualRef.current?.resolver(ok);
    actualRef.current = null;
    // Se conserva `actual` mientras corre la animación de salida.
    setAbierto(false);
  };

  const peligro = !!actual?.peligro;
  const Icono = peligro ? AlertTriangle : HelpCircle;

  return (
    <Dialog open={abierto} onOpenChange={(o) => !o && cerrar(false)}>
      <DialogContent
        className="sm:max-w-md"
        onOpenAutoFocus={(e) => {
          // Foco en el botón seguro: Cancelar si es destructivo, Aceptar si no.
          e.preventDefault();
          (peligro ? cancelarRef : confirmarRef).current?.focus();
        }}
      >
        <DialogHeader>
          <div className="flex items-start gap-3">
            <span
              className={`mt-0.5 flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full ${
                peligro ? "bg-destructive/10 text-destructive" : "bg-primary/10 text-primary"
              }`}
              aria-hidden
            >
              <Icono className="h-5 w-5" />
            </span>
            <div className="min-w-0 space-y-1.5 text-left">
              <DialogTitle className="leading-snug">{actual?.titulo}</DialogTitle>
              {actual?.mensaje ? (
                <DialogDescription className="whitespace-pre-line">{actual.mensaje}</DialogDescription>
              ) : (
                <DialogDescription className="sr-only">Confirma o cancela la acción</DialogDescription>
              )}
            </div>
          </div>
        </DialogHeader>
        <DialogFooter className="gap-2">
          <Button ref={cancelarRef} variant="outline" onClick={() => cerrar(false)}>
            {actual?.cancelar ?? "Cancelar"}
          </Button>
          <Button ref={confirmarRef} variant={peligro ? "destructive" : "default"} onClick={() => cerrar(true)}>
            {actual?.confirmar ?? (peligro ? "Eliminar" : "Aceptar")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
