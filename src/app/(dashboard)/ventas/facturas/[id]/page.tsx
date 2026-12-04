import Link from 'next/link';
import { obtenerFacturaVenta } from '@/server/queries/ventas';
import { anularFacturaVenta, confirmarFacturaVenta, guardarFacturaVenta } from '@/server/actions/ventas';
import { FormularioDocumento } from '@/components/forms/FormularioDocumento';
import { NoEncontrado } from '@/components/ui/Pagina';
import { docsRel, PanelDocumentosRelacionados } from '@/components/ui/PanelDocumentosRelacionados';
import { comoFilas, leer } from '@/lib/ui/datos';
import { formatoNumeroFactura } from '@/lib/ui/formato';
import { cargarCatalogos, OPC_CONDICION } from '../../../_lib/catalogos';
import { cargarFicha, idRuta, type PropsFicha } from '../../../_lib/pagina';
import { EnviarWhatsapp } from '@/components/ui/EnviarWhatsapp';
import { formatoFecha, formatoGs } from '@/lib/ui/formato';
import { PanelSifen } from './PanelSifen';

export const metadata = { title: 'Factura de venta' };

export default async function FichaFacturaVenta({ params }: PropsFicha) {
  const id = idRuta((await params).id);
  const [registro, cat] = await Promise.all([cargarFicha(id, obtenerFacturaVenta), cargarCatalogos()]);
  if (id && !registro) return <NoEncontrado volverHref="/ventas/facturas" />;
  const cuotasPendientes = comoFilas(leer(registro, 'cuentasCobrar')).filter((c) => Number(c.saldo_gs) > 0 && c.estado !== 'anulado');
  const notas = comoFilas(leer(registro, 'documentosRelacionados.notas'));
  const confirmada = leer(registro, 'estado') === 'confirmado';
  const numero = registro ? formatoNumeroFactura(leer(registro, 'establecimiento'), leer(registro, 'punto_expedicion'), leer(registro, 'numero')) : '';
  return (
    <FormularioDocumento
      titulo="Factura de venta"
      numeroVisible={numero || '(borrador)'}
      listaHref="/ventas/facturas"
      registro={registro}
      precio="venta"
      conDescuento
      mostrarStock
      claveFecha="fechaEmision"
      guardar={guardarFacturaVenta}
      confirmar={confirmarFacturaVenta}
      etiquetaConfirmar="Emitir"
      anular={anularFacturaVenta}
      datosFijos={{ presupuestoId: leer(registro, 'presupuesto_id') ?? null }}
      camposCabecera={[
        { clave: 'clienteId', etiqueta: 'Cliente', tipo: 'entidad', entidad: 'cliente', ancho: 2, claveEtiqueta: 'receptor_razon_social', ayuda: 'Vacío = consumidor final (SIN NOMBRE)' },
        { clave: 'condicionOperacion', etiqueta: 'Condición', tipo: 'select', opciones: OPC_CONDICION, requerido: true, defecto: 'contado' },
        { clave: 'depositoId', etiqueta: 'Depósito', tipo: 'select', opciones: cat.depositos, placeholder: 'Por defecto (caja / principal)' },
        { clave: 'condicionPagoId', etiqueta: 'Condición de pago', tipo: 'select', opciones: cat.condicionesPago, siCampo: ['condicionOperacion', 'credito'] },
        { clave: 'cantidadCuotas', etiqueta: 'Cuotas', tipo: 'entero', siCampo: ['condicionOperacion', 'credito'] },
        { clave: 'plazoDias', etiqueta: 'Plazo (días)', tipo: 'entero', siCampo: ['condicionOperacion', 'credito'] },
        { clave: 'observacion', etiqueta: 'Observación', tipo: 'area', ancho: 4 },
      ]}
      lateral={
        registro ? (
          <>
            {confirmada ? (
              <section aria-label="Notas" className="flex flex-wrap gap-1.5 rounded border border-borde bg-panel p-3">
                <Link
                  href={`/ventas/notas/nuevo?tipo=credito&factura=${id}`}
                  className="inline-flex h-7 items-center rounded border border-borde px-2 text-[12px] hover:bg-panel-2"
                >
                  + Nota de crédito
                </Link>
                <Link
                  href={`/ventas/notas/nuevo?tipo=debito&factura=${id}`}
                  className="inline-flex h-7 items-center rounded border border-borde px-2 text-[12px] hover:bg-panel-2"
                >
                  + Nota de débito
                </Link>
                <EnviarWhatsapp tipo="factura_venta" id={id!} />
              </section>
            ) : null}
            {confirmada && cuotasPendientes.length ? (
              <section aria-label="Recordatorios" className="grid gap-1.5 rounded border border-borde bg-panel p-3">
                <h2 className="text-[12px] font-semibold text-tenue">Recordar cuotas por WhatsApp</h2>
                {cuotasPendientes.map((c) => (
                  <div key={String(c.id)} className="flex items-center gap-2 text-[12px]">
                    <span className="mr-auto tabular-nums">
                      Cuota {String(c.numero_cuota)} · {formatoFecha(c.fecha_vencimiento)} · {formatoGs(c.saldo_gs)}
                    </span>
                    <EnviarWhatsapp tipo="cuenta_cobrar" id={Number(c.id)} etiqueta="Recordar" />
                  </div>
                ))}
              </section>
            ) : null}
            <PanelSifen factura={registro} />
            <PanelDocumentosRelacionados
              relacionados={{
                origen: docsRel('presupuesto', leer(registro, 'documentosRelacionados.presupuesto') ?? leer(registro, 'presupuesto')),
                destino: [
                  ...docsRel('nota_credito', notas.filter((n) => n.tipo === 'credito')),
                  ...docsRel('nota_debito', notas.filter((n) => n.tipo === 'debito')),
                  ...docsRel('cobro', leer(registro, 'documentosRelacionados.cobros')),
                  ...docsRel('asiento', leer(registro, 'documentosRelacionados.asientos')),
                ],
              }}
            />
          </>
        ) : null
      }
    />
  );
}
