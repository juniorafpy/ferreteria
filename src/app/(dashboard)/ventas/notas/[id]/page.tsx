import Link from 'next/link';
import { datosFacturaParaNota, obtenerNotaVenta } from '@/server/queries/notas-venta';
import { NoEncontrado } from '@/components/ui/Pagina';
import { docsRel, PanelDocumentosRelacionados } from '@/components/ui/PanelDocumentosRelacionados';
import { comoRegistro, leer, primerParam } from '@/lib/ui/datos';
import { seguro } from '../../../_lib/catalogos';
import { cargarFicha, idRuta, type PropsFicha } from '../../../_lib/pagina';
import { EnviarWhatsapp } from '@/components/ui/EnviarWhatsapp';
import { PanelSifen } from '../../facturas/[id]/PanelSifen';
import { FormularioNota } from './FormularioNota';
import { SelectorFactura } from './SelectorFactura';

export const metadata = { title: 'Nota de crédito / débito' };

export default async function FichaNotaVenta({ params, searchParams }: PropsFicha) {
  const id = idRuta((await params).id);
  const sp = await searchParams;
  const registro = await cargarFicha(id, obtenerNotaVenta);
  if (id && !registro) return <NoEncontrado volverHref="/ventas/notas" />;

  const tipoParam = primerParam(sp.tipo);
  const tipo = (registro ? leer(registro, 'tipo') : tipoParam) === 'debito' ? 'debito' : 'credito';
  const facturaId = registro ? Number(leer(registro, 'factura_venta_id')) : Number(primerParam(sp.factura)) || null;

  if (!facturaId) return <SelectorFactura tipo={tipo} />;

  const factura = comoRegistro(await seguro(() => datosFacturaParaNota(facturaId, id), null));
  if (!factura) return <NoEncontrado volverHref="/ventas/notas" texto="Factura de venta no encontrada." />;

  return (
    <FormularioNota
      tipo={tipo}
      registro={registro}
      factura={factura}
      lateral={
        registro ? (
          <>
            {leer(registro, 'estado') === 'confirmado' ? (
              <section aria-label="Enviar" className="rounded border border-borde bg-panel p-3">
                <EnviarWhatsapp tipo="nota_venta" id={id!} />
              </section>
            ) : null}
            <PanelSifen factura={registro} nota />
            <PanelDocumentosRelacionados
              relacionados={{
                origen: docsRel('factura_venta', leer(registro, 'factura')),
                destino: docsRel('asiento', leer(registro, 'asientos')),
              }}
            />
          </>
        ) : (
          <p className="rounded border border-borde bg-panel p-3 text-[12px] text-tenue">
            La nota se numera con el timbrado de {tipo === 'credito' ? 'notas de crédito' : 'notas de débito'} de la sucursal al
            emitirla. Si falta, créelo en{' '}
            <Link href="/ajustes/sucursales" className="text-primario hover:underline">
              Ajustes › Sucursales
            </Link>
            .
          </p>
        )
      }
    />
  );
}
