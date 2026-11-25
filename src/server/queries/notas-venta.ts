/** Consultas de notas de crédito / débito de venta (Server Components). */
import { and, asc, desc, eq, gte, ilike, lte, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import { asientosContables, facturasVenta, notasVenta } from '@/db/schema';
import { requireSesion } from '../auth/session';
import { formatearNumeroFactura } from '../fiscal/sifen';
import { ETIQUETA_MOTIVO, saldosFactura } from '../services/notas-venta';
import { filtroDocumentosVenta, type FiltroDocumentosVenta } from '../validation/ventas';

const nro = (est: string | null, pto: string | null, n: number | null) =>
  n ? formatearNumeroFactura(est ?? '', pto ?? '', n) : null;

export type FiltroNotasVenta = FiltroDocumentosVenta & { tipo?: 'credito' | 'debito' | null; facturaVentaId?: number | null };

export async function listarNotasVenta(f?: FiltroNotasVenta) {
  const s = await requireSesion();
  const x = filtroDocumentosVenta.parse(f ? { ...f, tipo: undefined, facturaVentaId: undefined } : f) ?? {};
  const fechaPy = sql`(${notasVenta.fecha_emision} at time zone 'America/Asuncion')::date`;
  const filas = await db
    .select({
      id: notasVenta.id,
      tipo: notasVenta.tipo,
      establecimiento: notasVenta.establecimiento,
      punto_expedicion: notasVenta.punto_expedicion,
      numero: notasVenta.numero,
      fecha_emision: notasVenta.fecha_emision,
      motivo: notasVenta.motivo,
      cliente: notasVenta.receptor_razon_social,
      factura_venta_id: notasVenta.factura_venta_id,
      factura_est: facturasVenta.establecimiento,
      factura_pto: facturasVenta.punto_expedicion,
      factura_numero: facturasVenta.numero,
      total_gs: notasVenta.total_gs,
      saldo_a_favor_gs: notasVenta.saldo_a_favor_gs,
      cdc: notasVenta.cdc,
      estado_sifen: notasVenta.estado_sifen,
      estado: notasVenta.estado,
    })
    .from(notasVenta)
    .innerJoin(facturasVenta, eq(facturasVenta.id, notasVenta.factura_venta_id))
    .where(
      and(
        eq(notasVenta.empresa_id, s.empresaId),
        eq(notasVenta.sucursal_id, s.sucursalId),
        f?.tipo ? eq(notasVenta.tipo, f.tipo) : undefined,
        f?.facturaVentaId ? eq(notasVenta.factura_venta_id, f.facturaVentaId) : undefined,
        x.desde ? gte(fechaPy, x.desde) : undefined,
        x.hasta ? lte(fechaPy, x.hasta) : undefined,
        x.clienteId ? eq(notasVenta.cliente_id, x.clienteId) : undefined,
        x.estado ? sql`${notasVenta.estado}::text = ${x.estado}` : undefined,
        x.estadoSifen ? sql`${notasVenta.estado_sifen}::text = ${x.estadoSifen}` : undefined,
        x.q
          ? or(
              ilike(notasVenta.receptor_razon_social, `%${x.q}%`),
              sql`${notasVenta.numero}::text = ${x.q}`,
              sql`${facturasVenta.numero}::text = ${x.q}`,
            )
          : undefined,
      ),
    )
    .orderBy(desc(notasVenta.fecha_emision), desc(notasVenta.id))
    .limit(x.limite ?? 200);
  return filas.map((n) => ({
    ...n,
    numero_completo: nro(n.establecimiento, n.punto_expedicion, n.numero),
    factura_numero_completo: nro(n.factura_est, n.factura_pto, n.factura_numero),
    motivo_texto: ETIQUETA_MOTIVO[n.motivo],
  }));
}

export async function obtenerNotaVenta(id: number) {
  const s = await requireSesion();
  const n = await db.query.notasVenta.findFirst({
    where: (t, { and: y, eq: e }) => y(e(t.id, id), e(t.empresa_id, s.empresaId)),
    with: {
      factura: {
        columns: {
          id: true,
          establecimiento: true,
          punto_expedicion: true,
          numero: true,
          fecha_emision: true,
          cdc: true,
          total_gs: true,
          condicion_operacion: true,
          estado: true,
        },
      },
      detalles: { orderBy: (d, { asc: a }) => [a(d.linea)], with: { articulo: { columns: { codigo: true } } } },
      aplicaciones: { with: { cuentaCobrar: { columns: { id: true, numero_cuota: true, fecha_vencimiento: true, monto_gs: true, saldo_gs: true, estado: true } } } },
      eventosSifen: { orderBy: (e, { desc: d }) => [d(e.id)], columns: { request_xml: false, response_xml: false } },
      deposito: { columns: { id: true, codigo: true, nombre: true } },
    },
  });
  if (!n) return null;
  const asientos = await db
    .select({
      id: asientosContables.id,
      numero: asientosContables.numero,
      fecha: asientosContables.fecha,
      estado: asientosContables.estado,
      total_debe_gs: asientosContables.total_debe_gs,
      asiento_revertido_id: asientosContables.asiento_revertido_id,
    })
    .from(asientosContables)
    .where(
      and(
        eq(asientosContables.empresa_id, s.empresaId),
        eq(asientosContables.origen_tipo, n.tipo === 'credito' ? 'nota_credito_venta' : 'nota_debito_venta'),
        eq(asientosContables.origen_id, n.id),
      ),
    )
    .orderBy(asc(asientosContables.numero));
  const { xml_firmado: _x, ...resto } = n;
  return {
    ...resto,
    numero_completo: nro(n.establecimiento, n.punto_expedicion, n.numero),
    factura_numero_completo: nro(n.factura.establecimiento, n.factura.punto_expedicion, n.factura.numero),
    motivo_texto: ETIQUETA_MOTIVO[n.motivo],
    eventos: n.eventosSifen,
    asientos,
  };
}

/**
 * Datos de la factura para emitir una nota: cabecera y saldo acreditable/devolvible por línea.
 * `excluirNotaId` = la nota en edición (sus líneas no cuentan como consumidas).
 */
export async function datosFacturaParaNota(facturaId: number, excluirNotaId?: number | null) {
  const s = await requireSesion();
  const [f] = await db
    .select()
    .from(facturasVenta)
    .where(and(eq(facturasVenta.id, facturaId), eq(facturasVenta.empresa_id, s.empresaId)));
  if (!f) return null;
  const lineas = await saldosFactura(db, f.id, excluirNotaId ?? null);
  return {
    id: f.id,
    numero_completo: nro(f.establecimiento, f.punto_expedicion, f.numero),
    fecha_emision: f.fecha_emision,
    cliente_id: f.cliente_id,
    receptor_razon_social: f.receptor_razon_social,
    receptor_numero_documento: f.receptor_numero_documento,
    receptor_dv: f.receptor_dv,
    condicion_operacion: f.condicion_operacion,
    total_gs: f.total_gs,
    cdc: f.cdc,
    estado: f.estado,
    sucursal_id: f.sucursal_id,
    misma_sucursal: f.sucursal_id === s.sucursalId,
    lineas,
  };
}

/** Facturas confirmadas de la sucursal, para elegir sobre cuál emitir una nota. */
export async function buscarFacturasParaNota(q: string) {
  const s = await requireSesion();
  const t = (q ?? '').trim();
  const filas = await db
    .select({
      id: facturasVenta.id,
      establecimiento: facturasVenta.establecimiento,
      punto_expedicion: facturasVenta.punto_expedicion,
      numero: facturasVenta.numero,
      fecha_emision: facturasVenta.fecha_emision,
      cliente: facturasVenta.receptor_razon_social,
      total_gs: facturasVenta.total_gs,
    })
    .from(facturasVenta)
    .where(
      and(
        eq(facturasVenta.empresa_id, s.empresaId),
        eq(facturasVenta.sucursal_id, s.sucursalId),
        eq(facturasVenta.estado, 'confirmado'),
        t
          ? or(
              ilike(facturasVenta.receptor_razon_social, `%${t}%`),
              sql`${facturasVenta.numero}::text = ${t.replace(/^.*-/, '').replace(/^0+/, '') || '0'}`,
              ilike(facturasVenta.receptor_numero_documento, `%${t}%`),
            )
          : undefined,
      ),
    )
    .orderBy(desc(facturasVenta.fecha_emision))
    .limit(30);
  return filas.map((f) => ({ ...f, numero_completo: nro(f.establecimiento, f.punto_expedicion, f.numero) }));
}
