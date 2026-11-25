import Link from 'next/link';
import { listarNotasVenta } from '@/server/queries/notas-venta';
import { ListadoDocumentos } from '@/components/ui/Listado';
import { comoFilas, filtroLista, primerParam, valoresParams } from '@/lib/ui/datos';
import { seguro } from '../../_lib/catalogos';
import type { PropsLista } from '../../_lib/pagina';

export const metadata = { title: 'Notas de crédito / débito' };

const claseTab = (activo: boolean) =>
  `rounded px-2.5 py-1 text-[12px] ${activo ? 'bg-primario text-primario-texto' : 'border border-borde text-tenue hover:text-texto'}`;

export default async function NotasVenta({ searchParams }: PropsLista) {
  const sp = await searchParams;
  const tipoParam = primerParam(sp.tipo);
  const tipo = tipoParam === 'credito' || tipoParam === 'debito' ? tipoParam : null;
  const estadoSifen = primerParam(sp.estadoSifen);
  const filas = comoFilas(
    await seguro(() => listarNotasVenta({ ...filtroLista(sp), tipo, ...(estadoSifen ? { estadoSifen } : {}) }), []),
  ).map((f) => ({ ...f, tipo_texto: f.tipo === 'credito' ? 'Crédito' : 'Débito' }));
  return (
    <ListadoDocumentos
      titulo="Notas de crédito / débito"
      descripcion="Devoluciones, descuentos, bonificaciones y ajustes sobre facturas de venta (SIFEN tipo 5 y 6)."
      enlace="/ventas/notas/{id}"
      filtros={['fechas', 'estado', 'cliente']}
      estados={['borrador', 'confirmado', 'anulado']}
      valores={valoresParams(sp)}
      filas={filas}
      acciones={
        <div className="flex flex-wrap items-center gap-1.5">
          <Link href="/ventas/notas" className={claseTab(!tipo)}>Todas</Link>
          <Link href="/ventas/notas?tipo=credito" className={claseTab(tipo === 'credito')}>Crédito</Link>
          <Link href="/ventas/notas?tipo=debito" className={claseTab(tipo === 'debito')}>Débito</Link>
          <Link
            href="/ventas/notas/nuevo?tipo=credito"
            className="inline-flex h-8 items-center rounded bg-primario px-3 text-[13px] font-medium text-primario-texto hover:bg-primario-hover"
          >
            + Nota de crédito
          </Link>
          <Link
            href="/ventas/notas/nuevo?tipo=debito"
            className="inline-flex h-8 items-center rounded border border-borde px-3 text-[13px] font-medium hover:bg-panel-2"
          >
            + Nota de débito
          </Link>
        </div>
      }
      columnas={[
        { clave: 'tipo_texto', titulo: 'Tipo' },
        { clave: 'numero_completo', titulo: 'Número', tipo: 'mono' },
        { clave: 'fecha_emision', titulo: 'Emisión', tipo: 'fecha' },
        { clave: 'factura_numero_completo', titulo: 'Factura', tipo: 'mono' },
        { clave: 'cliente', titulo: 'Cliente' },
        { clave: 'motivo_texto', titulo: 'Motivo' },
        { clave: 'total_gs', titulo: 'Total', tipo: 'gs' },
        { clave: 'saldo_a_favor_gs', titulo: 'Saldo a favor', tipo: 'gs' },
        { clave: 'estado', titulo: 'Estado', tipo: 'estado' },
        { clave: 'estado_sifen', titulo: 'SIFEN', tipo: 'estadoSifen' },
      ]}
    />
  );
}
