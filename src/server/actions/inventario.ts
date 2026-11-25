'use server';

import { revalidatePath } from 'next/cache';
import { db } from '@/db';
import { requirePermiso } from '../auth/permisos';
import { ctxDe } from '../auth/session';
import { accion, validar } from '../lib/accion';
import type { ActionResult } from '../lib/result';
import { lineasInventario } from '../queries/inventario';
import * as stk from '../services/stock';
import { inventarioFisicoInput, type InventarioFisicoInput } from '../validation/ajustes';
import { id as idSchema, motivo as motivoSchema } from '../validation/comunes';

type R = ActionResult<{ id: number }>;
const rv = () => {
  revalidatePath('/stock', 'layout');
  revalidatePath('/ajustes', 'layout');
};

export async function guardarInventarioFisico(input: InventarioFisicoInput): Promise<R> {
  return accion(async () => {
    const s = await requirePermiso('inventario.fisico.gestionar');
    const d = validar(inventarioFisicoInput, input);
    const r = await db.transaction((tx) => stk.guardarInventarioFisico(tx, ctxDe(s), d));
    rv();
    return r;
  });
}

export async function confirmarInventarioFisico(id: number): Promise<R> {
  return accion(async () => {
    const s = await requirePermiso('inventario.fisico.gestionar');
    const r = await db.transaction((tx) => stk.confirmarInventarioFisico(tx, ctxDe(s), validar(idSchema, id)));
    rv();
    return r;
  });
}

export async function anularInventarioFisico(id: number, motivo: string): Promise<R> {
  return accion(async () => {
    const s = await requirePermiso('inventario.fisico.anular');
    const r = await db.transaction((tx) =>
      stk.anularInventarioFisico(tx, ctxDe(s), validar(idSchema, id), validar(motivoSchema, motivo)),
    );
    rv();
    return r;
  });
}

/** Líneas de stock del depósito para armar el conteo (solo lectura). */
export async function cargarLineasInventario(input: { depositoId: number; q?: string }) {
  return accion(async () => {
    await requirePermiso('inventario.fisico.gestionar');
    const depositoId = validar(idSchema, input.depositoId);
    const q = String(input.q ?? '').trim().slice(0, 100);
    return { filas: await lineasInventario(depositoId, q || null) };
  });
}
