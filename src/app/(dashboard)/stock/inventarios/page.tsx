import { listarInventariosFisicos } from '@/server/queries/inventario';
import { ListadoDocumentos } from '@/components/ui/Listado';
import { comoFilas, primerParam, valoresParams } from '@/lib/ui/datos';
import { seguro } from '../../_lib/catalogos';
import type { PropsLista } from '../../_lib/pagina';

export const metadata = { title: 'Inventario físico' };

export default async function InventariosFisicos({ searchParams }: PropsLista) {
  const sp = await searchParams;
  const filtros = {
    desde: primerParam(sp.desde) ?? null,
    hasta: primerParam(sp.hasta) ?? null,
    estado: primerParam(sp.estado) ?? null,
  };
  const filas = comoFilas(await seguro(() => listarInventariosFisicos(filtros), []));
  return (
    <ListadoDocumentos
      titulo="Inventario físico"
      descripcion="Toma de inventario por depósito: existencias del sistema, conteo físico y ajustes automáticos por diferencias."
      nuevoHref="/stock/inventarios/nuevo"
      enlace="/stock/inventarios/{id}"
      filtros={['fechas', 'estado']}
      estados={['borrador', 'confirmado', 'anulado']}
      valores={valoresParams(sp)}
      filas={filas}
      columnas={[
        { clave: 'numero', titulo: 'Número', tipo: 'numero' },
        { clave: 'fecha', titulo: 'Fecha', tipo: 'fecha' },
        { clave: 'deposito', titulo: 'Depósito', alternativas: ['deposito.nombre', 'deposito_nombre'] },
        { clave: 'lineas', titulo: 'Líneas', tipo: 'numero' },
        { clave: 'lineas_con_diferencia', titulo: 'Con dif.', tipo: 'numero' },
        { clave: 'total_merma_gs', titulo: 'Merma', tipo: 'gs' },
        { clave: 'total_sobrante_gs', titulo: 'Sobrante', tipo: 'gs' },
        { clave: 'estado', titulo: 'Estado', tipo: 'estado' },
      ]}
    />
  );
}
