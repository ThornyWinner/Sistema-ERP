/**
 * CatalogosCompartidos.tsx — Catálogos por enlace y lo que piden desde ellos
 * (ruta /catalogos/compartidos, sql/comprobantes_prospectos_catalogo.sql).
 *
 *  - Solicitudes recibidas: lo que eligió el visitante, sus datos y su mensaje. "Cotizar"
 *    abre una cotización ya llena con esos productos y la marca como atendida. Si no era
 *    cliente, ya quedó en Prospectos.
 *  - Catálogos: título, cliente (precios especiales), contenido, vistas. Acciones: copiar
 *    enlace, mandar por WhatsApp, abrir, editar, pausar, cambiar enlace y borrar.
 *
 * Aviso de fotos: el catálogo luce mucho más con fotos; se cargan en Inventario de productos.
 * El vendedor ve y comparte los suyos; los admins, todos.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import { toast } from "sonner";
import {
  BookOpen,
  Calculator,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  ImageOff,
  Inbox,
  MessageCircle,
  MoreHorizontal,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useErpData } from "../context/ErpDataContext";
import { hasPermission } from "../utils/permissions";
import { Card, CardContent, CardHeader, CardTitle } from "../components/Card";
import { Button } from "../components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../components/ui/table";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "../components/ui/dropdown-menu";
import { confirmar } from "../components/Confirmar";
import CatalogoDialog from "../components/catalogo/CatalogoDialog";
import { formatFecha, hoyISO } from "../lib/fechas";
import { tiempoRelativo } from "../lib/notificaciones";
import { copiarTexto, enlaceWhatsApp } from "../lib/contacto";
import {
  activarCatalogo,
  cambiarEnlaceCatalogo,
  cargarCatalogos,
  cargarCategoriasCatalogo,
  cargarSolicitudesCatalogo,
  eliminarCatalogo,
  enlaceCatalogo,
  marcarSolicitudAtendida,
  partidasDesdeSolicitud,
  type CatalogoCompartido,
  type CategoriaCatalogo,
  type SolicitudCatalogo,
} from "../lib/catalogoCompartido";
import type { NuevaCotizacionEstado } from "./Cotizaciones";

const mensajeWhatsApp = (c: CatalogoCompartido) =>
  [c.mensaje || "Hola, te comparto nuestro catálogo. Elige lo que te interese y te envío la cotización.", "", enlaceCatalogo(c.token)].join("\n");

export default function CatalogosCompartidos() {
  const { user } = useAuth();
  const { productos } = useErpData();
  const navigate = useNavigate();
  const puedeCrear = !!user && hasPermission(user.rol, "/catalogos/compartidos", "canCreate");
  const esAdmin = user?.rol === "admin_primario" || user?.rol === "admin_secundario";

  const [catalogos, setCatalogos] = useState<CatalogoCompartido[]>([]);
  const [solicitudes, setSolicitudes] = useState<SolicitudCatalogo[]>([]);
  const [categorias, setCategorias] = useState<CategoriaCatalogo[]>([]);
  const [cargando, setCargando] = useState(true);
  const [verAtendidas, setVerAtendidas] = useState(false);
  const [dialogo, setDialogo] = useState<{ editando: CatalogoCompartido | null } | null>(null);

  const cargar = useCallback(async () => {
    setCargando(true);
    try {
      const nombre = (id: string) => (id === user?.id ? user?.nombre : undefined);
      const [c, s, k] = await Promise.all([cargarCatalogos(nombre), cargarSolicitudesCatalogo(), cargarCategoriasCatalogo()]);
      setCatalogos(c);
      setSolicitudes(s);
      setCategorias(k);
    } catch (err: any) {
      toast.error("No se pudieron cargar los catálogos", {
        description: `${err?.message ?? err}. ¿Ya se aplicó sql/comprobantes_prospectos_catalogo.sql?`,
      });
    } finally {
      setCargando(false);
    }
  }, [user?.id, user?.nombre]);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  const puedeEditar = (c: { vendedorId: string }) => user?.rol === "admin_primario" || c.vendedorId === user?.id;

  const fotos = useMemo(
    () => ({ total: categorias.reduce((s, k) => s + k.productos, 0), con: categorias.reduce((s, k) => s + k.conFoto, 0) }),
    [categorias]
  );
  const pendientes = solicitudes.filter((s) => !s.atendidaAt);
  const visiblesSolicitudes = verAtendidas ? solicitudes : pendientes;
  const nombreCategoria = (id: string) => categorias.find((k) => k.id === id)?.nombre ?? "—";

  const ejecutar = async (fn: () => Promise<unknown>, exito: string) => {
    try {
      await fn();
      toast.success(exito);
      await cargar();
    } catch (err: any) {
      toast.error("No se pudo completar", { description: err?.message ?? String(err) });
    }
  };

  const cotizar = async (s: SolicitudCatalogo) => {
    try {
      if (!s.atendidaAt) await marcarSolicitudAtendida(s.id, true);
    } catch {
      /* si no se pudo marcar, igual se abre la cotización */
    }
    const estado: NuevaCotizacionEstado = {
      cliente: s.empresa || s.nombre,
      telefono: s.telefono ?? "",
      email: s.email ?? "",
      notas: [s.empresa ? `Contacto: ${s.nombre}.` : "", s.mensaje ?? ""].filter(Boolean).join(" "),
      productos: partidasDesdeSolicitud(s, productos),
    };
    navigate("/cotizaciones", { state: { nuevaCotizacion: estado } });
  };

  const borrar = async (c: CatalogoCompartido) => {
    if (
      !(await confirmar({
        titulo: `¿Borrar «${c.titulo}»?`,
        mensaje: "El enlace deja de funcionar y se borran las solicitudes que llegaron por él. Para dejar de compartirlo sin perder nada, mejor páusalo.",
        confirmar: "Borrar",
        peligro: true,
      }))
    )
      return;
    await ejecutar(() => eliminarCatalogo(c.id), "Catálogo borrado");
  };

  const nuevoEnlace = async (c: CatalogoCompartido) => {
    if (
      !(await confirmar({
        titulo: "¿Cambiar el enlace?",
        mensaje: "El enlace que ya mandaste dejará de funcionar. Úsalo si se compartió con quien no debía.",
        confirmar: "Cambiar enlace",
      }))
    )
      return;
    try {
      const token = await cambiarEnlaceCatalogo(c.id);
      await copiarTexto(enlaceCatalogo(token), "Enlace nuevo");
      await cargar();
    } catch (err: any) {
      toast.error("No se pudo cambiar", { description: err?.message });
    }
  };

  return (
    <div className="p-6 space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1>Catálogos compartidos</h1>
          <p className="text-muted-foreground mt-1">Enlaces con tus productos para que el cliente elija y te pida cotización</p>
        </div>
        {puedeCrear && (
          <Button onClick={() => setDialogo({ editando: null })}>
            <Plus /> Nuevo catálogo
          </Button>
        )}
      </div>

      {!cargando && fotos.total > 0 && fotos.con < fotos.total / 2 && (
        <div className="flex items-start gap-3 rounded-lg border border-border bg-card px-4 py-3 text-sm" role="status">
          <ImageOff className="w-5 h-5 shrink-0 mt-0.5 text-status-in-progress" aria-hidden />
          <p className="text-muted-foreground">
            <span className="font-medium text-foreground">Consejo: agrega fotos.</span> {fotos.con} de {fotos.total} productos tienen foto; el
            catálogo funciona igual, pero con fotos el cliente se anima más. Se cargan en{" "}
            <Link to="/inventario/productos" className="font-medium text-primary hover:underline">
              Inventario de productos
            </Link>{" "}
            (editar producto → imagen).
          </p>
        </div>
      )}

      {/* Solicitudes recibidas */}
      <Card className={pendientes.length ? "border-status-in-progress" : undefined}>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2">
            <Inbox className="w-5 h-5 text-primary" />
            Solicitudes recibidas {pendientes.length > 0 && `(${pendientes.length} por atender)`}
          </CardTitle>
          {solicitudes.length > pendientes.length && (
            <Button size="sm" variant="ghost" onClick={() => setVerAtendidas((v) => !v)}>
              {verAtendidas ? "Ver solo por atender" : `Ver también atendidas (${solicitudes.length - pendientes.length})`}
            </Button>
          )}
        </CardHeader>
        <CardContent>
          {visiblesSolicitudes.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {cargando ? "Cargando…" : "No hay solicitudes por atender. Cuando alguien pida cotización desde un catálogo, aparece aquí y en «Mis pendientes»."}
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {visiblesSolicitudes.map((s) => (
                <li key={s.id} className="py-3 first:pt-0 last:pb-0 flex flex-wrap items-start gap-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="font-medium">
                      {s.empresa ? `${s.empresa} · ${s.nombre}` : s.nombre}
                      {s.atendidaAt && (
                        <span className="ml-2 px-2 py-0.5 rounded-full text-xs font-normal bg-status-completed-bg text-status-completed-text">Atendida</span>
                      )}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {[s.telefono, s.email].filter(Boolean).join(" · ")} · {tiempoRelativo(s.createdAt)}
                      {s.catalogo && ` · desde «${s.catalogo}»`}
                      {s.prospectoId && (
                        <>
                          {" · "}
                          <Link to={`/prospectos?q=${encodeURIComponent(s.empresa || s.nombre)}`} className="text-primary hover:underline">
                            ver prospecto
                          </Link>
                        </>
                      )}
                      {s.clienteId && (
                        <>
                          {" · "}
                          <Link to={`/clientes/historial/${s.clienteId}`} className="text-primary hover:underline">
                            ya es cliente
                          </Link>
                        </>
                      )}
                    </p>
                    <p className="text-sm">
                      {s.productos.map((p) => `${p.cantidad} × ${p.nombre}${p.talla ? ` (${p.talla})` : ""}${p.color ? ` ${p.color}` : ""}`).join(" · ")}
                    </p>
                    {s.mensaje && <p className="text-sm text-muted-foreground italic">“{s.mensaje}”</p>}
                  </div>
                  {puedeEditar(s) && (
                    <div className="flex flex-wrap gap-1">
                      <Button size="sm" onClick={() => void cotizar(s)}>
                        <Calculator className="w-4 h-4" /> Cotizar
                      </Button>
                      {s.telefono && (
                        <Button size="sm" variant="outline" asChild>
                          <a
                            href={enlaceWhatsApp(s.telefono, `Hola ${s.nombre.split(" ")[0]}, recibí tu solicitud del catálogo. `)}
                            target="_blank"
                            rel="noreferrer"
                          >
                            <MessageCircle className="w-4 h-4" /> WhatsApp
                          </a>
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          void ejecutar(
                            () => marcarSolicitudAtendida(s.id, !s.atendidaAt),
                            s.atendidaAt ? "Solicitud pendiente otra vez" : "Solicitud atendida"
                          )
                        }
                        title={s.atendidaAt ? "Marcar como por atender" : "Marcar como atendida"}
                      >
                        {s.atendidaAt ? <RotateCcw className="w-4 h-4" /> : <CheckCircle2 className="w-4 h-4" />}
                        {s.atendidaAt ? "Reabrir" : "Atendida"}
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* Catálogos */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <BookOpen className="w-5 h-5 text-primary" aria-hidden />
            Mis catálogos
            {catalogos.length > 0 && <span className="text-sm font-normal text-muted-foreground">{catalogos.length}</span>}
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Catálogo</TableHead>
                <TableHead>Contenido</TableHead>
                <TableHead>Visitas</TableHead>
                <TableHead>Estado</TableHead>
                {esAdmin && <TableHead>Vendedor</TableHead>}
                <TableHead className="w-12" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {cargando && catalogos.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="py-10 text-center text-muted-foreground">
                    Cargando…
                  </TableCell>
                </TableRow>
              ) : catalogos.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="py-12 text-center text-muted-foreground">
                    <BookOpen className="w-8 h-8 mx-auto mb-2" />
                    Aún no hay catálogos. Crea uno y mándalo por WhatsApp a tus clientes y prospectos.
                  </TableCell>
                </TableRow>
              ) : (
                catalogos.map((c) => {
                  const vencido = !!c.venceEl && c.venceEl < hoyISO();
                  return (
                    <TableRow key={c.id}>
                      <TableCell className="max-w-[260px]">
                        <span className="font-medium block truncate">{c.titulo}</span>
                        <span className="block text-xs text-muted-foreground truncate">
                          {c.cliente ? `Precios de ${c.cliente}` : "Precios de lista"}
                        </span>
                      </TableCell>
                      <TableCell className="text-sm max-w-[260px]">
                        <span className="block truncate">{c.categorias?.length ? c.categorias.map(nombreCategoria).join(", ") : "Todas las categorías"}</span>
                        <span className="block text-xs text-muted-foreground">
                          {c.mostrarPrecios ? "Con precios" : "Sin precios"}
                          {c.soloConFoto && " · solo con foto"}
                        </span>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-sm">
                        <span className="inline-flex items-center gap-1">
                          <Eye className="w-4 h-4 text-muted-foreground" aria-hidden /> {c.vistas}
                        </span>
                        {c.ultimaVistaAt && <span className="block text-xs text-muted-foreground">última {tiempoRelativo(c.ultimaVistaAt)}</span>}
                      </TableCell>
                      <TableCell>
                        <span
                          className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${
                            !c.activo
                              ? "bg-secondary text-muted-foreground"
                              : vencido
                              ? "bg-red-500/10 text-red-700 dark:text-red-300"
                              : "bg-status-completed-bg text-status-completed-text"
                          }`}
                        >
                          {!c.activo ? "Pausado" : vencido ? "Vencido" : "Activo"}
                        </span>
                        {c.venceEl && <span className="block text-xs text-muted-foreground mt-0.5">hasta {formatFecha(c.venceEl)}</span>}
                      </TableCell>
                      {esAdmin && <TableCell className="text-sm whitespace-nowrap">{c.vendedor ?? "—"}</TableCell>}
                      <TableCell>
                        <DropdownMenu modal={false}>
                          <DropdownMenuTrigger asChild>
                            <Button size="icon" variant="ghost" aria-label={`Acciones de ${c.titulo}`}>
                              <MoreHorizontal className="w-4 h-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onClick={() => void copiarTexto(enlaceCatalogo(c.token), "Enlace")}>
                              <Copy className="w-4 h-4 mr-2" /> Copiar enlace
                            </DropdownMenuItem>
                            <DropdownMenuItem asChild>
                              <a href={`https://wa.me/?text=${encodeURIComponent(mensajeWhatsApp(c))}`} target="_blank" rel="noreferrer">
                                <MessageCircle className="w-4 h-4 mr-2" /> Mandar por WhatsApp
                              </a>
                            </DropdownMenuItem>
                            <DropdownMenuItem asChild>
                              <a href={enlaceCatalogo(c.token)} target="_blank" rel="noreferrer">
                                <ExternalLink className="w-4 h-4 mr-2" /> Ver como cliente
                              </a>
                            </DropdownMenuItem>
                            {puedeEditar(c) && (
                              <>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem onClick={() => setDialogo({ editando: c })}>
                                  <Pencil className="w-4 h-4 mr-2" /> Editar
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  onClick={() => void ejecutar(() => activarCatalogo(c.id, !c.activo), c.activo ? "Catálogo pausado" : "Catálogo activo")}
                                >
                                  {c.activo ? <Pause className="w-4 h-4 mr-2" /> : <Play className="w-4 h-4 mr-2" />}
                                  {c.activo ? "Pausar" : "Activar"}
                                </DropdownMenuItem>
                                <DropdownMenuItem onClick={() => void nuevoEnlace(c)}>
                                  <RefreshCw className="w-4 h-4 mr-2" /> Cambiar enlace
                                </DropdownMenuItem>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem onClick={() => void borrar(c)} className="text-red-600 dark:text-red-400">
                                  <Trash2 className="w-4 h-4 mr-2" /> Borrar
                                </DropdownMenuItem>
                              </>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      <p className="text-xs text-muted-foreground">
        Las visitas cuentan solo cuando lo abre alguien sin sesión. Al abrirlo tú con «Ver como cliente» no se suma.
      </p>

      <CatalogoDialog
        open={!!dialogo}
        editando={dialogo?.editando}
        categorias={categorias}
        onClose={() => setDialogo(null)}
        onGuardado={async (r) => {
          if (r.nuevo) await copiarTexto(enlaceCatalogo(r.token), "Enlace del catálogo");
          else toast.success("Catálogo actualizado");
          await cargar();
        }}
      />
    </div>
  );
}
