-- pagos_bloquear_orden_cancelada.sql — No se registran abonos a órdenes canceladas.
--
-- Amplía private.validar_pago_no_excede_total (trigger BEFORE INSERT en public.pagos):
-- además de no exceder el total, rechaza un pago positivo si la orden está «Cancelada»
-- o su pago está «Cancelado». Aplica a todas las vías: abono desde la orden o Cobranza
-- y confirmación de comprobantes de pago. Los reembolsos de devoluciones (monto negativo,
-- con devolucion_id) siguen permitidos.
--
-- Idempotente: se puede ejecutar más de una vez.

create or replace function private.validar_pago_no_excede_total()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_total numeric;
  v_pagado numeric;
  v_cancelada boolean;
begin
  select o.total,
         coalesce(eo.nombre, '') = 'Cancelada' or coalesce(ep.nombre, '') = 'Cancelado'
    into v_total, v_cancelada
  from public.ordenes o
  left join public.estados_orden eo on eo.id = o.estado_id
  left join public.estados_pago ep on ep.id = o.estado_pago_id
  where o.id = new.orden_id
  for update of o;
  if v_total is null then
    raise exception 'La orden del pago no existe';
  end if;

  if v_cancelada and new.monto > 0 and new.devolucion_id is null then
    raise exception 'La orden está cancelada; no se le pueden registrar abonos'
      using errcode = 'check_violation';
  end if;

  select coalesce(sum(monto), 0) into v_pagado from public.pagos where orden_id = new.orden_id;

  if v_pagado + new.monto > v_total then
    raise exception 'El pago ($%) excede el saldo pendiente de la orden ($%)',
      new.monto, greatest(v_total - v_pagado, 0)
      using errcode = 'check_violation';
  end if;

  return new;
end;
$function$;
