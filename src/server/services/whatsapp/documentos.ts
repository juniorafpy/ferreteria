/**
 * Arma el mensaje de WhatsApp de un documento (factura, nota, presupuesto, cuota) a partir de la base,
 * y registra cada envío —exitoso o fallido— en mensajes_whatsapp.
 *
 * El envío en sí (Baileys) NO está acá: la acción hace prepararMensaje → enviar → registrarMensaje,
 * así el registro del error se guarda aunque el envío falle.
 */
import { and, asc, eq, gt } from 'drizzle-orm';
import type { DbLike } from '@/db';
import {
  clientes,
  cuentasCobrar,
  empresas,
  facturasVenta,
  mensajesWhatsapp,
  notasVenta,
  personas,
  presupuestoDetalles,
  presupuestos,
} from '@/db/schema';
import { formatearNumeroFactura } from '../../fiscal/sifen';
import type { Ctx } from '../../lib/contexto';
import { hoyPy } from '../../lib/fechas';
import { ErrorNegocio } from '../../lib/result';
import { ETIQUETA_MOTIVO } from '../notas-venta';
import { textoFactura, textoNota, textoPresupuesto, textoRecordatorioCuota, type Remitente } from './mensajes';
import { normalizarNumeroWhatsapp } from './numero';

export type DocumentoWhatsapp = 'factura_venta' | 'nota_venta' | 'presupuesto' | 'cuenta_cobrar' | 'prueba';

export interface PedidoMensaje {
  tipo: DocumentoWhatsapp;
  /** Id del documento (no se usa en 'prueba'). */
  id?: number | null;
  /** Número a usar en lugar del celular del cliente. */
  numero?: string | null;
  /** Texto editado por el usuario; si falta, se arma automáticamente. */
  texto?: string | null;
}

export interface MensajePreparado {
  tipo: DocumentoWhatsapp;
  id: number | null;
  /** Número normalizado (595...). */
  numero: string;
  destinatario: string | null;
  texto: string;
}

export interface Borrador {
  texto: string;
  /** Celular o teléfono del cliente, tal cual está cargado (puede ser null). */
  telefono: string | null;
  destinatario: string | null;
}

const num = (est: string | number | null, pto: string | number | null, nro: number | string | null) =>
  nro == null ? '(sin número)' : formatearNumeroFactura(est ?? '', pto ?? '', nro);

async function remitente(tx: DbLike, ctx: Ctx): Promise<Remitente> {
  const [e] = await tx
    .select({ razon: empresas.razon_social, fantasia: empresas.nombre_fantasia, telefono: empresas.telefono })
    .from(empresas)
    .where(eq(empresas.id, ctx.empresaId));
  return { nombre: e?.fantasia || e?.razon || '', telefono: e?.telefono };
}

async function contactoCliente(tx: DbLike, clienteId: number | null) {
  if (!clienteId) return { telefono: null, nombre: null };
  const [c] = await tx
    .select({ celular: personas.celular, telefono: personas.telefono, nombre: personas.razon_social })
    .from(clientes)
    .innerJoin(personas, eq(personas.id, clientes.persona_id))
    .where(eq(clientes.id, clienteId));
  return { telefono: c?.celular || c?.telefono || null, nombre: c?.nombre ?? null };
}

const noEncontrado = (que: string) => new ErrorNegocio(`${que} no encontrado/a.`);

/** Texto sugerido y teléfono del cliente para un documento (lo que muestra la pantalla antes de enviar). */
export async function borradorMensaje(tx: DbLike, ctx: Ctx, tipo: DocumentoWhatsapp, id: number): Promise<Borrador> {
  const r = await remitente(tx, ctx);

  if (tipo === 'factura_venta') {
    const [f] = await tx
      .select()
      .from(facturasVenta)
      .where(and(eq(facturasVenta.id, id), eq(facturasVenta.empresa_id, ctx.empresaId)));
    if (!f) throw noEncontrado('Factura');
    if (f.estado !== 'confirmado') throw new ErrorNegocio('Solo se pueden enviar facturas confirmadas.');
    const cuotas = await tx
      .select({ numero: cuentasCobrar.numero_cuota, vencimiento: cuentasCobrar.fecha_vencimiento, saldoGs: cuentasCobrar.saldo_gs })
      .from(cuentasCobrar)
      .where(and(eq(cuentasCobrar.factura_venta_id, id), gt(cuentasCobrar.saldo_gs, 0)))
      .orderBy(asc(cuentasCobrar.numero_cuota));
    const c = await contactoCliente(tx, f.cliente_id);
    return {
      telefono: c.telefono ?? f.receptor_telefono,
      destinatario: f.receptor_razon_social,
      texto: textoFactura({
        remitente: r,
        cliente: f.receptor_razon_social,
        numero: num(f.establecimiento, f.punto_expedicion, f.numero),
        fecha: f.fecha_emision,
        totalGs: f.total_gs,
        condicion: f.condicion_operacion,
        cuotas,
        qrUrl: f.qr_url,
      }),
    };
  }

  if (tipo === 'nota_venta') {
    const [n] = await tx
      .select()
      .from(notasVenta)
      .where(and(eq(notasVenta.id, id), eq(notasVenta.empresa_id, ctx.empresaId)));
    if (!n) throw noEncontrado('Nota');
    if (n.estado !== 'confirmado') throw new ErrorNegocio('Solo se pueden enviar notas emitidas.');
    const [f] = await tx
      .select({ est: facturasVenta.establecimiento, pto: facturasVenta.punto_expedicion, nro: facturasVenta.numero })
      .from(facturasVenta)
      .where(eq(facturasVenta.id, n.factura_venta_id));
    const c = await contactoCliente(tx, n.cliente_id);
    return {
      telefono: c.telefono ?? n.receptor_telefono,
      destinatario: n.receptor_razon_social,
      texto: textoNota({
        remitente: r,
        cliente: n.receptor_razon_social,
        tipo: n.tipo,
        numero: num(n.establecimiento, n.punto_expedicion, n.numero),
        fecha: n.fecha_emision,
        totalGs: n.total_gs,
        facturaNumero: f ? num(f.est, f.pto, f.nro) : '',
        motivo: n.descripcion_motivo || ETIQUETA_MOTIVO[n.motivo],
        saldoAFavorGs: n.saldo_a_favor_gs,
        qrUrl: n.qr_url,
      }),
    };
  }

  if (tipo === 'presupuesto') {
    const [p] = await tx
      .select()
      .from(presupuestos)
      .where(and(eq(presupuestos.id, id), eq(presupuestos.empresa_id, ctx.empresaId)));
    if (!p) throw noEncontrado('Presupuesto');
    if (p.estado === 'borrador' || p.estado === 'anulado') throw new ErrorNegocio('Confirme el presupuesto antes de enviarlo.');
    const items = await tx
      .select({ cantidad: presupuestoDetalles.cantidad, descripcion: presupuestoDetalles.descripcion, totalGs: presupuestoDetalles.total_linea_gs })
      .from(presupuestoDetalles)
      .where(eq(presupuestoDetalles.presupuesto_id, id))
      .orderBy(asc(presupuestoDetalles.linea));
    const c = await contactoCliente(tx, p.cliente_id);
    return {
      telefono: c.telefono,
      destinatario: c.nombre,
      texto: textoPresupuesto({
        remitente: r,
        cliente: c.nombre,
        numero: p.numero,
        fecha: p.fecha,
        validez: p.fecha_validez,
        totalGs: p.total_gs,
        items,
      }),
    };
  }

  if (tipo === 'cuenta_cobrar') {
    const [cx] = await tx
      .select({
        cuota: cuentasCobrar.numero_cuota,
        vencimiento: cuentasCobrar.fecha_vencimiento,
        saldoGs: cuentasCobrar.saldo_gs,
        clienteId: cuentasCobrar.cliente_id,
        est: facturasVenta.establecimiento,
        pto: facturasVenta.punto_expedicion,
        nro: facturasVenta.numero,
        receptor: facturasVenta.receptor_razon_social,
        telReceptor: facturasVenta.receptor_telefono,
      })
      .from(cuentasCobrar)
      .innerJoin(facturasVenta, eq(facturasVenta.id, cuentasCobrar.factura_venta_id))
      .where(and(eq(cuentasCobrar.id, id), eq(cuentasCobrar.empresa_id, ctx.empresaId)));
    if (!cx) throw noEncontrado('Cuenta a cobrar');
    if (cx.saldoGs <= 0) throw new ErrorNegocio('La cuota ya está pagada.');
    const c = await contactoCliente(tx, cx.clienteId);
    return {
      telefono: c.telefono ?? cx.telReceptor,
      destinatario: cx.receptor,
      texto: textoRecordatorioCuota({
        remitente: r,
        cliente: cx.receptor,
        facturaNumero: num(cx.est, cx.pto, cx.nro),
        cuota: cx.cuota,
        vencimiento: cx.vencimiento,
        saldoGs: cx.saldoGs,
        hoy: hoyPy(),
      }),
    };
  }

  throw new ErrorNegocio('Tipo de documento no soportado.');
}

/** Valida el pedido y deja listo número + texto (no envía nada). */
export async function prepararMensaje(tx: DbLike, ctx: Ctx, p: PedidoMensaje): Promise<MensajePreparado> {
  let borrador: Borrador = { texto: '', telefono: null, destinatario: null };
  if (p.tipo === 'prueba') {
    const r = await remitente(tx, ctx);
    borrador.texto = `Mensaje de prueba de ${r.nombre || 'el sistema'}: WhatsApp quedó conectado correctamente.`;
  } else {
    if (!p.id) throw new ErrorNegocio('Falta el documento a enviar.');
    borrador = await borradorMensaje(tx, ctx, p.tipo, p.id);
  }

  const crudo = p.numero?.trim() || borrador.telefono;
  if (!crudo) throw new ErrorNegocio('El cliente no tiene celular cargado. Escriba el número para enviar.');
  const numero = normalizarNumeroWhatsapp(crudo);
  if (!numero) throw new ErrorNegocio(`El número «${crudo}» no es válido. Use el formato 0981 123 456.`);

  const texto = (p.texto?.trim() || borrador.texto).slice(0, 4000);
  if (!texto) throw new ErrorNegocio('El mensaje está vacío.');
  return { tipo: p.tipo, id: p.tipo === 'prueba' ? null : (p.id ?? null), numero, destinatario: borrador.destinatario, texto };
}

/** Deja constancia del envío (o del error) en el historial. */
export async function registrarMensaje(
  tx: DbLike,
  ctx: Ctx,
  m: MensajePreparado,
  resultado: { ok: true; mensajeId: string | null } | { ok: false; error: string },
) {
  const [fila] = await tx
    .insert(mensajesWhatsapp)
    .values({
      empresa_id: ctx.empresaId,
      sucursal_id: ctx.sucursalId,
      usuario_id: ctx.usuarioId,
      documento_tipo: m.tipo,
      documento_id: m.id,
      numero: m.numero,
      destinatario: m.destinatario,
      texto: m.texto,
      estado: resultado.ok ? 'enviado' : 'error',
      error: resultado.ok ? null : resultado.error.slice(0, 1000),
      mensaje_id: resultado.ok ? resultado.mensajeId : null,
    })
    .returning({ id: mensajesWhatsapp.id });
  return fila;
}
