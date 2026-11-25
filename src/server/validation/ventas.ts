import { z } from 'zod';
import { cantidad, condicionOperacion, fecha, id, idNulo, lineaComercial, montoPositivo, texto, textoOpt } from './comunes';

export const presupuestoInput = z.object({
  id: id.nullish(),
  fecha,
  fechaValidez: fecha.nullish(),
  clienteId: idNulo,
  vendedorId: idNulo,
  condicionOperacion,
  observacion: textoOpt(2000),
  detalles: z.array(lineaComercial).min(1, 'Agregue al menos un artículo'),
});
export type PresupuestoInput = z.infer<typeof presupuestoInput>;

export const facturaVentaInput = z
  .object({
    id: id.nullish(),
    presupuestoId: idNulo,
    clienteId: idNulo,
    vendedorId: idNulo,
    /** Por defecto: depósito de la caja abierta o principal de la sucursal. */
    depositoId: idNulo,
    condicionOperacion,
    /** Crédito: condición de pago (define cuotas/plazo) o cuotas explícitas. */
    condicionPagoId: idNulo,
    cantidadCuotas: z.number().int().min(1).max(120).nullish(),
    plazoDias: z.number().int().min(0).max(3650).nullish(),
    observacion: textoOpt(2000),
    /** `detalleOrigenId` = presupuesto_detalles.id cuando proviene de un presupuesto. */
    detalles: z.array(lineaComercial).min(1, 'Agregue al menos un artículo'),
  })
  .refine((f) => f.condicionOperacion === 'contado' || !!f.clienteId, {
    message: 'La venta a crédito requiere cliente',
    path: ['clienteId'],
  });
export type FacturaVentaInput = z.infer<typeof facturaVentaInput>;

/** Motivos SIFEN (iMotEmi) válidos por tipo de nota. */
export const MOTIVOS_NOTA_CREDITO = [
  'devolucion_ajuste_precio',
  'devolucion',
  'descuento',
  'bonificacion',
  'credito_incobrable',
  'ajuste_precio',
] as const;
export const MOTIVOS_NOTA_DEBITO = ['ajuste_precio', 'recupero_costo', 'recupero_gasto'] as const;
export const motivoNota = z.enum([...MOTIVOS_NOTA_CREDITO, 'recupero_costo', 'recupero_gasto']);
/** Motivos que implican reingreso físico de mercadería. */
export const MOTIVOS_CON_DEVOLUCION = ['devolucion', 'devolucion_ajuste_precio'] as const;

export const lineaNotaVenta = z
  .object({
    /** Línea de la factura asociada (obligatoria en nota de crédito). */
    detalleFacturaId: id.nullish(),
    /** Solo nota de débito sin línea de factura (recargo): artículo/servicio a facturar. */
    articuloId: id.nullish(),
    descripcion: texto(200).nullish(),
    /** Devolución: cantidad devuelta (unidad de la factura). Ajustes: por defecto 1. */
    cantidad: cantidad.nullish(),
    /**
     * Importe de la línea con IVA incluido. Devolución: si se omite, se calcula proporcional
     * al precio efectivo facturado (total de línea / cantidad facturada).
     */
    montoGs: montoPositivo.nullish(),
  })
  .refine((l) => !!l.detalleFacturaId || !!l.articuloId, {
    message: 'Indique la línea de la factura o el artículo',
    path: ['detalleFacturaId'],
  });

export const notaVentaInput = z
  .object({
    id: id.nullish(),
    tipo: z.enum(['credito', 'debito']),
    facturaVentaId: id,
    motivo: motivoNota,
    descripcionMotivo: texto(500).min(3, 'Describa el motivo'),
    observacion: textoOpt(2000),
    detalles: z.array(lineaNotaVenta).min(1, 'Agregue al menos una línea'),
  })
  .refine(
    (n) =>
      n.tipo === 'credito'
        ? (MOTIVOS_NOTA_CREDITO as readonly string[]).includes(n.motivo)
        : (MOTIVOS_NOTA_DEBITO as readonly string[]).includes(n.motivo),
    { message: 'Motivo no válido para el tipo de nota', path: ['motivo'] },
  )
  .refine((n) => n.tipo === 'debito' || n.detalles.every((l) => !!l.detalleFacturaId), {
    message: 'Cada línea de una nota de crédito debe referir a una línea de la factura',
    path: ['detalles'],
  });
export type NotaVentaInput = z.infer<typeof notaVentaInput>;
export type LineaNotaVentaInput = z.infer<typeof lineaNotaVenta>;

export const resolverDescuentoInput = z.object({
  articuloId: id,
  cantidad,
  fecha,
  sucursalId: id.nullish(),
  /** Precio unitario de la línea (por defecto precio de lista del artículo). */
  precioUnitarioGs: z.number().int().nonnegative().nullish(),
});
export type ResolverDescuentoInput = z.infer<typeof resolverDescuentoInput>;

export const filtroDocumentosVenta = z
  .object({
    desde: fecha.nullish(),
    hasta: fecha.nullish(),
    clienteId: id.nullish(),
    estado: z.string().max(30).nullish(),
    estadoSifen: z.string().max(30).nullish(),
    q: z.string().max(100).nullish(),
    limite: z.number().int().positive().max(1000).nullish(),
  })
  .nullish();
export type FiltroDocumentosVenta = z.infer<typeof filtroDocumentosVenta>;
