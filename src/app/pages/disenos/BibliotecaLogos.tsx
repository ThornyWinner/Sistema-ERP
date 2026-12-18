/**
 * BibliotecaLogos.tsx — Biblioteca de logos por cliente (ruta /disenos/logos).
 *
 * Todos los logos guardados con su técnica, ubicación, medidas, colores, hilos,
 * puntadas y archivos (vista previa, editable de Corel Draw / Illustrator y ponchado).
 * Se filtra por cliente (?cliente=<id>), técnica y búsqueda; los archivados se ocultan
 * salvo que se pidan. Diseño y el admin primario dan de alta y editan; vendedores y
 * el admin secundario consultan y descargan.
 *
 * Cada logo dice cuántas órdenes lo han usado y la última: al repetir el pedido se
 * liga solo a la orden nueva (copiar_logos_orden).
 */
import { useMemo, useState } from "react";
import { useCambiosEnVivo } from "../../lib/enVivo";
import { useSearchParams } from "react-router";
import { toast } from "sonner";
import { Download, Gift, Library, Palette, Pencil, Plus, Search, Shapes, Waypoints as Spool } from "lucide-react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import KitMarcaDialog, { type DestinoKit } from "../../components/disenos/KitMarcaDialog";
import CatalogoHilosDialog from "../../components/disenos/CatalogoHilosDialog";
import { Card, CardContent } from "../../components/Card";
import Esqueleto from "../../components/Esqueleto";
import LogoMiniatura from "../../components/disenos/LogoMiniatura";
import LogoDialog, { type DestinoLogo } from "../../components/disenos/LogoDialog";
import { useAuth } from "../../context/AuthContext";
import { useBusquedaUrl } from "../../hooks/useBusquedaUrl";
import { hasPermission } from "../../utils/permissions";
import { formatFecha } from "../../lib/fechas";
import {
  PROGRAMAS,
  TECNICAS,
  bonificarCargoDesarrollo,
  cargoPendiente,
  descargarArchivoLogo,
  resumenMedidas,
  textoCargo,
  useBibliotecaLogos,
  type LogoCliente,
  type TecnicaLogo,
} from "../../lib/logosCliente";

const control =
  "px-4 py-2 bg-secondary rounded-lg border border-transparent focus:border-primary focus:outline-none";

export default function BibliotecaLogos() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const clienteFiltro = params.get("cliente") ?? "";
  const { logos, cargando, disponible, recargar } = useBibliotecaLogos();
  // En vivo: logos que otros agregan, editan o archivan (sql/sistema_en_vivo.sql).
  useCambiosEnVivo("biblioteca-logos", [{ tabla: "logos_cliente" }], () => void recargar(), disponible);
  const [busqueda, setBusqueda] = useBusquedaUrl();
  const [tecnica, setTecnica] = useState<"todas" | TecnicaLogo>("todas");
  const [archivados, setArchivados] = useState(false);
  const [editando, setEditando] = useState<DestinoLogo | null>(null);
  const [kit, setKit] = useState<DestinoKit | null>(null);
  const [catalogoHilos, setCatalogoHilos] = useState(false);
  // Bonificación del cargo de desarrollo (admin primario): logo y motivo.
  const [bonificando, setBonificando] = useState<{ id: string; motivo: string } | null>(null);

  const puedeEditar = !!user && hasPermission(user.rol, "/disenos/logos", "canEdit");
  const esAdmin = user?.rol === "admin_primario";

  const bonificar = async (l: LogoCliente, si: boolean, motivo?: string) => {
    try {
      await bonificarCargoDesarrollo(l.id, si, motivo);
      toast.success(si ? "Cargo bonificado: no se cobrará" : "El cargo vuelve a estar pendiente de cobro");
      setBonificando(null);
      void recargar();
    } catch (err: any) {
      toast.error("No se pudo guardar", { description: err?.message });
    }
  };

  const clientes = useMemo(() => {
    const m = new Map<string, string>();
    for (const l of logos) m.set(l.clienteId, l.cliente);
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1], "es"));
  }, [logos]);

  const termino = busqueda.trim().toLowerCase();
  const visibles = logos.filter(
    (l) =>
      (archivados || l.activo) &&
      (!clienteFiltro || l.clienteId === clienteFiltro) &&
      (tecnica === "todas" || l.tecnica === tecnica) &&
      (!termino ||
        [l.nombre, l.cliente, l.posicion, l.notas, l.ultimaOrden, l.archivoFuenteNombre, l.archivoPonchadoNombre, ...l.colores, ...l.hilos].some(
          (v) => v?.toLowerCase().includes(termino)
        ))
  );

  // Agrupados por cliente.
  const grupos = useMemo(() => {
    const m = new Map<string, { cliente: string; logos: LogoCliente[] }>();
    for (const l of visibles) {
      const g = m.get(l.clienteId) ?? { cliente: l.cliente, logos: [] };
      g.logos.push(l);
      m.set(l.clienteId, g);
    }
    return [...m.entries()];
  }, [visibles]);

  const descargar = (l: LogoCliente, tipo: "fuente" | "ponchado") =>
    descargarArchivoLogo(l, tipo).catch((err) => toast.error("No se pudo descargar", { description: err?.message }));

  if (!disponible) {
    return (
      <div className="p-6 space-y-2">
        <h1>Biblioteca de logos</h1>
        <p className="text-muted-foreground">
          Falta aplicar el script sql/diseno_biblioteca_fichas.sql en la base de datos para usar la biblioteca.
        </p>
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1>Biblioteca de logos</h1>
          <p className="text-muted-foreground mt-1">
            Logos de cada cliente con medidas, posición, colores de hilo y archivos de Corel, Illustrator y ponchado. Se reutilizan al
            repetir un pedido.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" className="gap-2" onClick={() => setCatalogoHilos(true)}>
            <Spool className="w-4 h-4" /> Catálogo de hilos
          </Button>
          {puedeEditar && (
            <Button
              className="gap-2"
              onClick={() =>
                setEditando({
                  clienteId: clienteFiltro || undefined,
                  clienteNombre: clientes.find(([id]) => id === clienteFiltro)?.[1],
                })
              }
            >
              <Plus className="w-4 h-4" /> Nuevo logo
            </Button>
          )}
        </div>
      </div>

      <div className="flex flex-col md:flex-row gap-3">
        <div className="flex-1 relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-muted-foreground" />
          <input
            type="search"
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
            placeholder="Buscar por nombre, cliente, color, hilo, archivo u orden…"
            aria-label="Buscar logos"
            className="w-full pl-10 pr-4 py-2 bg-secondary rounded-lg border border-transparent focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
          />
        </div>
        <select
          aria-label="Filtrar por cliente"
          value={clienteFiltro}
          onChange={(e) => {
            const p = new URLSearchParams(params);
            if (e.target.value) p.set("cliente", e.target.value);
            else p.delete("cliente");
            setParams(p, { replace: true });
          }}
          className={control}
        >
          <option value="">Todos los clientes</option>
          {clientes.map(([id, nombre]) => (
            <option key={id} value={id}>
              {nombre}
            </option>
          ))}
        </select>
        <select aria-label="Filtrar por técnica" value={tecnica} onChange={(e) => setTecnica(e.target.value as typeof tecnica)} className={control}>
          <option value="todas">Todas las técnicas</option>
          {Object.entries(TECNICAS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-2 text-sm whitespace-nowrap">
          <input type="checkbox" checked={archivados} onChange={(e) => setArchivados(e.target.checked)} />
          Ver archivados
        </label>
      </div>

      <Esqueleto activo={cargando}>
        {grupos.length === 0 ? (
          <Card>
            <CardContent className="py-12 text-center space-y-2">
              <Library className="w-10 h-10 mx-auto text-muted-foreground" />
              <p className="font-medium">{logos.length === 0 ? "Aún no hay logos guardados" : "Ningún logo coincide con el filtro"}</p>
              <p className="text-sm text-muted-foreground">
                Diseño los guarda desde aquí o desde la tarjeta del producto («Logos» → «Guardar boceto aprobado como logo»).
              </p>
            </CardContent>
          </Card>
        ) : (
          // Un bloque por cliente; los bloques se acomodan en columnas (como un muro) para
          // que los clientes con uno o dos logos no dejen huecos.
          <div className="columns-1 lg:columns-2 2xl:columns-3 gap-6">
            {grupos.map(([clienteId, g]) => (
              <section key={clienteId} className="mb-6 break-inside-avoid rounded-lg border border-border bg-card" aria-label={g.cliente}>
                <h2 className="flex items-center gap-2 border-b border-border px-4 py-3 text-base font-semibold">
                  <Shapes className="w-5 h-5 shrink-0 text-primary" aria-hidden />
                  <span className="min-w-0 truncate">{g.cliente}</span>
                  <span className="text-sm font-normal text-muted-foreground whitespace-nowrap">· {g.logos.length} logo(s)</span>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="gap-1 ml-auto shrink-0"
                    onClick={() => setKit({ clienteId, cliente: g.cliente, editable: puedeEditar })}
                  >
                    <Palette className="w-4 h-4" /> Kit de marca
                  </Button>
                </h2>
                <div className="divide-y divide-border">
                  {g.logos.map((l) => (
                    <div key={l.id} className={l.activo ? "" : "opacity-60"}>
                      <div className="p-4 space-y-3">
                        <div className="flex gap-3">
                          <LogoMiniatura logo={l} className="h-20 w-20" />
                          <div className="min-w-0 flex-1 space-y-1">
                            <p className="font-medium leading-tight">{l.nombre}</p>
                            <p className="text-xs text-muted-foreground">
                              {TECNICAS[l.tecnica]}
                              {l.programa ? ` · ${PROGRAMAS[l.programa]}` : ""}
                              {!l.activo && " · Archivado"}
                            </p>
                            {resumenMedidas(l) && <p className="text-sm">{resumenMedidas(l)}</p>}
                            {l.puntadas ? <p className="text-xs text-muted-foreground">{l.puntadas.toLocaleString("es-MX")} puntadas</p> : null}
                          </div>
                        </div>
                        {l.posicion && <p className="text-xs text-muted-foreground">{l.posicion}</p>}
                        {(l.hilos.length > 0 || l.colores.length > 0) && (
                          <div className="flex flex-wrap gap-1">
                            {[...l.hilos, ...l.colores].map((c, i) => (
                              <span key={i} className="rounded-full bg-secondary px-2 py-0.5 text-xs">
                                {c}
                              </span>
                            ))}
                          </div>
                        )}
                        <p className="text-xs text-muted-foreground">
                          {l.vecesUsado > 0
                            ? `Usado en ${l.vecesUsado} orden(es) · última ${l.ultimaOrden ?? ""} (${formatFecha(l.ultimaFecha)})`
                            : "Aún no se usa en ninguna orden"}
                        </p>
                        {textoCargo(l) && (
                          <div className="space-y-1.5">
                            <p className={`text-xs ${cargoPendiente(l) ? "text-status-pending-text font-medium" : "text-muted-foreground"}`}>
                              {textoCargo(l)}
                            </p>
                            {esAdmin && !l.cargoOrdenId && bonificando?.id !== l.id && (
                              <button
                                type="button"
                                className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                                onClick={() => (l.cargoExento ? void bonificar(l, false) : setBonificando({ id: l.id, motivo: "" }))}
                              >
                                <Gift className="w-3 h-3" /> {l.cargoExento ? "Volver a cobrarlo" : "Bonificar (no cobrar)"}
                              </button>
                            )}
                            {bonificando?.id === l.id && (
                              <div className="flex gap-2">
                                <Input
                                  aria-label="Motivo de la bonificación"
                                  placeholder="Motivo (cliente frecuente, error nuestro…)"
                                  maxLength={300}
                                  value={bonificando.motivo}
                                  onChange={(e) => setBonificando({ id: l.id, motivo: e.target.value })}
                                />
                                <Button size="sm" disabled={!bonificando.motivo.trim()} onClick={() => bonificar(l, true, bonificando.motivo)}>
                                  Bonificar
                                </Button>
                                <Button size="sm" variant="ghost" onClick={() => setBonificando(null)}>
                                  Cancelar
                                </Button>
                              </div>
                            )}
                          </div>
                        )}
                        {/* Descargas: solo los archivos que existen; si no hay, se dice por qué */}
                        <div className="flex flex-wrap items-center gap-2">
                          {l.archivoFuente && (
                            <Button size="sm" variant="outline" className="gap-1" onClick={() => descargar(l, "fuente")}>
                              <Download className="w-4 h-4" /> Editable
                            </Button>
                          )}
                          {l.archivoPonchado && (
                            <Button size="sm" variant="outline" className="gap-1" onClick={() => descargar(l, "ponchado")}>
                              <Download className="w-4 h-4" /> Ponchado
                            </Button>
                          )}
                          {!l.archivoFuente && !l.archivoPonchado && (
                            <span className="text-xs text-muted-foreground">Diseño aún no sube el editable ni el ponchado</span>
                          )}
                          {puedeEditar && (
                            <Button size="sm" variant="ghost" className="gap-1 ml-auto" onClick={() => setEditando({ logo: l })}>
                              <Pencil className="w-4 h-4" /> Editar
                            </Button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </Esqueleto>

      <LogoDialog
        destino={editando}
        onClose={() => setEditando(null)}
        onGuardado={() => {
          setEditando(null);
          void recargar();
        }}
      />
      <KitMarcaDialog destino={kit} onClose={() => setKit(null)} />
      <CatalogoHilosDialog open={catalogoHilos} onClose={() => setCatalogoHilos(false)} editable={puedeEditar} />
    </div>
  );
}
