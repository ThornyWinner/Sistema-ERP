/**
 * ListaTallasDetalle.tsx — Una lista de tallas del cliente (ruta /tallas/:id).
 *
 *  - Enlace para el cliente: copiar o mandarlo por WhatsApp con el mensaje armado.
 *  - Concentrado: piezas por prenda y talla (lo que va a la orden), y quién no eligió.
 *  - Respuestas: una fila por persona; el vendedor puede capturar, corregir o borrar.
 *  - Crear orden: abre el formulario con una partida por prenda y talla. Al guardarla,
 *    la lista queda ligada a la orden y se cierra (ya no acepta respuestas).
 *  - Nombre y número a estampar (sql/diseno_archivos_estampado.sql): se ven junto a la
 *    talla, se avisa si un número se repite y se descarga el CSV por prenda para Diseño.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useCambiosEnVivo } from "../../lib/enVivo";
import { Link, useNavigate, useParams } from "react-router";
import { toast } from "sonner";
import {
  ArrowLeft,
  ClipboardList,
  Copy,
  Download,
  History,
  Loader2,
  Lock,
  LockOpen,
  MessageCircle,
  Pencil,
  Plus,
  Trash2,
  Users,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "../../components/Card";
import { Button } from "../../components/ui/button";
import NuevaOrdenMultiProducto from "../../components/NuevaOrdenMultiProducto";
import ListaTallasDialog from "../../components/tallas/ListaTallasDialog";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../../components/ui/dialog";
import { useAuth } from "../../context/AuthContext";
import { useErpData } from "../../context/ErpDataContext";
import type { Orden } from "../../data/modelo";
import { hasPermission } from "../../utils/permissions";
import { copiarTexto } from "../../lib/contacto";
import { formatFecha, hoyISO } from "../../lib/fechas";
import {
  actualizarLista,
  capturaDesdeLista,
  cargarLista,
  cargarRespuestas,
  concentrado,
  eliminarLista,
  eliminarRespuesta,
  enlaceTallas,
  guardarRespuesta,
  mensajeInvitacion,
  precargarDesdePadron,
  type ListaTallas,
  type RespuestaTallas,
} from "../../lib/listasTallas";
import { confirmar } from "../../components/Confirmar";
import { csvPrenda, descargarTexto, filasPrenda, nombreArchivoCsv, numerosRepetidos, pideEstampado } from "../../lib/estampado";

export default function ListaTallasDetalle() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { crearOrden } = useErpData();
  const [lista, setLista] = useState<ListaTallas | null>(null);
  const [respuestas, setRespuestas] = useState<RespuestaTallas[]>([]);
  const [cargando, setCargando] = useState(true);
  const [editando, setEditando] = useState(false);
  const [capturando, setCapturando] = useState<RespuestaTallas | "nueva" | null>(null);
  const [creandoOrden, setCreandoOrden] = useState(false);
  const [precargando, setPrecargando] = useState(false);

  const cargar = useCallback(async () => {
    try {
      const [l, r] = await Promise.all([cargarLista(id), cargarRespuestas(id)]);
      setLista(l);
      setRespuestas(r);
    } catch (e) {
      toast.error("No se pudo cargar la lista", { description: (e as Error).message });
    } finally {
      setCargando(false);
    }
  }, [id]);

  // En vivo: lo que otros cambian se ve sin recargar (sql/sistema_en_vivo.sql).
  useCambiosEnVivo("lista-tallas", [{ tabla: "listas_tallas" }, { tabla: "listas_tallas_respuestas" }, { tabla: "estampado_prendas" }], () => void cargar());
  useEffect(() => {
    void cargar();
  }, [cargar]);

  const resumen = useMemo(() => (lista ? concentrado(lista, respuestas) : []), [lista, respuestas]);
  const captura = useMemo(() => (creandoOrden && lista ? capturaDesdeLista(lista, respuestas) : null), [creandoOrden, lista, respuestas]);
  // Datos del formulario de edición (memorizados: un objeto nuevo reiniciaría lo que se escribe).
  const inicialEdicion = useMemo(
    () =>
      lista
        ? {
            clienteNombre: lista.clienteNombre,
            titulo: lista.titulo,
            instrucciones: lista.instrucciones ?? "",
            cierra: lista.cierra ?? "",
            productos: lista.productos,
          }
        : undefined,
    [lista]
  );

  if (cargando) return <div className="p-6 text-sm text-muted-foreground">Cargando…</div>;
  if (!lista) {
    return (
      <div className="p-6 text-center space-y-3">
        <h2>Lista no encontrada</h2>
        <Link to="/tallas" className="text-primary hover:underline">
          Volver a las listas
        </Link>
      </div>
    );
  }

  // Edita el dueño de la lista o el admin primario (la BD aplica lo mismo).
  const puedeEditar = user?.rol === "admin_primario" || lista.vendedorId === user?.id;
  const puedeCrearOrden = puedeEditar && !!user && hasPermission(user.rol, "/ordenes", "canCreate") && !lista.ordenId;
  const enlace = enlaceTallas(lista.token);
  const vencida = !!lista.cierra && lista.cierra < hoyISO();
  const piezas = resumen.reduce((s, c) => s + c.total, 0);

  const cambiarEstado = async () => {
    try {
      await actualizarLista(lista.id, { estado: lista.estado === "abierta" ? "cerrada" : "abierta" });
      await cargar();
    } catch (e) {
      toast.error("No se pudo cambiar la lista", { description: (e as Error).message });
    }
  };

  const borrarLista = async () => {
    if (
      !(await confirmar({
        titulo: `¿Borrar la lista "${lista.titulo}"?`,
        mensaje: `Se borran también sus ${respuestas.length} respuestas y el enlace deja de funcionar. No se puede deshacer.`,
        confirmar: "Borrar lista",
        peligro: true,
      }))
    )
      return;
    try {
      await eliminarLista(lista.id);
      toast.success("Lista borrada");
      navigate("/tallas");
    } catch (e) {
      toast.error("No se pudo borrar", { description: (e as Error).message });
    }
  };

  const porConfirmar = respuestas.filter((r) => r.precargada).length;

  /** Agrega a la lista a las personas del padrón del cliente con la talla que tenían. */
  const precargar = async () => {
    if (
      !(await confirmar({
        titulo: "¿Precargar desde el padrón?",
        mensaje:
          `Se agregan las personas de ${lista.clienteNombre} que ya capturaron en listas anteriores, con su talla de cada prenda. ` +
          "Quedan «por confirmar»: desde el enlace cada quien confirma o cambia la suya. Las que ya están en esta lista no se tocan.",
        confirmar: "Precargar",
      }))
    )
      return;
    setPrecargando(true);
    try {
      const { agregadas, sinCoincidencia } = await precargarDesdePadron(lista.id);
      if (agregadas === 0) {
        toast.info("No se agregó a nadie", {
          description: sinCoincidencia
            ? `${sinCoincidencia} persona(s) del padrón no tienen talla de estas prendas.`
            : "El padrón de este cliente está vacío o todos ya están en la lista.",
        });
      } else {
        toast.success(`${agregadas} persona(s) precargadas`, {
          description: sinCoincidencia ? `${sinCoincidencia} sin talla de estas prendas no se agregaron.` : "Manda el enlace para que confirmen.",
        });
      }
      await cargar();
    } catch (e) {
      toast.error("No se pudo precargar", { description: (e as Error).message });
    } finally {
      setPrecargando(false);
    }
  };

  const borrarRespuesta = async (r: RespuestaTallas) => {
    if (!(await confirmar({ titulo: `¿Quitar a ${r.nombre} de la lista?`, mensaje: "Se borran las tallas que capturó.", confirmar: "Quitar", peligro: true }))) return;
    try {
      await eliminarRespuesta(r.id);
      await cargar();
    } catch (e) {
      toast.error("No se pudo quitar", { description: (e as Error).message });
    }
  };

  const guardarOrden = async (orden: Orden): Promise<boolean> => {
    try {
      const { id: ordenId, folio } = await crearOrden(orden);
      try {
        await actualizarLista(lista.id, { estado: "cerrada", ordenId });
      } catch {
        // La orden ya quedó; ligarla a la lista es secundario.
      }
      toast.success("Orden creada", { description: `${folio} - ${orden.cliente}` });
      setCreandoOrden(false);
      navigate(`/ordenes/${ordenId}`);
      return true;
    } catch (e) {
      toast.error("No se pudo crear la orden", { description: (e as Error)?.message, duration: 10000 });
      return false;
    }
  };

  return (
    <div className="p-6 space-y-6">
      <div className="flex flex-wrap items-center gap-4">
        <Link to="/tallas" className="p-2 hover:bg-secondary rounded-lg transition-colors" aria-label="Volver">
          <ArrowLeft className="w-5 h-5" />
        </Link>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-3 flex-wrap">
            <h1 className="truncate">{lista.titulo}</h1>
            <span
              className={`px-2.5 py-1 rounded-full text-xs font-medium ${
                lista.estado === "abierta" && !vencida
                  ? "bg-status-completed-bg text-status-completed-text"
                  : "bg-secondary text-muted-foreground"
              }`}
            >
              {lista.estado === "cerrada" ? "Cerrada" : vencida ? "Fecha límite vencida" : "Abierta"}
            </span>
          </div>
          <p className="text-muted-foreground mt-1">
            {lista.clienteNombre}
            {lista.cierra && ` · límite ${formatFecha(lista.cierra)}`}
            {lista.vendedor && user?.rol !== "vendedor" && ` · ${lista.vendedor}`}
          </p>
        </div>
        {puedeCrearOrden && (
          <Button
            onClick={async () => {
              if (
                porConfirmar > 0 &&
                !(await confirmar({
                  titulo: `${porConfirmar} persona(s) aún no confirman su talla`,
                  mensaje: "Sus tallas son las de su pedido anterior y entran así en la orden. ¿Crear la orden de todos modos?",
                  confirmar: "Crear orden",
                }))
              )
                return;
              setCreandoOrden(true);
            }}
            disabled={piezas === 0}
          >
            <ClipboardList className="w-4 h-4" />
            Crear orden ({piezas} pzs)
          </Button>
        )}
        {lista.ordenId && (
          <Button variant="outline" onClick={() => navigate(`/ordenes/${lista.ordenId}`)}>
            <ClipboardList className="w-4 h-4" />
            Ver orden {lista.ordenFolio ?? ""}
          </Button>
        )}
        {puedeEditar && (
          <>
            <Button variant="outline" onClick={() => setEditando(true)}>
              <Pencil className="w-4 h-4" />
              Editar
            </Button>
            <Button variant="outline" onClick={cambiarEstado}>
              {lista.estado === "abierta" ? <Lock className="w-4 h-4" /> : <LockOpen className="w-4 h-4" />}
              {lista.estado === "abierta" ? "Cerrar" : "Reabrir"}
            </Button>
          </>
        )}
      </div>

      {lista.estado === "abierta" && (
        <Card>
          <CardContent className="p-4 flex flex-wrap items-center gap-3">
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium">Enlace para el cliente</p>
              <p className="text-xs text-muted-foreground break-all">{enlace}</p>
            </div>
            <Button variant="outline" onClick={() => copiarTexto(enlace, "Enlace")}>
              <Copy className="w-4 h-4" /> Copiar
            </Button>
            <Button
              variant="outline"
              onClick={() =>
                window.open(`https://wa.me/?text=${encodeURIComponent(mensajeInvitacion(lista, user?.nombre ?? ""))}`, "_blank", "noopener")
              }
            >
              <MessageCircle className="w-4 h-4" /> WhatsApp
            </Button>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Concentrado ({piezas} piezas)</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {resumen.map((c) => (
            <div key={c.producto.clave}>
              <div className="flex items-baseline justify-between gap-2 mb-2">
                <p className="font-medium">
                  {c.producto.nombre}
                  {c.producto.color && <span className="text-muted-foreground font-normal"> · {c.producto.color}</span>}
                </p>
                <p className="text-sm text-muted-foreground">
                  {c.total} pzs{c.sinTalla > 0 && ` · ${c.sinTalla} sin elegir`}
                </p>
              </div>
              {pideEstampado(c.producto) && <EstampadoPrenda lista={lista} respuestas={respuestas} clave={c.producto.clave} />}
              <div className="flex flex-wrap gap-2">
                {c.porTalla.map((x) => (
                  <div
                    key={x.talla}
                    className={`min-w-14 text-center rounded-lg border px-2 py-1 ${x.piezas ? "border-primary/40 bg-primary/5" : "border-border opacity-60"}`}
                  >
                    <p className="text-xs text-muted-foreground">{x.talla}</p>
                    <p className="font-semibold">{x.piezas}</p>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2">
              <Users className="w-5 h-5" /> Respuestas ({respuestas.length})
              {porConfirmar > 0 && (
                <span className="text-sm font-normal text-muted-foreground">· {porConfirmar} por confirmar</span>
              )}
            </CardTitle>
            {puedeEditar && !lista.ordenId && (
              <div className="flex flex-wrap gap-2">
                {lista.estado === "abierta" && lista.clienteId && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void precargar()}
                    disabled={precargando}
                    title="Agrega a las personas de este cliente con las tallas de sus listas anteriores"
                  >
                    {precargando ? <Loader2 className="w-4 h-4 animate-spin" /> : <History className="w-4 h-4" />} Precargar del padrón
                  </Button>
                )}
                <Button variant="outline" size="sm" onClick={() => setCapturando("nueva")}>
                  <Plus className="w-4 h-4" /> Capturar persona
                </Button>
              </div>
            )}
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {respuestas.length === 0 ? (
            <p className="p-6 text-center text-sm text-muted-foreground">
              Aún no responde nadie. Manda el enlace al contacto del cliente.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-secondary/50 text-left">
                  <tr>
                    <th className="px-4 py-2 font-medium">Nombre</th>
                    <th className="px-4 py-2 font-medium">Área</th>
                    {lista.productos.map((p) => (
                      <th key={p.clave} className="px-4 py-2 font-medium whitespace-nowrap">
                        {p.nombre}
                      </th>
                    ))}
                    <th className="px-4 py-2 font-medium">Comentarios</th>
                    {puedeEditar && <th className="px-4 py-2" />}
                  </tr>
                </thead>
                <tbody>
                  {respuestas.map((r) => (
                    <tr key={r.id} className="border-t border-border">
                      <td className="px-4 py-2 font-medium whitespace-nowrap">
                        {r.nombre}
                        {r.precargada && (
                          <span
                            className="ml-2 inline-flex px-2 py-0.5 rounded-full text-xs font-medium bg-status-pending-bg text-status-pending-text"
                            title="Se copió del padrón; falta que la persona la confirme desde el enlace"
                          >
                            Por confirmar
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2 text-muted-foreground">{r.area ?? "—"}</td>
                      {lista.productos.map((p) => (
                        <td key={p.clave} className="px-4 py-2">
                          {r.tallas[p.clave] ?? <span className="text-muted-foreground">—</span>}
                          {(r.estampado?.[p.clave]?.nombre || r.estampado?.[p.clave]?.numero) && (
                            <span className="block text-xs text-muted-foreground whitespace-nowrap">
                              {[r.estampado[p.clave]?.nombre, r.estampado[p.clave]?.numero && `#${r.estampado[p.clave]?.numero}`]
                                .filter(Boolean)
                                .join(" ")}
                            </span>
                          )}
                        </td>
                      ))}
                      <td className="px-4 py-2 text-muted-foreground">{r.notas ?? ""}</td>
                      {puedeEditar && (
                        <td className="px-4 py-2 whitespace-nowrap text-right">
                          <button onClick={() => setCapturando(r)} className="p-1.5 rounded hover:bg-secondary" aria-label={`Editar a ${r.nombre}`}>
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => void borrarRespuesta(r)}
                            className="p-1.5 rounded hover:bg-secondary text-red-600 dark:text-red-400"
                            aria-label={`Quitar a ${r.nombre}`}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {puedeEditar && (
        <div>
          <button onClick={borrarLista} className="text-sm text-red-600 dark:text-red-400 hover:underline">
            Borrar esta lista
          </button>
        </div>
      )}

      <ListaTallasDialog
        open={editando}
        onClose={() => setEditando(false)}
        inicial={inicialEdicion}
        onGuardar={async (l) => {
          try {
            await actualizarLista(lista.id, l);
            toast.success("Lista actualizada");
            await cargar();
            return true;
          } catch (e) {
            toast.error("No se pudo guardar", { description: (e as Error).message });
            return false;
          }
        }}
      />

      {capturando && (
        <CapturaManualDialog
          lista={lista}
          respuesta={capturando === "nueva" ? null : capturando}
          onClose={() => setCapturando(null)}
          onGuardada={async () => {
            setCapturando(null);
            await cargar();
          }}
        />
      )}

      {puedeCrearOrden && (
        <NuevaOrdenMultiProducto
          isOpen={creandoOrden}
          onClose={() => setCreandoOrden(false)}
          onSubmit={guardarOrden}
          inicial={captura}
          titulo={`Orden con tallas — ${lista.clienteNombre}`}
        />
      )}
    </div>
  );
}

/** El vendedor captura (o corrige) las tallas de una persona. */
function CapturaManualDialog({
  lista,
  respuesta,
  onClose,
  onGuardada,
}: {
  lista: ListaTallas;
  respuesta: RespuestaTallas | null;
  onClose: () => void;
  onGuardada: () => void | Promise<void>;
}) {
  const [nombre, setNombre] = useState(respuesta?.nombre ?? "");
  const [area, setArea] = useState(respuesta?.area ?? "");
  const [notas, setNotas] = useState(respuesta?.notas ?? "");
  const [tallas, setTallas] = useState<Record<string, string>>(respuesta?.tallas ?? {});
  const [estampado, setEstampado] = useState<Record<string, { nombre?: string; numero?: string }>>(respuesta?.estampado ?? {});
  const [guardando, setGuardando] = useState(false);

  const guardar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (nombre.trim().length < 2) {
      toast.error("Escribe el nombre");
      return;
    }
    if (!Object.values(tallas).some(Boolean)) {
      toast.error("Elige al menos una talla");
      return;
    }
    const numeroMal = lista.productos.find((p) => tallas[p.clave] && p.estampaNumero && estampado[p.clave]?.numero && !/^[0-9]{1,3}$/.test(estampado[p.clave]!.numero!.trim()));
    if (numeroMal) {
      toast.error(`El número de ${numeroMal.nombre} debe ser de 1 a 3 dígitos`);
      return;
    }
    setGuardando(true);
    try {
      await guardarRespuesta(lista.id, { nombre, area, tallas, notas, estampado }, respuesta?.id);
      await onGuardada();
    } catch (err) {
      toast.error("No se pudo guardar", { description: (err as Error).message });
    } finally {
      setGuardando(false);
    }
  };

  const claseCampo =
    "w-full px-3 py-2 bg-input-background border border-border rounded-lg focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 text-sm";

  return (
    <Dialog open onOpenChange={(o) => !o && !guardando && onClose()}>
      <DialogContent className="sm:max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{respuesta ? "Corregir tallas" : "Capturar persona"}</DialogTitle>
          <DialogDescription>{lista.titulo}</DialogDescription>
        </DialogHeader>
        <form onSubmit={guardar} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium mb-1" htmlFor="cm-nombre">
                Nombre *
              </label>
              <input id="cm-nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} className={claseCampo} maxLength={120} />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1" htmlFor="cm-area">
                Área
              </label>
              <input id="cm-area" value={area} onChange={(e) => setArea(e.target.value)} className={claseCampo} maxLength={120} />
            </div>
          </div>
          {lista.productos.map((p) => (
            <div key={p.clave}>
              <label className="block text-sm font-medium mb-1" htmlFor={`cm-${p.clave}`}>
                {p.nombre}
                {p.color && <span className="text-muted-foreground font-normal"> · {p.color}</span>}
              </label>
              <select
                id={`cm-${p.clave}`}
                value={tallas[p.clave] ?? ""}
                onChange={(e) => setTallas({ ...tallas, [p.clave]: e.target.value })}
                className={claseCampo}
              >
                <option value="">No la usa</option>
                {p.tallas.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
              {tallas[p.clave] && pideEstampado(p) && (
                <div className="mt-2 grid grid-cols-3 gap-2">
                  {p.estampaNombre && (
                    <input
                      value={estampado[p.clave]?.nombre ?? ""}
                      onChange={(e) => setEstampado({ ...estampado, [p.clave]: { ...estampado[p.clave], nombre: e.target.value } })}
                      className={`${claseCampo} ${p.estampaNumero ? "col-span-2" : "col-span-3"}`}
                      maxLength={20}
                      placeholder="Nombre a estampar"
                      aria-label={`Nombre a estampar en ${p.nombre}`}
                    />
                  )}
                  {p.estampaNumero && (
                    <input
                      value={estampado[p.clave]?.numero ?? ""}
                      onChange={(e) =>
                        setEstampado({ ...estampado, [p.clave]: { ...estampado[p.clave], numero: e.target.value.replace(/\D/g, "").slice(0, 3) } })
                      }
                      className={claseCampo}
                      inputMode="numeric"
                      maxLength={3}
                      placeholder="Número"
                      aria-label={`Número en ${p.nombre}`}
                    />
                  )}
                </div>
              )}
            </div>
          ))}
          <div>
            <label className="block text-sm font-medium mb-1" htmlFor="cm-notas">
              Comentarios
            </label>
            <input id="cm-notas" value={notas} onChange={(e) => setNotas(e.target.value)} className={claseCampo} maxLength={300} />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={onClose} className="px-4 py-2 bg-secondary rounded-lg hover:bg-secondary/80 text-sm">
              Cancelar
            </button>
            <button
              type="submit"
              disabled={guardando}
              className="px-4 py-2 bg-primary text-primary-foreground rounded-lg hover:bg-primary/90 text-sm disabled:opacity-50"
            >
              {guardando ? "Guardando…" : "Guardar"}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Nombres y números de una prenda: faltantes, repetidos y CSV para Diseño. */
function EstampadoPrenda({ lista, respuestas, clave }: { lista: ListaTallas; respuestas: RespuestaTallas[]; clave: string }) {
  const prenda = lista.productos.find((p) => p.clave === clave)!;
  const filas = filasPrenda(
    { personas: respuestas.map((r) => ({ ...r, estampado: r.estampado ?? {} })) },
    prenda
  );
  const faltan = filas.filter((f) => (prenda.estampaNombre && !f.nombre) || (prenda.estampaNumero && !f.numero)).length;
  const repetidos = numerosRepetidos(filas);
  return (
    <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
      <span className="text-muted-foreground">
        {[prenda.estampaNombre && "nombre", prenda.estampaNumero && "número"].filter(Boolean).join(" y ")} a estampar
        {faltan > 0 && <span className="text-status-pending-text font-medium"> · {faltan} sin capturar</span>}
        {repetidos.size > 0 && <span className="text-status-pending-text font-medium"> · número repetido: {[...repetidos].join(", ")}</span>}
      </span>
      {filas.length > 0 && (
        <button
          type="button"
          onClick={() => descargarTexto(nombreArchivoCsv(lista.ordenFolio ?? lista.titulo, prenda), csvPrenda(prenda, filas))}
          className="inline-flex items-center gap-1 rounded border border-border px-2 py-0.5 hover:bg-secondary"
        >
          <Download className="w-3 h-3" /> CSV para Diseño
        </button>
      )}
    </div>
  );
}
