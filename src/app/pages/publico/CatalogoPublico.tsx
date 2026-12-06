/**
 * CatalogoPublico.tsx — Catálogo de productos que comparte el vendedor (ruta /catalogo/:token).
 *
 * El visitante lo abre sin iniciar sesión: busca y filtra por categoría, ve foto, tela,
 * tallas, colores y precio (si el catálogo los muestra; si es para un cliente, sus
 * precios especiales y el mayoreo). Arma una lista con cantidades y pide cotización:
 * se avisa al vendedor y, si no es cliente, queda como prospecto
 * (sql/comprobantes_prospectos_catalogo.sql). La lista se guarda en el navegador.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "react-router";
import { CheckCircle2, ImageOff, Loader2, Minus, Plus, Search, Send, Shirt, ShoppingBag, Trash2, X, XCircle } from "lucide-react";
import PaginaPublica, { TarjetaPublica } from "../../components/PaginaPublica";
import ContactoAsesor from "../../components/ContactoAsesor";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../../components/ui/dialog";
import { formatMonto } from "../../lib/pagos";
import { formatFecha } from "../../lib/fechas";
import { etiquetaTipoPrenda } from "../../data/modelo";
import { cargarCatalogoPublico, solicitarCotizacion, type CatalogoPublico as Catalogo, type ProductoPublico } from "../../lib/catalogoPublico";

interface Renglon {
  productoId: string;
  nombre: string;
  cantidad: number;
  talla?: string;
  color?: string;
}

const CLASE_CAMPO =
  "w-full px-3 py-3 bg-input-background border border-border rounded-lg focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 text-base";

/** "S a 3XL" o "S, M" (las tallas ya vienen ordenadas). */
const rangoTallas = (t: string[]) => (t.length === 0 ? "" : t.length <= 3 ? t.join(", ") : `${t[0]} a ${t[t.length - 1]}`);

function leerLista(token: string): Renglon[] {
  try {
    const v = JSON.parse(localStorage.getItem(`catalogo:${token}`) ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export default function CatalogoPublico() {
  const { token = "" } = useParams();
  const [datos, setDatos] = useState<Catalogo | null>(null);
  const [estado, setEstado] = useState<"cargando" | "listo" | "no_existe" | "error">("cargando");
  const [busqueda, setBusqueda] = useState("");
  const [categoria, setCategoria] = useState<string | null>(null);
  const [detalle, setDetalle] = useState<ProductoPublico | null>(null);
  const [lista, setLista] = useState<Renglon[]>(() => leerLista(token));
  const [pidiendo, setPidiendo] = useState(false);
  const [enviada, setEnviada] = useState<{ productos: number; piezas: number } | null>(null);

  const cargar = useCallback(async () => {
    setEstado("cargando");
    try {
      if (!/^[0-9a-f-]{36}$/i.test(token)) return setEstado("no_existe");
      const c = await cargarCatalogoPublico(token);
      setDatos(c);
      setEstado(c ? "listo" : "no_existe");
    } catch {
      setEstado("error");
    }
  }, [token]);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  useEffect(() => {
    document.title = datos?.titulo ? `${datos.titulo} · Catálogo` : "Catálogo";
  }, [datos]);

  useEffect(() => {
    try {
      localStorage.setItem(`catalogo:${token}`, JSON.stringify(lista));
    } catch {
      /* sin almacenamiento: la lista vive solo en esta visita */
    }
  }, [lista, token]);

  const categorias = useMemo(
    () => [...new Set((datos?.productos ?? []).map((p) => p.categoria).filter((c): c is string => !!c))],
    [datos]
  );

  const visibles = useMemo(() => {
    const q = busqueda
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "")
      .toLowerCase()
      .trim();
    return (datos?.productos ?? []).filter((p) => {
      if (categoria && p.categoria !== categoria) return false;
      if (!q) return true;
      return [p.nombre, p.categoria, p.composicion, p.tipoPrenda && etiquetaTipoPrenda(p.tipoPrenda), ...p.colores]
        .filter(Boolean)
        .join(" ")
        .normalize("NFD")
        .replace(/\p{Diacritic}/gu, "")
        .toLowerCase()
        .includes(q);
    });
  }, [datos, busqueda, categoria]);

  const piezas = lista.reduce((s, r) => s + r.cantidad, 0);

  const agregar = (r: Renglon) =>
    setLista((l) => {
      const i = l.findIndex((x) => x.productoId === r.productoId && x.talla === r.talla && x.color === r.color);
      if (i < 0) return [...l, r];
      const copia = [...l];
      copia[i] = { ...copia[i], cantidad: Math.min(copia[i].cantidad + r.cantidad, 100000) };
      return copia;
    });

  if (estado === "cargando") {
    return (
      <PaginaPublica>
        <TarjetaPublica className="flex items-center justify-center gap-2 py-12 text-muted-foreground">
          <Loader2 className="w-5 h-5 animate-spin" /> Cargando catálogo…
        </TarjetaPublica>
      </PaginaPublica>
    );
  }

  if (estado !== "listo" || !datos || !datos.disponible) {
    return (
      <PaginaPublica empresa={datos?.empresa}>
        <TarjetaPublica className="text-center py-10 space-y-2">
          <XCircle className="w-10 h-10 mx-auto text-muted-foreground" />
          <h1 className="text-xl font-semibold">
            {estado === "error" ? "No pudimos abrir el catálogo" : datos && !datos.disponible ? "Este catálogo ya no está disponible" : "Enlace no válido"}
          </h1>
          <p className="text-sm text-muted-foreground">
            {estado === "error"
              ? "Revisa tu conexión e inténtalo de nuevo."
              : `Pide uno actualizado a ${datos?.vendedor ? `${datos.vendedor}, tu asesor` : "tu asesor de ventas"}.`}
          </p>
          {estado === "error" && (
            <button onClick={() => void cargar()} className="mt-2 px-4 py-2 bg-primary text-primary-foreground rounded-lg text-sm">
              Reintentar
            </button>
          )}
        </TarjetaPublica>
      </PaginaPublica>
    );
  }

  return (
    <PaginaPublica empresa={datos.empresa} amplio>
      <TarjetaPublica className="space-y-2">
        <h1 className="text-xl sm:text-2xl font-semibold">{datos.titulo}</h1>
        {datos.mensaje && <p className="text-sm whitespace-pre-line">{datos.mensaje}</p>}
        <p className="text-xs text-muted-foreground">
          {datos.cliente && <>Precios especiales para {datos.cliente}. </>}
          {datos.mostrarPrecios ? "Precios por pieza, más IVA; pueden variar por talla y bordado. " : "Pide tu cotización con los productos que te interesen. "}
          {datos.venceEl && <>Válido hasta el {formatFecha(datos.venceEl, { day: "numeric", month: "long" })}. </>}
          {datos.vendedor && <>Te atiende {datos.vendedor}.</>}
        </p>
      </TarjetaPublica>

      <div className="space-y-3">
        <div className="relative">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <input
            type="search"
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
            placeholder="Buscar camisa, overol, mezclilla…"
            aria-label="Buscar productos"
            className={`${CLASE_CAMPO} pl-9`}
          />
        </div>
        {categorias.length > 1 && (
          <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1" role="group" aria-label="Categorías">
            {[null, ...categorias].map((c) => (
              <button
                key={c ?? "todas"}
                type="button"
                aria-pressed={categoria === c}
                onClick={() => setCategoria(c)}
                className={`shrink-0 px-3 py-1.5 rounded-full text-sm border ${
                  categoria === c ? "bg-primary text-primary-foreground border-transparent" : "bg-card border-border hover:bg-secondary"
                }`}
              >
                {c ?? "Todo"}
              </button>
            ))}
          </div>
        )}
      </div>

      {visibles.length === 0 ? (
        <TarjetaPublica className="text-center py-10 text-sm text-muted-foreground">
          {datos.productos.length === 0 ? "Este catálogo aún no tiene productos." : "Ningún producto coincide con tu búsqueda."}
        </TarjetaPublica>
      ) : (
        <ul className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
          {visibles.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => setDetalle(p)}
                className="w-full h-full text-left bg-card border border-border rounded-xl overflow-hidden hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <Foto p={p} className="aspect-square" />
                <div className="p-3 space-y-1">
                  <p className="text-sm font-medium leading-snug line-clamp-2">{p.nombre}</p>
                  {p.tallas.length > 0 && <p className="text-xs text-muted-foreground">Tallas {rangoTallas(p.tallas)}</p>}
                  {p.precio != null && (
                    <p className="text-sm">
                      <span className="text-xs text-muted-foreground">desde </span>
                      <span className="font-semibold">{formatMonto(p.precio)}</span>
                      {p.precioBase != null && p.precioBase > p.precio && (
                        <span className="ml-1 text-xs text-muted-foreground line-through">{formatMonto(p.precioBase)}</span>
                      )}
                    </p>
                  )}
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}

      {/* Espacio para que la barra fija no tape el último renglón */}
      {lista.length > 0 && <div className="h-20" aria-hidden />}

      {lista.length > 0 && !enviada && (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card/95 backdrop-blur px-4 py-3">
          <div className="mx-auto max-w-6xl flex items-center justify-between gap-3">
            <p className="text-sm">
              <ShoppingBag className="inline w-4 h-4 mr-1 -mt-0.5" aria-hidden />
              {lista.length} producto(s) · {piezas} pieza(s)
            </p>
            <button
              type="button"
              onClick={() => setPidiendo(true)}
              className="px-4 py-2.5 rounded-lg bg-primary text-primary-foreground font-medium text-sm flex items-center gap-2"
            >
              <Send className="w-4 h-4" aria-hidden /> Pedir cotización
            </button>
          </div>
        </div>
      )}

      {enviada && (
        <TarjetaPublica className="text-center py-8 space-y-2" aria-live="polite">
          <CheckCircle2 className="w-10 h-10 mx-auto text-status-completed" />
          <h2 className="text-lg font-semibold">¡Recibimos tu solicitud!</h2>
          <p className="text-sm text-muted-foreground">
            {enviada.productos} producto(s), {enviada.piezas} pieza(s). {datos.vendedor ?? "Tu asesor"} te enviará la cotización en breve.
          </p>
          <button type="button" onClick={() => setEnviada(null)} className="text-sm text-primary hover:underline">
            Seguir viendo el catálogo
          </button>
        </TarjetaPublica>
      )}

      <DetalleProducto
        producto={detalle}
        mostrarPrecios={datos.mostrarPrecios}
        onClose={() => setDetalle(null)}
        onAgregar={(r) => {
          agregar(r);
          setDetalle(null);
        }}
      />
      <PedirCotizacion
        abierto={pidiendo}
        token={token}
        lista={lista}
        onCambiar={setLista}
        onClose={() => setPidiendo(false)}
        onEnviada={(r) => {
          setLista([]);
          setPidiendo(false);
          setEnviada(r);
          window.scrollTo({ top: document.body.scrollHeight, behavior: "smooth" });
        }}
      />
      <ContactoAsesor tipo="catalogo" token={token} nombre={datos.vendedor} referencia={`el catálogo «${datos.titulo}»`} className="pb-24" />
    </PaginaPublica>
  );
}

function Foto({ p, className = "" }: { p: ProductoPublico; className?: string }) {
  const [rota, setRota] = useState(false);
  if (p.imagenUrl && !rota) {
    return <img src={p.imagenUrl} alt={p.nombre} loading="lazy" onError={() => setRota(true)} className={`w-full object-cover bg-secondary ${className}`} />;
  }
  return (
    <div className={`w-full bg-secondary flex flex-col items-center justify-center gap-1 text-muted-foreground ${className}`}>
      {rota ? <ImageOff className="w-8 h-8" aria-hidden /> : <Shirt className="w-10 h-10" aria-hidden />}
      {p.tipoPrenda && <span className="text-xs">{etiquetaTipoPrenda(p.tipoPrenda)}</span>}
    </div>
  );
}

function DetalleProducto({
  producto: p,
  mostrarPrecios,
  onClose,
  onAgregar,
}: {
  producto: ProductoPublico | null;
  mostrarPrecios: boolean;
  onClose: () => void;
  onAgregar: (r: Renglon) => void;
}) {
  const [cantidad, setCantidad] = useState(10);
  const [talla, setTalla] = useState("");
  const [color, setColor] = useState("");
  useEffect(() => {
    if (!p) return;
    setCantidad(10);
    setTalla("");
    setColor("");
  }, [p]);
  if (!p) return null;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-2xl max-h-[92vh] overflow-y-auto p-0 gap-0">
        <div className="grid sm:grid-cols-2">
          <Foto p={p} className="aspect-square sm:h-full" />
          <div className="p-5 space-y-4">
            <DialogHeader className="text-left">
              <DialogTitle className="leading-snug pr-6">{p.nombre}</DialogTitle>
              <DialogDescription>{[p.categoria, p.tipoPrenda && etiquetaTipoPrenda(p.tipoPrenda)].filter(Boolean).join(" · ")}</DialogDescription>
            </DialogHeader>
            {mostrarPrecios && p.precio != null && (
              <div>
                <p>
                  <span className="text-sm text-muted-foreground">desde </span>
                  <span className="text-xl font-semibold">{formatMonto(p.precio)}</span>
                  <span className="text-xs text-muted-foreground"> + IVA</span>
                  {p.precioBase != null && p.precioBase > p.precio && (
                    <span className="ml-2 text-sm text-muted-foreground line-through">{formatMonto(p.precioBase)}</span>
                  )}
                </p>
                {p.escalas.length > 0 && (
                  <p className="text-xs text-muted-foreground">
                    Mayoreo: {p.escalas.map((e) => `${e.min}+ pzs −${e.pct} %`).join(", ")}
                  </p>
                )}
              </div>
            )}
            {p.composicion && (
              <p className="text-sm">
                <span className="text-muted-foreground">Tela: </span>
                {p.composicion}
              </p>
            )}
            {p.incluye && (
              <p className="text-sm">
                <span className="text-muted-foreground">Incluye: </span>
                {p.incluye}
              </p>
            )}
            {p.tallas.length > 0 && (
              <Opciones titulo="Talla" opciones={p.tallas} valor={talla} onCambiar={setTalla} />
            )}
            {p.colores.length > 0 && (
              <Opciones titulo="Color" opciones={p.colores} valor={color} onCambiar={setColor} />
            )}
            <div>
              <p className="text-sm font-medium mb-1.5" id="det-cant">
                Piezas
              </p>
              <Contador valor={cantidad} onCambiar={setCantidad} etiqueta="det-cant" />
            </div>
            <button
              type="button"
              onClick={() => onAgregar({ productoId: p.id, nombre: p.nombre, cantidad, talla: talla || undefined, color: color || undefined })}
              className="w-full py-3 rounded-lg bg-primary text-primary-foreground font-medium flex items-center justify-center gap-2"
            >
              <Plus className="w-4 h-4" aria-hidden /> Agregar a mi lista
            </button>
            <p className="text-xs text-muted-foreground">
              Si aún no sabes tallas o colores, déjalos en blanco: los vemos en la cotización. También bordamos tu logotipo.
            </p>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Opciones({ titulo, opciones, valor, onCambiar }: { titulo: string; opciones: string[]; valor: string; onCambiar: (v: string) => void }) {
  return (
    <fieldset>
      <legend className="text-sm font-medium mb-1.5">
        {titulo} <span className="font-normal text-muted-foreground">(opcional)</span>
      </legend>
      <div className="flex flex-wrap gap-1.5">
        {opciones.map((o) => (
          <button
            key={o}
            type="button"
            aria-pressed={valor === o}
            onClick={() => onCambiar(valor === o ? "" : o)}
            className={`px-2.5 py-1 rounded-md text-sm border ${valor === o ? "bg-primary text-primary-foreground border-transparent" : "border-border hover:bg-secondary"}`}
          >
            {o}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function Contador({ valor, onCambiar, etiqueta }: { valor: number; onCambiar: (n: number) => void; etiqueta: string }) {
  const fijar = (n: number) => onCambiar(Math.min(Math.max(Math.floor(n) || 1, 1), 100000));
  return (
    <div className="inline-flex items-center rounded-lg border border-border">
      <button type="button" onClick={() => fijar(valor - 1)} className="p-2.5 hover:bg-secondary rounded-l-lg" aria-label="Una pieza menos">
        <Minus className="w-4 h-4" />
      </button>
      <input
        type="number"
        inputMode="numeric"
        min={1}
        value={valor}
        aria-labelledby={etiqueta}
        onChange={(e) => fijar(Number(e.target.value))}
        className="w-20 text-center bg-transparent py-2 focus:outline-none [appearance:textfield]"
      />
      <button type="button" onClick={() => fijar(valor + 1)} className="p-2.5 hover:bg-secondary rounded-r-lg" aria-label="Una pieza más">
        <Plus className="w-4 h-4" />
      </button>
    </div>
  );
}

function PedirCotizacion({
  abierto,
  token,
  lista,
  onCambiar,
  onClose,
  onEnviada,
}: {
  abierto: boolean;
  token: string;
  lista: Renglon[];
  onCambiar: (l: Renglon[]) => void;
  onClose: () => void;
  onEnviada: (r: { productos: number; piezas: number }) => void;
}) {
  const [nombre, setNombre] = useState("");
  const [empresa, setEmpresa] = useState("");
  const [telefono, setTelefono] = useState("");
  const [email, setEmail] = useState("");
  const [mensaje, setMensaje] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const enviar = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!nombre.trim()) return setError("Escribe tu nombre.");
    if (!telefono.trim() && !email.trim()) return setError("Déjanos un teléfono o un correo para enviarte la cotización.");
    if (lista.length === 0) return setError("Tu lista está vacía.");
    setEnviando(true);
    try {
      const r = await solicitarCotizacion(token, { nombre, empresa, telefono, email, mensaje, productos: lista });
      onEnviada(r);
    } catch (err) {
      setError((err as Error).message || "No se pudo enviar. Inténtalo de nuevo.");
    } finally {
      setEnviando(false);
    }
  };

  return (
    <Dialog open={abierto} onOpenChange={(o) => !o && !enviando && onClose()}>
      <DialogContent className="sm:max-w-lg max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Pedir cotización</DialogTitle>
          <DialogDescription>Revisa tu lista y déjanos tus datos para enviarte precios y tiempos de entrega.</DialogDescription>
        </DialogHeader>
        <form onSubmit={enviar} className="space-y-4">
          <ul className="divide-y divide-border rounded-lg border border-border">
            {lista.map((r, i) => (
              <li key={`${r.productoId}-${r.talla}-${r.color}`} className="flex items-center gap-2 p-2.5">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium truncate">{r.nombre}</p>
                  {(r.talla || r.color) && <p className="text-xs text-muted-foreground">{[r.talla && `Talla ${r.talla}`, r.color].filter(Boolean).join(" · ")}</p>}
                </div>
                <input
                  type="number"
                  min={1}
                  inputMode="numeric"
                  value={r.cantidad}
                  aria-label={`Piezas de ${r.nombre}`}
                  onChange={(e) => {
                    const copia = [...lista];
                    copia[i] = { ...r, cantidad: Math.min(Math.max(Math.floor(Number(e.target.value)) || 1, 1), 100000) };
                    onCambiar(copia);
                  }}
                  className="w-20 px-2 py-1.5 text-center bg-input-background border border-border rounded-md"
                />
                <button
                  type="button"
                  onClick={() => onCambiar(lista.filter((_, j) => j !== i))}
                  className="p-2 rounded-md hover:bg-secondary text-muted-foreground"
                  aria-label={`Quitar ${r.nombre}`}
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </li>
            ))}
            {lista.length === 0 && (
              <li className="p-3 text-sm text-muted-foreground flex items-center gap-2">
                <X className="w-4 h-4" /> Tu lista está vacía.
              </li>
            )}
          </ul>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label htmlFor="sc-nombre" className="text-sm font-medium">
                Tu nombre *
              </label>
              <input id="sc-nombre" value={nombre} maxLength={120} autoComplete="name" onChange={(e) => setNombre(e.target.value)} className={CLASE_CAMPO} />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="sc-empresa" className="text-sm font-medium">
                Empresa <span className="font-normal text-muted-foreground">(opcional)</span>
              </label>
              <input id="sc-empresa" value={empresa} maxLength={200} autoComplete="organization" onChange={(e) => setEmpresa(e.target.value)} className={CLASE_CAMPO} />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="sc-tel" className="text-sm font-medium">
                Teléfono / WhatsApp
              </label>
              <input id="sc-tel" type="tel" value={telefono} maxLength={20} autoComplete="tel" onChange={(e) => setTelefono(e.target.value)} className={CLASE_CAMPO} />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="sc-email" className="text-sm font-medium">
                Correo
              </label>
              <input id="sc-email" type="email" value={email} maxLength={160} autoComplete="email" onChange={(e) => setEmail(e.target.value)} className={CLASE_CAMPO} />
            </div>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="sc-mensaje" className="text-sm font-medium">
              ¿Algo más? <span className="font-normal text-muted-foreground">(opcional)</span>
            </label>
            <textarea
              id="sc-mensaje"
              rows={3}
              maxLength={1000}
              value={mensaje}
              onChange={(e) => setMensaje(e.target.value)}
              className={CLASE_CAMPO}
              placeholder="Bordado del logo en el pecho, fecha en que los necesitas…"
            />
          </div>
          {error && (
            <p role="alert" className="text-sm text-red-600 dark:text-red-400">
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={enviando || lista.length === 0}
            className="w-full py-3 rounded-lg bg-primary text-primary-foreground font-medium disabled:opacity-60 flex items-center justify-center gap-2"
          >
            {enviando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" aria-hidden />}
            Enviar solicitud
          </button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
