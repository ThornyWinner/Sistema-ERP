/**
 * EstampadoDialog.tsx — Nombres y números a estampar de la orden (lib/estampado.ts).
 *
 * Por prenda de las listas de tallas ligadas a la orden:
 *  - quién lleva qué nombre y número con su talla; avisa si falta alguno o si un número
 *    se repite;
 *  - si el cliente ya confirmó la ortografía (o pidió corregir algo), con el botón para
 *    mandarle el enlace /revisar-nombres y, para el vendedor de la orden o el admin
 *    primario, registrar que lo confirmó por otro medio;
 *  - cómo se estampa (técnica, fuente, alto, posición, color, notas): lo edita Diseño o
 *    el admin primario; los demás lo ven;
 *  - el CSV para Combinar impresión de CorelDRAW y la hoja por persona para el taller.
 * La prenda que coincide con el producto de la tarjeta va primero.
 */
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, CheckCircle2, Download, Loader2, Printer, Send, Shirt } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../ui/dialog";
import ContactarClienteDialog from "../ContactarClienteDialog";
import { useAuth } from "../../context/AuthContext";
import {
  ESTADO_ESTAMPADO,
  TECNICAS_ESTAMPADO,
  cargarEstampadoOrden,
  confirmarEstampadoInterno,
  csvPrenda,
  descargarTexto,
  enlaceRevisarNombres,
  filasPrenda,
  guardarDatosEstampado,
  imprimirHojaEstampado,
  mensajeRevisarNombres,
  nombreArchivoCsv,
  numerosRepetidos,
  pideEstampado,
  type ConfigEstampado,
  type DatosEstampado,
  type ListaEstampado,
  type TecnicaEstampado,
} from "../../lib/estampado";
import { obtenerTokenSeguimiento } from "../../lib/seguimientoPublico";
import type { ProductoLista } from "../../lib/listasTallas";
import type { Orden, ProductoOrden } from "../../data/modelo";

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();

const fecha = (iso?: string) =>
  iso ? new Date(iso).toLocaleString("es-MX", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "";

/** Largo mínimo de la nota de confirmación por otro medio (igual que la base). */
const MIN_NOTA = 3;

const boton =
  "inline-flex items-center gap-1 rounded-lg border border-border px-3 py-1.5 text-sm hover:bg-secondary disabled:opacity-50";

export default function EstampadoDialog({
  datos,
  onClose,
}: {
  datos: { orden: Orden; producto: ProductoOrden } | null;
  onClose: () => void;
}) {
  const { user } = useAuth();
  const [listas, setListas] = useState<ListaEstampado[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [enlace, setEnlace] = useState<string | null>(null);
  const [preparando, setPreparando] = useState(false);
  const ordenId = datos?.orden.id;

  const cargar = useCallback(() => {
    if (!ordenId) return () => {};
    let vigente = true;
    setError(null);
    cargarEstampadoOrden(ordenId)
      .then((l) => vigente && setListas(l))
      .catch((e) => vigente && setError(e?.message ?? "No se pudo cargar"));
    return () => {
      vigente = false;
    };
  }, [ordenId]);

  useEffect(() => {
    setListas(null);
    return cargar();
  }, [cargar]);

  if (!datos) return null;
  const { orden, producto } = datos;

  const editaDatos = user?.rol === "disenador" || user?.rol === "admin_primario";
  // Igual que private.puede_editar_orden: admin primario, o el vendedor dueño de la orden.
  const registraConfirmacion =
    user?.rol === "admin_primario" || ((user?.rol === "vendedor" || user?.rol === "admin_secundario") && orden.vendedorId === user.id);
  const pideRevision = editaDatos || registraConfirmacion;

  // Prendas con estampado; primero la que coincide con el producto de la tarjeta.
  const prendas = (listas ?? [])
    .flatMap((lista) => lista.productos.filter(pideEstampado).map((prenda) => ({ lista, prenda })))
    .sort((a, b) => Number(norm(b.prenda.nombre) === norm(producto.nombre)) - Number(norm(a.prenda.nombre) === norm(producto.nombre)));

  const actualizarConfig = (listaId: string, clave: string, config: ConfigEstampado) =>
    setListas((ls) => ls?.map((l) => (l.listaId === listaId ? { ...l, config: { ...l.config, [clave]: config } } : l)) ?? ls);

  const pedirRevision = async () => {
    setPreparando(true);
    try {
      const token = await obtenerTokenSeguimiento(orden.id);
      if (!token) throw new Error("La orden no tiene enlace de seguimiento");
      setEnlace(enlaceRevisarNombres(token));
    } catch (e: any) {
      toast.error("No se pudo preparar el enlace", { description: e?.message });
    } finally {
      setPreparando(false);
    }
  };

  return (
    <>
      <Dialog open={!enlace} onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="sm:max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Shirt className="w-5 h-5 text-primary" /> Nombres y números
            </DialogTitle>
            <DialogDescription>
              {orden.numero} · {orden.cliente}: de la lista de tallas que llenó el cliente
            </DialogDescription>
          </DialogHeader>

          {error ? (
            <p className="text-sm text-red-600 dark:text-red-400">{error}</p>
          ) : !listas ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="w-4 h-4 animate-spin" /> Cargando…
            </p>
          ) : prendas.length === 0 ? (
            <p className="text-sm text-muted-foreground">Esta orden no tiene prendas con nombre o número.</p>
          ) : (
            <div className="space-y-6">
              {pideRevision && (
                <div className="flex flex-wrap items-center gap-2 rounded-lg bg-secondary/50 p-3 text-sm">
                  <span className="flex-1 min-w-[14rem]">
                    El cliente revisa la ortografía en un enlace y marca «Todo está correcto» o lo que hay que cambiar.
                  </span>
                  <button type="button" className={boton} disabled={preparando} onClick={pedirRevision}>
                    {preparando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} Pedir revisión al cliente
                  </button>
                </div>
              )}
              {prendas.map(({ lista, prenda }) => (
                <PrendaEstampado
                  key={`${lista.listaId}-${prenda.clave}`}
                  orden={orden}
                  lista={lista}
                  prenda={prenda}
                  editaDatos={editaDatos}
                  registraConfirmacion={registraConfirmacion}
                  onConfig={(c) => actualizarConfig(lista.listaId, prenda.clave, c)}
                />
              ))}
              <p className="text-xs text-muted-foreground">
                En CorelDRAW: Archivo → Combinar impresión → Crear/cargar combinación → elige el CSV. Los campos se llaman NOMBRE, NUMERO y
                TALLA.
              </p>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {enlace && (
        <ContactarClienteDialog
          open
          onClose={() => setEnlace(null)}
          cliente={orden.cliente}
          telefono={orden.clienteTelefono}
          email={orden.clienteEmail}
          plantillas={[{ tipo: "revisar_nombres", titulo: "Revisar nombres y números", texto: mensajeRevisarNombres(enlace, orden.numero) }]}
          folio={`Nombres ${orden.numero}`}
        />
      )}
    </>
  );
}

function PrendaEstampado({
  orden,
  lista,
  prenda,
  editaDatos,
  registraConfirmacion,
  onConfig,
}: {
  orden: Orden;
  lista: ListaEstampado;
  prenda: ProductoLista;
  editaDatos: boolean;
  registraConfirmacion: boolean;
  onConfig: (c: ConfigEstampado) => void;
}) {
  const filas = filasPrenda(lista, prenda);
  const faltan = filas.filter((f) => (prenda.estampaNombre && !f.nombre) || (prenda.estampaNumero && !f.numero)).length;
  const repetidos = numerosRepetidos(filas);
  const config = lista.config[prenda.clave];
  const [registrando, setRegistrando] = useState(false);
  /** Nota de cómo confirmó el cliente; null = el formulario está cerrado. */
  const [nota, setNota] = useState<string | null>(null);

  // Queda como constancia: siempre se anota cómo y con quién confirmó el cliente.
  const notaValida = (nota ?? "").trim().length >= MIN_NOTA;
  const registrar = async () => {
    if (nota === null || !notaValida) return;
    setRegistrando(true);
    try {
      onConfig(await confirmarEstampadoInterno(lista.listaId, prenda.clave, nota.trim()));
      setNota(null);
      toast.success("Confirmación registrada");
    } catch (e: any) {
      toast.error("No se pudo registrar", { description: e?.message });
    } finally {
      setRegistrando(false);
    }
  };

  return (
    <section className="space-y-3 rounded-xl border border-border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-medium">
          {prenda.nombre}
          {prenda.color && <span className="font-normal text-muted-foreground"> · {prenda.color}</span>}
        </h3>
        <span className="text-xs text-muted-foreground">{filas.length} persona(s)</span>
        {config && config.estado !== "sin_personas" && (
          <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${ESTADO_ESTAMPADO[config.estado].clase}`}>
            {ESTADO_ESTAMPADO[config.estado].texto}
          </span>
        )}
        <div className="ml-auto flex flex-wrap gap-2">
          <button
            type="button"
            disabled={filas.length === 0}
            onClick={() => descargarTexto(nombreArchivoCsv(orden.numero, prenda), csvPrenda(prenda, filas))}
            className={boton}
          >
            <Download className="w-4 h-4" /> CSV
          </button>
          <button
            type="button"
            disabled={filas.length === 0}
            onClick={() => imprimirHojaEstampado({ folio: orden.numero, cliente: orden.cliente, lista, prenda })}
            className={boton}
          >
            <Printer className="w-4 h-4" /> Hoja para el taller
          </button>
        </div>
      </div>

      {/* Confirmación del cliente */}
      {config?.estado === "confirmado" && (
        <p className="flex items-center gap-1 text-xs text-status-completed-text">
          <CheckCircle2 className="w-3.5 h-3.5" /> {config.confirmadoPor ?? "Confirmado"} · {fecha(config.confirmadoAt)}
        </p>
      )}
      {config?.estado === "observado" && config.observacion && (
        <p className="rounded-lg bg-red-50 p-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">
          <b>Corregir ({fecha(config.observacionAt)}):</b> {config.observacion}
          <span className="block text-xs opacity-80">
            Corrige la lista de tallas y vuelve a pedir la revisión.
          </span>
        </p>
      )}
      {config?.estado === "cambio" && (
        <p className="text-xs text-status-pending-text">
          Alguien cambió nombres, números o tallas después de que el cliente confirmó; hay que pedir la revisión otra vez.
        </p>
      )}
      {registraConfirmacion && config && config.estado !== "confirmado" && config.estado !== "sin_personas" &&
        (nota === null ? (
          <button type="button" className={`${boton} text-xs`} onClick={() => setNota("")}>
            <CheckCircle2 className="w-3.5 h-3.5" /> El cliente ya lo confirmó por otro medio
          </button>
        ) : (
          <form
            className="space-y-2 rounded-lg border border-border bg-secondary/40 p-3"
            onSubmit={(e) => {
              e.preventDefault();
              void registrar();
            }}
          >
            <label htmlFor={`nota-confirmacion-${lista.listaId}-${prenda.clave}`} className="block text-sm font-medium">
              ¿Cómo y con quién lo confirmó el cliente? *
            </label>
            <input
              id={`nota-confirmacion-${lista.listaId}-${prenda.clave}`}
              autoFocus
              required
              minLength={MIN_NOTA}
              maxLength={150}
              value={nota}
              onChange={(e) => setNota(e.target.value)}
              placeholder="Por WhatsApp con Laura"
              className="h-9 w-full rounded-md border border-border bg-card px-3 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button type="button" className={boton} disabled={registrando} onClick={() => setNota(null)}>
                Cancelar
              </button>
              <button
                type="submit"
                disabled={registrando || !notaValida}
                title={notaValida ? undefined : "Escribe cómo lo confirmó el cliente"}
                className="inline-flex items-center gap-1 rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
              >
                {registrando ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />} Registrar confirmación
              </button>
            </div>
          </form>
        ))}

      {(faltan > 0 || repetidos.size > 0) && (
        <p className="flex items-start gap-1 text-xs font-medium text-status-pending-text">
          <AlertTriangle className="w-3 h-3 mt-0.5 shrink-0" />
          {[
            faltan > 0 && `${faltan} persona(s) sin ${prenda.estampaNombre && prenda.estampaNumero ? "nombre o número" : prenda.estampaNombre ? "nombre" : "número"}`,
            repetidos.size > 0 && `número repetido: ${[...repetidos].join(", ")}`,
          ]
            .filter(Boolean)
            .join(" · ")}{" "}
          — confírmalo con el vendedor antes de producir.
        </p>
      )}

      {/* Cómo se estampa */}
      {config && <DatosEstampadoForm lista={lista} prenda={prenda} config={config} editable={editaDatos} onConfig={onConfig} />}

      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full text-sm">
          <thead className="bg-secondary/50 text-left">
            <tr>
              <th className="px-3 py-1.5 font-medium">Talla</th>
              {prenda.estampaNombre && <th className="px-3 py-1.5 font-medium">Nombre</th>}
              {prenda.estampaNumero && <th className="px-3 py-1.5 font-medium">Número</th>}
              <th className="px-3 py-1.5 font-medium">Persona</th>
            </tr>
          </thead>
          <tbody>
            {filas.map((f, i) => (
              <tr key={i} className="border-t border-border">
                <td className="px-3 py-1.5">{f.talla}</td>
                {prenda.estampaNombre && (
                  <td className="px-3 py-1.5 font-medium">{f.nombre || <span className="text-status-pending-text">Falta</span>}</td>
                )}
                {prenda.estampaNumero && (
                  <td className={`px-3 py-1.5 font-medium ${repetidos.has(f.numero) ? "text-status-pending-text" : ""}`}>
                    {f.numero || <span className="text-status-pending-text">Falta</span>}
                  </td>
                )}
                <td className="px-3 py-1.5 text-muted-foreground">
                  {f.persona}
                  {f.area ? ` · ${f.area}` : ""}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

const campo = "w-full rounded-lg border border-border bg-input-background px-2 py-1.5 text-sm";

function DatosEstampadoForm({
  lista,
  prenda,
  config,
  editable,
  onConfig,
}: {
  lista: ListaEstampado;
  prenda: ProductoLista;
  config: ConfigEstampado;
  editable: boolean;
  onConfig: (c: ConfigEstampado) => void;
}) {
  const inicial = (): Record<keyof DatosEstampado, string> => ({
    tecnica: config.tecnica ?? "",
    fuente: config.fuente ?? "",
    altoCm: config.altoCm != null ? String(config.altoCm) : "",
    posicion: config.posicion ?? "",
    color: config.color ?? "",
    notas: config.notas ?? "",
  });
  const [form, setForm] = useState(inicial);
  const [guardando, setGuardando] = useState(false);
  const clave = `${config.tecnica}|${config.fuente}|${config.altoCm}|${config.posicion}|${config.color}|${config.notas}`;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setForm(inicial()), [clave]);

  if (!editable) {
    const datos: [string, string | undefined][] = [
      ["Técnica", config.tecnica ? TECNICAS_ESTAMPADO[config.tecnica] : undefined],
      ["Fuente", config.fuente],
      ["Alto", config.altoCm != null ? `${config.altoCm} cm` : undefined],
      ["Posición", config.posicion],
      ["Color", config.color],
      ["Notas", config.notas],
    ];
    const con = datos.filter(([, v]) => v);
    return con.length ? (
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-3">
        {con.map(([k, v]) => (
          <div key={k}>
            <dt className="text-xs text-muted-foreground">{k}</dt>
            <dd className="font-medium">{v}</dd>
          </div>
        ))}
      </dl>
    ) : (
      <p className="text-xs text-muted-foreground">Diseño aún no indica cómo se estampa.</p>
    );
  }

  const cambiado = JSON.stringify(form) !== JSON.stringify(inicial());
  const guardar = async () => {
    const alto = form.altoCm.trim() ? Number(form.altoCm.replace(",", ".")) : undefined;
    if (alto != null && (!Number.isFinite(alto) || alto < 0.5 || alto > 40)) {
      toast.error("El alto debe estar entre 0.5 y 40 cm");
      return;
    }
    setGuardando(true);
    try {
      onConfig(
        await guardarDatosEstampado(lista.listaId, prenda.clave, {
          tecnica: (form.tecnica || undefined) as TecnicaEstampado | undefined,
          fuente: form.fuente.trim() || undefined,
          altoCm: alto,
          posicion: form.posicion.trim() || undefined,
          color: form.color.trim() || undefined,
          notas: form.notas.trim() || undefined,
        })
      );
      toast.success("Datos del estampado guardados");
    } catch (e: any) {
      toast.error("No se pudo guardar", { description: e?.message });
    } finally {
      setGuardando(false);
    }
  };

  const set = (k: keyof DatosEstampado) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      <label className="text-xs text-muted-foreground">
        Técnica
        <select className={campo} value={form.tecnica} onChange={set("tecnica")}>
          <option value="">—</option>
          {Object.entries(TECNICAS_ESTAMPADO).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </label>
      <label className="text-xs text-muted-foreground">
        Fuente
        <input className={campo} maxLength={60} value={form.fuente} onChange={set("fuente")} placeholder="Arial Black" />
      </label>
      <label className="text-xs text-muted-foreground">
        Alto de la letra (cm)
        <input className={campo} inputMode="decimal" maxLength={4} value={form.altoCm} onChange={set("altoCm")} placeholder="2.5" />
      </label>
      <label className="text-xs text-muted-foreground">
        Posición
        <input className={campo} maxLength={80} value={form.posicion} onChange={set("posicion")} placeholder="Pecho derecho" />
      </label>
      <label className="text-xs text-muted-foreground">
        Color
        <input className={campo} maxLength={60} value={form.color} onChange={set("color")} placeholder="Hilo blanco 1801" />
      </label>
      <label className="text-xs text-muted-foreground">
        Notas
        <input className={campo} maxLength={300} value={form.notas} onChange={set("notas")} placeholder="Centrado sobre la bolsa" />
      </label>
      {cambiado && (
        <div className="col-span-full flex justify-end">
          <button type="button" className={boton} disabled={guardando} onClick={guardar}>
            {guardando && <Loader2 className="w-4 h-4 animate-spin" />} Guardar datos del estampado
          </button>
        </div>
      )}
    </div>
  );
}
