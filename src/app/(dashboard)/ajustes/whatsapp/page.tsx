import { listarMensajesWhatsapp } from '@/server/queries/whatsapp';
import { DataTable } from '@/components/ui/DataTable';
import { EncabezadoPagina, Seccion } from '@/components/ui/Pagina';
import { comoFilas } from '@/lib/ui/datos';
import { seguro } from '../../_lib/catalogos';
import { PanelWhatsapp } from './PanelWhatsapp';

export const metadata = { title: 'WhatsApp' };

export default async function AjustesWhatsapp() {
  const mensajes = comoFilas(await seguro(() => listarMensajesWhatsapp(), []));
  return (
    <>
      <EncabezadoPagina
        titulo="WhatsApp"
        descripcion="Vincule el celular de la empresa para enviar facturas, notas, presupuestos y recordatorios de cuotas."
      />
      <div className="grid gap-3">
        <PanelWhatsapp />
        <Seccion titulo="Mensajes enviados">
          <DataTable
            filas={mensajes}
            vacio="Todavía no se enviaron mensajes."
            columnas={[
              { clave: 'creado_en', titulo: 'Fecha', tipo: 'fechaHora' },
              { clave: 'documento', titulo: 'Documento' },
              { clave: 'destinatario', titulo: 'Destinatario' },
              { clave: 'numero', titulo: 'Número', tipo: 'mono' },
              { clave: 'usuario', titulo: 'Enviado por' },
              { clave: 'estado', titulo: 'Estado', tipo: 'estado' },
              { clave: 'error', titulo: 'Error' },
            ]}
          />
        </Seccion>
      </div>
    </>
  );
}
