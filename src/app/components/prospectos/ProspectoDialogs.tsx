/**
 * ProspectoDialogs.tsx — Diálogos de prospectos (lib/prospectos.ts):
 *  - ProspectoDialog: alta o edición (empresa/persona, contacto, origen, qué busca,
 *    valor estimado y próximo contacto).
 *  - SeguimientoDialog: cuándo volver a contactarlo (y, si es nuevo, marcarlo contactado).
 *  - PerderDialog: motivo de pérdida (precio, tiempo de entrega, competencia…).
 */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { Button } from "../ui/button";
import { hoyISO } from "../../lib/fechas";
import { enDias } from "../../lib/clientesCrm";
import {
  MOTIVO_PERDIDA_LABEL,
  ORIGENES_CAPTURA,
  ORIGEN_LABEL,
  cambiarEtapa,
  guardarProspecto,
  perderProspecto,
  programarSeguimiento,
  validarProspecto,
  type MotivoPerdida,
  type Prospecto,
  type ProspectoCaptura,
} from "../../lib/prospectos";

const claseCampo =
  "w-full px-4 py-2 bg-secondary rounded-lg border border-transparent focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20";

const vacio = (): ProspectoCaptura => ({
  nombre: "",
  contacto: "",
  telefono: "",
  email: "",
  origen: "recomendacion",
  interes: "",
  valorEstimado: "",
  etapa: "nuevo",
  proximoContacto: enDias(1),
  notas: "",
});

export function ProspectoDialog({
  open,
  editando,
  onClose,
  onGuardado,
}: {
  open: boolean;
  editando?: Prospecto | null;
  onClose: () => void;
  onGuardado: () => void;
}) {
  const [p, setP] = useState<ProspectoCaptura>(vacio());
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    if (!open) return;
    setP(
      editando
        ? {
            nombre: editando.nombre,
            contacto: editando.contacto ?? "",
            telefono: editando.telefono ?? "",
            email: editando.email ?? "",
            origen: editando.origen,
            interes: editando.interes ?? "",
            valorEstimado: editando.valorEstimado == null ? "" : String(editando.valorEstimado),
            etapa: editando.etapa,
            proximoContacto: editando.proximoContacto ?? "",
            notas: editando.notas ?? "",
          }
        : vacio()
    );
  }, [open, editando]);

  const guardar = async (e: React.FormEvent) => {
    e.preventDefault();
    const problema = validarProspecto(p);
    if (problema) return toast.error(problema);
    setGuardando(true);
    try {
      await guardarProspecto(p, editando?.id);
      toast.success(editando ? "Prospecto actualizado" : "Prospecto agregado", {
        description: editando ? undefined : p.proximoContacto ? "Te lo recordaremos en «Mis pendientes»." : undefined,
      });
      onGuardado();
      onClose();
    } catch (err) {
      toast.error("No se pudo guardar", { description: (err as Error).message });
    } finally {
      setGuardando(false);
    }
  };

  // Origen fijo si lo puso el sistema (catálogo o cotización).
  const origenes = ORIGENES_CAPTURA.includes(p.origen) ? ORIGENES_CAPTURA : [p.origen, ...ORIGENES_CAPTURA];

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !guardando && onClose()}>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{editando ? "Editar prospecto" : "Nuevo prospecto"}</DialogTitle>
          <DialogDescription>Alguien que podría comprarnos. Al cotizarle o venderle, avanza solo.</DialogDescription>
        </DialogHeader>
        <form onSubmit={guardar} className="space-y-4">
          <div>
            <label htmlFor="pr-nombre" className="block text-sm font-medium mb-1.5">
              Empresa o persona *
            </label>
            <input id="pr-nombre" required maxLength={200} value={p.nombre} onChange={(e) => setP({ ...p, nombre: e.target.value })} className={claseCampo} placeholder="Constructora del Valle" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="pr-contacto" className="block text-sm font-medium mb-1.5">
                Contacto
              </label>
              <input id="pr-contacto" maxLength={120} value={p.contacto} onChange={(e) => setP({ ...p, contacto: e.target.value })} className={claseCampo} placeholder="Lic. Ana Torres, compras" />
            </div>
            <div>
              <label htmlFor="pr-tel" className="block text-sm font-medium mb-1.5">
                Teléfono
              </label>
              <input id="pr-tel" type="tel" maxLength={40} value={p.telefono} onChange={(e) => setP({ ...p, telefono: e.target.value })} className={claseCampo} />
            </div>
            <div>
              <label htmlFor="pr-email" className="block text-sm font-medium mb-1.5">
                Correo
              </label>
              <input id="pr-email" type="email" maxLength={160} value={p.email} onChange={(e) => setP({ ...p, email: e.target.value })} className={claseCampo} />
            </div>
            <div>
              <label htmlFor="pr-origen" className="block text-sm font-medium mb-1.5">
                ¿Cómo llegó?
              </label>
              <select id="pr-origen" value={p.origen} onChange={(e) => setP({ ...p, origen: e.target.value as ProspectoCaptura["origen"] })} className={claseCampo}>
                {origenes.map((o) => (
                  <option key={o} value={o}>
                    {ORIGEN_LABEL[o]}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label htmlFor="pr-interes" className="block text-sm font-medium mb-1.5">
              ¿Qué busca?
            </label>
            <textarea id="pr-interes" rows={2} maxLength={500} value={p.interes} onChange={(e) => setP({ ...p, interes: e.target.value })} className={claseCampo} placeholder="80 camisas de mezclilla bordadas para planta, en marzo" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="pr-valor" className="block text-sm font-medium mb-1.5">
                Valor estimado <span className="font-normal text-muted-foreground">(opcional)</span>
              </label>
              <input id="pr-valor" type="number" min={0} step="0.01" inputMode="decimal" value={p.valorEstimado} onChange={(e) => setP({ ...p, valorEstimado: e.target.value })} className={claseCampo} placeholder="$" />
            </div>
            <div>
              <label htmlFor="pr-proximo" className="block text-sm font-medium mb-1.5">
                Próximo contacto
              </label>
              <input id="pr-proximo" type="date" value={p.proximoContacto} onChange={(e) => setP({ ...p, proximoContacto: e.target.value })} className={claseCampo} />
            </div>
          </div>
          {!editando && (
            <fieldset>
              <legend className="text-sm font-medium mb-1.5">Etapa</legend>
              <div className="flex gap-2">
                {(["nuevo", "contactado"] as const).map((e) => (
                  <button
                    key={e}
                    type="button"
                    aria-pressed={p.etapa === e}
                    onClick={() => setP({ ...p, etapa: e })}
                    className={`px-3 py-1.5 rounded-full text-sm border ${p.etapa === e ? "bg-primary text-primary-foreground border-transparent" : "border-border hover:bg-secondary"}`}
                  >
                    {e === "nuevo" ? "Aún no lo contacto" : "Ya hablé con él"}
                  </button>
                ))}
              </div>
            </fieldset>
          )}
          <div>
            <label htmlFor="pr-notas" className="block text-sm font-medium mb-1.5">
              Notas <span className="font-normal text-muted-foreground">(opcional)</span>
            </label>
            <textarea id="pr-notas" rows={2} maxLength={1000} value={p.notas} onChange={(e) => setP({ ...p, notas: e.target.value })} className={claseCampo} />
          </div>
          {/* Fijo abajo: en pantallas bajas el formulario no cabe y el botón quedaba fuera de vista. */}
          <DialogFooter className="sticky -bottom-6 -mx-6 -mb-6 border-t border-border bg-background px-6 py-4">
            <Button type="button" variant="outline" onClick={onClose} disabled={guardando}>
              Cancelar
            </Button>
            <Button type="submit" disabled={guardando}>
              {guardando && <Loader2 className="animate-spin" />}
              {editando ? "Guardar cambios" : "Agregar prospecto"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const PLAZOS = [
  { texto: "Mañana", dias: 1 },
  { texto: "En 3 días", dias: 3 },
  { texto: "En una semana", dias: 7 },
  { texto: "En 2 semanas", dias: 14 },
];

export function SeguimientoDialog({
  prospecto,
  onClose,
  onListo,
}: {
  prospecto: Prospecto | null;
  onClose: () => void;
  onListo: () => void;
}) {
  const [fecha, setFecha] = useState(enDias(3));
  const [contactado, setContactado] = useState(true);
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    if (!prospecto) return;
    setFecha(enDias(3));
    setContactado(true);
  }, [prospecto]);
  if (!prospecto) return null;
  const esNuevo = prospecto.etapa === "nuevo";

  const guardar = async (e: React.FormEvent) => {
    e.preventDefault();
    setGuardando(true);
    try {
      if (esNuevo && contactado) await cambiarEtapa(prospecto.id, "contactado", fecha || null);
      else await programarSeguimiento(prospecto.id, fecha || null);
      toast.success(fecha ? "Seguimiento programado" : "Seguimiento quitado");
      onListo();
      onClose();
    } catch (err) {
      toast.error("No se pudo guardar", { description: (err as Error).message });
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !guardando && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Próximo contacto</DialogTitle>
          <DialogDescription>{prospecto.nombre}: te lo recordaremos en «Mis pendientes» ese día.</DialogDescription>
        </DialogHeader>
        <form onSubmit={guardar} className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {PLAZOS.map((p) => (
              <button
                key={p.dias}
                type="button"
                aria-pressed={fecha === enDias(p.dias)}
                onClick={() => setFecha(enDias(p.dias))}
                className={`px-3 py-1.5 rounded-full text-sm border ${fecha === enDias(p.dias) ? "bg-primary text-primary-foreground border-transparent" : "border-border hover:bg-secondary"}`}
              >
                {p.texto}
              </button>
            ))}
          </div>
          <div>
            <label htmlFor="sg-fecha" className="block text-sm font-medium mb-1.5">
              Fecha
            </label>
            <input id="sg-fecha" type="date" min={hoyISO()} value={fecha} onChange={(e) => setFecha(e.target.value)} className={claseCampo} />
          </div>
          {esNuevo && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={contactado} onChange={(e) => setContactado(e.target.checked)} className="w-4 h-4" />
              Ya lo contacté (pasa a «Contactado»)
            </label>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={guardando}>
              Cancelar
            </Button>
            <Button type="submit" disabled={guardando}>
              {guardando && <Loader2 className="animate-spin" />}
              Guardar
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function PerderDialog({
  prospecto,
  onClose,
  onListo,
}: {
  prospecto: Prospecto | null;
  onClose: () => void;
  onListo: () => void;
}) {
  const [motivo, setMotivo] = useState<MotivoPerdida | null>(null);
  const [nota, setNota] = useState("");
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    if (!prospecto) return;
    setMotivo(null);
    setNota("");
  }, [prospecto]);
  if (!prospecto) return null;

  const guardar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!motivo) return toast.error("Elige el motivo");
    setGuardando(true);
    try {
      await perderProspecto(prospecto.id, motivo, nota);
      toast.success(`${prospecto.nombre}: marcado como perdido`, { description: "Puedes reabrirlo si vuelve a buscarte." });
      onListo();
      onClose();
    } catch (err) {
      toast.error("No se pudo guardar", { description: (err as Error).message });
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !guardando && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>¿Por qué se perdió?</DialogTitle>
          <DialogDescription>{prospecto.nombre}. Saber los motivos ayuda a ajustar precios y tiempos.</DialogDescription>
        </DialogHeader>
        <form onSubmit={guardar} className="space-y-4">
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Motivo">
            {(Object.keys(MOTIVO_PERDIDA_LABEL) as MotivoPerdida[]).map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={motivo === m}
                onClick={() => setMotivo(m)}
                className={`px-3 py-1.5 rounded-full text-sm border ${motivo === m ? "bg-primary text-primary-foreground border-transparent" : "border-border hover:bg-secondary"}`}
              >
                {MOTIVO_PERDIDA_LABEL[m]}
              </button>
            ))}
          </div>
          <div>
            <label htmlFor="pd-nota" className="block text-sm font-medium mb-1.5">
              Detalle <span className="font-normal text-muted-foreground">(opcional)</span>
            </label>
            <textarea id="pd-nota" rows={2} maxLength={300} value={nota} onChange={(e) => setNota(e.target.value)} className={claseCampo} placeholder="La competencia le dio $40 menos por camisa" />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={guardando}>
              Cancelar
            </Button>
            <Button type="submit" disabled={guardando}>
              {guardando && <Loader2 className="animate-spin" />}
              Marcar perdido
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
