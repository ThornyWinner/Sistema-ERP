/**
 * Bitacora.tsx — Bitácora de auditoría y seguridad de las cuentas (ruta /bitacora).
 * Solo el administrador primario (sql/bitacora_auditoria.sql).
 *
 *  - Seguridad de las cuentas: quién tiene la verificación en dos pasos, su último
 *    inicio de sesión (IP y equipo) y cuántos equipos distintos usó en 30 días. Desde
 *    aquí un primario restablece la verificación de otro usuario que perdió su teléfono.
 *  - Movimientos: cada alta, cambio o baja en ventas, dinero, inventario, producción y
 *    personal, y cada inicio y cierre de sesión, con quién, cuándo, desde dónde y el
 *    valor de antes y el de después. Nadie puede editarla ni borrarla.
 *    "Directo en la base" marca cambios hechos fuera de la app (SQL Editor).
 * Los avisos de seguridad (equipo nuevo, cambio de rol) traen ?accion= o ?tabla= para
 * abrir la lista ya filtrada.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { AlertTriangle, ChevronDown, ChevronRight, Download, KeyRound, Monitor, ShieldAlert, ShieldCheck, Users } from "lucide-react";
import { toast } from "sonner";
import StatCard from "../components/StatCard";
import { Button } from "../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../components/ui/dialog";
import { useAuth } from "../context/AuthContext";
import {
  ACCIONES_BITACORA,
  ORIGENES_BITACORA,
  ROLES_LEGIBLES,
  TABLAS_BITACORA,
  TAMANO_PAGINA,
  cargarBitacora,
  cargarSeguridadUsuarios,
  equipoLegible,
  etiquetaRegistro,
  restablecerMfa,
  valorLegible,
  type RenglonBitacora,
  type SeguridadUsuario,
} from "../lib/bitacora";
import { descargarArchivo, escribirCsv } from "../lib/facturacion";
import { hoyISO } from "../lib/fechas";

const RANGOS = { "1": "Hoy", "7": "Últimos 7 días", "30": "Últimos 30 días", "90": "Últimos 90 días", "365": "Último año" } as const;
type Rango = keyof typeof RANGOS;

const desdeRango = (r: Rango) => {
  const d = new Date();
  if (r === "1") d.setHours(0, 0, 0, 0);
  else d.setDate(d.getDate() - Number(r));
  return d;
};

const fechaHora = (iso: string | null) => (iso ? new Date(iso).toLocaleString("es-MX", { dateStyle: "short", timeStyle: "short" }) : "—");

const claseAccion = (a: string) =>
  a === "delete" || a === "quito_2_pasos" || a === "restablecer_2_pasos"
    ? "bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300"
    : a === "update"
      ? "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300"
      : a === "insert"
        ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300"
        : "bg-secondary text-foreground";

const selectCls = "px-3 py-2 bg-secondary rounded-lg border border-transparent focus:border-primary focus:outline-none";

export default function Bitacora() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const [rango, setRango] = useState<Rango>((params.get("rango") as Rango) in RANGOS ? (params.get("rango") as Rango) : "7");
  const [usuarioId, setUsuarioId] = useState(params.get("usuario") ?? "");
  const [tabla, setTabla] = useState(params.get("tabla") ?? "");
  const [accion, setAccion] = useState(params.get("accion") ?? "");
  const [origen, setOrigen] = useState(params.get("origen") ?? "");
  const [registroId, setRegistroId] = useState(params.get("registro") ?? "");

  const [renglones, setRenglones] = useState<RenglonBitacora[]>([]);
  const [hayMas, setHayMas] = useState(false);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [abiertos, setAbiertos] = useState<Set<number>>(new Set());

  const [cuentas, setCuentas] = useState<SeguridadUsuario[]>([]);
  const [restablecer, setRestablecer] = useState<SeguridadUsuario | null>(null);
  const [motivo, setMotivo] = useState("");
  const [guardando, setGuardando] = useState(false);

  const filtro = useMemo(
    () => ({
      desde: desdeRango(rango),
      usuarioId: usuarioId || undefined,
      tabla: tabla || undefined,
      accion: accion || undefined,
      origen: origen || undefined,
      registroId: registroId || undefined,
    }),
    [rango, usuarioId, tabla, accion, origen, registroId]
  );

  const cargar = useCallback(async () => {
    setCargando(true);
    try {
      const filas = await cargarBitacora(filtro);
      setRenglones(filas);
      setHayMas(filas.length === TAMANO_PAGINA);
      setError(null);
    } catch (e: any) {
      setError(e?.message ?? "Error desconocido");
    } finally {
      setCargando(false);
    }
  }, [filtro]);

  const cargarCuentas = useCallback(async () => {
    try {
      setCuentas(await cargarSeguridadUsuarios());
    } catch (e: any) {
      setError(e?.message ?? "Error desconocido");
    }
  }, []);

  useEffect(() => void cargar(), [cargar]);
  useEffect(() => void cargarCuentas(), [cargarCuentas]);

  // Los filtros quedan en la URL (se puede compartir o volver con «Atrás»).
  useEffect(() => {
    const p = new URLSearchParams();
    if (rango !== "7") p.set("rango", rango);
    if (usuarioId) p.set("usuario", usuarioId);
    if (tabla) p.set("tabla", tabla);
    if (accion) p.set("accion", accion);
    if (origen) p.set("origen", origen);
    if (registroId) p.set("registro", registroId);
    setParams(p, { replace: true });
  }, [rango, usuarioId, tabla, accion, origen, registroId, setParams]);

  const cargarMas = async () => {
    const ultimo = renglones[renglones.length - 1];
    if (!ultimo) return;
    setCargando(true);
    try {
      const filas = await cargarBitacora({ ...filtro, antesDe: ultimo.id });
      setRenglones((r) => [...r, ...filas]);
      setHayMas(filas.length === TAMANO_PAGINA);
    } catch (e: any) {
      toast.error(e?.message ?? "No se pudo cargar");
    } finally {
      setCargando(false);
    }
  };

  const alternar = (id: number) =>
    setAbiertos((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const resumen = useMemo(() => {
    const directos = renglones.filter((r) => r.origen === "base_directa").length;
    const bajas = renglones.filter((r) => r.accion === "delete").length;
    const sinDosPasos = cuentas.filter((c) => c.rol === "admin_primario" && c.estado === "activo" && !c.dosPasos).length;
    return { directos, bajas, sinDosPasos };
  }, [renglones, cuentas]);

  const exportar = () => {
    const csv = escribirCsv(
      ["Fecha", "Usuario", "Rol", "Acción", "Área", "Registro", "Vía", "IP", "Equipo", "Nivel", "Detalle"],
      renglones.map((r) => [
        new Date(r.ocurridoAt).toLocaleString("es-MX"),
        r.usuarioNombre ?? "",
        r.rol ? ROLES_LEGIBLES[r.rol] ?? r.rol : "",
        ACCIONES_BITACORA[r.accion] ?? r.accion,
        TABLAS_BITACORA[r.tabla] ?? r.tabla,
        etiquetaRegistro(r) ?? r.registroId ?? "",
        ORIGENES_BITACORA[r.origen] ?? r.origen,
        r.ip ?? "",
        r.equipo ?? "",
        r.aal ?? "",
        r.datos ? JSON.stringify(r.datos) : "",
      ])
    );
    descargarArchivo(`bitacora-${hoyISO()}.csv`, csv);
  };

  const confirmarRestablecer = async () => {
    if (!restablecer) return;
    setGuardando(true);
    try {
      await restablecerMfa(restablecer.usuarioId, motivo);
      toast.success(`Se quitó la verificación de ${restablecer.nombre}`, {
        description: "Sus sesiones se cerraron. Al volver a entrar tendrá que activarla de nuevo.",
      });
      setRestablecer(null);
      setMotivo("");
      void cargarCuentas();
      void cargar();
    } catch (e: any) {
      toast.error(e?.message ?? "No se pudo restablecer");
    } finally {
      setGuardando(false);
    }
  };

  return (
    <div className="p-6 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1>Bitácora y seguridad</h1>
          <p className="text-muted-foreground mt-1 max-w-3xl">
            Cada alta, cambio o baja y cada inicio de sesión, con quién, cuándo, desde qué equipo y el valor de antes y el de
            después. Nadie puede editarla ni borrarla, tampoco un administrador primario.
          </p>
        </div>
        <Button variant="outline" onClick={exportar} disabled={renglones.length === 0}>
          <Download className="w-4 h-4" />
          Exportar CSV
        </Button>
      </div>

      {error && (
        <div className="flex items-center gap-2 text-sm text-red-600 bg-red-50 dark:text-red-400 dark:bg-red-500/10 px-3 py-2 rounded-lg" role="alert">
          <AlertTriangle className="w-4 h-4 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard title="Movimientos en el periodo" value={renglones.length + (hayMas ? "+" : "")} icon={Users} />
        <StatCard title="Hechos directo en la base" value={resumen.directos} icon={ShieldAlert} color={resumen.directos ? "danger" : undefined} />
        <StatCard title="Primarios sin dos pasos" value={resumen.sinDosPasos} icon={KeyRound} color={resumen.sinDosPasos ? "warning" : undefined} />
      </div>

      {/* ------------------------------------------------ Seguridad de las cuentas */}
      <section className="space-y-3" aria-labelledby="titulo-cuentas">
        <h2 id="titulo-cuentas" className="text-lg font-medium">Seguridad de las cuentas</h2>
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-secondary/60 text-left">
              <tr>
                <th className="px-3 py-2 font-medium">Usuario</th>
                <th className="px-3 py-2 font-medium">Dos pasos</th>
                <th className="px-3 py-2 font-medium">Último inicio de sesión</th>
                <th className="px-3 py-2 font-medium">Equipos (30 días)</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {cuentas
                .filter((c) => c.estado === "activo" || c.rol === "admin_primario" || c.rol === "admin_secundario")
                .map((c) => (
                  <tr key={c.usuarioId} className="border-t">
                    <td className="px-3 py-2">
                      <button type="button" className="text-left hover:underline" onClick={() => setUsuarioId(c.usuarioId)}>
                        {c.nombre}
                      </button>
                      <div className="text-xs text-muted-foreground">
                        {c.rol ? ROLES_LEGIBLES[c.rol] ?? c.rol : "Sin rol"}
                        {c.estado !== "activo" && " · inactivo"}
                      </div>
                    </td>
                    <td className="px-3 py-2">
                      {c.dosPasos ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                          <ShieldCheck className="w-4 h-4" /> Activada
                        </span>
                      ) : c.rol === "admin_primario" ? (
                        <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400">
                          <AlertTriangle className="w-4 h-4" /> Sin activar
                        </span>
                      ) : (
                        <span className="text-muted-foreground">No</span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      {c.ultimoInicio ? (
                        <>
                          {fechaHora(c.ultimoInicio)}
                          <div className="text-xs text-muted-foreground">
                            {equipoLegible(c.ultimoEquipo)} · IP {c.ultimaIp ?? "—"}
                          </div>
                        </>
                      ) : (
                        <span className="text-muted-foreground">Sin registro</span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <span className={c.equipos30Dias > 3 ? "font-medium text-amber-700 dark:text-amber-400" : ""}>
                        <Monitor className="w-4 h-4 inline mr-1 -mt-0.5" />
                        {c.equipos30Dias}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right">
                      {c.dosPasos && c.usuarioId !== user?.id && (
                        <Button variant="outline" size="sm" onClick={() => setRestablecer(c)}>
                          Restablecer dos pasos
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* ------------------------------------------------ Movimientos */}
      <section className="space-y-3" aria-labelledby="titulo-movimientos">
        <h2 id="titulo-movimientos" className="text-lg font-medium">Movimientos</h2>
        <div className="flex flex-wrap gap-3">
          <select aria-label="Periodo" value={rango} onChange={(e) => setRango(e.target.value as Rango)} className={selectCls}>
            {Object.entries(RANGOS).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
          <select aria-label="Usuario" value={usuarioId} onChange={(e) => setUsuarioId(e.target.value)} className={selectCls}>
            <option value="">Todos los usuarios</option>
            {cuentas.map((c) => (
              <option key={c.usuarioId} value={c.usuarioId}>{c.nombre}</option>
            ))}
          </select>
          <select aria-label="Área" value={tabla} onChange={(e) => setTabla(e.target.value)} className={selectCls}>
            <option value="">Todas las áreas</option>
            {Object.entries(TABLAS_BITACORA)
              .sort((a, b) => a[1].localeCompare(b[1], "es"))
              .map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
          </select>
          <select aria-label="Acción" value={accion} onChange={(e) => setAccion(e.target.value)} className={selectCls}>
            <option value="">Todas las acciones</option>
            {Object.entries(ACCIONES_BITACORA).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
          <select aria-label="Vía" value={origen} onChange={(e) => setOrigen(e.target.value)} className={selectCls}>
            <option value="">Todas las vías</option>
            {Object.entries(ORIGENES_BITACORA).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
          {registroId && (
            <Button variant="ghost" onClick={() => setRegistroId("")}>
              Quitar filtro de registro
            </Button>
          )}
        </div>

        <div className="rounded-lg border divide-y">
          {renglones.length === 0 && !cargando && (
            <p className="px-4 py-8 text-center text-muted-foreground">No hay movimientos con estos filtros.</p>
          )}
          {renglones.map((r) => {
            const abierto = abiertos.has(r.id);
            const etiqueta = etiquetaRegistro(r);
            return (
              <div key={r.id} className={r.origen === "base_directa" ? "bg-red-50/60 dark:bg-red-500/5" : undefined}>
                <button
                  type="button"
                  onClick={() => alternar(r.id)}
                  aria-expanded={abierto}
                  className="w-full flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-left text-sm hover:bg-secondary/50"
                >
                  {abierto ? <ChevronDown className="w-4 h-4 flex-shrink-0" /> : <ChevronRight className="w-4 h-4 flex-shrink-0" />}
                  <span className="tabular-nums text-muted-foreground w-28">{fechaHora(r.ocurridoAt)}</span>
                  <span className="font-medium min-w-40">
                    {r.usuarioNombre ?? (r.origen === "base_directa" ? `Base de datos (${r.dbUsuario})` : "Sistema")}
                  </span>
                  <span className={`rounded-full px-2 py-0.5 text-xs ${claseAccion(r.accion)}`}>{ACCIONES_BITACORA[r.accion] ?? r.accion}</span>
                  <span>{TABLAS_BITACORA[r.tabla] ?? r.tabla}</span>
                  {etiqueta && <span className="text-muted-foreground truncate max-w-64">{etiqueta}</span>}
                  <span className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
                    {r.origen !== "app" && (
                      <span className={r.origen === "base_directa" ? "text-red-700 dark:text-red-400 font-medium" : ""}>
                        {ORIGENES_BITACORA[r.origen] ?? r.origen}
                      </span>
                    )}
                    {r.equipo && <span>{equipoLegible(r.equipo)}</span>}
                    {r.ip && <span>IP {r.ip}</span>}
                  </span>
                </button>
                {abierto && <Detalle r={r} onVerRegistro={() => { setTabla(r.tabla); setRegistroId(r.registroId ?? ""); setAccion(""); }} />}
              </div>
            );
          })}
        </div>
        {cargando && <p className="text-sm text-muted-foreground">Cargando…</p>}
        {hayMas && !cargando && (
          <Button variant="outline" onClick={cargarMas}>
            Cargar más
          </Button>
        )}
      </section>

      <Dialog open={!!restablecer} onOpenChange={(o) => { if (!o) { setRestablecer(null); setMotivo(""); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Restablecer la verificación de {restablecer?.nombre}</DialogTitle>
            <DialogDescription>
              Se quita su verificación en dos pasos y se cierran sus sesiones. Si es administrador primario, al volver a entrar
              tendrá que activarla con su teléfono. Queda en la bitácora y se avisa a los administradores primarios.
            </DialogDescription>
          </DialogHeader>
          <label className="space-y-1 block">
            <span className="text-sm font-medium">Motivo</span>
            <textarea
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              rows={3}
              placeholder="Ej. perdió su teléfono"
              className="w-full px-3 py-2 bg-secondary rounded-lg border border-transparent focus:border-primary focus:outline-none"
            />
          </label>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRestablecer(null)} disabled={guardando}>
              Cancelar
            </Button>
            <Button variant="destructive" onClick={confirmarRestablecer} disabled={guardando || motivo.trim().length < 5}>
              {guardando ? "Restableciendo…" : "Restablecer"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Detalle de un movimiento: los campos que cambiaron, o la fila completa en altas y bajas. */
function Detalle({ r, onVerRegistro }: { r: RenglonBitacora; onVerRegistro: () => void }) {
  const datos = r.datos ?? {};
  const esCambio = r.accion === "update";
  const campos = Object.entries(datos);
  return (
    <div className="px-4 pb-4 pt-1 text-sm space-y-3">
      {campos.length > 0 && (
        <div className="overflow-x-auto">
          <table className="text-sm">
            <thead className="text-left text-muted-foreground">
              <tr>
                <th className="pr-6 py-1 font-medium">Campo</th>
                {esCambio ? (
                  <>
                    <th className="pr-6 py-1 font-medium">Antes</th>
                    <th className="py-1 font-medium">Después</th>
                  </>
                ) : (
                  <th className="py-1 font-medium">{r.accion === "delete" ? "Valor borrado" : "Valor"}</th>
                )}
              </tr>
            </thead>
            <tbody>
              {campos.map(([k, v]) => {
                const cambio = esCambio && v && typeof v === "object" ? (v as { antes?: unknown; despues?: unknown }) : null;
                return (
                  <tr key={k} className="align-top">
                    <td className="pr-6 py-0.5 font-mono text-xs">{k}</td>
                    {cambio ? (
                      <>
                        <td className="pr-6 py-0.5 text-red-700 dark:text-red-400 line-through decoration-1 break-all">{valorLegible(cambio.antes)}</td>
                        <td className="py-0.5 text-emerald-700 dark:text-emerald-400 break-all">{valorLegible(cambio.despues)}</td>
                      </>
                    ) : (
                      <td className="py-0.5 break-all">{valorLegible(v)}</td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1 text-xs text-muted-foreground">
        <div><dt className="inline">Fecha exacta: </dt><dd className="inline">{new Date(r.ocurridoAt).toLocaleString("es-MX")}</dd></div>
        <div><dt className="inline">Vía: </dt><dd className="inline">{ORIGENES_BITACORA[r.origen] ?? r.origen} ({r.dbUsuario})</dd></div>
        <div><dt className="inline">Rol en ese momento: </dt><dd className="inline">{r.rol ? ROLES_LEGIBLES[r.rol] ?? r.rol : "—"}</dd></div>
        <div>
          <dt className="inline">Nivel de la sesión: </dt>
          <dd className="inline">{r.aal === "aal2" ? "Con verificación en dos pasos" : r.aal === "aal1" ? "Solo contraseña" : "—"}</dd>
        </div>
        <div className="sm:col-span-2"><dt className="inline">Equipo: </dt><dd className="inline break-all">{r.equipo ?? "—"}</dd></div>
        <div className="sm:col-span-2"><dt className="inline">Sesión: </dt><dd className="inline font-mono">{r.sesionId ?? "—"}</dd></div>
      </dl>
      {r.registroId && r.tabla !== "sesiones" && (
        <Button variant="outline" size="sm" onClick={onVerRegistro}>
          Ver toda la historia de este registro
        </Button>
      )}
    </div>
  );
}
