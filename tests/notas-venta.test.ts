/**
 * Notas de crédito / débito de venta: devolución con reingreso de stock al costo de la venta,
 * límites contra la factura, aplicación a cuentas a cobrar y saldo a favor, nota de débito con CxC,
 * numeración/CDC propios, asientos, anulaciones y libro IVA ventas.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { validarCdc } from '@/server/fiscal/sifen';
import * as caja from '@/server/services/caja';
import * as notas from '@/server/services/notas-venta';
import * as reportes from '@/server/services/reportes';
import * as ventas from '@/server/services/ventas';
import { notaVentaInput } from '@/server/validation/ventas';
import { crearEntorno, rechaza, s, type Entorno } from './helpers/db';

let E: Entorno;
before(async () => {
  E = await crearEntorno();
});
after(async () => E?.cerrar());

async function facturar(detalles: { articuloId: number; cantidad: number }[], condicion: 'contado' | 'credito' = 'credito') {
  return E.tx(async (t) => {
    const b = await ventas.guardarFacturaVenta(t, E.admin, {
      clienteId: E.cliente.id,
      condicionOperacion: condicion,
      detalles: detalles.map((d) => ({ ...d, descuentoGs: 0 })),
    });
    return ventas.confirmarFacturaVenta(t, E.admin, b.id);
  });
}
const lineasFactura = (id: number) =>
  E.db.select().from(s.facturaVentaDetalles).where(eq(s.facturaVentaDetalles.factura_venta_id, id)).orderBy(asc(s.facturaVentaDetalles.linea));
const cxcFactura = (id: number) =>
  E.db.select().from(s.cuentasCobrar).where(eq(s.cuentasCobrar.factura_venta_id, id)).orderBy(asc(s.cuentasCobrar.id));
const saldoCliente = async () => (await E.db.select().from(s.clientes).where(eq(s.clientes.id, E.cliente.id)))[0].saldo_gs;
const nota = async (id: number) => (await E.db.select().from(s.notasVenta).where(eq(s.notasVenta.id, id)))[0];

describe('notas de crédito / débito de venta', () => {
  test('validación: crédito exige líneas de la factura y motivo compatible con el tipo', () => {
    const base = { facturaVentaId: 1, descripcionMotivo: 'Cliente devuelve', detalles: [{ detalleFacturaId: 1, cantidad: 1 }] };
    assert.ok(notaVentaInput.safeParse({ ...base, tipo: 'credito', motivo: 'devolucion' }).success);
    assert.equal(notaVentaInput.safeParse({ ...base, tipo: 'debito', motivo: 'devolucion' }).success, false);
    assert.equal(notaVentaInput.safeParse({ ...base, tipo: 'credito', motivo: 'recupero_gasto' }).success, false);
    assert.equal(
      notaVentaInput.safeParse({ ...base, tipo: 'credito', motivo: 'descuento', detalles: [{ articuloId: 5, montoGs: 100 }] }).success,
      false,
    );
  });

  test('devolución: reingresa stock al costo de la venta, reduce CxC y saldo del cliente, asiento cuadra', async () => {
    const martillo = await E.art('HM-0001');
    const f = await facturar([{ articuloId: martillo.id, cantidad: 3 }]);
    const [fl] = await lineasFactura(f.id);
    const st0 = await E.stockDe(E.depMatriz.id, martillo.id);
    const saldo0 = await saldoCliente();

    const b = await E.tx((t) =>
      notas.guardarNotaVenta(t, E.admin, {
        tipo: 'credito',
        facturaVentaId: f.id,
        motivo: 'devolucion',
        descripcionMotivo: 'Producto con falla',
        detalles: [{ detalleFacturaId: fl.id, cantidad: 1 }],
      }),
    );
    const esperado = Math.round(fl.total_linea_gs / 3);
    assert.equal(b.totalGs, esperado, 'importe proporcional al precio efectivo facturado');
    const r = await E.tx((t) => notas.confirmarNotaVenta(t, E.admin, b.id));

    assert.match(r.numero, /^\d{3}-\d{3}-\d{7}$/);
    assert.ok(r.cdc && validarCdc(r.cdc) && r.cdc.startsWith('05'), 'CDC de nota de crédito (iTiDE 05) válido');
    assert.equal(r.aplicadoCxcGs, esperado);
    assert.equal(r.saldoAFavorGs, 0);

    const st1 = await E.stockDe(E.depMatriz.id, martillo.id);
    assert.equal(st1.cantidad, st0.cantidad + 1, 'reingresa 1 unidad');
    const [k] = await E.kardexDe('nota_credito_venta', b.id);
    assert.equal(k.tipo_movimiento, 'devolucion_venta');
    assert.equal(k.costo_unitario_gs, fl.costo_unitario_gs, 'al costo de la venta original');

    const cxc = await cxcFactura(f.id);
    assert.equal(cxc.reduce((a, c) => a + c.saldo_gs, 0), f.totalGs - esperado);
    assert.equal(await saldoCliente(), saldo0 - esperado);

    const [as] = await E.asientosDe('nota_credito_venta', b.id);
    assert.ok(as, 'genera asiento');
    assert.equal(as.total_debe_gs, esperado + fl.costo_unitario_gs, 'venta revertida + reingreso a costo');
    await E.verificarPartidaDoble();
  });

  test('límites: no se devuelve más de lo facturado ni se acredita más que el saldo de la línea', async () => {
    const cinta = await E.art('HM-0003');
    const f = await facturar([{ articuloId: cinta.id, cantidad: 2 }]);
    const [fl] = await lineasFactura(f.id);
    const dev = await E.tx((t) =>
      notas.guardarNotaVenta(t, E.admin, {
        tipo: 'credito',
        facturaVentaId: f.id,
        motivo: 'devolucion',
        descripcionMotivo: 'Devuelve 2',
        detalles: [{ detalleFacturaId: fl.id, cantidad: 2 }],
      }),
    );
    // Segundo borrador que también devuelve 1: se guarda, pero no se puede confirmar después del primero
    const dev2 = await E.tx((t) =>
      notas.guardarNotaVenta(t, E.admin, {
        tipo: 'credito',
        facturaVentaId: f.id,
        motivo: 'devolucion',
        descripcionMotivo: 'Duplicada',
        detalles: [{ detalleFacturaId: fl.id, cantidad: 1 }],
      }),
    );
    await E.tx((t) => notas.confirmarNotaVenta(t, E.admin, dev.id));
    await rechaza(() => E.tx((t) => notas.confirmarNotaVenta(t, E.admin, dev2.id)), /supera lo pendiente de devolución/);
    await rechaza(
      () =>
        E.tx((t) =>
          notas.guardarNotaVenta(t, E.admin, {
            tipo: 'credito',
            facturaVentaId: f.id,
            motivo: 'descuento',
            descripcionMotivo: 'Descuento posterior',
            detalles: [{ detalleFacturaId: fl.id, montoGs: 1 }],
          }),
        ),
      /supera el saldo acreditable/,
    );
    assert.equal((await nota(dev2.id)).estado, 'borrador');
  });

  test('factura cobrada: el crédito queda como saldo a favor; numeración propia correlativa', async () => {
    const pintura = await E.art('PI-0001');
    const f = await facturar([{ articuloId: pintura.id, cantidad: 1 }], 'contado');
    const [cajaRow] = await E.db.select().from(s.cajas).where(eq(s.cajas.sucursal_id, E.matriz));
    await E.tx((t) => caja.abrirCaja(t, E.admin, { cajaId: cajaRow.id, montoAperturaGs: 0 }));
    const [cxc] = await cxcFactura(f.id);
    await E.tx((t) =>
      caja.registrarCobro(t, E.admin, {
        cuentas: [{ cuentaCobrarId: cxc.id, montoGs: cxc.saldo_gs }],
        medios: [{ medioPago: 'efectivo', montoGs: cxc.saldo_gs }],
      }),
    );
    const [fl] = await lineasFactura(f.id);
    const previas = await E.db.select().from(s.notasVenta).where(eq(s.notasVenta.tipo, 'credito'));
    const maxPrevio = Math.max(0, ...previas.map((n) => n.numero ?? 0));
    const r = await E.tx(async (t) => {
      const b = await notas.guardarNotaVenta(t, E.admin, {
        tipo: 'credito',
        facturaVentaId: f.id,
        motivo: 'bonificacion',
        descripcionMotivo: 'Bonificación comercial',
        detalles: [{ detalleFacturaId: fl.id, montoGs: 5_000 }],
      });
      return notas.confirmarNotaVenta(t, E.admin, b.id);
    });
    assert.equal(r.aplicadoCxcGs, 0);
    assert.equal(r.saldoAFavorGs, 5_000);
    assert.equal(Number(r.numero.slice(-7)), maxPrevio + 1, 'correlativo sin huecos por tipo de documento');
    const st = await E.kardexDe('nota_credito_venta', r.id);
    assert.equal(st.length, 0, 'una bonificación no mueve stock');
    await E.verificarPartidaDoble();
  });

  test('nota de débito: crea cuenta a cobrar nueva, suma al cliente; se anula si no tiene cobros', async () => {
    const martillo = await E.art('HM-0001');
    const f = await facturar([{ articuloId: martillo.id, cantidad: 1 }]);
    const [fl] = await lineasFactura(f.id);
    const saldo0 = await saldoCliente();
    const r = await E.tx(async (t) => {
      const b = await notas.guardarNotaVenta(t, E.admin, {
        tipo: 'debito',
        facturaVentaId: f.id,
        motivo: 'ajuste_precio',
        descripcionMotivo: 'Diferencia de precio',
        detalles: [{ detalleFacturaId: fl.id, montoGs: 11_000 }],
      });
      return notas.confirmarNotaVenta(t, E.admin, b.id);
    });
    assert.ok(r.cdc?.startsWith('06'), 'CDC de nota de débito (iTiDE 06)');
    const cxcNd = await E.db.select().from(s.cuentasCobrar).where(eq(s.cuentasCobrar.nota_venta_id, r.id));
    assert.equal(cxcNd.length, 1);
    assert.equal(cxcNd[0].monto_gs, 11_000);
    assert.equal(cxcNd[0].factura_venta_id, f.id);
    assert.equal(await saldoCliente(), saldo0 + 11_000);
    const nd = await nota(r.id);
    assert.equal(nd.iva_10_gs, 1_000, 'IVA 10% incluido = 11.000 / 11');

    // Con la ND confirmada, la factura no se puede anular
    await rechaza(() => E.tx((t) => ventas.anularFacturaVenta(t, E.admin, f.id, 'error')), /notas de crédito\/débito confirmadas/);

    await E.tx((t) => notas.anularNotaVenta(t, E.admin, r.id, 'Emitida por error'));
    const [cxcAnulada] = await E.db.select().from(s.cuentasCobrar).where(eq(s.cuentasCobrar.nota_venta_id, r.id));
    assert.equal(cxcAnulada.estado, 'anulado');
    assert.equal(await saldoCliente(), saldo0);
    assert.equal((await nota(r.id)).estado_sifen, 'cancelado');
    const asientos = await E.asientosDe('nota_debito_venta', r.id);
    assert.equal(asientos.length, 2, 'asiento + contra-asiento');
    await E.tx((t) => ventas.anularFacturaVenta(t, E.admin, f.id, 'ahora sí'));
    await E.verificarPartidaDoble();
  });

  test('anular nota de crédito: revierte stock, CxC y cliente; luego la factura puede anularse', async () => {
    const cemento = await E.art('CO-0001');
    const f = await facturar([{ articuloId: cemento.id, cantidad: 4 }]);
    const [fl] = await lineasFactura(f.id);
    const st0 = await E.stockDe(E.depMatriz.id, cemento.id);
    const saldo0 = await saldoCliente();
    const r = await E.tx(async (t) => {
      const b = await notas.guardarNotaVenta(t, E.admin, {
        tipo: 'credito',
        facturaVentaId: f.id,
        motivo: 'devolucion',
        descripcionMotivo: 'Bolsas rotas',
        detalles: [{ detalleFacturaId: fl.id, cantidad: 2 }],
      });
      return notas.confirmarNotaVenta(t, E.admin, b.id);
    });
    assert.equal((await E.stockDe(E.depMatriz.id, cemento.id)).cantidad, st0.cantidad + 2);
    await rechaza(() => E.tx((t) => ventas.anularFacturaVenta(t, E.admin, f.id, 'error')), /anule primero las notas/);

    await E.tx((t) => notas.anularNotaVenta(t, E.admin, r.id, 'Se revirtió la devolución'));
    const st1 = await E.stockDe(E.depMatriz.id, cemento.id);
    assert.equal(st1.cantidad, st0.cantidad, 'stock restaurado');
    const k = await E.kardexDe('nota_credito_venta', r.id);
    assert.deepEqual(k.map((x) => x.tipo_movimiento), ['devolucion_venta', 'anulacion_devolucion_venta']);
    const cxc = await cxcFactura(f.id);
    assert.equal(cxc.reduce((a, c) => a + c.saldo_gs, 0), f.totalGs, 'CxC restaurada');
    assert.ok(cxc.every((c) => c.estado === 'pendiente'));
    assert.equal(await saldoCliente(), saldo0);
    const n = await nota(r.id);
    assert.equal(n.estado, 'anulado');
    assert.ok(n.numero, 'conserva su número');
    await rechaza(() => E.tx((t) => notas.anularNotaVenta(t, E.admin, r.id, 'otra vez')), /ya está anulada/);
    await rechaza(() => E.db.delete(s.notasVenta).where(eq(s.notasVenta.id, r.id)), /use anulación/);

    // La cantidad devuelta vuelve a estar disponible
    const saldos = await notas.saldosFactura(E.db, f.id);
    assert.equal(saldos[0].cantidadDisponible, 4);
    await E.tx((t) => ventas.anularFacturaVenta(t, E.admin, f.id, 'ahora sí'));
    await E.verificarPartidaDoble();
  });

  test('otra sucursal y facturas no confirmadas: rechazadas', async () => {
    const martillo = await E.art('HM-0001');
    const f = await facturar([{ articuloId: martillo.id, cantidad: 1 }]);
    const [fl] = await lineasFactura(f.id);
    const otraSucursal = { ...E.admin, sucursalId: E.sanLorenzo };
    await rechaza(
      () =>
        E.tx((t) =>
          notas.guardarNotaVenta(t, otraSucursal, {
            tipo: 'credito',
            facturaVentaId: f.id,
            motivo: 'devolucion',
            descripcionMotivo: 'x',
            detalles: [{ detalleFacturaId: fl.id, cantidad: 1 }],
          }),
        ),
      /otra sucursal/,
    );
    const borrador = await E.tx((t) =>
      ventas.guardarFacturaVenta(t, E.admin, { clienteId: E.cliente.id, condicionOperacion: 'contado', detalles: [{ articuloId: martillo.id, cantidad: 1 }] }),
    );
    const [bl] = await lineasFactura(borrador.id);
    await rechaza(
      () =>
        E.tx((t) =>
          notas.guardarNotaVenta(t, E.admin, {
            tipo: 'credito',
            facturaVentaId: borrador.id,
            motivo: 'devolucion',
            descripcionMotivo: 'x',
            detalles: [{ detalleFacturaId: bl.id, cantidad: 1 }],
          }),
        ),
      /facturas confirmadas/,
    );
  });

  test('libro IVA ventas: notas de crédito restan y de débito suman; totales cuadran con documentos', async () => {
    const F = { desde: E.hoy, hasta: E.hoy, sucursalId: 0 };
    const lv = await reportes.libroVentas(E.db, E.admin, F);
    const filasNc = lv.filas.filter((x) => x.tipo_comprobante === 'Nota de crédito');
    assert.ok(filasNc.length > 0 && filasNc.every((x) => Number(x.total_gs) < 0), 'NC en negativo');
    assert.ok(filasNc.every((x) => x.documento_asociado), 'NC con factura asociada');

    const fact = await E.db
      .select()
      .from(s.facturasVenta)
      .where(and(eq(s.facturasVenta.estado, 'confirmado')));
    const nts = await E.db.select().from(s.notasVenta).where(eq(s.notasVenta.estado, 'confirmado'));
    const esperado =
      fact.reduce((a, x) => a + x.total_gs, 0) + nts.reduce((a, x) => a + (x.tipo === 'credito' ? -x.total_gs : x.total_gs), 0);
    assert.equal(Number(lv.totales.total_gs), esperado);
    const ivaEsperado =
      fact.reduce((a, x) => a + x.iva_10_gs, 0) + nts.reduce((a, x) => a + (x.tipo === 'credito' ? -x.iva_10_gs : x.iva_10_gs), 0);
    assert.equal(Number(lv.totales.iva_10_gs), ivaEsperado);
    // Ninguna CxC de nota de débito queda huérfana
    const huerfanas = await E.db
      .select()
      .from(s.cuentasCobrar)
      .innerJoin(s.notasVenta, eq(s.notasVenta.id, s.cuentasCobrar.nota_venta_id))
      .where(and(eq(s.notasVenta.estado, 'anulado'), isNull(s.cuentasCobrar.cuota_venta_id)));
    assert.ok(huerfanas.every((h) => h.cuentas_cobrar.estado === 'anulado'));
  });
});
