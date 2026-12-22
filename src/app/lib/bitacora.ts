/**
 * bitacora.ts — Consulta de la bitácora de auditoría y de la seguridad de las cuentas
 * (sql/bitacora_auditoria.sql). Solo el administrador primario.
 */
import { supabase } from './supabase';

export interface RenglonBitacora {
  id: number;
  ocurridoAt: string;
  usuarioId: string | null;
  usuarioNombre: string | null;
  rol: string | null;
  origen: string;
  dbUsuario: string;
  accion: string;
  tabla: string;
  registroId: string | null;
  datos: Record<string, unknown> | null;
  ip: string | null;
  equipo: string | null;
  sesionId: string | null;
  aal: string | null;
}

export interface SeguridadUsuario {
  usuarioId: string;
  nombre: string;
  rol: string | null;
  estado: string;
  dosPasos: boolean;
  ultimoInicio: string | null;
  ultimaIp: string | null;
  ultimoEquipo: string | null;
  equipos30Dias: number;
}

export interface FiltroBitacora {
  desde: Date;
  hasta?: Date;
  usuarioId?: string;
  tabla?: string;
  accion?: string;
  registroId?: string;
  origen?: string;
  antesDe?: number;
}

/** Nombre legible de cada tabla auditada. */
export const TABLAS_BITACORA: Record<string, string> = {
  sesiones: 'Inicios de sesión',
  verificacion_2_pasos: 'Verificación en dos pasos',
  ordenes: 'Órdenes',
  orden_detalles: 'Partidas de orden',
  personalizaciones: 'Personalizaciones',
  personalizacion_hilos: 'Hilos de personalización',
  pagos: 'Pagos y abonos',
  comprobantes_pago: 'Comprobantes de pago',
  cotizaciones: 'Cotizaciones',
  cotizacion_partidas: 'Partidas de cotización',
  devoluciones: 'Devoluciones',
  devolucion_partidas: 'Partidas de devolución',
  autorizaciones_venta: 'Autorizaciones de venta',
  clientes: 'Clientes',
  contactos_cliente: 'Contactos con clientes',
  prospectos: 'Prospectos',
  precios_cliente: 'Precios por cliente',
  escalas_mayoreo: 'Escalas de mayoreo',
  politicas_venta: 'Políticas de venta',
  metas_vendedor: 'Metas de vendedores',
  cuentas_deposito: 'Cuentas de depósito',
  empresa_fiscal: 'Datos fiscales de la empresa',
  cfdis: 'Facturas (CFDI)',
  solicitudes_factura: 'Solicitudes de factura',
  materiales: 'Materiales',
  movimientos_material: 'Movimientos de material',
  productos: 'Productos',
  variantes_producto: 'Variantes de producto',
  movimientos_producto: 'Movimientos de producto',
  proveedores: 'Proveedores',
  proveedores_cuentas: 'Cuentas de proveedores',
  costos_compra: 'Costos de compra',
  costos_partida: 'Costos por partida',
  activos: 'Activo fijo',
  produccion_taller: 'Producción en talleres',
  reportes_produccion: 'Reportes de producción',
  reporte_produccion_partidas: 'Partidas de reportes de producción',
  mermas_produccion: 'Piezas dañadas',
  maquinas: 'Máquinas',
  servicios_maquina: 'Servicios a máquinas',
  consumos_bordado: 'Consumos de bordado',
  recepciones_prendas: 'Recepción de prendas',
  usuarios: 'Usuarios',
  roles: 'Roles',
  empleados: 'Empleados',
  empleado_pin: 'PIN de empleados',
  checadas: 'Checadas',
  incidencias: 'Incidencias',
  vacaciones: 'Vacaciones',
  prenominas: 'Prenóminas',
  horarios: 'Horarios',
  horario_dias: 'Días de horario',
};

export const ACCIONES_BITACORA: Record<string, string> = {
  insert: 'Alta',
  update: 'Cambio',
  delete: 'Baja',
  inicio_sesion: 'Inicio de sesión',
  verificacion_2_pasos: 'Pasó el código',
  cierre_sesion: 'Cierre de sesión',
  activo_2_pasos: 'Activó dos pasos',
  quito_2_pasos: 'Quitó dos pasos',
  restablecer_2_pasos: 'Restableció dos pasos',
};

export const ORIGENES_BITACORA: Record<string, string> = {
  app: 'App',
  publico: 'Enlace del cliente',
  auth: 'Inicio de sesión',
  servicio: 'Servicio interno',
  cron: 'Tarea programada',
  base_directa: 'Directo en la base',
};

export const ROLES_LEGIBLES: Record<string, string> = {
  admin_primario: 'Admin primario',
  admin_secundario: 'Admin secundario',
  vendedor: 'Vendedor',
  disenador: 'Diseñador',
  sublimador: 'Sublimador',
  cortador: 'Cortador',
  costurera: 'Costurera',
  bordador: 'Bordador',
};

const aRenglon = (r: any): RenglonBitacora => ({
  id: Number(r.id),
  ocurridoAt: r.ocurrido_at,
  usuarioId: r.usuario_id,
  usuarioNombre: r.usuario_nombre,
  rol: r.rol,
  origen: r.origen,
  dbUsuario: r.db_usuario,
  accion: r.accion,
  tabla: r.tabla,
  registroId: r.registro_id,
  datos: r.datos,
  ip: r.ip,
  equipo: r.equipo,
  sesionId: r.sesion_id,
  aal: r.aal,
});

const errorClaro = (error: { code?: string; message: string }) =>
  new Error(error.code === 'PGRST202' ? 'Falta instalar la bitácora en Supabase (sql/bitacora_auditoria.sql).' : error.message);

export const TAMANO_PAGINA = 200;

export async function cargarBitacora(f: FiltroBitacora): Promise<RenglonBitacora[]> {
  const { data, error } = await supabase.rpc('consultar_bitacora', {
    p_desde: f.desde.toISOString(),
    p_hasta: (f.hasta ?? new Date(Date.now() + 60_000)).toISOString(),
    p_usuario: f.usuarioId ?? null,
    p_tabla: f.tabla ?? null,
    p_accion: f.accion ?? null,
    p_registro: f.registroId ?? null,
    p_origen: f.origen ?? null,
    p_limite: TAMANO_PAGINA,
    p_antes_de: f.antesDe ?? null,
  });
  if (error) throw errorClaro(error);
  return (data ?? []).map(aRenglon);
}

export async function cargarSeguridadUsuarios(): Promise<SeguridadUsuario[]> {
  const { data, error } = await supabase.rpc('estado_seguridad_usuarios');
  if (error) throw errorClaro(error);
  return (data ?? []).map((r: any) => ({
    usuarioId: r.usuario_id,
    nombre: r.nombre,
    rol: r.rol,
    estado: r.estado,
    dosPasos: !!r.dos_pasos,
    ultimoInicio: r.ultimo_inicio,
    ultimaIp: r.ultima_ip,
    ultimoEquipo: r.ultimo_equipo,
    equipos30Dias: r.equipos_30_dias ?? 0,
  }));
}

export async function restablecerMfa(usuarioId: string, motivo: string): Promise<void> {
  const { error } = await supabase.rpc('restablecer_mfa', { p_usuario: usuarioId, p_motivo: motivo });
  if (error) throw errorClaro(error);
}

/** "Chrome en Windows", "Safari en iPhone"… a partir del user-agent. */
export function equipoLegible(ua: string | null): string {
  if (!ua) return 'Desconocido';
  const navegador =
    /Edg\//.test(ua) ? 'Edge' :
    /OPR\/|Opera/.test(ua) ? 'Opera' :
    /Chrome\//.test(ua) ? 'Chrome' :
    /Firefox\//.test(ua) ? 'Firefox' :
    /Safari\//.test(ua) ? 'Safari' : null;
  const sistema =
    /iPhone/.test(ua) ? 'iPhone' :
    /iPad/.test(ua) ? 'iPad' :
    /Android/.test(ua) ? 'Android' :
    /Windows/.test(ua) ? 'Windows' :
    /Mac OS X|Macintosh/.test(ua) ? 'Mac' :
    /Linux/.test(ua) ? 'Linux' : null;
  if (!navegador && !sistema) return ua.slice(0, 40);
  return [navegador, sistema].filter(Boolean).join(' en ');
}

/** Valor de un campo para mostrarlo en pantalla. */
export function valorLegible(v: unknown): string {
  if (v === null || v === undefined) return '—';
  if (typeof v === 'boolean') return v ? 'Sí' : 'No';
  if (typeof v === 'string') {
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) {
      const d = new Date(v);
      if (!isNaN(d.getTime())) return d.toLocaleString('es-MX');
    }
    return v;
  }
  if (typeof v === 'number') return v.toLocaleString('es-MX');
  return JSON.stringify(v);
}

/** Texto corto que identifica el registro (folio, nombre…) si la fila lo trae. */
export function etiquetaRegistro(r: RenglonBitacora): string | null {
  const d = r.datos ?? {};
  const valor = (k: string) => {
    const v = (d as any)[k];
    if (v && typeof v === 'object' && 'despues' in v) return (v as any).despues ?? (v as any).antes;
    return v;
  };
  for (const k of ['folio', 'nombre', 'razon_social', 'descripcion', 'usuario']) {
    const v = valor(k);
    if (typeof v === 'string' && v.trim()) return v;
  }
  return null;
}
