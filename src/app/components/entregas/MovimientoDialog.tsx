/**
 * MovimientoDialog.tsx — Registrar que las prendas de una orden cambian de manos
 * (bitácora de entregas, sql/bitacora_entregas.sql).
 *
 * Dos tipos: «Pasa a otra persona» (taller → sede, entre personas o entre sedes) y
 * «Entrega al cliente». Quien entrega es la persona con sesión (o alguien más con su PIN);
 * quien recibe confirma con su PIN o, si es el cliente, escribe su nombre. Se anotan las
 * piezas por producto y talla y firman los dos en pantalla.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, ArrowRightLeft, Loader2, PackageCheck } from "lucide-react";
import {
  cargarBitacora,
  cargarPersonasFirma,
  cargarSedes,
  detalleTalla,
  imprimirMovimiento,
  registrarMovimiento,
  type Custodia,
  type PartidaEntrega,
  type PersonaFirma,
  type Sede,
  type TipoMovimiento,
} from "../../lib/bitacoraEntregas";
import { Button } from "../ui/button";
import { Label } from "../ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import FirmaPad from "./FirmaPad";

export interface PedidoMovimiento {
  orden_id: string;
  folio: string;
  cliente: string;
  custodia: Custodia | null;
  partidas: PartidaEntrega[];
}

const claseCampo =
  "w-full h-10 rounded-md border border-border bg-input-background px-3 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20";

/** Piezas que aún no recibe el cliente en una partida. */
const pendientesCliente = (p: PartidaEntrega) => Math.max(p.piezas - p.entregadas_cliente, 0);

export default function MovimientoDialog({
  pedido,
  tipoInicial = "traspaso",
  onClose,
  onRegistrado,
}: {
  pedido: PedidoMovimiento | null;
  tipoInicial?: TipoMovimiento;
  onClose: () => void;
  /** Tras registrar (para recargar la bitácora o la lista). */
  onRegistrado: (r: { ordenEntregada: boolean }) => void;
}) {
  const [personas, setPersonas] = useState<PersonaFirma[]>([]);
  const [sedes, setSedes] = useState<Sede[]>([]);
  const [tipo, setTipo] = useState<TipoMovimiento>(tipoInicial);
  const [sede, setSede] = useState("");
  const [entrega, setEntrega] = useState("");
  const [entregaPin, setEntregaPin] = useState("");
  const [recibe, setRecibe] = useState("");
  const [recibePin, setRecibePin] = useState("");
  const [cliente, setCliente] = useState("");
  const [identificacion, setIdentificacion] = useState("");
  const [cantidades, setCantidades] = useState<Record<string, string>>({});
  const [notas, setNotas] = useState("");
  const [firmaEntrega, setFirmaEntrega] = useState<string | null>(null);
  const [firmaRecibe, setFirmaRecibe] = useState<string | null>(null);
  const [errorPin, setErrorPin] = useState<{ campo: string; error: string } | null>(null);
  const [guardando, setGuardando] = useState(false);
  // El lienzo de firma se reinicia al cambiar de pedido o de tipo.
  const [claveFirmas, setClaveFirmas] = useState(0);

  const yo = personas.find((p) => p.soy_yo);

  // Al abrir: cargar personas y sedes, y poner los valores iniciales.
  useEffect(() => {
    if (!pedido) return;
    let vigente = true;
    Promise.all([cargarPersonasFirma(), cargarSedes()])
      .then(([ps, ss]) => {
        if (!vigente) return;
        setPersonas(ps);
        setSedes(ss);
        const mio = ps.find((p) => p.soy_yo);
        setSede(pedido.custodia?.sede_id ?? "");
        // Entrega quien lo tiene registrado; si no hay nadie, quien tiene la sesión.
        setEntrega(pedido.custodia?.empleado_id ?? mio?.id ?? "");
      })
      .catch((err) => toast.error("No se pudieron cargar las personas y sedes", { description: err.message }));
    setTipo(tipoInicial);
    setEntregaPin("");
    setRecibe("");
    setRecibePin("");
    setCliente("");
    setIdentificacion("");
    setNotas("");
    setFirmaEntrega(null);
    setFirmaRecibe(null);
    setErrorPin(null);
    setClaveFirmas((k) => k + 1);
    return () => {
      vigente = false;
    };
  }, [pedido, tipoInicial]);

  // Piezas sugeridas: las del último traspaso, o lo que falta por entregar al cliente.
  useEffect(() => {
    if (!pedido) return;
    const inicial: Record<string, string> = {};
    for (const p of pedido.partidas) {
      const sugerida = tipo === "entrega_cliente" ? pendientesCliente(p) : p.en_ultimo_traspaso ?? pendientesCliente(p);
      inicial[p.orden_detalle_id] = String(sugerida);
    }
    setCantidades(inicial);
  }, [pedido, tipo]);

  const maximo = useCallback(
    (p: PartidaEntrega) => (tipo === "entrega_cliente" ? pendientesCliente(p) : p.piezas),
    [tipo]
  );

  const totalPiezas = useMemo(
    () => Object.values(cantidades).reduce((a, v) => a + (parseInt(v, 10) || 0), 0),
    [cantidades]
  );

  const personaEntrega = personas.find((p) => p.id === entrega);
  const personaRecibe = personas.find((p) => p.id === recibe);
  const entregaPidePin = !!entrega && entrega !== yo?.id;
  const recibePidePin = tipo === "traspaso" && !!recibe && recibe !== yo?.id;
  const otroLoTenia = !!pedido?.custodia && !!entrega && entrega !== pedido.custodia.empleado_id;

  const excedidas = pedido?.partidas.filter((p) => (parseInt(cantidades[p.orden_detalle_id] ?? "0", 10) || 0) > maximo(p)) ?? [];

  const faltante = (): string | null => {
    if (!sede) return "Elige la sede donde se hace la entrega.";
    if (!entrega) return "Elige quién entrega.";
    if (entregaPidePin && !/^\d{4}$/.test(entregaPin)) return "Falta el PIN de quien entrega.";
    if (tipo === "traspaso") {
      if (!recibe) return "Elige quién recibe.";
      if (recibe === entrega) return "Quien entrega y quien recibe deben ser personas distintas.";
      if (recibePidePin && !/^\d{4}$/.test(recibePin)) return "Falta el PIN de quien recibe.";
    } else if (cliente.trim().length < 3) {
      return "Escribe el nombre de quien recibe por parte del cliente.";
    }
    if (totalPiezas <= 0) return "Indica cuántas piezas se entregan.";
    if (excedidas.length) {
      const p = excedidas[0];
      return `${p.producto}${p.talla ? ` talla ${p.talla}` : ""}: se pueden entregar como máximo ${maximo(p)} pieza(s).`;
    }
    if (!firmaEntrega) return "Falta la firma de quien entrega.";
    if (!firmaRecibe) return "Falta la firma de quien recibe.";
    return null;
  };

  const guardar = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!pedido) return;
    const falta = faltante();
    if (falta) {
      toast.error(falta);
      return;
    }
    setGuardando(true);
    setErrorPin(null);
    try {
      const r = await registrarMovimiento({
        orden_id: pedido.orden_id,
        tipo,
        sede_id: sede,
        entrega_empleado_id: entrega,
        entrega_pin: entregaPidePin ? entregaPin : undefined,
        recibe_empleado_id: tipo === "traspaso" ? recibe : undefined,
        recibe_pin: recibePidePin ? recibePin : undefined,
        recibe_cliente_nombre: tipo === "entrega_cliente" ? cliente.trim() : undefined,
        recibe_cliente_identificacion: tipo === "entrega_cliente" ? identificacion.trim() || undefined : undefined,
        partidas: pedido.partidas
          .map((p) => ({ orden_detalle_id: p.orden_detalle_id, cantidad: parseInt(cantidades[p.orden_detalle_id] ?? "0", 10) || 0 }))
          .filter((p) => p.cantidad > 0),
        firma_entrega: firmaEntrega!,
        firma_recibe: firmaRecibe!,
        notas: notas.trim() || undefined,
      });
      if (!r.ok) {
        setErrorPin({ campo: r.campo ?? "", error: r.error });
        toast.error(r.error);
        return;
      }
      const idMov = r.id;
      toast.success(
        r.orden_entregada
          ? `Orden ${pedido.folio} entregada completa al cliente`
          : tipo === "entrega_cliente"
            ? `Entrega parcial registrada en ${pedido.folio}`
            : `Movimiento registrado: ${pedido.folio} lo tiene ${personaRecibe?.nombre ?? ""}`,
        {
          duration: 12000,
          action: {
            label: "Imprimir formato",
            onClick: async () => {
              try {
                const b = await cargarBitacora(pedido.orden_id);
                const m = b.movimientos.find((x) => x.id === idMov);
                if (m) imprimirMovimiento(b, m);
              } catch (err: any) {
                toast.error("No se pudo abrir el formato", { description: err?.message });
              }
            },
          },
        }
      );
      onRegistrado({ ordenEntregada: r.orden_entregada });
      onClose();
    } catch (err: any) {
      toast.error("No se pudo registrar el movimiento", { description: err?.message });
    } finally {
      setGuardando(false);
    }
  };

  const avisoSinPin = (p: PersonaFirma | undefined) =>
    p && !p.soy_yo && !p.tiene_pin ? (
      <p className="text-xs text-status-pending-text">
        {p.nombre} no tiene PIN. Puede ponerlo en su cuenta (menú con su nombre → «Mi PIN») o pedírselo al administrador.
      </p>
    ) : null;

  return (
    <Dialog open={!!pedido} onOpenChange={(v) => !v && !guardando && onClose()}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Bitácora de entrega · {pedido?.folio}</DialogTitle>
          <DialogDescription>
            {pedido?.cliente}
            {pedido?.custodia && (
              <>
                {" · "}Lo tiene registrado <strong className="text-foreground">{pedido.custodia.empleado}</strong> en{" "}
                {pedido.custodia.sede}
              </>
            )}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={guardar} className="space-y-5">
          {/* Tipo de movimiento */}
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Tipo de movimiento">
            {(
              [
                ["traspaso", ArrowRightLeft, "Pasa a otra persona", "Del taller a la sede, entre personas o entre sedes"],
                ["entrega_cliente", PackageCheck, "Entrega al cliente", "Sale del negocio; firma quien recibe"],
              ] as const
            ).map(([valor, Icono, titulo, ayuda]) => (
              <button
                key={valor}
                type="button"
                role="radio"
                aria-checked={tipo === valor}
                onClick={() => setTipo(valor)}
                className={`flex items-start gap-3 rounded-lg border p-3 text-left transition-colors ${
                  tipo === valor ? "border-primary bg-primary/5 ring-2 ring-primary/30" : "border-border hover:bg-secondary"
                }`}
              >
                <Icono className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden />
                <span>
                  <span className="block text-sm font-medium">{titulo}</span>
                  <span className="block text-xs text-muted-foreground">{ayuda}</span>
                </span>
              </button>
            ))}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="mov-sede">Sede donde se entrega *</Label>
            <select id="mov-sede" value={sede} onChange={(e) => setSede(e.target.value)} className={claseCampo}>
              <option value="">Elige la sede…</option>
              {sedes.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.nombre}
                </option>
              ))}
            </select>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            {/* Quien entrega */}
            <fieldset className="space-y-2 rounded-lg border border-border p-3">
              <legend className="px-1 text-sm font-medium">Entrega</legend>
              <select
                aria-label="Quién entrega"
                value={entrega}
                onChange={(e) => {
                  setEntrega(e.target.value);
                  setEntregaPin("");
                }}
                className={claseCampo}
              >
                <option value="">Elige quién entrega…</option>
                {personas.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nombre}
                    {p.soy_yo ? " (yo)" : ""}
                  </option>
                ))}
              </select>
              {entregaPidePin && (
                <div className="space-y-1">
                  <Label htmlFor="mov-pin-entrega">PIN de {personaEntrega?.nombre ?? "quien entrega"}</Label>
                  <input
                    id="mov-pin-entrega"
                    type="password"
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={4}
                    value={entregaPin}
                    onChange={(e) => setEntregaPin(e.target.value.replace(/\D/g, ""))}
                    aria-invalid={errorPin?.campo === "entrega_pin"}
                    className={`${claseCampo} tracking-[0.5em]`}
                  />
                  {errorPin?.campo === "entrega_pin" && <p className="text-xs text-destructive">{errorPin.error}</p>}
                </div>
              )}
              {avisoSinPin(personaEntrega)}
              {otroLoTenia && (
                <p className="flex gap-1.5 rounded-md bg-status-in-progress-bg p-2 text-xs text-status-in-progress-text">
                  <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
                  El pedido lo tiene registrado {pedido?.custodia?.empleado}. Quedará anotado que lo entregó otra persona.
                </p>
              )}
            </fieldset>

            {/* Quien recibe */}
            <fieldset className="space-y-2 rounded-lg border border-border p-3">
              <legend className="px-1 text-sm font-medium">Recibe</legend>
              {tipo === "traspaso" ? (
                <>
                  <select
                    aria-label="Quién recibe"
                    value={recibe}
                    onChange={(e) => {
                      setRecibe(e.target.value);
                      setRecibePin("");
                    }}
                    className={claseCampo}
                  >
                    <option value="">Elige quién recibe…</option>
                    {personas
                      .filter((p) => p.id !== entrega)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.nombre}
                          {p.soy_yo ? " (yo)" : ""}
                        </option>
                      ))}
                  </select>
                  {recibePidePin && (
                    <div className="space-y-1">
                      <Label htmlFor="mov-pin-recibe">PIN de {personaRecibe?.nombre ?? "quien recibe"}</Label>
                      <input
                        id="mov-pin-recibe"
                        type="password"
                        inputMode="numeric"
                        autoComplete="off"
                        maxLength={4}
                        value={recibePin}
                        onChange={(e) => setRecibePin(e.target.value.replace(/\D/g, ""))}
                        aria-invalid={errorPin?.campo === "recibe_pin"}
                        className={`${claseCampo} tracking-[0.5em]`}
                      />
                      {errorPin?.campo === "recibe_pin" && <p className="text-xs text-destructive">{errorPin.error}</p>}
                    </div>
                  )}
                  {avisoSinPin(personaRecibe)}
                </>
              ) : (
                <>
                  <div className="space-y-1">
                    <Label htmlFor="mov-cliente">Nombre de quien recibe *</Label>
                    <input
                      id="mov-cliente"
                      value={cliente}
                      maxLength={120}
                      onChange={(e) => setCliente(e.target.value)}
                      placeholder="Ing. Ana Torres"
                      className={claseCampo}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="mov-ident">
                      Identificación o puesto <span className="text-muted-foreground">(opcional)</span>
                    </Label>
                    <input
                      id="mov-ident"
                      value={identificacion}
                      maxLength={120}
                      onChange={(e) => setIdentificacion(e.target.value)}
                      placeholder="INE, gafete o «Compras»"
                      className={claseCampo}
                    />
                  </div>
                </>
              )}
            </fieldset>
          </div>

          {/* Piezas por producto y talla */}
          <div className="space-y-2">
            <p className="text-sm font-medium">
              Piezas que se entregan <span className="font-normal text-muted-foreground">· total {totalPiezas}</span>
            </p>
            <div className="overflow-hidden rounded-lg border border-border">
              <table className="w-full text-sm">
                <thead className="bg-secondary text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium">Producto</th>
                    <th className="px-3 py-2 text-right font-medium">
                      {tipo === "entrega_cliente" ? "Por entregar" : "De la orden"}
                    </th>
                    <th className="w-28 px-3 py-2 text-right font-medium">Se entregan</th>
                  </tr>
                </thead>
                <tbody>
                  {pedido?.partidas.map((p) => {
                    const max = maximo(p);
                    const valor = cantidades[p.orden_detalle_id] ?? "";
                    const excede = (parseInt(valor, 10) || 0) > max;
                    return (
                      <tr key={p.orden_detalle_id} className="border-t border-border">
                        <td className="px-3 py-2">
                          {p.producto}
                          {detalleTalla(p) && <span className="block text-xs text-muted-foreground">{detalleTalla(p)}</span>}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">{max}</td>
                        <td className="px-3 py-2 text-right">
                          <input
                            type="number"
                            inputMode="numeric"
                            min={0}
                            max={max}
                            aria-label={`Piezas de ${p.producto} ${p.talla ?? ""}`}
                            value={valor}
                            onChange={(e) => setCantidades((c) => ({ ...c, [p.orden_detalle_id]: e.target.value }))}
                            aria-invalid={excede}
                            aria-describedby={excede ? `max-${p.orden_detalle_id}` : undefined}
                            className={`h-9 w-20 rounded-md border bg-input-background px-2 text-right tabular-nums ${
                              excede ? "border-destructive" : "border-border"
                            }`}
                          />
                          {excede && (
                            <span id={`max-${p.orden_detalle_id}`} className="mt-1 block text-xs font-medium text-destructive">
                              Máximo {max}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {excedidas.length > 0 && (
              <p role="alert" className="text-sm font-medium text-destructive">
                {tipo === "entrega_cliente"
                  ? "No se pueden entregar más piezas de las que faltan por entregar al cliente. Corrige las cantidades en rojo."
                  : "No se pueden entregar más piezas de las que tiene la orden. Corrige las cantidades en rojo."}
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              Cuenten las prendas antes de firmar: si llegan menos que en el paso anterior, la bitácora lo marca.
            </p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="mov-notas">
              Notas <span className="text-muted-foreground">(opcional)</span>
            </Label>
            <textarea
              id="mov-notas"
              rows={2}
              maxLength={1000}
              value={notas}
              onChange={(e) => setNotas(e.target.value)}
              placeholder="Dónde quedó guardado, en qué caja, qué faltó…"
              className="w-full rounded-md border border-border bg-input-background px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
            />
          </div>

          {/* Firmas */}
          <div className="grid gap-4 sm:grid-cols-2" key={claveFirmas}>
            <FirmaPad etiqueta={`Firma de quien entrega${personaEntrega ? `: ${personaEntrega.nombre}` : ""}`} onCambio={setFirmaEntrega} />
            <FirmaPad
              etiqueta={`Firma de quien recibe${
                tipo === "entrega_cliente" ? (cliente.trim() ? `: ${cliente.trim()}` : "") : personaRecibe ? `: ${personaRecibe.nombre}` : ""
              }`}
              onCambio={setFirmaRecibe}
            />
          </div>

          <DialogFooter className="sticky -bottom-6 -mx-6 -mb-6 border-t border-border bg-background px-6 py-4">
            <Button type="button" variant="outline" onClick={onClose} disabled={guardando}>
              Cancelar
            </Button>
            <Button type="submit" disabled={guardando}>
              {guardando && <Loader2 className="animate-spin" />}
              {tipo === "entrega_cliente" ? "Registrar entrega al cliente" : "Registrar movimiento"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
