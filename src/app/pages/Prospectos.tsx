/**
 * Prospectos.tsx — Embudo de ventas (ruta /prospectos, sql/comprobantes_prospectos_catalogo.sql).
 *
 *  - Embudo: columnas Nuevo, Contactado, Cotizado y Negociación, con su valor (lo
 *    cotizado o el estimado). Cada tarjeta: contacto, qué busca, próximo contacto y sus
 *    cotizaciones. Acciones: avanzar, programar seguimiento, cotizar, WhatsApp, ganado
 *    (lo pasa al catálogo de clientes), perdido (con motivo), editar y borrar.
 *  - Cerrados: ganados y perdidos, con motivo y días para cerrar.
 *  - Indicadores de los últimos 90 días: conversión, días para cerrar y motivos de pérdida.
 *
 * Al cotizar a alguien que no es cliente se crea o se liga su prospecto, y al venderle
 * pasa a ganado (lo hace la BD). El vendedor ve los suyos; los admins, todos.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useCambiosEnVivo } from "../lib/enVivo";
import { Link, useNavigate, useSearchParams } from "react-router";
import { toast } from "sonner";
import {
  ArrowRight,
  CalendarClock,
  Calculator,
  CheckCircle2,
  Clock,
  Filter,
  MessageCircle,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Target,
  Trash2,
  TrendingDown,
  UserPlus,
  XCircle,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useBusquedaUrl } from "../hooks/useBusquedaUrl";
import { hasPermission } from "../utils/permissions";
import { Card, CardContent, CardHeader, CardTitle } from "../components/Card";
import StatCard from "../components/StatCard";
import { Button } from "../components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../components/ui/table";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "../components/ui/dropdown-menu";
import { confirmar } from "../components/Confirmar";
import { normalizar } from "../components/CampoAutocompletar";
import { PerderDialog, ProspectoDialog, SeguimientoDialog } from "../components/prospectos/ProspectoDialogs";
import { formatMonto } from "../lib/pagos";
import { diasRestantes, formatFecha } from "../lib/fechas";
import { enlaceWhatsApp } from "../lib/contacto";
import {
  ETAPAS_ABIERTAS,
  ETAPA_INFO,
  MOTIVO_PERDIDA_LABEL,
  ORIGEN_LABEL,
  cambiarEtapa,
  cargarProspectos,
  diasParaCerrar,
  eliminarProspecto,
  ganarProspecto,
  metricasProspectos,
  reabrirProspecto,
  valorProspecto,
  type Etapa,
  type Prospecto,
} from "../lib/prospectos";

type Vista = "embudo" | "cerrados";
const SIGUIENTE: Partial<Record<Etapa, Exclude<Etapa, "ganado" | "perdido">>> = {
  nuevo: "contactado",
  contactado: "cotizado",
  cotizado: "negociacion",
};
const DIAS_PERIODO = 90;

export default function Prospectos() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const puedeCrear = !!user && hasPermission(user.rol, "/prospectos", "canCreate");
  const esAdmin = user?.rol === "admin_primario" || user?.rol === "admin_secundario";

  const [lista, setLista] = useState<Prospecto[]>([]);
  const [cargando, setCargando] = useState(true);
  const [busqueda, setBusqueda] = useBusquedaUrl();
  const [vista, setVista] = useState<Vista>("embudo");
  const [vendedor, setVendedor] = useState("todos");
  const [dialogo, setDialogo] = useState<{ editando: Prospecto | null } | null>(null);
  const [seguimiento, setSeguimiento] = useState<Prospecto | null>(null);
  const [perder, setPerder] = useState<Prospecto | null>(null);
  const [params, setParams] = useSearchParams();

  // Acceso rápido del Dashboard: /prospectos?nuevo=1 abre el alta.
  useEffect(() => {
    if (!params.get("nuevo")) return;
    if (puedeCrear) setDialogo({ editando: null });
    const resto = new URLSearchParams(params);
    resto.delete("nuevo");
    setParams(resto, { replace: true });
  }, [params, setParams, puedeCrear]);

  const cargar = useCallback(async () => {
    setCargando(true);
    try {
      setLista(await cargarProspectos((id) => (id === user?.id ? user?.nombre : undefined)));
    } catch (err: any) {
      toast.error("No se pudieron cargar los prospectos", {
        description: `${err?.message ?? err}. ¿Ya se aplicó sql/comprobantes_prospectos_catalogo.sql?`,
      });
    } finally {
      setCargando(false);
    }
  }, [user?.id, user?.nombre]);

  // En vivo: lo que otros cambian se ve sin recargar (sql/sistema_en_vivo.sql).
  useCambiosEnVivo("prospectos", [{ tabla: "prospectos" }], () => void cargar());
  useEffect(() => {
    void cargar();
  }, [cargar]);

  const puedeEditar = (p: Prospecto) => user?.rol === "admin_primario" || p.vendedorId === user?.id;

  const vendedores = useMemo(
    () => [...new Set(lista.map((p) => p.vendedor ?? "—"))].sort((a, b) => a.localeCompare(b, "es")),
    [lista]
  );

  const filtrados = useMemo(() => {
    const palabras = normalizar(busqueda).split(" ").filter(Boolean);
    return lista.filter((p) => {
      if (vendedor !== "todos" && (p.vendedor ?? "—") !== vendedor) return false;
      if (!palabras.length) return true;
      const texto = normalizar(
        [p.nombre, p.contacto, p.telefono, p.email, p.interes, p.notas, ...p.cotizaciones.map((c) => c.folio)].filter(Boolean).join(" ")
      );
      return palabras.every((x) => texto.includes(x));
    });
  }, [lista, busqueda, vendedor]);

  // Con búsqueda en la URL (desde Mis pendientes) que solo encuentra cerrados, abre esa vista.
  useEffect(() => {
    if (busqueda && filtrados.length > 0 && filtrados.every((p) => !ETAPAS_ABIERTAS.includes(p.etapa))) setVista("cerrados");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cargando]);

  const metricas = useMemo(() => {
    const desde = Date.now() - DIAS_PERIODO * 86_400_000;
    return metricasProspectos(
      filtrados.filter((p) => ETAPAS_ABIERTAS.includes(p.etapa) || (p.cerradoAt && new Date(p.cerradoAt).getTime() >= desde))
    );
  }, [filtrados]);

  const cerrados = useMemo(
    () =>
      filtrados
        .filter((p) => !ETAPAS_ABIERTAS.includes(p.etapa))
        .sort((a, b) => (b.cerradoAt ?? "").localeCompare(a.cerradoAt ?? "")),
    [filtrados]
  );

  const ejecutar = async (fn: () => Promise<unknown>, exito: string) => {
    try {
      await fn();
      toast.success(exito);
      await cargar();
    } catch (err: any) {
      toast.error("No se pudo completar", { description: err?.message ?? String(err) });
    }
  };

  const ganar = async (p: Prospecto) => {
    if (
      !(await confirmar({
        titulo: `¿Marcar a ${p.nombre} como ganado?`,
        mensaje:
          "Se agrega al catálogo de clientes (o se liga a su ficha si ya existe). Si le vas a levantar una orden no hace falta: al crearla se marca solo.",
        confirmar: "Marcar ganado",
      }))
    )
      return;
    try {
      const clienteId = await ganarProspecto(p.id);
      toast.success(`${p.nombre} ya es cliente`, {
        action: { label: "Ver cliente", onClick: () => navigate(`/clientes/historial/${clienteId}`) },
      });
      await cargar();
    } catch (err: any) {
      toast.error("No se pudo completar", { description: err?.message });
    }
  };

  const borrar = async (p: Prospecto) => {
    if (
      !(await confirmar({
        titulo: `¿Borrar a ${p.nombre}?`,
        mensaje: "Se pierde su historial en el embudo. Si ya no compró, mejor márcalo como perdido para contar el motivo.",
        confirmar: "Borrar",
        peligro: true,
      }))
    )
      return;
    await ejecutar(() => eliminarProspecto(p.id), "Prospecto borrado");
  };

  const cotizar = (p: Prospecto) =>
    navigate("/cotizaciones", {
      state: { nuevaCotizacion: { cliente: p.nombre, telefono: p.telefono ?? "", email: p.email ?? "", notas: p.interes ?? "" } },
    });

  const acciones = (p: Prospecto) => {
    const siguiente = SIGUIENTE[p.etapa];
    const abierto = ETAPAS_ABIERTAS.includes(p.etapa);
    return (
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button size="icon" variant="ghost" aria-label={`Acciones de ${p.nombre}`} className="shrink-0 -mr-2 -mt-1">
            <MoreHorizontal className="w-4 h-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {abierto && siguiente && (
            <DropdownMenuItem onClick={() => void ejecutar(() => cambiarEtapa(p.id, siguiente), `${p.nombre}: ${ETAPA_INFO[siguiente].texto}`)}>
              <ArrowRight className="w-4 h-4 mr-2" /> Pasar a {ETAPA_INFO[siguiente].texto.toLowerCase()}
            </DropdownMenuItem>
          )}
          {abierto && (
            <DropdownMenuItem onClick={() => setSeguimiento(p)}>
              <CalendarClock className="w-4 h-4 mr-2" /> Programar seguimiento
            </DropdownMenuItem>
          )}
          {abierto && (
            <DropdownMenuItem onClick={() => cotizar(p)}>
              <Calculator className="w-4 h-4 mr-2" /> Cotizar
            </DropdownMenuItem>
          )}
          {p.telefono && (
            <DropdownMenuItem asChild>
              <a href={enlaceWhatsApp(p.telefono)} target="_blank" rel="noreferrer">
                <MessageCircle className="w-4 h-4 mr-2" /> WhatsApp
              </a>
            </DropdownMenuItem>
          )}
          {abierto && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => void ganar(p)}>
                <CheckCircle2 className="w-4 h-4 mr-2" /> Ganado (ya es cliente)
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setPerder(p)}>
                <XCircle className="w-4 h-4 mr-2" /> Perdido…
              </DropdownMenuItem>
            </>
          )}
          {p.etapa === "perdido" && (
            <DropdownMenuItem onClick={() => void ejecutar(() => reabrirProspecto(p.id), `${p.nombre} vuelve al embudo`)}>
              <RotateCcw className="w-4 h-4 mr-2" /> Reabrir
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => setDialogo({ editando: p })}>
            <Pencil className="w-4 h-4 mr-2" /> Editar
          </DropdownMenuItem>
          {(p.etapa !== "ganado" || user?.rol === "admin_primario") && (
            <DropdownMenuItem onClick={() => void borrar(p)} className="text-red-600 dark:text-red-400">
              <Trash2 className="w-4 h-4 mr-2" /> Borrar
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  };

  const motivoPrincipal = metricas.motivos[0];

  return (
    <div className="p-6 space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1>Prospectos</h1>
          <p className="text-muted-foreground mt-1">Quién podría comprarnos, en qué etapa va y por qué se cierra o se pierde</p>
        </div>
        {puedeCrear && (
          <Button onClick={() => setDialogo({ editando: null })}>
            <Plus /> Nuevo prospecto
          </Button>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          title="En el embudo"
          value={metricas.abiertos}
          icon={Filter}
          footer={<span className="text-sm text-muted-foreground">{formatMonto(metricas.valorAbierto)} cotizado o estimado</span>}
        />
        <StatCard
          title="Conversión"
          value={metricas.conversion === null ? "—" : `${metricas.conversion} %`}
          icon={Target}
          color="success"
          footer={
            <span className="text-sm text-muted-foreground">
              {metricas.ganados} ganado(s) y {metricas.perdidos} perdido(s) en {DIAS_PERIODO} días
            </span>
          }
        />
        <StatCard
          title="Tiempo para cerrar"
          value={metricas.diasCierre === null ? "—" : `${metricas.diasCierre} días`}
          icon={Clock}
          color="warning"
          footer={<span className="text-sm text-muted-foreground">Promedio, del alta a la venta</span>}
        />
        <StatCard
          title="Motivo de pérdida principal"
          value={motivoPrincipal ? MOTIVO_PERDIDA_LABEL[motivoPrincipal.motivo] : "—"}
          icon={TrendingDown}
          color="danger"
          footer={
            <span className="text-sm text-muted-foreground">
              {motivoPrincipal ? `${motivoPrincipal.cantidad} de ${metricas.perdidos} perdido(s)` : "Sin pérdidas en el periodo"}
            </span>
          }
        />
      </div>

      <Card>
        <CardContent className="p-4 flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input
              type="search"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              placeholder="Buscar por nombre, contacto, teléfono o folio"
              aria-label="Buscar prospectos"
              className="w-full pl-9 pr-3 py-2 bg-secondary rounded-lg border border-transparent focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
            />
          </div>
          {esAdmin && vendedores.length > 1 && (
            <select
              value={vendedor}
              onChange={(e) => setVendedor(e.target.value)}
              aria-label="Filtrar por vendedor"
              className="px-3 py-2 bg-secondary rounded-lg border border-transparent focus:border-primary focus:outline-none"
            >
              <option value="todos">Todos los vendedores</option>
              {vendedores.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          )}
          <div className="flex gap-2" role="group" aria-label="Vista">
            {(
              [
                ["embudo", "Embudo"],
                ["cerrados", `Cerrados (${cerrados.length})`],
              ] as const
            ).map(([v, t]) => (
              <button
                key={v}
                type="button"
                aria-pressed={vista === v}
                onClick={() => setVista(v)}
                className={`px-3 py-1.5 rounded-full text-sm border ${vista === v ? "bg-primary text-primary-foreground border-transparent" : "border-border hover:bg-secondary"}`}
              >
                {t}
              </button>
            ))}
          </div>
        </CardContent>
      </Card>

      {vista === "embudo" ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 items-start">
          {ETAPAS_ABIERTAS.map((etapa) => {
            const columna = filtrados
              .filter((p) => p.etapa === etapa)
              .sort((a, b) => (a.proximoContacto ?? "9999").localeCompare(b.proximoContacto ?? "9999"));
            const valor = columna.reduce((s, p) => s + valorProspecto(p), 0);
            return (
              <section key={etapa} aria-label={ETAPA_INFO[etapa].texto} className="rounded-lg bg-secondary/50 border border-border p-3 space-y-3">
                <header className="flex items-baseline justify-between gap-2 px-1">
                  <h2 className="text-sm font-semibold">
                    {ETAPA_INFO[etapa].texto} <span className="font-normal text-muted-foreground">({columna.length})</span>
                  </h2>
                  {valor > 0 && <span className="text-xs text-muted-foreground tabular-nums">{formatMonto(valor)}</span>}
                </header>
                {cargando && lista.length === 0 ? (
                  <p className="text-sm text-muted-foreground px-1">Cargando…</p>
                ) : columna.length === 0 ? (
                  <p className="text-xs text-muted-foreground px-1">{ETAPA_INFO[etapa].ayuda}: ninguno.</p>
                ) : (
                  columna.map((p) => <TarjetaProspecto key={p.id} p={p} acciones={puedeEditar(p) ? acciones(p) : null} mostrarVendedor={esAdmin} />)
                )}
              </section>
            );
          })}
        </div>
      ) : (
        <Card>
          <CardContent className="p-0 overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Prospecto</TableHead>
                  <TableHead>Resultado</TableHead>
                  <TableHead>Cerrado</TableHead>
                  <TableHead className="text-right">Días</TableHead>
                  {esAdmin && <TableHead>Vendedor</TableHead>}
                  <TableHead className="w-12" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {cerrados.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} className="py-10 text-center text-muted-foreground">
                      Aún no hay prospectos ganados ni perdidos.
                    </TableCell>
                  </TableRow>
                ) : (
                  cerrados.map((p) => (
                    <TableRow key={p.id}>
                      <TableCell className="max-w-[260px]">
                        {p.clienteId ? (
                          <Link to={`/clientes/historial/${p.clienteId}`} className="font-medium hover:text-primary block truncate">
                            {p.nombre}
                          </Link>
                        ) : (
                          <span className="font-medium block truncate">{p.nombre}</span>
                        )}
                        <span className="block text-xs text-muted-foreground truncate">{ORIGEN_LABEL[p.origen]}</span>
                      </TableCell>
                      <TableCell className="max-w-[280px]">
                        <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${ETAPA_INFO[p.etapa].clase}`}>
                          {ETAPA_INFO[p.etapa].texto}
                        </span>
                        {p.motivoPerdida && (
                          <span className="block text-xs text-muted-foreground mt-0.5 truncate" title={p.notaPerdida}>
                            {MOTIVO_PERDIDA_LABEL[p.motivoPerdida]}
                            {p.notaPerdida && ` · ${p.notaPerdida}`}
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">{p.cerradoAt ? formatFecha(p.cerradoAt.slice(0, 10)) : "—"}</TableCell>
                      <TableCell className="text-right tabular-nums">{diasParaCerrar(p) ?? "—"}</TableCell>
                      {esAdmin && <TableCell className="text-sm whitespace-nowrap">{p.vendedor ?? "—"}</TableCell>}
                      <TableCell>{puedeEditar(p) && acciones(p)}</TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {metricas.motivos.length > 1 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <TrendingDown className="w-5 h-5 text-primary" /> Por qué se pierden ({DIAS_PERIODO} días)
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-2">
              {metricas.motivos.map((m) => (
                <li key={m.motivo} className="grid grid-cols-[10rem_1fr_2rem] items-center gap-3 text-sm">
                  <span className="truncate">{MOTIVO_PERDIDA_LABEL[m.motivo]}</span>
                  <span className="h-2 rounded-full bg-secondary overflow-hidden">
                    <span className="block h-full bg-red-500/70" style={{ width: `${(m.cantidad * 100) / metricas.perdidos}%` }} />
                  </span>
                  <span className="text-right tabular-nums">{m.cantidad}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {!cargando && lista.length === 0 && (
        <Card>
          <CardContent className="p-8 text-center space-y-2">
            <UserPlus className="w-8 h-8 mx-auto text-muted-foreground" />
            <p className="font-medium">Aún no hay prospectos</p>
            <p className="text-sm text-muted-foreground max-w-md mx-auto">
              Agrega a quien te pida informes. También aparecen solos cuando cotizas a alguien que no está en el catálogo de
              clientes o cuando alguien pide cotización desde un catálogo compartido.
            </p>
          </CardContent>
        </Card>
      )}

      <ProspectoDialog open={!!dialogo} editando={dialogo?.editando} onClose={() => setDialogo(null)} onGuardado={() => void cargar()} />
      <SeguimientoDialog prospecto={seguimiento} onClose={() => setSeguimiento(null)} onListo={() => void cargar()} />
      <PerderDialog prospecto={perder} onClose={() => setPerder(null)} onListo={() => void cargar()} />
    </div>
  );
}

function TarjetaProspecto({ p, acciones, mostrarVendedor }: { p: Prospecto; acciones: React.ReactNode; mostrarVendedor: boolean }) {
  const dias = diasRestantes(p.proximoContacto);
  const valor = valorProspecto(p);
  return (
    <article className="rounded-lg bg-card border border-border p-3 space-y-2">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-medium leading-snug break-words">{p.nombre}</h3>
          {(p.contacto || p.telefono) && (
            <p className="text-xs text-muted-foreground truncate">{[p.contacto, p.telefono].filter(Boolean).join(" · ")}</p>
          )}
        </div>
        {acciones}
      </div>
      {p.interes && <p className="text-sm text-muted-foreground line-clamp-2">{p.interes}</p>}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        {valor > 0 && <span className="font-medium tabular-nums">{formatMonto(valor)}</span>}
        {p.proximoContacto ? (
          <span
            className={`inline-flex items-center gap-1 ${
              (dias ?? 0) < 0 ? "text-red-600 dark:text-red-400 font-medium" : dias === 0 ? "text-primary font-medium" : "text-muted-foreground"
            }`}
          >
            <CalendarClock className="w-3.5 h-3.5" aria-hidden />
            {dias === 0
              ? "Contactar hoy"
              : (dias ?? 0) < 0
              ? `Contacto atrasado ${-(dias ?? 0)} día(s)`
              : `Contactar el ${formatFecha(p.proximoContacto, { day: "numeric", month: "short" })}`}
          </span>
        ) : (
          <span className="text-muted-foreground">Sin seguimiento programado</span>
        )}
      </div>
      {p.cotizaciones.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {p.cotizaciones.map((c) => (
            <Link
              key={c.id}
              to={`/cotizaciones?q=${encodeURIComponent(c.folio)}`}
              className="px-2 py-0.5 rounded-full text-xs bg-secondary hover:bg-primary/10"
              title={`${c.folio}: ${formatMonto(c.total)}`}
            >
              {c.folio.replace(/^COT-\d{4}-0*/, "COT-")}
            </Link>
          ))}
        </div>
      )}
      <p className="text-[11px] text-muted-foreground">
        {ORIGEN_LABEL[p.origen]}
        {mostrarVendedor && p.vendedor && ` · ${p.vendedor}`}
      </p>
    </article>
  );
}
