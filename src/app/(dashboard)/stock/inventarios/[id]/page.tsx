import {
  anularInventarioFisico,
  cargarLineasInventario,
  confirmarInventarioFisico,
  guardarInventarioFisico,
} from '@/server/actions/inventario';
import { depositosInventario, obtenerInventarioFisico } from '@/server/queries/inventario';
import { FormularioInventario } from '@/components/forms/FormularioInventario';
import { NoEncontrado } from '@/components/ui/Pagina';
import { cargarFicha, idRuta, type PropsFicha } from '../../../_lib/pagina';

export const metadata = { title: 'Inventario físico' };

export default async function FichaInventario({ params }: PropsFicha) {
  const id = idRuta((await params).id);
  const [registro, depositos] = await Promise.all([cargarFicha(id, obtenerInventarioFisico), depositosInventario()]);
  if (id && !registro) return <NoEncontrado volverHref="/stock/inventarios" />;
  return (
    <FormularioInventario
      registro={registro}
      depositos={depositos}
      listaHref="/stock/inventarios"
      guardar={guardarInventarioFisico}
      confirmar={confirmarInventarioFisico}
      anular={anularInventarioFisico}
      cargarLineas={cargarLineasInventario}
    />
  );
}
