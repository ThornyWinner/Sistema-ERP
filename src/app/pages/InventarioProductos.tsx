/**
 * InventarioProductos.tsx — Inventario de productos terminados (ruta /inventario/productos).
 *
 * Tabla compacta con los productos del catálogo: foto, nombre, cortes/mangas,
 * categoría, tallas (de la primera a la última), colores, existencia y precio.
 * Se busca por nombre, categoría o color; se filtra por tipo de prenda (píldoras con
 * conteo) y "solo con existencia". Como el catálogo es largo, se muestran 40 renglones
 * y un botón carga los siguientes.
 *
 * Alta y edición solo para quien tiene permiso (el vendedor solo consulta).
 */
import { useMemo, useState } from "react";
import { useBusquedaUrl } from "../hooks/useBusquedaUrl";
import { Card, CardContent, CardHeader } from "../components/Card";
import FiltroChips from "../components/FiltroChips";
import { useErpData } from "../context/ErpDataContext";
import { useAuth } from "../context/AuthContext";
import { hasPermission } from "../utils/permissions";
import { Search, Plus, Edit, Eye, Image as ImageIcon, PackageSearch } from "lucide-react";
import { Link } from "react-router";
import { TIPOS_PRENDA } from "../data/modelo";
import { formatMonto } from "../lib/pagos";

/** Renglones que se muestran por tanda. */
const POR_PAGINA = 40;

export default function InventarioProductos() {
  // Productos reales de Supabase (alias mockProductos del prototipo).
  const { productos: mockProductos } = useErpData();
  const { user } = useAuth();
  const puedeCrear = !!user && hasPermission(user.rol, "/inventario/productos", "canCreate");
  const puedeEditar = !!user && hasPermission(user.rol, "/inventario/productos", "canEdit");
  const [searchTerm, setSearchTerm] = useBusquedaUrl();
  const [filterTipo, setFilterTipo] = useState<string>("all");
  const [soloExistencia, setSoloExistencia] = useState(false);
  const [mostrar, setMostrar] = useState(POR_PAGINA);

  // Productos que cumplen la búsqueda y "solo con existencia" (antes del tipo, para los conteos).
  const buscados = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return mockProductos.filter(
      (p) =>
        (!soloExistencia || p.stock > 0) &&
        (!q ||
          p.nombre.toLowerCase().includes(q) ||
          p.categoria.toLowerCase().includes(q) ||
          p.colores.some((c) => c.toLowerCase().includes(q)))
    );
  }, [mockProductos, searchTerm, soloExistencia]);
  const filteredProductos = buscados.filter((p) => filterTipo === "all" || p.tipo === filterTipo);
  const visibles = filteredProductos.slice(0, mostrar);
  const conExistencia = mockProductos.filter((p) => p.stock > 0).length;

  const opcionesTipo = [
    { valor: "all", texto: "Todos", conteo: buscados.length },
    ...TIPOS_PRENDA.map((t) => ({ valor: t.valor as string, texto: t.plural, conteo: buscados.filter((p) => p.tipo === t.valor).length })).filter(
      (o) => o.conteo > 0 || o.valor === filterTipo
    ),
  ];

  const cambiarFiltro = <T,>(fn: (v: T) => void) => (v: T) => {
    fn(v);
    setMostrar(POR_PAGINA);
  };

  const th = "px-4 py-3 text-left text-xs font-medium text-muted-foreground uppercase tracking-wider whitespace-nowrap";

  return (
    <div className="p-6 space-y-6">
      {/* Encabezado: alta solo para quien puede; el vendedor ve que es de consulta */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1>Inventario de Productos</h1>
          <p className="text-muted-foreground mt-1">
            {mockProductos.length} productos del catálogo · {conExistencia} con existencia para entrega inmediata
          </p>
        </div>
        {puedeCrear ? (
          <Link
            to="/productos/nuevo"
            className="flex items-center gap-2 px-4 py-2 bg-primary text-primary-foreground rounded-lg hover:bg-primary/90 transition-colors"
          >
            <Plus className="w-5 h-5" />
            Nuevo producto
          </Link>
        ) : (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1 text-sm text-muted-foreground">
            <Eye className="w-4 h-4" aria-hidden /> Solo consulta
          </span>
        )}
      </div>

      <Card>
        <CardHeader className="space-y-3">
          <div className="flex flex-col md:flex-row md:items-center gap-3">
            <div className="flex-1 relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" aria-hidden />
              <input
                type="search"
                aria-label="Buscar productos"
                placeholder="Buscar por nombre, marca/categoría o color…"
                value={searchTerm}
                onChange={(e) => cambiarFiltro(setSearchTerm)(e.target.value)}
                className="w-full pl-9 pr-4 py-2 bg-secondary rounded-lg border border-transparent focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
              />
            </div>
            <label className="inline-flex items-center gap-2 text-sm whitespace-nowrap cursor-pointer select-none">
              <input
                type="checkbox"
                checked={soloExistencia}
                onChange={(e) => cambiarFiltro(setSoloExistencia)(e.target.checked)}
                className="w-4 h-4 accent-[var(--primary)]"
              />
              Solo con existencia
            </label>
          </div>
          <FiltroChips etiqueta="Tipo de prenda" valor={filterTipo} onCambio={cambiarFiltro(setFilterTipo)} opciones={opcionesTipo} />
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-secondary">
                <tr>
                  <th className={th}>Producto</th>
                  <th className={th}>Tallas</th>
                  <th className={th}>Colores</th>
                  <th className={`${th} text-right`}>Existencia</th>
                  <th className={`${th} text-right`}>Precio</th>
                  {puedeEditar && (
                    <th className={th}>
                      <span className="sr-only">Acciones</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {visibles.map((producto) => {
                  const detalle = [
                    producto.categoria,
                    producto.cortes.join(", "),
                    producto.mangas.length ? `manga ${producto.mangas.map((m) => m.toLowerCase()).join(", ")}` : "",
                  ]
                    .filter(Boolean)
                    .join(" · ");
                  const tallas = producto.tallas;
                  return (
                    <tr key={producto.id} className="hover:bg-secondary/50 transition-colors">
                      {/* Foto + nombre + categoría, cortes y mangas en una línea */}
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-3">
                          {producto.imagen ? (
                            <img src={producto.imagen} alt="" loading="lazy" className="w-10 h-10 rounded-md object-cover bg-secondary shrink-0" />
                          ) : (
                            <div className="w-10 h-10 rounded-md bg-secondary flex items-center justify-center shrink-0" aria-hidden>
                              <ImageIcon className="w-4 h-4 text-muted-foreground" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="font-medium text-foreground leading-snug">{producto.nombre}</p>
                            {detalle && <p className="text-xs text-muted-foreground">{detalle}</p>}
                          </div>
                        </div>
                      </td>
                      {/* Tallas: de la primera a la última y cuántas son */}
                      <td className="px-4 py-2.5 text-sm whitespace-nowrap" title={tallas.join(", ")}>
                        {tallas.length === 0 ? (
                          <span className="text-muted-foreground">—</span>
                        ) : tallas.length <= 3 ? (
                          tallas.join(", ")
                        ) : (
                          <>
                            {tallas[0]} a {tallas[tallas.length - 1]}{" "}
                            <span className="text-xs text-muted-foreground">({tallas.length})</span>
                          </>
                        )}
                      </td>
                      {/* Colores: los dos primeros y cuántos más */}
                      <td className="px-4 py-2.5 text-sm" title={producto.colores.join(", ")}>
                        {producto.colores.length === 0 ? (
                          <span className="text-muted-foreground">—</span>
                        ) : (
                          <>
                            {producto.colores.slice(0, 2).join(", ")}
                            {producto.colores.length > 2 && (
                              <span className="text-xs text-muted-foreground"> +{producto.colores.length - 2}</span>
                            )}
                          </>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap tabular-nums">
                        {producto.stock > 0 ? (
                          <span className="font-medium text-foreground">{producto.stock} pzas</span>
                        ) : (
                          <span className="text-sm text-muted-foreground">Sobre pedido</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap tabular-nums">
                        {producto.precio > 0 ? (
                          <span className="font-medium text-foreground">{formatMonto(producto.precio)}</span>
                        ) : (
                          <span className="text-sm text-muted-foreground">Por cotizar</span>
                        )}
                      </td>
                      {puedeEditar && (
                        <td className="px-4 py-2.5">
                          <Link
                            to={`/productos/editar/${producto.id}`}
                            className="inline-flex items-center gap-1 text-sm text-primary hover:underline"
                            aria-label={`Editar ${producto.nombre}`}
                          >
                            <Edit className="w-4 h-4" aria-hidden />
                            Editar
                          </Link>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {filteredProductos.length === 0 ? (
            <div className="p-12 text-center space-y-2">
              <PackageSearch className="w-10 h-10 mx-auto text-muted-foreground/50" aria-hidden />
              <p className="text-muted-foreground">Ningún producto coincide con la búsqueda o el filtro.</p>
              <button
                type="button"
                onClick={() => {
                  setSearchTerm("");
                  setFilterTipo("all");
                  setSoloExistencia(false);
                }}
                className="text-sm font-medium text-primary hover:underline"
              >
                Quitar filtros
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3 text-sm text-muted-foreground">
              <span>
                Mostrando {visibles.length} de {filteredProductos.length}
              </span>
              {visibles.length < filteredProductos.length && (
                <button
                  type="button"
                  onClick={() => setMostrar((n) => n + POR_PAGINA)}
                  className="rounded-lg border border-border bg-card px-4 py-2 font-medium text-foreground hover:bg-secondary"
                >
                  Mostrar {Math.min(POR_PAGINA, filteredProductos.length - visibles.length)} más
                </button>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
