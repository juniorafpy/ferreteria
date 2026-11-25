/**
 * Inventario físico: conteo por depósito, diferencias y ajustes automáticos.
 * Verifica stock, kardex, partida doble y reversión al anular.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';
import { lineasInventarioDe } from '@/server/queries/inventario-core';
import * as stockSvc from '@/server/services/stock';
import { crearEntorno, rechaza, s, type Entorno } from './helpers/db';

let E: Entorno;
before(async () => {
  E = await crearEntorno();
});
after(async () => E?.cerrar());

describe('inventario físico', () => {
  test('conteo con merma y sobrante: genera ajustes, kardex y asientos; anular revierte', async () => {
    const hm1 = await E.art('HM-0001');
    const hm2 = await E.art('HM-0002');
    const stockHm1 = await E.stockDe(E.depMatriz.id, hm1.id);
    const stockHm2 = await E.stockDe(E.depMatriz.id, hm2.id);
    assert.equal(stockHm1.cantidad, 25);
    assert.equal(stockHm2.cantidad, 15);

    const { id } = await E.tx((t) =>
      stockSvc.guardarInventarioFisico(t, E.admin, {
        fecha: E.hoy,
        depositoId: E.depMatriz.id,
        observacion: 'conteo de prueba',
        detalles: [
          { articuloId: hm1.id, cantidadContada: 20, observacion: 'faltante' },
          { articuloId: hm2.id, cantidadContada: 17, observacion: null },
        ],
      }),
    );

    const [borrador] = await E.db.select().from(s.inventariosFisicos).where(eq(s.inventariosFisicos.id, id));
    assert.equal(borrador.estado, 'borrador');
    assert.equal(borrador.lineas, 2);
    assert.equal(borrador.lineas_con_diferencia, 2);
    assert.ok(borrador.total_merma_gs > 0, 'merma estimada');
    assert.ok(borrador.total_sobrante_gs > 0, 'sobrante estimado');

    const r = await E.tx((t) => stockSvc.confirmarInventarioFisico(t, E.admin, id));
    assert.ok(r.ajusteMermaId, 'ajuste de merma');
    assert.ok(r.ajusteSobranteId, 'ajuste de sobrante');

    assert.equal((await E.stockDe(E.depMatriz.id, hm1.id)).cantidad, 20);
    assert.equal((await E.stockDe(E.depMatriz.id, hm2.id)).cantidad, 17);

    const [confirmado] = await E.db.select().from(s.inventariosFisicos).where(eq(s.inventariosFisicos.id, id));
    assert.equal(confirmado.estado, 'confirmado');
    assert.equal(confirmado.ajuste_merma_id, r.ajusteMermaId);
    assert.equal(confirmado.ajuste_sobrante_id, r.ajusteSobranteId);

    const kardexMerma = await E.kardexDe('ajuste_stock', r.ajusteMermaId!);
    const kardexSobrante = await E.kardexDe('ajuste_stock', r.ajusteSobranteId!);
    assert.equal(kardexMerma.length, 1);
    assert.equal(Number(kardexMerma[0].cantidad_salida), 5);
    assert.equal(kardexSobrante.length, 1);
    assert.equal(Number(kardexSobrante[0].cantidad_entrada), 2);

    const asientos = await E.asientosDe('ajuste_stock', r.ajusteMermaId!);
    assert.ok(asientos.length >= 1, 'asiento de merma');
    await E.verificarPartidaDoble();

    // Confirmado: ya no se edita
    await rechaza(
      () =>
        E.tx((t) =>
          stockSvc.guardarInventarioFisico(t, E.admin, {
            id,
            fecha: E.hoy,
            depositoId: E.depMatriz.id,
            detalles: [{ articuloId: hm1.id, cantidadContada: 19, observacion: null }],
          }),
        ),
      /Solo se editan inventarios en borrador/,
    );

    // Anular revierte stock, ajustes y asientos
    await E.tx((t) => stockSvc.anularInventarioFisico(t, E.admin, id, 'conteo mal realizado'));
    assert.equal((await E.stockDe(E.depMatriz.id, hm1.id)).cantidad, 25);
    assert.equal((await E.stockDe(E.depMatriz.id, hm2.id)).cantidad, 15);

    const [anulado] = await E.db.select().from(s.inventariosFisicos).where(eq(s.inventariosFisicos.id, id));
    assert.equal(anulado.estado, 'anulado');
    const [ajusteMerma] = await E.db.select().from(s.ajustesStock).where(eq(s.ajustesStock.id, r.ajusteMermaId!));
    assert.equal(ajusteMerma.estado, 'anulado');
    await E.verificarPartidaDoble();
  });

  test('conteo sin diferencias: confirma sin generar ajustes', async () => {
    const hm3 = await E.art('HM-0003');
    const stock = await E.stockDe(E.depMatriz.id, hm3.id);
    const { id } = await E.tx((t) =>
      stockSvc.guardarInventarioFisico(t, E.admin, {
        fecha: E.hoy,
        depositoId: E.depMatriz.id,
        detalles: [{ articuloId: hm3.id, cantidadContada: stock.cantidad, observacion: null }],
      }),
    );
    const r = await E.tx((t) => stockSvc.confirmarInventarioFisico(t, E.admin, id));
    assert.equal(r.ajusteMermaId, null);
    assert.equal(r.ajusteSobranteId, null);
    const [inv] = await E.db.select().from(s.inventariosFisicos).where(eq(s.inventariosFisicos.id, id));
    assert.equal(inv.estado, 'confirmado');
    assert.equal(inv.lineas_con_diferencia, 0);
    assert.equal(inv.total_merma_gs, 0);
    assert.equal(inv.total_sobrante_gs, 0);
    assert.equal((await E.stockDe(E.depMatriz.id, hm3.id)).cantidad, stock.cantidad);
  });

  test('líneas para el conteo: existencias del depósito y búsqueda', async () => {
    const todos = await lineasInventarioDe(E.db, E.admin.empresaId, E.matriz, E.depMatriz.id);
    assert.ok(todos.length >= 8, 'artículos con existencia en la matriz');
    const hm1 = todos.find((f) => f.codigo === 'HM-0001');
    assert.ok(hm1);
    assert.equal(hm1.cantidad, 25);
    assert.equal(hm1.unidad, 'UNI');
    assert.equal(hm1.permite_decimales, false);

    const buscado = await lineasInventarioDe(E.db, E.admin.empresaId, E.matriz, E.depMatriz.id, 'HM-0001');
    assert.equal(buscado.length, 1);
    assert.equal(buscado[0].codigo, 'HM-0001');

    const inexistente = await lineasInventarioDe(E.db, E.admin.empresaId, E.matriz, E.depMatriz.id, 'NO-EXISTE');
    assert.equal(inexistente.length, 0);

    // Un depósito de otra sucursal no es válido para la sesión de la matriz
    const otraSucursal = await lineasInventarioDe(E.db, E.admin.empresaId, E.matriz, E.depSL.id);
    assert.equal(otraSucursal.length, 0);
  });

  test('rechaza artículos repetidos y depósito de otra sucursal', async () => {    const hm1 = await E.art('HM-0001');
    await rechaza(
      () =>
        E.tx((t) =>
          stockSvc.guardarInventarioFisico(t, E.admin, {
            fecha: E.hoy,
            depositoId: E.depMatriz.id,
            detalles: [
              { articuloId: hm1.id, cantidadContada: 1, observacion: null },
              { articuloId: hm1.id, cantidadContada: 2, observacion: null },
            ],
          }),
        ),
      /repetidos/,
    );
    await rechaza(
      () =>
        E.tx((t) =>
          stockSvc.guardarInventarioFisico(t, E.admin, {
            fecha: E.hoy,
            depositoId: E.depSL.id,
            detalles: [{ articuloId: hm1.id, cantidadContada: 1, observacion: null }],
          }),
        ),
      /sucursal actual/,
    );
  });
});
