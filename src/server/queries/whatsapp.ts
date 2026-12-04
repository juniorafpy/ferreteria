/** Historial de mensajes de WhatsApp (Server Components). */
import { desc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { mensajesWhatsapp, usuarios } from '@/db/schema';
import { requireSesion } from '../auth/session';

const ETIQUETA_DOCUMENTO: Record<string, string> = {
  factura_venta: 'Factura',
  nota_venta: 'Nota de crédito/débito',
  presupuesto: 'Presupuesto',
  cuenta_cobrar: 'Recordatorio de cuota',
  prueba: 'Prueba',
};

export async function listarMensajesWhatsapp(limite = 100) {
  const s = await requireSesion();
  const filas = await db
    .select({
      id: mensajesWhatsapp.id,
      creado_en: mensajesWhatsapp.creado_en,
      documento_tipo: mensajesWhatsapp.documento_tipo,
      documento_id: mensajesWhatsapp.documento_id,
      destinatario: mensajesWhatsapp.destinatario,
      numero: mensajesWhatsapp.numero,
      estado: mensajesWhatsapp.estado,
      error: mensajesWhatsapp.error,
      usuario: usuarios.nombre,
    })
    .from(mensajesWhatsapp)
    .innerJoin(usuarios, eq(usuarios.id, mensajesWhatsapp.usuario_id))
    .where(eq(mensajesWhatsapp.empresa_id, s.empresaId))
    .orderBy(desc(mensajesWhatsapp.id))
    .limit(limite);
  return filas.map((f) => ({ ...f, documento: ETIQUETA_DOCUMENTO[f.documento_tipo] ?? f.documento_tipo, numero: `+${f.numero}` }));
}
