/**
 * HojaDisenoOrden.tsx — La orden vista por Diseño (ruta /talleres/diseno/orden/:id).
 *
 * Es la versión en pantalla de la hoja que antes llegaba en Excel: una fila por prenda con
 * CANTIDAD · PRENDA · LOGOTIPO · MODELO · INDICACIÓN (tallas) · VENDEDOR · PROCESO, y nada
 * de precios, pagos ni datos de contacto del cliente.
 *
 * Las partidas de la misma prenda y color (una por talla o por corte) se juntan en una
 * sola fila con su tabla de tallas por corte y manga (Dama / Caballero · Manga larga…).
 * Por cada prenda se muestra:
 *  - el boceto más reciente (o el aprobado) y los logos ligados de la biblioteca;
 *  - lo que pidió el vendedor: solicitud de diseño, colores, personalización, notas de la
 *    partida, ficha técnica y archivos de referencia del cliente;
 *  - el proceso: en qué va el diseño, el diseñador asignado, la ruta de talleres, errores
 *    abiertos reportados por los talleres y si faltan archivos finales.
 * Al final, los nombres y números a estampar (lista de tallas ligada a la orden).
 *
 * Debajo del título de cada prenda está su mesa de trabajo (components/disenos/useMesaDiseno.tsx,
 * la misma lógica del tablero): la acción que toca, el cronómetro y todas las herramientas
 * (solicitud, logos, ficha, archivos finales, comparar, conversación, nombres y números,
 * plantillas, calcular bordado, maqueta, nueva versión…). El tablero solo muestra el paso.
 * Lo pueden abrir quienes ven el tablero de Diseño (misma regla de permisos por prefijo).
 */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router";
import {
  AlertTriangle,
  ArrowLeft,
  CalendarDays,
  CheckCircle2,
  Circle,
  Download,
  ExternalLink,
  FileText,
  ImageOff,
  LayoutGrid,
  Loader2,
  Paperclip,
  Printer,
  Shirt,
  UserRound,
} from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { useErpData } from "../../context/ErpDataContext";
import { Card, CardContent, CardHeader, CardTitle } from "../../components/Card";
import { Button } from "../../components/ui/button";
import BocetoMiniatura from "../../components/disenos/BocetoMiniatura";
import CalificacionDiseno from "../../components/disenos/CalificacionDiseno";
import LogoMiniatura from "../../components/disenos/LogoMiniatura";
import { ESTADO_PROPUESTA, textoRespuesta, type PropuestaDiseno } from "../../lib/disenos";
import { TECNICAS, resumenMedidas, type LogoCliente } from "../../lib/logosCliente";
import {
  CALIDADES,
  FALTANTES,
  cargarReferencias,
  enlaceReferencia,
  type ReferenciaDiseno,
  type SolicitudDiseno,
} from "../../lib/solicitudDiseno";
import { cargarFicha, type FichaTecnica } from "../../lib/fichaTecnica";
import { cargarDirectorio } from "../../lib/notificaciones";
import { NOMBRE_TALLER_ERROR, textoTipoError, type ErrorDiseno } from "../../lib/erroresDiseno";
import { talleresSinArchivoFinal, textoTalleres } from "../../lib/archivosProduccion";
import {
  cargarEstampadoOrden,
  csvPrenda,
  descargarTexto,
  filasPrenda,
  nombreArchivoCsv,
  numerosRepetidos,
  pideEstampado,
  ESTADO_ESTAMPADO,
  TECNICAS_ESTAMPADO,
  imprimirHojaEstampado,
  type ListaEstampado,
} from "../../lib/estampado";
import EstampadoDialog from "../../components/disenos/EstampadoDialog";
import { SEMAFORO, diasParaEntrega, semaforoEntrega } from "../../lib/asignacionDiseno";
import { formatFecha } from "../../lib/fechas";
import { estadoGrupoDiseno, gruposDisenoOrden, primeroConDatos, todosDelGrupo } from "../../lib/grupoDiseno";
import { puedeAbrirRuta } from "../../utils/permissions";
import { useCambiosEnVivo } from "../../lib/enVivo";
import { useMesaDiseno, type ItemMesa } from "../../components/disenos/useMesaDiseno";
import type { Orden, ProductoOrden, Taller } from "../../data/modelo";

const TALLER_TEXTO: Record<Taller, string> = {
  diseno: "Diseño",
  sublimacion: "Sublimación",
  corte: "Corte",
  costura: "Costura",
  bordado: "Bordado",
};

const LUGAR_BORDADO: Record<string, string> = {
  bolsillo: "Bolsillo",
  espalda: "Espalda",
  frente: "Frente",
  personalizado: "Personalizado",
};

const norm = (s: string | undefined) => (s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();

// ---------------------------------------------------------------- tallas

/** Orden natural de tallas: letras de chica a grande, luego números de menor a mayor. */
const ORDEN_LETRAS = ["xxs", "xs", "ch", "s", "m", "md", "l", "g", "xl", "eg", "xxl", "2xl", "xxxl", "3xl", "4xl", "5xl", "6xl"];
function pesoTalla(t: string): [number, number, string] {
  const k = norm(t).replace(/\s+/g, "");
  const i = ORDEN_LETRAS.indexOf(k);
  if (i >= 0) return [0, i, k];
  const n = parseFloat(k);
  if (!isNaN(n)) return [1, n, k];
  return [2, 0, k];
}
const compararTallas = (a: string, b: string) => {
  const [ga, na, ta] = pesoTalla(a);
  const [gb, nb, tb] = pesoTalla(b);
  return ga - gb || na - nb || ta.localeCompare(tb);
};

interface FilaTallas {
  /** «Dama · Manga larga», o "" si la partida no tiene corte ni manga. */
  etiqueta: string;
  piezas: Map<string, number>;
  total: number;
}

// ---------------------------------------------------------------- agrupación

interface Prenda {
  clave: string;
  nombre: string;
  color: string;
  marca?: string;
  tipoPrenda: string;
  partidas: ProductoOrden[];
  total: number;
  tallas: string[];
  filas: FilaTallas[];
  /** Partida que lleva el diseño (la del boceto más reciente; si no hay, la primera). */
  principal: ProductoOrden;
}

/** Junta las partidas que pasan por Diseño por prenda + color (misma regla que el tablero y la BD). */
function agruparPrendas(orden: Orden, propuestas: Map<string, PropuestaDiseno[]>): Prenda[] {
  return gruposDisenoOrden(orden, (id) => (propuestas.get(id)?.length ?? 0) > 0).map(({ clave, miembros, principal }) => {
    const partidas = miembros.filter((m) => m.cantidad > 0);
    const filas = new Map<string, FilaTallas>();
    const tallas = new Set<string>();
    for (const p of partidas) {
      const etiqueta = [p.corte, p.manga && `Manga ${p.manga.toLowerCase()}`].filter(Boolean).join(" · ");
      const fila = filas.get(etiqueta) ?? { etiqueta, piezas: new Map(), total: 0 };
      const talla = p.talla?.trim() || "Sin talla";
      tallas.add(talla);
      fila.piezas.set(talla, (fila.piezas.get(talla) ?? 0) + p.cantidad);
      fila.total += p.cantidad;
      filas.set(etiqueta, fila);
    }
    const base = principal;
    return {
      clave,
      nombre: base.nombre,
      color: base.color,
      marca: base.marca,
      tipoPrenda: base.tipoPrenda,
      partidas: miembros,
      total: partidas.reduce((s, p) => s + p.cantidad, 0),
      tallas: [...tallas].sort(compararTallas),
      filas: [...filas.values()].sort((a, b) => a.etiqueta.localeCompare(b.etiqueta, "es")),
      principal,
    };
  });
}

/** Ids del grupo con la principal primero. */
const idsPrenda = (p: Prenda) => [p.principal.id, ...p.partidas.filter((x) => x.id !== p.principal.id).map((x) => x.id)];

// ---------------------------------------------------------------- proceso

interface Proceso {
  texto: string;
  clase: string;
}

function procesoDe(p: ProductoOrden, versiones: PropuestaDiseno[], sol?: SolicitudDiseno): Proceso {
  const estado = p.progreso.diseno || "pending";
  const ultima = versiones[0];
  if (estado === "completed") return { texto: "Diseño terminado", clase: "bg-status-completed-bg text-status-completed-text" };
  if (estado === "pending" && (sol?.faltantes.length ?? 0) > 0)
    return { texto: "Falta información del cliente", clase: "bg-secondary text-foreground" };
  if (!ultima) return { texto: "Por diseñar (sin boceto)", clase: "bg-status-pending-bg text-status-pending-text" };
  if (ultima.estado === "aprobada")
    return { texto: "Aprobado · preparar producción", clase: "bg-status-completed-bg text-status-completed-text" };
  return { texto: ESTADO_PROPUESTA[ultima.estado].texto, clase: ESTADO_PROPUESTA[ultima.estado].clase };
}

// ---------------------------------------------------------------- página

export default function HojaDisenoOrden() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { ordenes, loading } = useErpData();
  const orden = ordenes.find((o) => o.id === id);

  // Mesa de trabajo de Diseño de esta orden (lo mismo que hacía el tablero): bocetos, logos,
  // solicitudes, archivos finales, errores, conversación y todos los diálogos.
  const [recargaReferencias, setRecargaReferencias] = useState(0);
  const deLaOrden = useMemo(() => (orden ? [orden] : []), [orden]);
  const mesa = useMesaDiseno(deLaOrden, {
    canal: "hoja-diseno-trabajo",
    ordenId: id,
    // «Partir de un diseño anterior» copia el diseño a las referencias del producto.
    onReferencias: () => setRecargaReferencias((n) => n + 1),
    onEstampado: () => setRecargaEstampado((n) => n + 1),
  });
  const { propuestas, logosOrden: logos, solicitudes, archivosFinales: archivos, erroresTaller: errores, nombreDisenador } = mesa;

  // El diseñador no puede leer la tabla de usuarios (RLS), así que la orden llega sin el
  // nombre del vendedor; se busca en el directorio (solo usuarios activos).
  const [vendedorDirectorio, setVendedorDirectorio] = useState<string | null>(null);
  const vendedorId = orden?.vendedorId ?? "";
  const vendedorConocido = !!orden && orden.vendedor !== "Sin asignar";
  useEffect(() => {
    setVendedorDirectorio(null);
    if (!vendedorId || vendedorConocido) return;
    let vigente = true;
    cargarDirectorio()
      .then((d) => {
        if (vigente) setVendedorDirectorio(d.find((u) => u.id === vendedorId)?.nombre ?? "Usuario inactivo");
      })
      .catch(() => {
        if (vigente) setVendedorDirectorio("No disponible");
      });
    return () => {
      vigente = false;
    };
  }, [vendedorId, vendedorConocido]);

  const prendas = useMemo(() => (orden ? agruparPrendas(orden, propuestas.porDetalle) : []), [orden, propuestas.porDetalle]);

  // Fichas técnicas y referencias del cliente de la partida principal de cada prenda.
  const principales = useMemo(() => prendas.map((p) => p.principal.id).join(","), [prendas]);
  const [fichas, setFichas] = useState<Map<string, FichaTecnica>>(new Map());
  const [referencias, setReferencias] = useState<Map<string, ReferenciaDiseno[]>>(new Map());
  useEffect(() => {
    const ids = principales ? principales.split(",") : [];
    if (!ids.length) return;
    let vigente = true;
    void Promise.all(
      ids.map(async (d) => {
        const [f, r] = await Promise.all([cargarFicha(d).catch(() => null), cargarReferencias(d).catch(() => [])]);
        return [d, f, r] as const;
      })
    ).then((res) => {
      if (!vigente) return;
      setFichas(new Map(res.filter(([, f]) => f).map(([d, f]) => [d, f!])));
      setReferencias(new Map(res.map(([d, , r]) => [d, r])));
    });
    return () => {
      vigente = false;
    };
  }, [principales, recargaReferencias]);

  // Nombres y números a estampar (listas de tallas ligadas a la orden).
  const [estampado, setEstampado] = useState<ListaEstampado[] | null>(null);
  const [recargaEstampado, setRecargaEstampado] = useState(0);
  const [editandoEstampado, setEditandoEstampado] = useState(false);
  useEffect(() => {
    if (!id) return;
    let vigente = true;
    cargarEstampadoOrden(id)
      .then((l) => vigente && setEstampado(l))
      .catch(() => vigente && setEstampado([]));
    return () => {
      vigente = false;
    };
  }, [id, recargaEstampado]);

  // En vivo: referencias y nombres que otros cambian se ven sin recargar; bocetos, logos,
  // solicitudes, archivos y errores los sigue la mesa de trabajo (sql/sistema_en_vivo.sql).
  useCambiosEnVivo(
    "hoja-diseno",
    [{ tabla: "referencias_diseno" }, { tabla: "listas_tallas_respuestas" }],
    (tablas) => {
      if (tablas.has("referencias_diseno")) setRecargaReferencias((n) => n + 1);
      if (tablas.has("listas_tallas_respuestas")) setRecargaEstampado((n) => n + 1);
    },
    !!id
  );

  if (!orden) {
    return (
      <div className="p-6 text-center space-y-4">
        {loading ? (
          <p className="flex items-center justify-center gap-2 text-muted-foreground">
            <Loader2 className="w-4 h-4 animate-spin" /> Cargando orden…
          </p>
        ) : (
          <>
            <h2>Orden no encontrada</h2>
            <Button variant="outline" onClick={() => navigate("/talleres/diseno")}>
              Volver al tablero de Diseño
            </Button>
          </>
        )}
      </div>
    );
  }

  const dias = diasParaEntrega(orden.fechaEntrega);
  const semaforo = semaforoEntrega(orden.fechaEntrega);
  const puedeVerOrden = !!user && puedeAbrirRuta(user.rol, `/ordenes/${orden.id}`);
  const prendasEstampado = (estampado ?? []).flatMap((lista) =>
    lista.productos.filter(pideEstampado).map((prenda) => ({ lista, prenda }))
  );

  return (
    <div className="p-6 space-y-6">
      {/* Encabezado: lo mínimo para ubicar el trabajo */}
      <div className="flex flex-wrap items-start gap-4">
        <button
          onClick={() => navigate(-1)}
          className="p-2 hover:bg-secondary rounded-lg transition-colors"
          aria-label="Regresar"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <h1>{orden.cliente}</h1>
            <span className="font-mono text-sm text-muted-foreground">{orden.numero}</span>
          </div>
          <p className="text-muted-foreground mt-1">Hoja de diseño · solo lo necesario para diseñar</p>
        </div>
        <Button variant="outline" asChild>
          <Link to={`/talleres/diseno?buscar=${encodeURIComponent(orden.numero)}`}>
            <LayoutGrid className="w-4 h-4" />
            Ver en el tablero
          </Link>
        </Button>
        {puedeVerOrden && (
          <Button variant="outline" asChild>
            <Link to={`/ordenes/${orden.id}`}>
              <ExternalLink className="w-4 h-4" />
              Orden completa
            </Link>
          </Button>
        )}
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Dato icono={<CalendarDays className="w-4 h-4" />} titulo="Fecha del pedido">
          {formatFecha(orden.fechaCreacion, { day: "numeric", month: "short", year: "numeric" }, "—")}
        </Dato>
        <Dato icono={<CalendarDays className="w-4 h-4" />} titulo="Entrega">
          <span>{formatFecha(orden.fechaEntrega, { day: "numeric", month: "short", year: "numeric" }, "Sin fecha")}</span>
          {semaforo !== "sin_fecha" && (
            <span className={`mt-1 inline-flex w-fit items-center gap-1.5 rounded-full px-2 py-0.5 text-xs ${SEMAFORO[semaforo].clase}`}>
              <span className={`h-1.5 w-1.5 rounded-full ${SEMAFORO[semaforo].punto}`} />
              {SEMAFORO[semaforo].texto(dias)}
            </span>
          )}
        </Dato>
        <Dato icono={<UserRound className="w-4 h-4" />} titulo="Vendedor">
          {vendedorConocido ? orden.vendedor : vendedorId ? (vendedorDirectorio ?? "…") : "Sin asignar"}
        </Dato>
        <Dato icono={<Shirt className="w-4 h-4" />} titulo="Piezas con diseño">
          {prendas.reduce((s, p) => s + p.total, 0)} en {prendas.length} {prendas.length === 1 ? "prenda" : "prendas"}
        </Dato>
      </div>

      {orden.notas && !orden.notas.startsWith("[PRUEBA") && (
        <div className="rounded-lg border border-border bg-secondary/50 px-4 py-3 text-sm">
          <span className="font-medium">Notas de la orden: </span>
          <span className="whitespace-pre-line">{orden.notas}</span>
        </div>
      )}

      {prendas.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-muted-foreground">
            Ningún producto de esta orden pasa por Diseño.
          </CardContent>
        </Card>
      ) : (
        prendas.map((prenda, i) => (
          <FilaPrenda
            key={prenda.clave}
            indice={i + 1}
            prenda={prenda}
            versiones={propuestas.porDetalle.get(prenda.principal.id) ?? []}
            ligados={primeroConDatos(logos.porDetalle, idsPrenda(prenda))}
            solicitud={idsPrenda(prenda).map((d) => solicitudes.porDetalle.get(d)).find(Boolean)}
            ficha={fichas.get(prenda.principal.id)}
            referencias={referencias.get(prenda.principal.id) ?? []}
            errores={prenda.partidas.flatMap((p) => errores.abiertos(p.id))}
            sinFinal={
              archivos.disponible
                ? talleresSinArchivoFinal(
                    prenda.principal.talleres,
                    todosDelGrupo(archivos.porDetalle, idsPrenda(prenda)),
                    todosDelGrupo(logos.porDetalle, idsPrenda(prenda))
                  )
                : []
            }
            disenador={nombreDisenador.get(prenda.principal.responsables?.diseno ?? "")}
            trabajo={(() => {
              const item = mesa.items.find((x) => x.producto.id === prenda.principal.id);
              return item ? <MesaPrenda item={item} mesa={mesa} /> : null;
            })()}
            onArchivosFinales={(() => {
              const item = mesa.items.find((x) => x.producto.id === prenda.principal.id);
              return item && mesa.puedeSubir ? () => mesa.abrirFinales(item) : undefined;
            })()}
          />
        ))
      )}

      {/* Nombres y números a estampar */}
      {prendasEstampado.length > 0 && (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center gap-2">
            <CardTitle>Nombres y números a estampar</CardTitle>
            {orden.productos[0] && (
              <Button variant="outline" size="sm" className="ml-auto" onClick={() => setEditandoEstampado(true)}>
                Datos del estampado y revisión del cliente
              </Button>
            )}
          </CardHeader>
          <CardContent className="space-y-6">
            {prendasEstampado.map(({ lista, prenda }) => {
              const filas = filasPrenda(lista, prenda);
              const repetidos = numerosRepetidos(filas);
              const faltan = filas.filter((f) => (prenda.estampaNombre && !f.nombre) || (prenda.estampaNumero && !f.numero)).length;
              const config = lista.config[prenda.clave];
              const datosEstampado = config
                ? [
                    config.tecnica && TECNICAS_ESTAMPADO[config.tecnica],
                    config.fuente && `fuente ${config.fuente}`,
                    config.altoCm != null && `${config.altoCm} cm de alto`,
                    config.posicion,
                    config.color,
                    config.notas,
                  ].filter(Boolean)
                : [];
              return (
                <div key={`${lista.listaId}-${prenda.clave}`} className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-semibold">
                      {prenda.nombre}
                      {prenda.color ? ` · ${prenda.color}` : ""}
                    </h3>
                    <span className="text-sm text-muted-foreground">{filas.length} personas</span>
                    {faltan > 0 && (
                      <span className="rounded-full bg-status-pending-bg px-2 py-0.5 text-xs text-status-pending-text">
                        {faltan} sin capturar
                      </span>
                    )}
                    {repetidos.size > 0 && (
                      <span className="rounded-full bg-status-pending-bg px-2 py-0.5 text-xs text-status-pending-text">
                        Números repetidos: {[...repetidos].join(", ")}
                      </span>
                    )}
                    {config && config.estado !== "sin_personas" && (
                      <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${ESTADO_ESTAMPADO[config.estado].clase}`}>
                        {ESTADO_ESTAMPADO[config.estado].texto}
                      </span>
                    )}
                    <Button
                      variant="outline"
                      size="sm"
                      className="ml-auto"
                      onClick={() => descargarTexto(nombreArchivoCsv(orden.numero, prenda), csvPrenda(prenda, filas))}
                    >
                      <Download className="w-4 h-4" />
                      CSV para Corel / Illustrator
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={filas.length === 0}
                      onClick={() => imprimirHojaEstampado({ folio: orden.numero, cliente: orden.cliente, lista, prenda })}
                    >
                      <Printer className="w-4 h-4" />
                      Hoja para el taller
                    </Button>
                  </div>
                  {config && (
                    <p className="text-sm">
                      <span className="text-muted-foreground">Cómo se estampa: </span>
                      {datosEstampado.length ? datosEstampado.join(" · ") : <span className="text-status-pending-text">sin definir</span>}
                    </p>
                  )}
                  {config?.estado === "observado" && config.observacion && (
                    <p className="rounded-lg bg-red-50 p-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">
                      <b>El cliente pidió corregir:</b> {config.observacion}
                    </p>
                  )}
                  <div className="overflow-x-auto rounded-lg border border-border">
                    <table className="w-full text-sm">
                      <thead className="bg-secondary text-left">
                        <tr>
                          <th className="px-3 py-2 font-medium">Persona</th>
                          <th className="px-3 py-2 font-medium">Talla</th>
                          {prenda.estampaNombre && <th className="px-3 py-2 font-medium">Nombre a estampar</th>}
                          {prenda.estampaNumero && <th className="px-3 py-2 font-medium">Número</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {filas.map((f, k) => (
                          <tr key={k} className="border-t border-border">
                            <td className="px-3 py-1.5">
                              {f.persona}
                              {f.area && <span className="text-muted-foreground"> · {f.area}</span>}
                            </td>
                            <td className="px-3 py-1.5">{f.talla}</td>
                            {prenda.estampaNombre && (
                              <td className="px-3 py-1.5 font-medium">
                                {f.nombre || <span className="text-status-pending-text">Falta</span>}
                              </td>
                            )}
                            {prenda.estampaNumero && (
                              <td className={`px-3 py-1.5 font-medium ${repetidos.has(f.numero) ? "text-status-pending-text" : ""}`}>
                                {f.numero || <span className="text-status-pending-text">Falta</span>}
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}
      {mesa.dialogos}
      <EstampadoDialog
        datos={editandoEstampado && orden.productos[0] ? { orden, producto: orden.productos[0] } : null}
        onClose={() => {
          setEditandoEstampado(false);
          setRecargaEstampado((n) => n + 1);
        }}
      />
    </div>
  );
}

// ---------------------------------------------------------------- piezas

function Dato({ icono, titulo, children }: { icono: ReactNode; titulo: string; children: ReactNode }) {
  return (
    <div className="rounded-lg border border-border bg-card px-4 py-3">
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        {icono}
        {titulo}
      </p>
      <div className="mt-1 flex flex-col font-medium">{children}</div>
    </div>
  );
}

function Seccion({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <div>
      <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{titulo}</p>
      {children}
    </div>
  );
}

function FilaPrenda({
  indice,
  prenda,
  versiones,
  ligados,
  solicitud,
  ficha,
  referencias,
  errores,
  sinFinal,
  disenador,
  trabajo,
  onArchivosFinales,
}: {
  indice: number;
  prenda: Prenda;
  versiones: PropuestaDiseno[];
  ligados: LogoCliente[];
  solicitud?: SolicitudDiseno;
  ficha?: FichaTecnica;
  referencias: ReferenciaDiseno[];
  errores: ErrorDiseno[];
  sinFinal: ReturnType<typeof talleresSinArchivoFinal>;
  disenador?: string;
  /** Mesa de trabajo de la prenda: acción, cronómetro y herramientas. */
  trabajo?: React.ReactNode;
  /** Abre los archivos finales (si quien mira puede subirlos). */
  onArchivosFinales?: () => void;
}) {
  const p = prenda.principal;
  const aprobada = versiones.find((v) => v.estado === "aprobada");
  const boceto = aprobada ?? versiones[0];
  // El paso es el del grupo: terminado solo si todas las tallas lo están.
  const proceso = procesoDe({ ...p, progreso: { ...p.progreso, diseno: estadoGrupoDiseno(prenda.partidas) } }, versiones, solicitud);
  const pers = p.personalizacion;
  const notasPartidas = [...new Set(prenda.partidas.map((x) => x.notas?.trim()).filter(Boolean))] as string[];
  const hilos = [...new Set([...(pers?.coloresHilo ?? []), ...ligados.flatMap((l) => l.hilos)])];
  const hayModelo =
    !!solicitud?.descripcion ||
    !!solicitud?.colores ||
    !!pers?.lugarBordado ||
    !!pers?.logotipo ||
    !!pers?.notas ||
    hilos.length > 0 ||
    notasPartidas.length > 0 ||
    !!ficha?.tela ||
    !!ficha?.notasGenerales;

  return (
    <Card>
      <CardContent className="p-0">
        {/* Título de la fila: CANTIDAD · PRENDA */}
        <div className="flex flex-wrap items-center gap-3 border-b border-border px-5 py-3">
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary">
            {indice}
          </span>
          <h2 className="text-lg font-semibold">
            {prenda.total} × {prenda.nombre}
          </h2>
          <span className="text-sm text-muted-foreground">
            {[prenda.color && `Color ${prenda.color}`, prenda.marca].filter(Boolean).join(" · ")}
          </span>
          <span className={`ml-auto rounded-full px-3 py-1 text-sm font-medium ${proceso.clase}`}>{proceso.texto}</span>
        </div>
        {trabajo}

        <div className="grid gap-6 p-5 lg:grid-cols-[minmax(0,15rem)_minmax(0,1fr)_minmax(0,15rem)]">
          {/* LOGOTIPO: boceto y logos ligados */}
          <Seccion titulo="Logotipo / boceto">
            {boceto ? (
              <div className="space-y-1.5">
                <BocetoMiniatura propuesta={boceto} className="h-56 w-full" />
                <p className="text-xs text-muted-foreground">
                  v{boceto.version}
                  {aprobada ? ` · ${textoRespuesta(aprobada) ?? "Aprobado"}` : ` · ${ESTADO_PROPUESTA[boceto.estado].texto}`}
                </p>
                <CalificacionDiseno propuesta={aprobada} />
              </div>
            ) : (
              <div className="flex h-40 w-full flex-col items-center justify-center gap-2 rounded-md border border-dashed border-border text-sm text-muted-foreground">
                <ImageOff className="h-6 w-6" />
                Aún sin boceto
              </div>
            )}
            {ligados.length > 0 && (
              <ul className="mt-3 space-y-2">
                {ligados.map((l) => (
                  <li key={l.id} className="flex items-center gap-2">
                    <LogoMiniatura logo={l} className="h-12 w-12" />
                    <div className="min-w-0 text-xs">
                      <p className="truncate font-medium text-sm">{l.nombre}</p>
                      <p className="text-muted-foreground">
                        {[TECNICAS[l.tecnica], resumenMedidas(l)].filter(Boolean).join(" · ")}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Seccion>

          {/* MODELO e INDICACIÓN */}
          <div className="space-y-5 min-w-0">
            <Seccion titulo="Modelo">
              {hayModelo ? (
                <div className="space-y-2 text-sm">
                  {solicitud?.descripcion && <p className="whitespace-pre-line text-base">{solicitud.descripcion}</p>}
                  {solicitud?.colores && (
                    <p>
                      <span className="text-muted-foreground">Colores: </span>
                      {solicitud.colores}
                    </p>
                  )}
                  {pers?.lugarBordado && (
                    <p>
                      <span className="text-muted-foreground">Lugar de bordado: </span>
                      {LUGAR_BORDADO[pers.lugarBordado] ?? pers.lugarBordado}
                    </p>
                  )}
                  {hilos.length > 0 && (
                    <p className="flex flex-wrap items-center gap-1">
                      <span className="text-muted-foreground">Hilos: </span>
                      {hilos.map((h) => (
                        <span key={h} className="rounded bg-secondary px-2 py-0.5 text-xs">
                          {h}
                        </span>
                      ))}
                    </p>
                  )}
                  {pers?.logotipo && (
                    <p>
                      <span className="text-muted-foreground">Logotipo (captura): </span>
                      {pers.logotipo}
                    </p>
                  )}
                  {ficha?.tela && (
                    <p>
                      <span className="text-muted-foreground">Tela: </span>
                      {ficha.tela}
                    </p>
                  )}
                  {[pers?.notas, ...notasPartidas, ficha?.notasGenerales].filter(Boolean).map((n, k) => (
                    <p key={k} className="whitespace-pre-line rounded-md bg-secondary/60 px-3 py-2">
                      {n}
                    </p>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">El vendedor no dejó indicaciones de diseño.</p>
              )}
              {solicitud?.calidadLogo && (
                <p className="mt-2 text-xs text-muted-foreground">
                  Logo del cliente: {CALIDADES[solicitud.calidadLogo].texto}
                </p>
              )}
              {(solicitud?.faltantes.length ?? 0) > 0 && (p.progreso.diseno || "pending") !== "completed" && (
                <p className="mt-2 flex items-start gap-1.5 text-sm text-status-pending-text">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  Falta que el cliente mande: {solicitud!.faltantes.map((f) => FALTANTES[f].toLowerCase()).join(", ")}
                </p>
              )}
              {referencias.length > 0 && <Referencias referencias={referencias} />}
            </Seccion>

            <Seccion titulo="Indicación · tallas">
              <TablaTallas prenda={prenda} />
            </Seccion>
          </div>

          {/* PROCESO */}
          <Seccion titulo="Proceso">
            <dl className="space-y-3 text-sm">
              <div>
                <dt className="text-muted-foreground">Diseñador</dt>
                <dd className="font-medium">{disenador ?? "Sin asignar"}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Ruta</dt>
                <dd>{p.talleres.map((t) => TALLER_TEXTO[t]).join(" → ")}</dd>
              </div>
              {prenda.partidas.length > 1 && (
                <div>
                  <dt className="text-muted-foreground">Partidas</dt>
                  <dd>{prenda.partidas.length} tallas o cortes · un solo diseño</dd>
                </div>
              )}
              {versiones.length > 1 && (
                <div>
                  <dt className="text-muted-foreground">Versiones</dt>
                  <dd>{versiones.length} bocetos enviados</dd>
                </div>
              )}
              {sinFinal.length > 0 && (p.progreso.diseno || "pending") !== "completed" && (
                <div>
                  <dt className="text-muted-foreground">Archivos finales</dt>
                  <dd className="text-status-pending-text">
                    Faltan para {textoTalleres(sinFinal)}
                    {onArchivosFinales && (
                      <button type="button" onClick={onArchivosFinales} className="ml-2 font-medium text-primary underline-offset-2 hover:underline">
                        Subir o registrar
                      </button>
                    )}
                  </dd>
                </div>
              )}
              {sinFinal.length === 0 && aprobada && (
                <div className="flex items-center gap-1.5 text-status-completed-text">
                  <CheckCircle2 className="h-4 w-4" /> Archivos finales completos
                </div>
              )}
            </dl>
            {errores.length > 0 && (
              <div className="mt-4 space-y-2 rounded-lg border border-red-300 bg-red-50 p-3 text-sm dark:border-red-500/40 dark:bg-red-500/10">
                <p className="flex items-center gap-1.5 font-medium text-red-700 dark:text-red-300">
                  <AlertTriangle className="h-4 w-4" />
                  {errores.length === 1 ? "Error reportado por un taller" : `${errores.length} errores reportados por talleres`}
                </p>
                {errores.map((e) => (
                  <p key={e.id} className="text-red-700 dark:text-red-300">
                    {NOMBRE_TALLER_ERROR[e.taller]} · {textoTipoError(e.tipo)}
                    {e.descripcion ? `: ${e.descripcion}` : ""}
                  </p>
                ))}
              </div>
            )}
          </Seccion>
        </div>
      </CardContent>
    </Card>
  );
}

function TablaTallas({ prenda }: { prenda: Prenda }) {
  const soloSinTalla = prenda.tallas.length === 1 && prenda.tallas[0] === "Sin talla";
  if (soloSinTalla && prenda.filas.length === 1) {
    return (
      <p className="text-sm">
        {prenda.total} piezas <span className="text-muted-foreground">· sin desglose de tallas en la orden</span>
      </p>
    );
  }
  const conEtiqueta = prenda.filas.some((f) => f.etiqueta);
  return (
    <div className="overflow-x-auto">
      <table className="text-sm border border-border">
        <thead className="bg-secondary">
          <tr>
            {conEtiqueta && <th className="border border-border px-3 py-1.5 text-left font-medium" />}
            {prenda.tallas.map((t) => (
              <th key={t} className="border border-border px-3 py-1.5 text-center font-medium min-w-12">
                {t}
              </th>
            ))}
            <th className="border border-border bg-amber-100 px-3 py-1.5 text-center font-semibold dark:bg-amber-500/20">Total</th>
          </tr>
        </thead>
        <tbody>
          {prenda.filas.map((f) => (
            <tr key={f.etiqueta}>
              {conEtiqueta && (
                <th scope="row" className="border border-border px-3 py-1.5 text-left font-medium whitespace-nowrap">
                  {f.etiqueta || "Sin corte"}
                </th>
              )}
              {prenda.tallas.map((t) => (
                <td key={t} className="border border-border px-3 py-1.5 text-center tabular-nums">
                  {f.piezas.get(t) || <span className="text-muted-foreground/50">·</span>}
                </td>
              ))}
              <td className="border border-border bg-amber-50 px-3 py-1.5 text-center font-semibold tabular-nums dark:bg-amber-500/10">
                {f.total}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Referencias({ referencias }: { referencias: ReferenciaDiseno[] }) {
  const [abriendo, setAbriendo] = useState<string | null>(null);
  const abrir = async (r: ReferenciaDiseno) => {
    setAbriendo(r.id);
    try {
      window.open(await enlaceReferencia(r), "_blank", "noopener");
    } catch {
      /* sin enlace: no hace nada */
    } finally {
      setAbriendo(null);
    }
  };
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
      <span className="flex items-center gap-1 text-muted-foreground">
        <Paperclip className="h-4 w-4" /> Archivos del cliente:
      </span>
      {referencias.map((r) => (
        <button
          key={r.id}
          type="button"
          onClick={() => void abrir(r)}
          className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs hover:bg-secondary"
        >
          {abriendo === r.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <FileText className="h-3 w-3" />}
          {r.nombre}
        </button>
      ))}
    </div>
  );
}

/** La mesa de trabajo de una prenda: lo que toca hacer, el cronómetro y las herramientas. */
function MesaPrenda({ item, mesa }: { item: ItemMesa; mesa: ReturnType<typeof useMesaDiseno> }) {
  const accion = mesa.accionPrincipal(item);
  const reloj = mesa.cronometro(item);
  const situacion = mesa.situacion(item);
  const avisos = mesa.avisos(item);
  const pasos = item.etapa === "produccion" ? mesa.pasosProduccion(item) : [];
  return (
    <div className="space-y-3 border-b border-border bg-secondary/30 px-5 py-4">
      {situacion}
      {pasos.length > 0 && (
        <ol className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {pasos.map((p) => {
            const Icono = p.listo ? CheckCircle2 : Circle;
            return (
              <li key={p.texto} className="flex items-center gap-1.5">
                <Icono className={`h-4 w-4 shrink-0 ${p.listo ? "text-status-completed-text" : "text-muted-foreground"}`} />
                <span className={p.listo ? "text-muted-foreground" : "font-medium"}>{p.texto}</span>
              </li>
            );
          })}
        </ol>
      )}
      {(accion || reloj) && (
        <div className="flex flex-wrap items-center gap-3">
          {accion && <div className="w-full sm:w-72">{accion}</div>}
          {reloj && <div className="min-w-0 flex-1 sm:max-w-md">{reloj}</div>}
        </div>
      )}
      {avisos}
      <div>
        <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">Herramientas</p>
        {mesa.herramientas(item)}
      </div>
      {mesa.asignacion(item)}
    </div>
  );
}
