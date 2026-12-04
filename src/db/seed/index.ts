/**
 * CLI: `npm run db:seed` (tsx src/db/seed/index.ts).
 * Requiere DATABASE_URL (o DIRECT_URL en Supabase) y la migración aplicada.
 */
import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

// Se quita el BOM (archivos guardados con el Bloc de notas) para que no rompa la primera variable.
for (const archivo of ['.env.local', '.env']) {
  if (!existsSync(archivo)) continue;
  const vars = parseEnv(readFileSync(archivo, 'utf8').replace(/^﻿/, ''));
  for (const [k, v] of Object.entries(vars)) process.env[k] ??= v;
}

// En Supabase, migrar y sembrar por la conexión directa (5432), no por el Transaction pooler.
if (process.env.DIRECT_URL) process.env.DATABASE_URL = process.env.DIRECT_URL;

async function main() {
  const { db } = await import('../index');
  const { seed } = await import('./seed');
  const r = await seed(db);
  console.log(`Seed OK: empresa ${r.empresaId}, sucursales ${r.sucursalIds.join(', ')}`);
  await db.$client.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
