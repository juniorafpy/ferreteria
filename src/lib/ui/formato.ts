/* Formateadores de presentación (sin dependencias, seguros en cliente y servidor). */

const fmtDecimalBase = (n: number) => {
  const [ent, dec] = n.toFixed(3).replace(/0+$/, '').replace(/\.$/, '').split('.');
  return dec ? `${agruparManual(Number(ent))},${dec}` : agruparManual(Number(ent));
};
const fmtDecimal = { format: fmtDecimalBase };

function aNumero(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Separador de miles con punto (es-PY), sin decimales: 150000 -> "150.000". */
export function formatoMiles(v: unknown): string {
  const n = aNumero(v);
  if (n === null) return '';
  // Agrupado manual: determinista entre servidor y navegador (evita diferencias ICU e hidratación).
  return agruparManual(Math.round(n));
}

function agruparManual(n: number): string {
  const neg = n < 0;
  const s = String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return neg ? `-${s}` : s;
}

/** Monto en Guaraníes: 150000 -> "Gs. 150.000". */
export function formatoGs(v: unknown, conPrefijo = true): string {
  const n = aNumero(v);
  if (n === null) return '';
  const s = formatoMiles(n);
  return conPrefijo ? `Gs. ${s}` : s;
}

/** Cantidad con hasta 3 decimales y coma decimal. */
export function formatoCantidad(v: unknown): string {
  const n = aNumero(v);
  if (n === null) return '';
  if (Number.isInteger(n)) return formatoMiles(n);
  return fmtDecimal.format(n);
}

/** Porcentaje: 12.5 -> "12,5 %". */
export function formatoPct(v: unknown): string {
  const n = aNumero(v);
  if (n === null) return '';
  return `${fmtDecimal.format(n)} %`;
}

const dosDigitos = (n: number) => String(n).padStart(2, '0');

/** Fecha YYYY-MM-DD en la zona de Paraguay (determinista servidor/navegador). */
const fmtFechaPy = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Asuncion',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const fmtHoraPy = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/Asuncion',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function fechaValida(anio: number, mes: number, dia: number): boolean {
  if (!Number.isInteger(anio) || anio < 1 || mes < 1 || mes > 12 || dia < 1 || dia > 31) return false;
  const d = new Date(Date.UTC(anio, mes - 1, dia));
  return d.getUTCFullYear() === anio && d.getUTCMonth() === mes - 1 && d.getUTCDate() === dia;
}

/**
 * Normaliza una fecha al ISO interno YYYY-MM-DD.
 * Acepta Date, ISO (`2026-11-24` / `2026-11-24T...`), `dd/mm/aaaa`, `dd-mm-aaaa` y `ddmmaaaa`.
 * Devuelve '' si no es una fecha válida.
 */
export function parseFecha(v: unknown): string {
  if (v === null || v === undefined || v === '') return '';
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : fmtFechaPy.format(v);
  if (typeof v === 'number') {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? '' : fmtFechaPy.format(d);
  }
  const s = String(v).trim();
  // ISO: fecha sola o timestamp (con hora se usa la fecha en zona Paraguay).
  let m = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/.exec(s);
  if (m) {
    const anio = Number(m[1]);
    const mes = Number(m[2]);
    const dia = Number(m[3]);
    if (!fechaValida(anio, mes, dia)) return '';
    if (/[T\s]/.test(s)) {
      const d = new Date(s);
      if (!Number.isNaN(d.getTime())) return fmtFechaPy.format(d);
    }
    return `${m[1]}-${m[2]}-${m[3]}`;
  }
  // dd/mm/aaaa, dd-mm-aaaa, dd.mm.aaaa (año de 2 o 4 dígitos).
  m = /^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2}|\d{4})$/.exec(s);
  if (m) {
    const dia = Number(m[1]);
    const mes = Number(m[2]);
    const anio = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return fechaValida(anio, mes, dia) ? `${anio}-${dosDigitos(mes)}-${dosDigitos(dia)}` : '';
  }
  // ddmmaaaa (lo que queda al tipear sin separadores).
  m = /^(\d{2})(\d{2})(\d{4})$/.exec(s);
  if (m) {
    const dia = Number(m[1]);
    const mes = Number(m[2]);
    const anio = Number(m[3]);
    return fechaValida(anio, mes, dia) ? `${m[3]}-${m[2]}-${m[1]}` : '';
  }
  return '';
}

/** Fecha dd/mm/aaaa desde 'YYYY-MM-DD', ISO, dd/mm/aaaa o Date. */
export function formatoFecha(v: unknown): string {
  const iso = parseFecha(v);
  if (iso) return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
  return v ? String(v) : '';
}

/** Fecha y hora dd/mm/aaaa hh:mm (zona Paraguay). */
export function formatoFechaHora(v: unknown): string {
  if (!v) return '';
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.trim())) return formatoFecha(v);
  const d = v instanceof Date ? v : new Date(String(v));
  if (Number.isNaN(d.getTime())) return formatoFecha(v);
  return `${formatoFecha(d)} ${fmtHoraPy.format(d)}`;
}

/** Número de factura 001-001-0000001. */
export function formatoNumeroFactura(est: unknown, pto: unknown, nro: unknown): string {
  if (nro === null || nro === undefined || nro === '') return '';
  const e = String(est ?? '').padStart(3, '0');
  const p = String(pto ?? '').padStart(3, '0');
  return `${e}-${p}-${String(nro).padStart(7, '0')}`;
}

/** CDC agrupado de a 4 dígitos para lectura. */
export function formatoCdc(cdc: unknown): string {
  if (!cdc) return '';
  return String(cdc).replace(/(\d{4})(?=\d)/g, '$1 ');
}

/** Hoy en formato YYYY-MM-DD (hora local). */
export function hoyISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Primer día del mes actual YYYY-MM-DD. */
export function inicioMesISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
}

/** Convierte texto a entero de Gs. (descarta todo lo que no sea dígito o signo). */
export function parseEntero(s: string): number {
  const neg = s.trim().startsWith('-');
  const dig = s.replace(/\D/g, '');
  if (!dig) return 0;
  const n = parseInt(dig, 10);
  return neg ? -n : n;
}

/** Convierte texto con coma o punto decimal a número. */
export function parseDecimal(s: string): number {
  const limpio = s.replace(/\s/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.');
  const n = Number(limpio);
  return Number.isFinite(n) ? n : 0;
}

export const ETIQUETAS_ESTADO: Record<string, string> = {
  activo: 'Activo',
  inactivo: 'Inactivo',
  borrador: 'Borrador',
  confirmado: 'Confirmado',
  anulado: 'Anulado',
  facturado_parcial: 'Facturado parcial',
  facturado: 'Facturado',
  vencido: 'Vencido',
  ordenado_parcial: 'Ordenado parcial',
  ordenado: 'Ordenado',
  recibido_parcial: 'Recibido parcial',
  recibido: 'Recibido',
  enviado: 'Enviado',
  pendiente: 'Pendiente',
  parcial: 'Parcial',
  pagado: 'Pagado',
  abierta: 'Abierta',
  cerrada: 'Cerrada',
  no_aplica: 'No aplica',
  aprobado: 'Aprobado',
  aprobado_con_observacion: 'Aprobado c/obs.',
  rechazado: 'Rechazado',
  cancelado: 'Cancelado',
  inutilizado: 'Inutilizado',
  automatico: 'Automático',
  manual: 'Manual',
  ninguno: 'Ninguno',
};

export function etiquetaEstado(v: unknown): string {
  const s = String(v ?? '');
  return ETIQUETAS_ESTADO[s] ?? s.replace(/_/g, ' ');
}
