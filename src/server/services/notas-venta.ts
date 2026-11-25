/**
 * Notas de crédito (SIFEN iTiDE 5) y de débito (iTiDE 6) de venta.
 *
 * Reglas:
 *  - Siempre asociadas a una factura de venta CONFIRMADA de la misma empresa y sucursal.
 *  - Crédito: cada línea refiere a una línea de la factura. Lo acreditado por línea (todas las NC
 *    confirmadas) no supera lo facturado + lo debitado en esa línea; lo devuelto no supera la cantidad
 *    facturada. La devolución reingresa stock al costo unitario de la venta original.
 *    El importe se aplica a las cuentas a cobrar pendientes de la factura (últimas cuotas primero) y el
 *    excedente queda como saldo a favor del cliente.
 *  - Débito: genera una cuenta a cobrar nueva sobre la factura.
 *  - Asientos: crédito = venta invertida (+ reingreso de mercadería a costo); débito = venta.
 *  - Anulación: revierte stock, aplicaciones a CxC, cuentas a cobrar del débito (si no tienen cobros),
 *    asientos y registra la cancelación SIFEN. Nunca se borra un documento confirmado.
 * Todas las funciones esperan ejecutarse dentro de `db.transaction`.
 */
import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import type { DbLike } from '@/db';
import {
  clientes,
  cobroDetalles,
  cobros,
  cuentasCobrar,
  facturasVenta,
  facturaVentaDetalles,
  kardex,
  notasVenta,
  notaVentaAplicaciones,
  notaVentaDetalles,
  sifenEventos,
} from '@/db/schema';
import { motivoNotaEnum } from '@/db/schema/enums';
import { calcularTotales, ivaIncluido, totalesAColumnas, type TipoIva } from '../fiscal/iva';
import { formatearNumeroFactura } from '../fiscal/sifen';
import type { Ctx } from '../lib/contexto';
import { estadoCuenta } from '../lib/cuotas';
import { hoyPy } from '../lib/fechas';
import { asegurar, ErrorNegocio } from '../lib/result';
import { MOTIVOS_CON_DEVOLUCION, type NotaVentaInput } from '../validation/ventas';
import { generarAsiento, revertirAsientosDeOrigen } from './contabilidad';
import { bloquearStock, registrarEntrada, registrarSalida } from './inventario';
import { cargarArticulos } from './lineas';
import { getAdaptadorSifen, type AdaptadorSifen } from './sifen/adaptador';
import { configuracionSifenDe, prepararDocumentoElectronico } from './sifen';
import { sesionAbiertaDe, siguienteNumeroFiscal } from './ventas';

const EPS = 1e-6;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const ahora = () => new Date();

type Factura = typeof facturasVenta.$inferSelect;
type DetalleFactura = typeof facturaVentaDetalles.$inferSelect;
type Nota = typeof notasVenta.$inferSelect;
type Motivo = Nota['motivo'];
type EstadoSifen = Nota['estado_sifen'];

export const ETIQUETA_MOTIVO: Record<Motivo, string> = {
  devolucion_ajuste_precio: 'Devolución y ajuste de precios',
  devolucion: 'Devolución',
  descuento: 'Descuento',
  bonificacion: 'Bonificación',
  credito_incobrable: 'Crédito incobrable',
  recupero_costo: 'Recupero de costo',
  recupero_gasto: 'Recupero de gasto',
  ajuste_precio: 'Ajuste de precio',
};

/** iMotEmi SIFEN (1..8) = posición en el enum. */
export const codigoMotivoSifen = (m: Motivo) => motivoNotaEnum.enumValues.indexOf(m) + 1;

export const esDevolucion = (m: Motivo) => (MOTIVOS_CON_DEVOLUCION as readonly string[]).includes(m);

export const numeroNota = (n: Pick<Nota, 'establecimiento' | 'punto_expedicion' | 'numero'>) =>
  n.numero ? formatearNumeroFactura(n.establecimiento!, n.punto_expedicion!, n.numero) : null;

/* ------------------------------ Lecturas auxiliares ------------------------------ */

async function bloquearFactura(tx: DbLike, ctx: Ctx, facturaId: number, paraActualizar: boolean) {
  const q = tx
    .select()
    .from(facturasVenta)
    .where(and(eq(facturasVenta.id, facturaId), eq(facturasVenta.empresa_id, ctx.empresaId)));
  const [f] = paraActualizar ? await q.for('update') : await q;
  asegurar(f, 'Factura de venta inexistente');
  return f;
}

async function bloquearNota(tx: DbLike, ctx: Ctx, id: number) {
  const [n] = await tx
    .select()
    .from(notasVenta)
    .where(and(eq(notasVenta.id, id), eq(notasVenta.empresa_id, ctx.empresaId)))
    .for('update');
  asegurar(n, 'Nota inexistente');
  return n;
}

export type SaldoLineaFactura = {
  detalleFacturaId: number;
  linea: number;
  articuloId: number;
  descripcion: string;
  tipoIva: TipoIva;
  cantidadFacturada: number;
  totalLineaGs: number;
  /** Devuelto físicamente en notas de crédito confirmadas. */
  cantidadDevuelta: number;
  /** Acreditado en notas de crédito confirmadas. */
  acreditadoGs: number;
  /** Debitado en notas de débito confirmadas sobre esta línea. */
  debitadoGs: number;
  cantidadDisponible: number;
  /** Máximo que aún puede acreditarse en la línea. */
  disponibleGs: number;
  /** Precio unitario efectivo (total de línea / cantidad facturada). */
  precioEfectivoGs: number;
};

/** Saldo acreditable / devolvible por línea de una factura (excluye la nota `excluirNotaId`). */
export async function saldosFactura(tx: DbLike, facturaId: number, excluirNotaId?: number | null) {
  const lineas = await tx
    .select()
    .from(facturaVentaDetalles)
    .where(eq(facturaVentaDetalles.factura_venta_id, facturaId))
    .orderBy(asc(facturaVentaDetalles.linea));
  const usados = await tx
    .select({
      detalleId: notaVentaDetalles.detalle_factura_id,
      tipo: notasVenta.tipo,
      afectaStock: notasVenta.afecta_stock,
      cantidad: notaVentaDetalles.cantidad,
      monto: notaVentaDetalles.total_linea_gs,
    })
    .from(notaVentaDetalles)
    .innerJoin(notasVenta, eq(notasVenta.id, notaVentaDetalles.nota_venta_id))
    .where(
      and(
        eq(notasVenta.factura_venta_id, facturaId),
        eq(notasVenta.estado, 'confirmado'),
        excluirNotaId ? ne(notasVenta.id, excluirNotaId) : undefined,
      ),
    );
  return lineas.map((l): SaldoLineaFactura => {
    let cantidadDevuelta = 0;
    let acreditadoGs = 0;
    let debitadoGs = 0;
    for (const u of usados.filter((x) => x.detalleId === l.id)) {
      if (u.tipo === 'credito') {
        acreditadoGs += u.monto;
        if (u.afectaStock) cantidadDevuelta += u.cantidad;
      } else debitadoGs += u.monto;
    }
    cantidadDevuelta = r3(cantidadDevuelta);
    return {
      detalleFacturaId: l.id,
      linea: l.linea,
      articuloId: l.articulo_id,
      descripcion: l.descripcion,
      tipoIva: l.tipo_iva,
      cantidadFacturada: l.cantidad,
      totalLineaGs: l.total_linea_gs,
      cantidadDevuelta,
      acreditadoGs,
      debitadoGs,
      cantidadDisponible: Math.max(0, r3(l.cantidad - cantidadDevuelta)),
      disponibleGs: Math.max(0, l.total_linea_gs + debitadoGs - acreditadoGs),
      precioEfectivoGs: l.cantidad > 0 ? Math.round(l.total_linea_gs / l.cantidad) : 0,
    };
  });
}

/* ------------------------------ Armado de líneas ------------------------------ */

type LineaNota = Omit<typeof notaVentaDetalles.$inferInsert, 'empresa_id' | 'sucursal_id' | 'nota_venta_id'> & {
  articulo_id: number;
  cantidad: number;
  factor_conversion: number;
  tipo_iva: TipoIva;
  total_linea_gs: number;
  iva_gs: number;
};

async function armarLineas(
  tx: DbLike,
  ctx: Ctx,
  factura: Factura,
  d: Pick<NotaVentaInput, 'tipo' | 'motivo' | 'detalles'>,
  excluirNotaId: number | null,
) {
  const devolucion = d.tipo === 'credito' && esDevolucion(d.motivo);
  const detFactura = await tx.select().from(facturaVentaDetalles).where(eq(facturaVentaDetalles.factura_venta_id, factura.id));
  const porId = new Map<number, DetalleFactura>(detFactura.map((l) => [l.id, l]));
  const libres = d.detalles.filter((l) => !l.detalleFacturaId).map((l) => l.articuloId!);
  const { arts } = await cargarArticulos(tx, ctx.empresaId, libres);

  const lineas: LineaNota[] = d.detalles.map((l, i) => {
    let base: { articuloId: number; descripcion: string; unidadMedidaId: number | null; factor: number; tipoIva: TipoIva; detalleId: number | null };
    let monto: number;
    let cant: number;
    if (l.detalleFacturaId) {
      const fl = porId.get(l.detalleFacturaId);
      asegurar(fl, `La línea ${i + 1} no pertenece a la factura asociada`);
      base = {
        articuloId: fl.articulo_id,
        descripcion: l.descripcion?.trim() || fl.descripcion,
        unidadMedidaId: fl.unidad_medida_id,
        factor: fl.factor_conversion,
        tipoIva: fl.tipo_iva,
        detalleId: fl.id,
      };
      if (devolucion) {
        asegurar(l.cantidad, `Línea ${i + 1}: indique la cantidad devuelta`);
        cant = r3(l.cantidad);
        monto = l.montoGs ?? Math.round((fl.total_linea_gs * cant) / fl.cantidad);
      } else {
        asegurar(l.montoGs, `Línea ${i + 1}: indique el importe del ajuste`);
        cant = r3(l.cantidad ?? 1);
        monto = l.montoGs;
      }
    } else {
      asegurar(d.tipo === 'debito', 'Las notas de crédito solo admiten líneas de la factura');
      const a = arts.get(l.articuloId!);
      asegurar(a, `Línea ${i + 1}: artículo inexistente`);
      asegurar(l.montoGs, `Línea ${i + 1}: indique el importe`);
      base = {
        articuloId: a.id,
        descripcion: l.descripcion?.trim() || a.descripcion,
        unidadMedidaId: a.unidad_medida_id,
        factor: 1,
        tipoIva: a.tipo_iva,
        detalleId: null,
      };
      cant = r3(l.cantidad ?? 1);
      monto = l.montoGs;
    }
    asegurar(cant > 0, `Línea ${i + 1}: cantidad inválida`);
    asegurar(Number.isInteger(monto) && monto > 0, `Línea ${i + 1}: el importe debe ser mayor a cero`);
    return {
      linea: i + 1,
      detalle_factura_id: base.detalleId,
      articulo_id: base.articuloId,
      descripcion: base.descripcion.slice(0, 200),
      unidad_medida_id: base.unidadMedidaId,
      factor_conversion: base.factor,
      cantidad: cant,
      precio_unitario_gs: Math.round(monto / cant),
      descuento_gs: 0,
      origen_descuento: 'ninguno' as const,
      descuento_id: null,
      tipo_iva: base.tipoIva,
      total_linea_gs: monto,
      iva_gs: ivaIncluido(monto, base.tipoIva),
      costo_unitario_gs: 0,
    };
  });

  // Límites contra la factura (notas confirmadas de esta factura, sin contar la propia)
  if (d.tipo === 'credito') {
    const saldos = new Map((await saldosFactura(tx, factura.id, excluirNotaId)).map((s) => [s.detalleFacturaId, s]));
    const pedido = new Map<number, { cant: number; monto: number }>();
    for (const l of lineas) {
      const acc = pedido.get(l.detalle_factura_id!) ?? { cant: 0, monto: 0 };
      acc.cant = r3(acc.cant + l.cantidad);
      acc.monto += l.total_linea_gs;
      pedido.set(l.detalle_factura_id!, acc);
    }
    for (const [detId, p] of pedido) {
      const s = saldos.get(detId)!;
      if (devolucion && p.cant > s.cantidadDisponible + EPS) {
        throw new ErrorNegocio(
          `${s.descripcion}: la cantidad a devolver (${p.cant}) supera lo pendiente de devolución (${s.cantidadDisponible})`,
        );
      }
      if (p.monto > s.disponibleGs) {
        throw new ErrorNegocio(`${s.descripcion}: el crédito (${p.monto}) supera el saldo acreditable de la línea (${s.disponibleGs})`);
      }
    }
  }
  const totales = calcularTotales(
    lineas.map((l) => ({ totalLineaGs: l.total_linea_gs, ivaGs: l.iva_gs, tipoIva: l.tipo_iva, descuentoGs: 0 })),
  );
  return { lineas, totales, devolucion };
}

/* ------------------------------ Guardar (borrador) ------------------------------ */

function validarFacturaAsociada(ctx: Ctx, f: Factura) {
  asegurar(f.estado === 'confirmado', 'Solo se emiten notas sobre facturas confirmadas');
  asegurar(f.sucursal_id === ctx.sucursalId, 'La factura pertenece a otra sucursal: emita la nota desde esa sucursal');
}

export async function guardarNotaVenta(tx: DbLike, ctx: Ctx, d: NotaVentaInput) {
  const factura = await bloquearFactura(tx, ctx, d.facturaVentaId, false);
  validarFacturaAsociada(ctx, factura);
  let existente: Nota | null = null;
  if (d.id) {
    existente = await bloquearNota(tx, ctx, d.id);
    asegurar(existente.estado === 'borrador', 'Solo se editan notas en borrador');
    asegurar(existente.factura_venta_id === factura.id, 'No se puede cambiar la factura asociada de una nota');
    asegurar(existente.tipo === d.tipo, 'No se puede cambiar el tipo de nota');
  }
  const { lineas, totales, devolucion } = await armarLineas(tx, ctx, factura, d, d.id ?? null);
  asegurar(totales.totalGs > 0, 'La nota no tiene importe');
  const cabecera = {
    tipo: d.tipo,
    tipo_documento: d.tipo === 'credito' ? ('nota_credito' as const) : ('nota_debito' as const),
    factura_venta_id: factura.id,
    cliente_id: factura.cliente_id,
    deposito_id: factura.deposito_id,
    motivo: d.motivo,
    descripcion_motivo: d.descripcionMotivo,
    afecta_stock: devolucion,
    observacion: d.observacion ?? null,
    receptor_es_contribuyente: factura.receptor_es_contribuyente,
    receptor_tipo_documento_id: factura.receptor_tipo_documento_id,
    receptor_numero_documento: factura.receptor_numero_documento,
    receptor_dv: factura.receptor_dv,
    receptor_razon_social: factura.receptor_razon_social,
    receptor_direccion: factura.receptor_direccion,
    receptor_telefono: factura.receptor_telefono,
    receptor_email: factura.receptor_email,
    receptor_pais: factura.receptor_pais,
    ...totalesAColumnas(totales),
  };
  let id: number;
  if (existente) {
    await tx.update(notasVenta).set(cabecera).where(eq(notasVenta.id, existente.id));
    await tx.delete(notaVentaDetalles).where(eq(notaVentaDetalles.nota_venta_id, existente.id));
    id = existente.id;
  } else {
    const [n] = await tx
      .insert(notasVenta)
      .values({ ...cabecera, empresa_id: ctx.empresaId, sucursal_id: ctx.sucursalId, creado_por: ctx.usuarioId })
      .returning({ id: notasVenta.id });
    id = n.id;
  }
  await tx
    .insert(notaVentaDetalles)
    .values(lineas.map((l) => ({ ...l, empresa_id: ctx.empresaId, sucursal_id: ctx.sucursalId, nota_venta_id: id })));
  return { id, totalGs: totales.totalGs };
}

/* ------------------------------ Confirmar ------------------------------ */

async function registrarEventoNota(
  tx: DbLike,
  n: Pick<Nota, 'id' | 'empresa_id' | 'sucursal_id' | 'cdc'>,
  e: {
    tipo: (typeof sifenEventos.$inferInsert)['tipo_evento'];
    estado?: EstadoSifen | null;
    codigo?: string | null;
    mensaje?: string | null;
    requestXml?: string | null;
    responseXml?: string | null;
    usuarioId?: number | null;
  },
) {
  await tx.insert(sifenEventos).values({
    empresa_id: n.empresa_id,
    sucursal_id: n.sucursal_id,
    nota_venta_id: n.id,
    cdc: n.cdc,
    tipo_evento: e.tipo,
    estado_sifen_resultante: e.estado ?? null,
    codigo_respuesta: e.codigo ?? null,
    mensaje: e.mensaje ?? null,
    request_xml: e.requestXml ?? null,
    response_xml: e.responseXml ?? null,
    usuario_id: e.usuarioId ?? null,
  });
}

/**
 * Confirma (emite) la nota de forma atómica: revalida límites contra la factura (FOR UPDATE),
 * numera con el timbrado del tipo de documento, genera CDC/QR/XML, mueve stock (devolución),
 * aplica a cuentas a cobrar (crédito) o crea la cuenta a cobrar (débito) y genera el asiento.
 */
export async function confirmarNotaVenta(tx: DbLike, ctx: Ctx, id: number) {
  const n0 = await bloquearNota(tx, ctx, id);
  asegurar(n0.estado === 'borrador', 'La nota no está en borrador');
  asegurar(n0.sucursal_id === ctx.sucursalId, 'La nota pertenece a otra sucursal');
  const factura = await bloquearFactura(tx, ctx, n0.factura_venta_id, true);
  validarFacturaAsociada(ctx, factura);
  const fecha = hoyPy();

  // 1) Rearmar líneas desde lo guardado y revalidar límites (bajo bloqueo de la factura)
  const det0 = await tx.select().from(notaVentaDetalles).where(eq(notaVentaDetalles.nota_venta_id, id)).orderBy(asc(notaVentaDetalles.linea));
  asegurar(det0.length > 0, 'La nota no tiene líneas');
  const { lineas, totales, devolucion } = await armarLineas(
    tx,
    ctx,
    factura,
    {
      tipo: n0.tipo,
      motivo: n0.motivo,
      detalles: det0.map((l) => ({
        detalleFacturaId: l.detalle_factura_id,
        articuloId: l.articulo_id,
        descripcion: l.descripcion,
        cantidad: l.cantidad,
        montoGs: l.total_linea_gs,
      })),
    },
    id,
  );
  await tx.delete(notaVentaDetalles).where(eq(notaVentaDetalles.nota_venta_id, id));
  const insertadas = await tx
    .insert(notaVentaDetalles)
    .values(lineas.map((l) => ({ ...l, empresa_id: n0.empresa_id, sucursal_id: n0.sucursal_id, nota_venta_id: id })))
    .returning();

  // 2) Devolución: reingreso al costo de la venta original (solo líneas que movieron stock)
  let totalCosto = 0;
  if (devolucion) {
    const ids = insertadas.map((l) => l.detalle_factura_id!).filter(Boolean);
    const salidas = await tx
      .select({ detalleId: kardex.origen_detalle_id })
      .from(kardex)
      .where(
        and(
          eq(kardex.origen_tipo, 'factura_venta'),
          eq(kardex.origen_id, factura.id),
          eq(kardex.tipo_movimiento, 'salida_venta'),
          inArray(kardex.origen_detalle_id, ids.concat([-1])),
        ),
      );
    const conMov = new Set(salidas.map((s) => s.detalleId));
    const costos = new Map(
      (await tx.select().from(facturaVentaDetalles).where(eq(facturaVentaDetalles.factura_venta_id, factura.id))).map((l) => [
        l.id,
        l.costo_unitario_gs,
      ]),
    );
    const conStock = insertadas.filter((l) => conMov.has(l.detalle_factura_id));
    await bloquearStock(tx, ctx, conStock.map((l) => ({ depositoId: factura.deposito_id, articuloId: l.articulo_id })));
    for (const l of conStock) {
      const costo = costos.get(l.detalle_factura_id!) ?? 0;
      const cantBase = r3(l.cantidad * l.factor_conversion);
      await registrarEntrada(tx, ctx, {
        depositoId: factura.deposito_id,
        articuloId: l.articulo_id,
        cantidad: cantBase,
        costoUnitarioGs: costo,
        tipoMovimiento: 'devolucion_venta',
        origenTipo: 'nota_credito_venta',
        origenId: id,
        origenDetalleId: l.id,
      });
      totalCosto += Math.round(cantBase * costo);
      await tx.update(notaVentaDetalles).set({ costo_unitario_gs: costo }).where(eq(notaVentaDetalles.id, l.id));
    }
  }

  // 3) Numeración fiscal
  const sesion = await sesionAbiertaDe(tx, ctx);
  const tipoDoc = n0.tipo === 'credito' ? 'nota_credito' : 'nota_debito';
  const num = await siguienteNumeroFiscal(tx, ctx, sesion?.caja.punto_expedicion_id ?? factura.punto_expedicion_id ?? null, fecha, tipoDoc);
  const numerada = {
    ...n0,
    ...totalesAColumnas(totales),
    timbrado_id: num.timbradoId,
    timbrado: num.timbrado,
    modalidad: num.modalidad,
    punto_expedicion_id: num.puntoExpedicionId,
    establecimiento: num.establecimiento,
    punto_expedicion: num.puntoExpedicion,
    numero: num.numero,
  };

  // 4) SIFEN
  let sifen: { cdc: string | null; codigo_seguridad: string | null; qr_url: string | null; xml_firmado: string | null; estado_sifen: 'pendiente' | 'no_aplica' } = {
    cdc: null,
    codigo_seguridad: null,
    qr_url: null,
    xml_firmado: null,
    estado_sifen: 'no_aplica',
  };
  if (num.modalidad === 'electronica') {
    const doc = await prepararDocumentoElectronico(tx, numerada, insertadas, fecha, {
      cdc: factura.modalidad === 'electronica' ? factura.cdc : null,
      timbrado: factura.timbrado,
      establecimiento: factura.establecimiento,
      puntoExpedicion: factura.punto_expedicion,
      numero: factura.numero,
      fecha: hoyPy(factura.fecha_emision),
      motivoCodigo: codigoMotivoSifen(n0.motivo),
      motivoDescripcion: n0.descripcion_motivo,
    });
    sifen = { cdc: doc.cdc, codigo_seguridad: doc.codigoSeguridad, qr_url: doc.qrUrl, xml_firmado: doc.xml, estado_sifen: 'pendiente' };
  }

  // 5) Cuentas a cobrar
  let aplicado = 0;
  if (n0.tipo === 'credito') {
    const pendientes = await tx
      .select()
      .from(cuentasCobrar)
      .where(
        and(
          eq(cuentasCobrar.factura_venta_id, factura.id),
          inArray(cuentasCobrar.estado, ['pendiente', 'parcial']),
        ),
      )
      .orderBy(desc(cuentasCobrar.fecha_vencimiento), desc(cuentasCobrar.id))
      .for('update');
    let resto = totales.totalGs;
    for (const c of pendientes) {
      if (resto <= 0) break;
      const m = Math.min(resto, c.saldo_gs);
      if (m <= 0) continue;
      const saldo = c.saldo_gs - m;
      await tx.update(cuentasCobrar).set({ saldo_gs: saldo, estado: estadoCuenta(c.monto_gs, saldo) }).where(eq(cuentasCobrar.id, c.id));
      await tx.insert(notaVentaAplicaciones).values({
        empresa_id: n0.empresa_id,
        sucursal_id: n0.sucursal_id,
        nota_venta_id: id,
        cuenta_cobrar_id: c.id,
        monto_gs: m,
      });
      aplicado += m;
      resto -= m;
    }
    if (factura.cliente_id && aplicado > 0) {
      await tx.update(clientes).set({ saldo_gs: sql`${clientes.saldo_gs} - ${aplicado}` }).where(eq(clientes.id, factura.cliente_id));
    }
  } else {
    const [mx] = await tx
      .select({ n: sql<number>`coalesce(max(${cuentasCobrar.numero_cuota}), 0)`.mapWith(Number) })
      .from(cuentasCobrar)
      .where(eq(cuentasCobrar.factura_venta_id, factura.id));
    await tx.insert(cuentasCobrar).values({
      empresa_id: n0.empresa_id,
      sucursal_id: n0.sucursal_id,
      cliente_id: factura.cliente_id,
      factura_venta_id: factura.id,
      nota_venta_id: id,
      numero_cuota: (mx?.n ?? 0) + 1,
      fecha_vencimiento: fecha,
      monto_gs: totales.totalGs,
      saldo_gs: totales.totalGs,
    });
    if (factura.cliente_id) {
      await tx
        .update(clientes)
        .set({ saldo_gs: sql`${clientes.saldo_gs} + ${totales.totalGs}` })
        .where(eq(clientes.id, factura.cliente_id));
    }
  }

  // 6) Cabecera confirmada
  await tx
    .update(notasVenta)
    .set({
      ...totalesAColumnas(totales),
      afecta_stock: devolucion,
      timbrado_id: num.timbradoId,
      timbrado: num.timbrado,
      modalidad: num.modalidad,
      punto_expedicion_id: num.puntoExpedicionId,
      establecimiento: num.establecimiento,
      punto_expedicion: num.puntoExpedicion,
      numero: num.numero,
      fecha_emision: ahora(),
      ...sifen,
      total_costo_gs: totalCosto,
      aplicado_cxc_gs: n0.tipo === 'credito' ? aplicado : 0,
      saldo_a_favor_gs: n0.tipo === 'credito' ? totales.totalGs - aplicado : 0,
      estado: 'confirmado',
      confirmado_por: ctx.usuarioId,
      confirmado_en: ahora(),
    })
    .where(eq(notasVenta.id, id));
  if (sifen.cdc) {
    await registrarEventoNota(tx, { ...n0, cdc: sifen.cdc }, {
      tipo: 'generacion',
      estado: 'pendiente',
      mensaje: 'DE generado, pendiente de envío',
      usuarioId: ctx.usuarioId,
    });
  }

  // 7) Asiento contable
  const numeroTxt = formatearNumeroFactura(num.establecimiento, num.puntoExpedicion, num.numero);
  const numeroFactura = formatearNumeroFactura(factura.establecimiento!, factura.punto_expedicion!, factura.numero!);
  const credito = n0.tipo === 'credito';
  const contra = credito ? 'debe' : 'haber';
  await generarAsiento(tx, ctx, {
    fecha,
    concepto: `Nota de ${credito ? 'crédito' : 'débito'} ${numeroTxt} (factura ${numeroFactura})`,
    origenTipo: credito ? 'nota_credito_venta' : 'nota_debito_venta',
    origenId: id,
    sucursalId: n0.sucursal_id,
    partidas: [
      { operacion: 'venta', concepto: 'deudores', montoGs: totales.totalGs, lado: credito ? 'haber' : 'debe' },
      { operacion: 'venta', concepto: 'ventas_10', montoGs: totales.gravada10Gs - totales.iva10Gs, lado: contra },
      { operacion: 'venta', concepto: 'ventas_5', montoGs: totales.gravada5Gs - totales.iva5Gs, lado: contra },
      { operacion: 'venta', concepto: 'ventas_exentas', montoGs: totales.exentaGs, lado: contra },
      { operacion: 'venta', concepto: 'iva_debito', montoGs: totales.totalIvaGs, lado: contra },
      // Reingreso de mercadería a costo (inverso al costo de ventas)
      { operacion: 'costo_venta', concepto: 'mercaderias', montoGs: totalCosto, lado: 'debe' },
      { operacion: 'costo_venta', concepto: 'cmv', montoGs: totalCosto, lado: 'haber' },
    ],
  });

  return {
    id,
    numero: numeroTxt,
    cdc: sifen.cdc,
    totalGs: totales.totalGs,
    estadoSifen: sifen.estado_sifen as EstadoSifen,
    aplicadoCxcGs: credito ? aplicado : 0,
    saldoAFavorGs: credito ? totales.totalGs - aplicado : 0,
  };
}

/* ------------------------------ SIFEN: envío ------------------------------ */

export async function enviarNotaSifen(tx: DbLike, ctx: Ctx, notaId: number, adaptador: AdaptadorSifen = getAdaptadorSifen()) {
  const n = await bloquearNota(tx, ctx, notaId);
  asegurar(n.estado === 'confirmado', 'Solo se envían notas confirmadas');
  asegurar(n.modalidad === 'electronica' && n.cdc, 'La nota no es electrónica');
  asegurar(
    n.estado_sifen === 'pendiente' || n.estado_sifen === 'rechazado' || n.estado_sifen === 'enviado',
    `La nota ya está ${n.estado_sifen} en SIFEN`,
  );
  const config = await configuracionSifenDe(tx, n.empresa_id, n.sucursal_id);
  const xml = n.xml_firmado ?? '';
  await registrarEventoNota(tx, n, { tipo: 'envio', estado: 'enviado', requestXml: xml, usuarioId: ctx.usuarioId });
  let r;
  try {
    r = await adaptador.enviar({ cdc: n.cdc, xml, ambiente: config?.ambiente ?? 'test' });
  } catch (e) {
    const mensaje = e instanceof Error ? e.message : String(e);
    await registrarEventoNota(tx, n, { tipo: 'error', estado: 'pendiente', mensaje, usuarioId: ctx.usuarioId });
    await tx.update(notasVenta).set({ estado_sifen: 'pendiente', sifen_mensaje: mensaje }).where(eq(notasVenta.id, n.id));
    return { id: n.id, estadoSifen: 'pendiente' as EstadoSifen, mensaje };
  }
  await registrarEventoNota(tx, n, {
    tipo: 'respuesta',
    estado: r.estado,
    codigo: r.codigo,
    mensaje: r.mensaje,
    responseXml: r.responseXml ?? null,
    usuarioId: ctx.usuarioId,
  });
  const aprobado = r.estado === 'aprobado' || r.estado === 'aprobado_con_observacion';
  await tx
    .update(notasVenta)
    .set({
      estado_sifen: r.estado,
      sifen_codigo_respuesta: r.codigo,
      sifen_mensaje: r.mensaje,
      sifen_lote: r.lote ?? n.sifen_lote,
      sifen_aprobado_en: aprobado ? new Date() : n.sifen_aprobado_en,
    })
    .where(eq(notasVenta.id, n.id));
  return { id: n.id, estadoSifen: r.estado as EstadoSifen, mensaje: r.mensaje };
}

/* ------------------------------ Anular ------------------------------ */

export async function anularNotaVenta(
  tx: DbLike,
  ctx: Ctx,
  id: number,
  motivo: string,
  adaptador: AdaptadorSifen = getAdaptadorSifen(),
) {
  const n = await bloquearNota(tx, ctx, id);
  if (n.estado === 'borrador') {
    await tx
      .update(notasVenta)
      .set({ estado: 'anulado', estado_sifen: 'no_aplica', anulado_por: ctx.usuarioId, anulado_en: ahora(), motivo_anulacion: motivo })
      .where(eq(notasVenta.id, id));
    return { id };
  }
  asegurar(n.estado === 'confirmado', 'La nota ya está anulada');
  await bloquearFactura(tx, ctx, n.factura_venta_id, true);

  if (n.tipo === 'credito') {
    // Revertir aplicaciones a cuentas a cobrar
    const apps = await tx
      .select()
      .from(notaVentaAplicaciones)
      .where(eq(notaVentaAplicaciones.nota_venta_id, id))
      .orderBy(asc(notaVentaAplicaciones.cuenta_cobrar_id));
    let devuelto = 0;
    for (const a of apps) {
      const [c] = await tx.select().from(cuentasCobrar).where(eq(cuentasCobrar.id, a.cuenta_cobrar_id)).for('update');
      asegurar(c.estado !== 'anulado', `La cuenta a cobrar ${c.id} está anulada`);
      const saldo = c.saldo_gs + a.monto_gs;
      asegurar(saldo <= c.monto_gs, `La cuenta a cobrar ${c.id} no admite revertir la aplicación`);
      await tx.update(cuentasCobrar).set({ saldo_gs: saldo, estado: estadoCuenta(c.monto_gs, saldo) }).where(eq(cuentasCobrar.id, c.id));
      devuelto += a.monto_gs;
    }
    if (n.cliente_id && devuelto > 0) {
      await tx.update(clientes).set({ saldo_gs: sql`${clientes.saldo_gs} + ${devuelto}` }).where(eq(clientes.id, n.cliente_id));
    }
    // Revertir reingreso de stock (sale al mismo costo con que entró)
    const movs = await tx
      .select({ detalleId: kardex.origen_detalle_id, articuloId: kardex.articulo_id, cantidad: kardex.cantidad_entrada, costo: kardex.costo_unitario_gs })
      .from(kardex)
      .where(and(eq(kardex.origen_tipo, 'nota_credito_venta'), eq(kardex.origen_id, id), eq(kardex.tipo_movimiento, 'devolucion_venta')));
    await bloquearStock(tx, ctx, movs.map((m) => ({ depositoId: n.deposito_id, articuloId: m.articuloId })));
    for (const m of movs) {
      await registrarSalida(tx, ctx, {
        depositoId: n.deposito_id,
        articuloId: m.articuloId,
        cantidad: Number(m.cantidad),
        costoUnitarioGs: m.costo,
        tipoMovimiento: 'anulacion_devolucion_venta',
        origenTipo: 'nota_credito_venta',
        origenId: id,
        origenDetalleId: m.detalleId,
        descripcion: 'la mercadería devuelta ya no está en stock',
      });
    }
  } else {
    // Débito: su cuenta a cobrar no debe tener cobros
    const cxc = await tx.select().from(cuentasCobrar).where(eq(cuentasCobrar.nota_venta_id, id)).for('update');
    const [conCobro] = await tx
      .select({ id: cobroDetalles.id })
      .from(cobroDetalles)
      .innerJoin(cobros, eq(cobros.id, cobroDetalles.cobro_id))
      .where(and(inArray(cobroDetalles.cuenta_cobrar_id, cxc.map((c) => c.id).concat([-1])), eq(cobros.estado, 'confirmado')))
      .limit(1);
    asegurar(!conCobro && cxc.every((c) => c.saldo_gs === c.monto_gs), 'La nota de débito tiene cobros: anule primero los cobros');
    await tx.update(cuentasCobrar).set({ estado: 'anulado', saldo_gs: 0 }).where(eq(cuentasCobrar.nota_venta_id, id));
    if (n.cliente_id) {
      await tx.update(clientes).set({ saldo_gs: sql`${clientes.saldo_gs} - ${n.total_gs}` }).where(eq(clientes.id, n.cliente_id));
    }
  }

  await revertirAsientosDeOrigen(tx, ctx, n.tipo === 'credito' ? 'nota_credito_venta' : 'nota_debito_venta', id, motivo);

  let estadoSifen = n.estado_sifen;
  if (n.cdc && n.modalidad === 'electronica') {
    if (n.estado_sifen === 'aprobado' || n.estado_sifen === 'aprobado_con_observacion') {
      const r = await adaptador.cancelar(n.cdc, motivo, 'test');
      asegurar(r.ok, `SIFEN rechazó la cancelación: ${r.mensaje}`);
      await registrarEventoNota(tx, n, { tipo: 'cancelacion', estado: 'cancelado', codigo: r.codigo, mensaje: r.mensaje, usuarioId: ctx.usuarioId });
    } else {
      await registrarEventoNota(tx, n, {
        tipo: 'cancelacion',
        estado: 'cancelado',
        mensaje: `Anulada antes de aprobación SIFEN (${n.estado_sifen})`,
        usuarioId: ctx.usuarioId,
      });
    }
    estadoSifen = 'cancelado';
  }
  await tx
    .update(notasVenta)
    .set({ estado: 'anulado', estado_sifen: estadoSifen, anulado_por: ctx.usuarioId, anulado_en: ahora(), motivo_anulacion: motivo })
    .where(eq(notasVenta.id, id));
  return { id, estadoSifen };
}
