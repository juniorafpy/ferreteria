import { and, asc, eq, ilike, or, sql } from 'drizzle-orm';
import type { DbLike } from '@/db';
import { articulos, depositos, stock, unidadesMedida } from '@/db/schema';

/**
 * Artículos para el conteo. Sin búsqueda devuelve los que tienen existencia en
 * el depósito; con búsqueda incluye también los que están en cero (hasta 50).
 * Recibe la conexión para poder probarse contra PGlite.
 */
export async function lineasInventarioDe(
  db: DbLike,
  empresaId: number,
  sucursalId: number,
  depositoId: number,
  q?: string | null,
) {
  const [dep] = await db
    .select({ id: depositos.id })
    .from(depositos)
    .where(
      and(
        eq(depositos.id, depositoId),
        eq(depositos.empresa_id, empresaId),
        eq(depositos.sucursal_id, sucursalId),
      ),
    );
  if (!dep) return [];

  const p = q ? `%${q}%` : null;
  return db
    .select({
      articulo_id: articulos.id,
      codigo: articulos.codigo,
      descripcion: articulos.descripcion,
      unidad: unidadesMedida.codigo,
      permite_decimales: articulos.permite_decimales,
      cantidad: sql<number>`coalesce(${stock.cantidad}, 0)`.mapWith(Number),
      costo_promedio_gs: sql<number>`coalesce(nullif(${stock.costo_promedio_gs}, 0), ${articulos.costo_referencia_gs})`.mapWith(Number),
    })
    .from(articulos)
    .innerJoin(unidadesMedida, eq(unidadesMedida.id, articulos.unidad_medida_id))
    .leftJoin(
      stock,
      and(
        eq(stock.articulo_id, articulos.id),
        eq(stock.deposito_id, depositoId),
        eq(stock.empresa_id, empresaId),
      ),
    )
    .where(
      and(
        eq(articulos.empresa_id, empresaId),
        eq(articulos.controla_stock, true),
        eq(articulos.estado, 'activo'),
        p ? or(ilike(articulos.codigo, p), ilike(articulos.descripcion, p)) : sql`coalesce(${stock.cantidad}, 0) <> 0`,
      ),
    )
    .orderBy(asc(articulos.codigo))
    .limit(p ? 50 : 1000);
}
