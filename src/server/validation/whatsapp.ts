import { z } from 'zod';

export const DOCUMENTOS_WHATSAPP = ['factura_venta', 'nota_venta', 'presupuesto', 'cuenta_cobrar', 'prueba'] as const;

export const envioWhatsappInput = z
  .object({
    tipo: z.enum(DOCUMENTOS_WHATSAPP),
    id: z.coerce.number().int().positive().nullish(),
    numero: z.string().trim().max(30).nullish(),
    texto: z.string().max(4000).nullish(),
  })
  .refine((d) => d.tipo === 'prueba' || !!d.id, { message: 'Falta el documento', path: ['id'] })
  .refine((d) => d.tipo !== 'prueba' || !!d.numero, { message: 'Escriba el número de prueba', path: ['numero'] });

export type EnvioWhatsappInput = z.input<typeof envioWhatsappInput>;
