/**
 * ArchivosDiseno.tsx — Página pública para que el cliente mande lo que Diseño necesita
 * (ruta /archivos-diseno/:token, sin iniciar sesión; pensada para celular).
 *
 * Por cada producto que está en diseño muestra lo que falta. El cliente sube archivos
 * (logo, fotos, referencias) y/o escribe lo que se le pide, marca qué está mandando y
 * envía. Lo marcado se quita de los pendientes y se avisa al vendedor y a Diseño
 * (public.entregar_archivos_cliente en sql/diseno_archivos_estampado.sql).
 */
import { useCallback, useEffect, useState } from "react";
import { useParams } from "react-router";
import { CheckCircle2, FileUp, Loader2, Paperclip, X, XCircle } from "lucide-react";
import PaginaPublica, { TarjetaPublica } from "../../components/PaginaPublica";
import ContactoAsesor from "../../components/ContactoAsesor";
import {
  EXTENSIONES_CLIENTE,
  FALTANTES_CLIENTE,
  cargarArchivosCliente,
  entregarArchivosCliente,
  subirArchivoCliente,
  validarArchivoCliente,
  type ArchivosClientePublico,
  type ProductoArchivosCliente,
} from "../../lib/archivosCliente";
import type { Faltante } from "../../lib/solicitudDiseno";
import { formatFecha } from "../../lib/fechas";

const claseCampo =
  "w-full px-3 py-3 bg-input-background border border-border rounded-lg focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 text-base";

export default function ArchivosDiseno() {
  const { token = "" } = useParams();
  const [datos, setDatos] = useState<ArchivosClientePublico | null>(null);
  const [estado, setEstado] = useState<"cargando" | "listo" | "no_existe" | "error">("cargando");

  const cargar = useCallback(async () => {
    if (!/^[0-9a-f-]{36}$/i.test(token)) {
      setEstado("no_existe");
      return;
    }
    try {
      const d = await cargarArchivosCliente(token);
      setDatos(d);
      setEstado(d ? "listo" : "no_existe");
    } catch {
      setEstado("error");
    }
  }, [token]);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  useEffect(() => {
    document.title = datos ? `Archivos para tu diseño — ${datos.folio}` : "Archivos para tu diseño";
  }, [datos]);

  if (estado !== "listo" || !datos) {
    return (
      <PaginaPublica>
        <TarjetaPublica className="text-center py-10 space-y-2">
          {estado === "cargando" ? (
            <p className="flex items-center justify-center gap-2 text-muted-foreground">
              <Loader2 className="w-5 h-5 animate-spin" /> Cargando…
            </p>
          ) : (
            <>
              <XCircle className="w-10 h-10 mx-auto text-muted-foreground" />
              <h1 className="text-xl font-semibold">{estado === "error" ? "No pudimos abrir la página" : "Enlace no válido"}</h1>
              <p className="text-sm text-muted-foreground">
                {estado === "error" ? "Revisa tu conexión e inténtalo de nuevo." : "Pide el enlace correcto a la persona que te lo envió."}
              </p>
            </>
          )}
        </TarjetaPublica>
      </PaginaPublica>
    );
  }

  const vendedor = datos.vendedor ?? "tu asesor";
  const pendientes = datos.productos.reduce((s, p) => s + p.faltantes.length, 0);

  return (
    <PaginaPublica empresa={datos.empresa}>
      <TarjetaPublica className="space-y-2">
        <p className="text-xs text-muted-foreground">
          Pedido {datos.folio}
          {datos.cliente ? ` · ${datos.cliente}` : ""}
        </p>
        <h1 className="text-xl sm:text-2xl font-semibold leading-tight">Archivos para tu diseño</h1>
        <p className="text-sm text-muted-foreground">
          {pendientes > 0
            ? "Para empezar tu diseño nos hace falta lo que ves abajo. Súbelo o escríbelo aquí y marca qué nos estás mandando."
            : "Ya tenemos todo lo necesario. Si quieres mandarnos algo más, puedes subirlo aquí."}
        </p>
      </TarjetaPublica>

      {!datos.abierta || datos.productos.length === 0 ? (
        <TarjetaPublica className="text-center py-8 space-y-2">
          <CheckCircle2 className="w-9 h-9 mx-auto text-status-completed" />
          <h2 className="font-semibold">{!datos.abierta ? "Este pedido ya se cerró" : "Tu diseño ya está listo"}</h2>
          <p className="text-sm text-muted-foreground">Si necesitas cambiar algo, comunícate con {vendedor}.</p>
        </TarjetaPublica>
      ) : (
        datos.productos.map((p) => (
          <ProductoCliente key={p.detalleId} token={token} ordenId={datos.ordenId} producto={p} onEnviado={cargar} />
        ))
      )}
      <ContactoAsesor tipo="pedido" token={token} nombre={datos.vendedor} referencia={`los archivos de mi pedido ${datos.folio}`} />
    </PaginaPublica>
  );
}

function ProductoCliente({
  token,
  ordenId,
  producto,
  onEnviado,
}: {
  token: string;
  ordenId: string;
  producto: ProductoArchivosCliente;
  onEnviado: () => Promise<void>;
}) {
  const [archivos, setArchivos] = useState<File[]>([]);
  const [texto, setTexto] = useState("");
  const [cubre, setCubre] = useState<Faltante[]>([]);
  const [enviando, setEnviando] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [listo, setListo] = useState<string | null>(null);

  const agregar = (lista: FileList | null) => {
    setError(null);
    const nuevos = [...(lista ?? [])];
    const mal = nuevos.map(validarArchivoCliente).find(Boolean);
    if (mal) setError(mal);
    setArchivos((prev) => [...prev, ...nuevos.filter((f) => !validarArchivoCliente(f))].slice(0, 20));
  };

  const enviar = async () => {
    setError(null);
    setListo(null);
    if (archivos.length === 0 && !texto.trim()) {
      setError("Sube un archivo o escribe la información que te pedimos.");
      return;
    }
    try {
      const subidos = [];
      for (let i = 0; i < archivos.length; i++) {
        setEnviando(`Subiendo ${i + 1} de ${archivos.length}…`);
        subidos.push(await subirArchivoCliente(token, ordenId, producto.detalleId, archivos[i]));
      }
      setEnviando("Enviando…");
      const r = await entregarArchivosCliente(token, producto.detalleId, { cubre, texto, archivos: subidos });
      setArchivos([]);
      setTexto("");
      setCubre([]);
      setListo(
        r.faltantes.length
          ? `¡Gracias! Lo recibimos. Aún nos falta: ${r.faltantes.map((f) => FALTANTES_CLIENTE[f].texto.toLowerCase()).join(", ")}.`
          : "¡Gracias! Ya tenemos todo para este producto; Diseño empieza con tu propuesta."
      );
      await onEnviado();
    } catch (e) {
      setError((e as Error).message || "No se pudo enviar. Inténtalo de nuevo.");
    } finally {
      setEnviando(null);
    }
  };

  return (
    <TarjetaPublica className="space-y-4">
      <div>
        <h2 className="font-semibold">
          {producto.piezas} × {producto.producto}
        </h2>
        {(producto.color || producto.talla) && (
          <p className="text-sm text-muted-foreground">{[producto.color, producto.talla && `talla ${producto.talla}`].filter(Boolean).join(" · ")}</p>
        )}
      </div>

      {producto.faltantes.length > 0 ? (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium mb-1">Nos falta (marca lo que nos estás mandando):</legend>
          {producto.faltantes.map((f) => {
            const activo = cubre.includes(f);
            return (
              <label
                key={f}
                className={`flex min-h-12 cursor-pointer items-start gap-3 rounded-lg border p-3 ${activo ? "border-primary bg-primary/5" : "border-border"}`}
              >
                <input
                  type="checkbox"
                  className="mt-1 h-5 w-5"
                  checked={activo}
                  onChange={() => setCubre(activo ? cubre.filter((x) => x !== f) : [...cubre, f])}
                />
                <span>
                  <span className="block font-medium">{FALTANTES_CLIENTE[f].texto}</span>
                  <span className="block text-sm text-muted-foreground">{FALTANTES_CLIENTE[f].ayuda}</span>
                </span>
              </label>
            );
          })}
        </fieldset>
      ) : (
        <p className="flex items-center gap-2 text-sm text-status-completed-text">
          <CheckCircle2 className="w-4 h-4" /> No nos falta nada de este producto.
        </p>
      )}

      <div className="space-y-2">
        <label className="flex min-h-14 cursor-pointer items-center justify-center gap-2 rounded-lg border-2 border-dashed border-border px-4 py-4 text-center hover:bg-secondary">
          <FileUp className="w-5 h-5 text-primary" />
          <span className="font-medium">Elegir archivos o fotos</span>
          <input
            type="file"
            multiple
            className="sr-only"
            accept={EXTENSIONES_CLIENTE.map((e) => `.${e}`).join(",") + ",image/*"}
            onChange={(e) => {
              agregar(e.target.files);
              e.target.value = "";
            }}
          />
        </label>
        {archivos.length > 0 && (
          <ul className="space-y-1">
            {archivos.map((f, i) => (
              <li key={`${f.name}-${i}`} className="flex items-center gap-2 rounded bg-secondary px-3 py-2 text-sm">
                <Paperclip className="w-4 h-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{f.name}</span>
                <button
                  type="button"
                  onClick={() => setArchivos(archivos.filter((_, j) => j !== i))}
                  className="rounded p-1 hover:bg-background"
                  aria-label={`Quitar ${f.name}`}
                >
                  <X className="w-4 h-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs text-muted-foreground">Imágenes, PDF, AI, CDR, EPS, SVG o ZIP · hasta 50 MB cada uno.</p>
      </div>

      <div>
        <label htmlFor={`texto-${producto.detalleId}`} className="block text-sm font-medium mb-1">
          ¿Algo que quieras escribirnos? <span className="font-normal text-muted-foreground">(opcional)</span>
        </label>
        <textarea
          id={`texto-${producto.detalleId}`}
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          rows={3}
          maxLength={1000}
          className={claseCampo}
          placeholder="Textos tal como deben ir, colores, ubicación, tamaño…"
        />
      </div>

      {error && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
      {listo && (
        <p aria-live="polite" className="flex items-start gap-2 text-sm text-status-completed-text">
          <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" /> {listo}
        </p>
      )}

      <button
        type="button"
        onClick={() => void enviar()}
        disabled={!!enviando}
        className="w-full px-5 py-4 bg-primary text-primary-foreground rounded-xl text-base font-semibold disabled:opacity-60"
      >
        {enviando ?? "Enviar"}
      </button>

      {producto.archivos.length > 0 && (
        <div className="border-t border-border pt-3">
          <p className="text-xs font-medium text-muted-foreground mb-1">Ya recibimos:</p>
          <ul className="space-y-0.5 text-xs text-muted-foreground">
            {producto.archivos.map((a, i) => (
              <li key={i}>
                {a.nombre} · {formatFecha(a.fecha, { day: "numeric", month: "short" })}
              </li>
            ))}
          </ul>
        </div>
      )}
    </TarjetaPublica>
  );
}
