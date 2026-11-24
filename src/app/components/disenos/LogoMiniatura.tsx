/**
 * LogoMiniatura.tsx — Vista previa de un logo de la biblioteca (bucket privado
 * `logos_clientes`, enlace firmado de 1 hora). Al hacer clic se abre en otra pestaña.
 */
import { useEffect, useState } from "react";
import { FileText, ImageOff, Shapes } from "lucide-react";
import { enlaceLogo, esPdfRuta, type LogoCliente } from "../../lib/logosCliente";

export default function LogoMiniatura({
  logo,
  className = "h-16 w-16",
}: {
  logo: Pick<LogoCliente, "archivoVista" | "nombre">;
  className?: string;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [fallo, setFallo] = useState(false);
  const ruta = logo.archivoVista;

  useEffect(() => {
    let vigente = true;
    setUrl(null);
    setFallo(false);
    if (!ruta) return;
    enlaceLogo(ruta)
      .then((u) => vigente && setUrl(u))
      .catch(() => vigente && setFallo(true));
    return () => {
      vigente = false;
    };
  }, [ruta]);

  const base = `${className} shrink-0 rounded-md border border-border bg-secondary overflow-hidden flex items-center justify-center`;

  if (!ruta) {
    return (
      <div className={base} title="Sin vista previa">
        <Shapes className="w-5 h-5 text-muted-foreground" />
      </div>
    );
  }
  if (fallo) {
    return (
      <div className={base} title="No se pudo cargar la vista previa">
        <ImageOff className="w-5 h-5 text-muted-foreground" />
      </div>
    );
  }
  if (!url) return <div className={`${base} animate-pulse`} />;

  return (
    <a href={url} target="_blank" rel="noreferrer" className={`${base} hover:ring-2 hover:ring-primary/40 transition`} title={`Ver ${logo.nombre}`}>
      {esPdfRuta(ruta) ? (
        <span className="flex flex-col items-center gap-1 text-xs text-muted-foreground">
          <FileText className="w-5 h-5" /> PDF
        </span>
      ) : (
        <img src={url} alt={logo.nombre} className="h-full w-full object-contain bg-white" />
      )}
    </a>
  );
}
