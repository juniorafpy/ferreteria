/**
 * Textos de los mensajes de WhatsApp. Funciones puras (sin base de datos) para poder testearlas.
 * Formato de WhatsApp: *negrita*, _cursiva_.
 */
import { formatoCantidad, formatoFecha, formatoGs } from '@/lib/ui/formato';

export interface Remitente {
  nombre: string;
  telefono?: string | null;
}

const saludo = (cliente: string | null | undefined) => {
  const nombre = (cliente ?? '').trim();
  return nombre && nombre.toUpperCase() !== 'SIN NOMBRE' ? `Hola ${nombre}` : 'Hola';
};

const pie = (r: Remitente) => ['', `_${r.nombre}_${r.telefono ? ` · Tel. ${r.telefono}` : ''}`, '_Gracias por su preferencia._'];

export interface CuotaMensaje {
  numero: number;
  vencimiento: string;
  saldoGs: number;
}

export function textoFactura(d: {
  remitente: Remitente;
  cliente: string | null;
  numero: string;
  fecha: string | Date;
  totalGs: number;
  condicion: 'contado' | 'credito';
  cuotas?: CuotaMensaje[];
  qrUrl?: string | null;
}): string {
  const l = [
    `${saludo(d.cliente)}, le enviamos los datos de su factura.`,
    '',
    `*Factura N° ${d.numero}*`,
    `Fecha: ${formatoFecha(d.fecha)}`,
    `Total: *${formatoGs(d.totalGs)}*`,
    `Condición: ${d.condicion === 'credito' ? 'Crédito' : 'Contado'}`,
  ];
  const pendientes = (d.cuotas ?? []).filter((c) => c.saldoGs > 0);
  if (d.condicion === 'credito' && pendientes.length) {
    l.push('', '*Vencimientos:*');
    for (const c of pendientes) l.push(`• Cuota ${c.numero}: ${formatoFecha(c.vencimiento)} — ${formatoGs(c.saldoGs)}`);
  }
  if (d.qrUrl) l.push('', 'Consulte su factura electrónica en la SET:', d.qrUrl);
  return [...l, ...pie(d.remitente)].join('\n');
}

export function textoNota(d: {
  remitente: Remitente;
  cliente: string | null;
  tipo: 'credito' | 'debito';
  numero: string;
  fecha: string | Date;
  totalGs: number;
  facturaNumero: string;
  motivo: string;
  saldoAFavorGs?: number;
  qrUrl?: string | null;
}): string {
  const nombre = d.tipo === 'credito' ? 'Nota de crédito' : 'Nota de débito';
  const l = [
    `${saludo(d.cliente)}, le enviamos su ${nombre.toLowerCase()}.`,
    '',
    `*${nombre} N° ${d.numero}*`,
    `Fecha: ${formatoFecha(d.fecha)}`,
    `Sobre la factura N° ${d.facturaNumero}`,
    `Motivo: ${d.motivo}`,
    `Importe: *${formatoGs(d.totalGs)}*`,
  ];
  if (d.tipo === 'credito' && (d.saldoAFavorGs ?? 0) > 0) l.push(`Saldo a su favor: *${formatoGs(d.saldoAFavorGs)}*`);
  if (d.qrUrl) l.push('', 'Consulte el documento electrónico en la SET:', d.qrUrl);
  return [...l, ...pie(d.remitente)].join('\n');
}

export function textoPresupuesto(d: {
  remitente: Remitente;
  cliente: string | null;
  numero: number;
  fecha: string | Date;
  validez?: string | null;
  totalGs: number;
  items: { cantidad: number; descripcion: string; totalGs: number }[];
}): string {
  const MAX = 20;
  const l = [`${saludo(d.cliente)}, le enviamos el presupuesto solicitado.`, '', `*Presupuesto N° ${d.numero}*`, `Fecha: ${formatoFecha(d.fecha)}`, ''];
  for (const it of d.items.slice(0, MAX)) l.push(`• ${formatoCantidad(it.cantidad)} × ${it.descripcion} — ${formatoGs(it.totalGs)}`);
  if (d.items.length > MAX) l.push(`… y ${d.items.length - MAX} ítems más.`);
  l.push('', `Total: *${formatoGs(d.totalGs)}* (IVA incluido)`);
  if (d.validez) l.push(`Válido hasta el ${formatoFecha(d.validez)}.`);
  return [...l, ...pie(d.remitente)].join('\n');
}

export function textoRecordatorioCuota(d: {
  remitente: Remitente;
  cliente: string | null;
  facturaNumero: string;
  cuota: number;
  vencimiento: string;
  saldoGs: number;
  hoy: string;
}): string {
  const vencida = d.vencimiento < d.hoy;
  const l = [
    `${saludo(d.cliente)}, le recordamos ${vencida ? 'que tiene una cuota vencida' : 'el próximo vencimiento de su cuenta'}.`,
    '',
    `Factura N° ${d.facturaNumero} — cuota ${d.cuota}`,
    `Vencimiento: ${formatoFecha(d.vencimiento)}${vencida ? ' (vencida)' : ''}`,
    `Saldo: *${formatoGs(d.saldoGs)}*`,
    '',
    'Si ya realizó el pago, por favor ignore este mensaje.',
  ];
  return [...l, ...pie(d.remitente)].join('\n');
}
