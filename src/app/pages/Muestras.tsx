/**
 * Muestras.tsx — Control de muestras prestadas (ruta /muestras, sql/encuesta_muestras.sql).
 *
 * Qué se le prestó a cada cliente (muestras, muestrarios de tallas…), cuándo regresa y
 * cuántas piezas volvieron. Filtros: prestadas, sin regresar (vencidas), devueltas y
 * todas; búsqueda por cliente, prenda o quién la recibió (?q= en la URL). Las que ya
 * deben regresar también aparecen en "Mis pendientes". El vendedor ve las suyas.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useCambiosEnVivo } from "../lib/enVivo";
import { Link } from "react-router";
import { toast } from "sonner";
import { AlertTriangle, MoreHorizontal, PackageX, Pencil, Plus, RotateCcw, Search, Shirt, Trash2, Undo2 } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useBusquedaUrl } from "../hooks/useBusquedaUrl";
import { hasPermission } from "../utils/permissions";
import { Card, CardContent } from "../components/Card";
import StatCard from "../components/StatCard";
import FiltroChips from "../components/FiltroChips";
import { Button } from "../components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../components/ui/table";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "../components/ui/dropdown-menu";
import { confirmar } from "../components/Confirmar";
import { PrestarMuestraDialog, DevolverMuestraDialog } from "../components/muestras/MuestraDialogs";
import {
  ESTADO_MUESTRA_LABEL,
  cargarMuestras,
  deshacerDevolucion,
  eliminarMuestra,
  estadoMuestra,
  type EstadoMuestra,
  type Muestra,
} from "../lib/muestras";
import { claseDiasRestantes, diasRestantes, formatFecha, textoDiasRestantes } from "../lib/fechas";
import { normalizar } from "../components/CampoAutocompletar";

type Filtro = "prestadas" | "vencidas" | "devueltas" | "todas";
const FILTROS: { valor: Filtro; texto: string }[] = [
  { valor: "prestadas", texto: "Prestadas" },
  { valor: "vencidas", texto: "Sin regresar" },
  { valor: "devueltas", texto: "Devueltas" },
  { valor: "todas", texto: "Todas" },
];

/** ¿El préstamo entra en el filtro? */
function pasaFiltro(m: Muestra, filtro: Filtro): boolean {
  if (filtro === "prestadas") return !m.devueltaEl;
  if (filtro === "vencidas") return estadoMuestra(m) === "vencida";
  if (filtro === "devueltas") return !!m.devueltaEl;
  return true;
}

const CLASE_ESTADO: Record<EstadoMuestra, string> = {
  prestada: "bg-status-in-progress-bg text-status-in-progress-text",
  vencida: "bg-red-500/10 text-red-700 dark:text-red-300",
  devuelta: "bg-status-completed-bg text-status-completed-text",
  incompleta: "bg-status-pending-bg text-status-pending-text",
};

export default function Muestras() {
  const { user } = useAuth();
  const puedeCrear = !!user && hasPermission(user.rol, "/muestras", "canCreate");
  const [muestras, setMuestras] = useState<Muestra[]>([]);
  const [cargando, setCargando] = useState(true);
  const [busqueda, setBusqueda] = useBusquedaUrl();
  const [filtro, setFiltro] = useState<Filtro>("prestadas");
  const [prestar, setPrestar] = useState<{ editando: Muestra | null } | null>(null);
  const [devolver, setDevolver] = useState<Muestra | null>(null);

  const cargar = useCallback(async () => {
    setCargando(true);
    try {
      setMuestras(await cargarMuestras());
    } catch (err: any) {
      toast.error("No se pudieron cargar las muestras", {
        description: `${err?.message ?? err}. ¿Ya se aplicó sql/encuesta_muestras.sql?`,
      });
    } finally {
      setCargando(false);
    }
  }, []);

  // En vivo: lo que otros cambian se ve sin recargar (sql/sistema_en_vivo.sql).
  useCambiosEnVivo("muestras", [{ tabla: "muestras_prestadas" }], () => void cargar());
  useEffect(() => {
    void cargar();
  }, [cargar]);

  // Con búsqueda en la URL (desde Mis pendientes o el historial) se muestran todas.
  useEffect(() => {
    if (busqueda) setFiltro("todas");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const puedeEditar = (m: Muestra) => user?.rol === "admin_primario" || m.vendedorId === user?.id;

  const indicadores = useMemo(() => {
    const fuera = muestras.filter((m) => !m.devueltaEl);
    const vencidas = fuera.filter((m) => estadoMuestra(m) === "vencida");
    const perdidas = muestras.reduce((s, m) => s + (m.devueltaEl ? m.piezas - (m.devueltas ?? m.piezas) : 0), 0);
    return {
      prestadas: fuera.length,
      piezasFuera: fuera.reduce((s, m) => s + m.piezas, 0),
      vencidas: vencidas.length,
      perdidas,
    };
  }, [muestras]);

  // Las que coinciden con la búsqueda (para los conteos de cada filtro).
  const buscadas = useMemo(() => {
    const palabras = normalizar(busqueda).split(" ").filter(Boolean);
    if (!palabras.length) return muestras;
    return muestras.filter((m) => {
      const texto = normalizar([m.clienteNombre, m.descripcion, m.recibio, m.vendedor, m.notas].filter(Boolean).join(" "));
      return palabras.every((p) => texto.includes(p));
    });
  }, [muestras, busqueda]);
  const filtradas = useMemo(() => buscadas.filter((m) => pasaFiltro(m, filtro)), [buscadas, filtro]);

  const ejecutar = async (fn: () => Promise<void>, exito: string) => {
    try {
      await fn();
      toast.success(exito);
      await cargar();
    } catch (err: any) {
      toast.error("No se pudo completar", { description: err?.message ?? String(err) });
    }
  };

  const borrar = async (m: Muestra) => {
    if (
      !(await confirmar({
        titulo: "¿Borrar este préstamo?",
        mensaje: `${m.piezas} × ${m.descripcion} (${m.clienteNombre}). Se pierde el registro; si la muestra ya regresó, mejor márcala como devuelta.`,
        confirmar: "Borrar",
        peligro: true,
      }))
    )
      return;
    await ejecutar(() => eliminarMuestra(m.id), "Préstamo borrado");
  };

  return (
    <div className="p-6 space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1>Muestras prestadas</h1>
          <p className="text-muted-foreground mt-1">Muestras y muestrarios que tienen los clientes, y cuándo regresan</p>
        </div>
        {puedeCrear && (
          <Button onClick={() => setPrestar({ editando: null })}>
            <Plus /> Prestar muestra
          </Button>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard
          title="Prestadas ahora"
          value={indicadores.prestadas}
          icon={Shirt}
          footer={`${indicadores.piezasFuera} pieza(s) con clientes`}
          onClick={() => setFiltro("prestadas")}
          activo={filtro === "prestadas"}
        />
        <StatCard
          title="Ya debían regresar"
          value={indicadores.vencidas}
          icon={AlertTriangle}
          color="danger"
          resaltar
          footer={indicadores.vencidas ? "Pídelas al cliente" : "Todas a tiempo"}
          onClick={() => setFiltro("vencidas")}
          activo={filtro === "vencidas"}
        />
        <StatCard
          title="Piezas no devueltas"
          value={indicadores.perdidas}
          icon={PackageX}
          color="warning"
          footer="En préstamos que regresaron incompletos"
        />
      </div>

      <Card>
        <CardContent className="p-0">
          <div className="flex flex-wrap items-center gap-3 p-4 border-b border-border">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <input
                type="search"
                value={busqueda}
                onChange={(e) => setBusqueda(e.target.value)}
                placeholder="Buscar por cliente, prenda o quién la recibió"
                aria-label="Buscar muestras"
                className="w-full pl-9 pr-3 py-2 bg-secondary rounded-lg border border-transparent focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
              />
            </div>
            <FiltroChips
              etiqueta="Filtrar por estado"
              valor={filtro}
              onCambio={setFiltro}
              opciones={FILTROS.map((f) => ({ ...f, conteo: buscadas.filter((m) => pasaFiltro(m, f.valor)).length, alerta: f.valor === "vencidas" }))}
            />
          </div>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Cliente</TableHead>
                  <TableHead>Qué se prestó</TableHead>
                  <TableHead>Prestada</TableHead>
                  <TableHead>Regresa</TableHead>
                  <TableHead>Estado</TableHead>
                  {user?.rol !== "vendedor" && <TableHead>Vendedor</TableHead>}
                  <TableHead className="w-12" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {cargando && muestras.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className="py-10 text-center text-muted-foreground">
                      Cargando…
                    </TableCell>
                  </TableRow>
                ) : filtradas.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className="py-12 text-center text-muted-foreground">
                      {muestras.length === 0
                        ? "Aún no hay préstamos registrados. Usa «Prestar muestra» cuando le dejes piezas a un cliente."
                        : "Ningún préstamo coincide con el filtro."}
                    </TableCell>
                  </TableRow>
                ) : (
                  filtradas.map((m) => {
                    const estado = estadoMuestra(m);
                    const dias = diasRestantes(m.regresaEl);
                    const editable = puedeEditar(m);
                    return (
                      <TableRow key={m.id}>
                        <TableCell className="max-w-[220px]">
                          {m.clienteId ? (
                            <Link to={`/clientes/historial/${m.clienteId}`} className="font-medium hover:text-primary block truncate">
                              {m.clienteNombre}
                            </Link>
                          ) : (
                            <span className="font-medium block truncate">{m.clienteNombre}</span>
                          )}
                          {m.recibio && <span className="block text-xs text-muted-foreground truncate">Recibió: {m.recibio}</span>}
                        </TableCell>
                        <TableCell className="max-w-[260px]">
                          <span className="block truncate" title={m.descripcion}>
                            {m.piezas} × {m.descripcion}
                          </span>
                          {m.notas && <span className="block text-xs text-muted-foreground truncate" title={m.notas}>{m.notas}</span>}
                        </TableCell>
                        <TableCell className="whitespace-nowrap">{formatFecha(m.prestadaEl)}</TableCell>
                        <TableCell className="whitespace-nowrap">
                          {formatFecha(m.regresaEl)}
                          {!m.devueltaEl && <span className={`block text-xs ${claseDiasRestantes(dias)}`}>{textoDiasRestantes(dias)}</span>}
                        </TableCell>
                        <TableCell>
                          <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${CLASE_ESTADO[estado]}`}>
                            {ESTADO_MUESTRA_LABEL[estado]}
                          </span>
                          {m.devueltaEl && (
                            <span className="block text-xs text-muted-foreground mt-0.5">
                              {estado === "incompleta" ? `${m.devueltas} de ${m.piezas} · ` : ""}
                              {formatFecha(m.devueltaEl)}
                            </span>
                          )}
                        </TableCell>
                        {user?.rol !== "vendedor" && <TableCell className="text-sm whitespace-nowrap">{m.vendedor ?? "—"}</TableCell>}
                        <TableCell className="whitespace-nowrap text-right">
                          {/* La acción de siempre a la vista: registrar que ya regresó */}
                          {editable && !m.devueltaEl && (
                            <Button size="sm" variant={estado === "vencida" ? "default" : "outline"} className="mr-1" onClick={() => setDevolver(m)}>
                              <Undo2 className="w-4 h-4" /> Ya regresó
                            </Button>
                          )}
                          {editable && (
                            <DropdownMenu modal={false}>
                              <DropdownMenuTrigger asChild>
                                <Button size="icon" variant="ghost" aria-label={`Acciones del préstamo a ${m.clienteNombre}`}>
                                  <MoreHorizontal className="w-4 h-4" />
                                </Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                {!m.devueltaEl ? (
                                  <DropdownMenuItem onClick={() => setDevolver(m)}>
                                    <Undo2 className="w-4 h-4 mr-2" /> Registrar regreso
                                  </DropdownMenuItem>
                                ) : (
                                  <DropdownMenuItem onClick={() => void ejecutar(() => deshacerDevolucion(m.id), "Se deshizo el regreso")}>
                                    <RotateCcw className="w-4 h-4 mr-2" /> Deshacer regreso
                                  </DropdownMenuItem>
                                )}
                                <DropdownMenuItem onClick={() => setPrestar({ editando: m })}>
                                  <Pencil className="w-4 h-4 mr-2" /> Editar
                                </DropdownMenuItem>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem onClick={() => void borrar(m)} className="text-red-600 dark:text-red-400">
                                  <Trash2 className="w-4 h-4 mr-2" /> Borrar
                                </DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <PrestarMuestraDialog
        open={!!prestar}
        editando={prestar?.editando}
        onClose={() => setPrestar(null)}
        onGuardada={() => void cargar()}
      />
      <DevolverMuestraDialog muestra={devolver} onClose={() => setDevolver(null)} onDevuelta={() => void cargar()} />
    </div>
  );
}
