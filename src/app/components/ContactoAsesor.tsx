/**
 * ContactoAsesor.tsx — "¿Dudas? Tu asesor: …" con su teléfono, WhatsApp y correo, al pie
 * de las páginas que abre el cliente (lib/contactoAsesor.ts).
 *
 * Los botones abren la llamada, WhatsApp (con un mensaje que menciona el folio) o el
 * correo; al imprimir se ven los datos escritos. Si aún no hay datos de contacto (o el
 * enlace no es válido) muestra solo el nombre que ya conoce la página, o nada.
 */
import { useEffect, useState } from "react";
import { Mail, MessageCircle, Phone } from "lucide-react";
import { enlaceWhatsApp } from "../lib/contacto";
import { cargarContactoAsesor, formatoTelefono, type ContactoAsesor as Contacto, type TipoEnlace } from "../lib/contactoAsesor";

export default function ContactoAsesor({
  tipo,
  token,
  nombre,
  referencia,
  className = "",
}: {
  tipo: TipoEnlace;
  token?: string;
  /** Nombre que la página ya tiene (se muestra mientras carga o si no hay contacto). */
  nombre?: string;
  /** Folio o título para el mensaje de WhatsApp y el asunto del correo. */
  referencia?: string;
  className?: string;
}) {
  const [contacto, setContacto] = useState<Contacto | null>(null);

  useEffect(() => {
    if (!token) return;
    let vigente = true;
    cargarContactoAsesor(tipo, token).then((c) => vigente && setContacto(c));
    return () => {
      vigente = false;
    };
  }, [tipo, token]);

  const quien = contacto?.nombre ?? nombre;
  const tieneDatos = !!(contacto?.telefono || contacto?.email);
  if (!quien && !tieneDatos) return null;

  const asunto = referencia ? `Duda sobre ${referencia}` : "Duda";
  const saludo = `Hola${contacto?.nombre ? ` ${contacto.nombre.split(" ")[0]}` : ""}, tengo una duda${referencia ? ` sobre ${referencia}` : ""}.`;
  const claseBoton =
    "inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-border bg-card text-sm font-medium hover:bg-secondary print:border-0 print:px-0 print:py-0";

  return (
    <div className={`text-center text-sm space-y-2 ${className}`}>
      <p className="text-muted-foreground">
        ¿Dudas? Tu asesor de ventas{quien ? <> es <span className="font-medium text-foreground">{quien}</span></> : null}.
      </p>
      {tieneDatos && (
        <div className="flex flex-wrap justify-center gap-2 print:gap-x-4">
          {contacto?.telefono && (
            <>
              <a href={`tel:+52${contacto.telefono}`} className={claseBoton} aria-label={`Llamar al ${formatoTelefono(contacto.telefono)}`}>
                <Phone className="w-4 h-4" aria-hidden /> {formatoTelefono(contacto.telefono)}
              </a>
              <a
                href={enlaceWhatsApp(contacto.telefono, saludo)}
                target="_blank"
                rel="noopener noreferrer"
                className={`${claseBoton} print:hidden`}
              >
                <MessageCircle className="w-4 h-4" aria-hidden /> WhatsApp
              </a>
            </>
          )}
          {contacto?.email && (
            <a href={`mailto:${contacto.email}?subject=${encodeURIComponent(asunto)}`} className={`${claseBoton} break-all`}>
              <Mail className="w-4 h-4 shrink-0" aria-hidden /> {contacto.email}
            </a>
          )}
        </div>
      )}
    </div>
  );
}
