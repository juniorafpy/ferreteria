import { index, integer, pgTable, text, varchar } from 'drizzle-orm/pg-core';
import { marcaTiempo, pk } from './_comunes';
import { documentoWhatsappEnum, estadoMensajeWhatsappEnum } from './enums';
import { empresas, sucursales } from './organizacion';
import { usuarios } from './seguridad';

/**
 * Historial de mensajes de WhatsApp enviados desde el ERP (también los fallidos),
 * para saber qué se le mandó a cada cliente, cuándo y quién lo envió. Solo se inserta.
 */
export const mensajesWhatsapp = pgTable(
  'mensajes_whatsapp',
  {
    id: pk(),
    empresa_id: integer('empresa_id')
      .notNull()
      .references(() => empresas.id),
    sucursal_id: integer('sucursal_id').references(() => sucursales.id),
    usuario_id: integer('usuario_id')
      .notNull()
      .references(() => usuarios.id),
    documento_tipo: documentoWhatsappEnum('documento_tipo').notNull(),
    documento_id: integer('documento_id'),
    /** Número en formato internacional sin "+" (ej. 595981123456). */
    numero: varchar('numero', { length: 20 }).notNull(),
    destinatario: varchar('destinatario', { length: 200 }),
    texto: text('texto').notNull(),
    estado: estadoMensajeWhatsappEnum('estado').notNull(),
    error: text('error'),
    /** Id del mensaje que devuelve WhatsApp (solo si se envió). */
    mensaje_id: varchar('mensaje_id', { length: 100 }),
    creado_en: marcaTiempo('creado_en').notNull().defaultNow(),
  },
  (t) => [
    index('mensajes_whatsapp_documento_idx').on(t.empresa_id, t.documento_tipo, t.documento_id),
    index('mensajes_whatsapp_fecha_idx').on(t.empresa_id, t.creado_en),
  ],
);

export type MensajeWhatsapp = typeof mensajesWhatsapp.$inferSelect;
