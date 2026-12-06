/**
 * temaImpresion.ts — Al imprimir (botón de imprimir o Ctrl+P en cualquier pantalla) la
 * página se imprime siempre en tema claro: con el logo normal (no el de modo oscuro) y
 * el texto oscuro sobre papel blanco. Justo antes del diálogo de impresión se quita la
 * clase "dark" de <html> (la pone next-themes) y al cerrarlo se restaura.
 *
 * Los documentos que se arman aparte (lib/impresion.ts → imprimirHtml) ya son claros.
 */
export function imprimirSiempreEnClaro(): () => void {
  const html = document.documentElement;
  let restaurar: (() => void) | null = null;

  const antes = () => {
    if (restaurar || !html.classList.contains("dark")) return;
    const esquema = html.style.colorScheme;
    html.classList.remove("dark");
    html.style.colorScheme = "light";
    restaurar = () => {
      // Si mientras tanto alguien cambió el tema, se respeta ese cambio.
      if (!html.classList.contains("light")) html.classList.add("dark");
      html.style.colorScheme = esquema;
      restaurar = null;
    };
  };
  const despues = () => restaurar?.();

  window.addEventListener("beforeprint", antes);
  window.addEventListener("afterprint", despues);
  return () => {
    window.removeEventListener("beforeprint", antes);
    window.removeEventListener("afterprint", despues);
  };
}
