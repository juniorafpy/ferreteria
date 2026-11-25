import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import { depositos, inventariosFisicos } from '@/db/schema';
import type { Opcion } from '@/lib/ui/datos';
import { requireSesion } from '../auth/session';
import { filtroListado, type FiltroListado } from '../validation/comunes';
import { lineasInventarioDe } from './inventario-core';

/** Depósitos de la sucursal de la sesión (opciones para el conteo). */
export async function depositosInventario(): Promise<Opcion[]> {
  const s = await requireSesion();
  const filas = await db
    .select({ id: depositos.id, codigo: depositos.codigo, nombre: depositos.nombre })
    .from(depositos)
    .where(and(eq(depositos.empresa_id, s.empresaId), eq(depositos.sucursal_id, s.sucursalId)))
    .orderBy(asc(depositos.codigo));
  return filas.map((d) => ({ valor: String(d.id), etiqueta: `${d.codigo} · ${d.nombre}` }));
}

/** Listado de tomas de inventario de la sucursal. */
export async function listarInventariosFisicos(f?: FiltroListado) {
  const s = await requireSesion();
  const x = filtroListado.parse(f) ?? {};
  return db
    .select({
      id: inventariosFisicos.id,
      numero: inventariosFisicos.numero,
      fecha: inventariosFisicos.fecha,
      deposito: depositos.nombre,
      lineas: inventariosFisicos.lineas,
      lineas_con_diferencia: inventariosFisicos.lineas_con_diferencia,
      total_merma_gs: inventariosFisicos.total_merma_gs,
      total_sobrante_gs: inventariosFisicos.total_sobrante_gs,
      estado: inventariosFisicos.estado,
    })
    .from(inventariosFisicos)
    .innerJoin(depositos, eq(depositos.id, inventariosFisicos.deposito_id))
    .where(
      and(
        eq(inventariosFisicos.empresa_id, s.empresaId),
        eq(inventariosFisicos.sucursal_id, s.sucursalId),
        x.desde ? sql`${inventariosFisicos.fecha} >= ${x.desde}` : undefined,
        x.hasta ? sql`${inventariosFisicos.fecha} <= ${x.hasta}` : undefined,
        x.estado ? sql`${inventariosFisicos.estado}::text = ${x.estado}` : undefined,
      ),
    )
    .orderBy(desc(inventariosFisicos.fecha), desc(inventariosFisicos.numero))
    .limit(x.limite ?? 200);
}

/** Ficha completa del inventario con líneas, artículo/unidad y ajustes generados. */
export async function obtenerInventarioFisico(id: number) {
  const s = await requireSesion();
  return (
    (await db.query.inventariosFisicos.findFirst({
      where: (t, { and: y, eq: e }) => y(e(t.id, id), e(t.empresa_id, s.empresaId), e(t.sucursal_id, s.sucursalId)),
      with: {
        deposito: true,
        ajusteMerma: { columns: { id: true, numero: true, estado: true } },
        ajusteSobrante: { columns: { id: true, numero: true, estado: true } },
        detalles: {
          orderBy: (d, { asc: a }) => [a(d.linea)],
          with: {
            articulo: {
              columns: { codigo: true, descripcion: true, permite_decimales: true },
              with: { unidadMedida: { columns: { codigo: true } } },
            },
          },
        },
      },
    })) ?? null
  );
}

/** Líneas de stock del depósito para armar el conteo. */
export async function lineasInventario(depositoId: number, q?: string | null) {
  const s = await requireSesion();
  return lineasInventarioDe(db, s.empresaId, s.sucursalId, depositoId, q);
}
