'use server';

import QRCode from 'qrcode';
import { db } from '@/db';
import { requirePermiso } from '../auth/permisos';
import { ctxDe } from '../auth/session';
import { accion, validar } from '../lib/accion';
import type { ActionResult } from '../lib/result';
import { ErrorNegocio } from '../lib/result';
import * as wa from '../services/whatsapp/conexion';
import { borradorMensaje, prepararMensaje, registrarMensaje, type Borrador, type DocumentoWhatsapp } from '../services/whatsapp/documentos';
import { formatoNumeroWhatsapp } from '../services/whatsapp/numero';
import { envioWhatsappInput, type EnvioWhatsappInput } from '../validation/whatsapp';

export interface EstadoWhatsappUI {
  estado: wa.EstadoWhatsapp;
  /** QR como imagen (data URL PNG) mientras espera el escaneo. */
  qrImagen: string | null;
  numero: string | null;
  nombre: string | null;
  error: string | null;
}

async function aUI(i: wa.InfoConexion): Promise<EstadoWhatsappUI> {
  return {
    estado: i.estado,
    qrImagen: i.qr ? await QRCode.toDataURL(i.qr, { margin: 1, width: 280 }) : null,
    numero: i.numero ? formatoNumeroWhatsapp(i.numero) : null,
    nombre: i.nombre,
    error: i.error,
  };
}

export async function estadoWhatsapp(): Promise<ActionResult<EstadoWhatsappUI>> {
  return accion(async () => {
    const s = await requirePermiso(['whatsapp.enviar', 'whatsapp.configurar']);
    return aUI(await wa.estadoWhatsapp(s.empresaId));
  });
}

export async function conectarWhatsapp(): Promise<ActionResult<EstadoWhatsappUI>> {
  return accion(async () => {
    const s = await requirePermiso('whatsapp.configurar');
    return aUI(await wa.iniciarWhatsapp(s.empresaId));
  });
}

export async function desconectarWhatsapp(): Promise<ActionResult<EstadoWhatsappUI>> {
  return accion(async () => {
    const s = await requirePermiso('whatsapp.configurar');
    return aUI(await wa.desconectarWhatsapp(s.empresaId));
  });
}

/** Texto sugerido y celular del cliente, para mostrar antes de enviar. */
export async function borradorWhatsapp(tipo: Exclude<DocumentoWhatsapp, 'prueba'>, id: number): Promise<ActionResult<Borrador>> {
  return accion(async () => {
    const s = await requirePermiso('whatsapp.enviar');
    const d = validar(envioWhatsappInput, { tipo, id });
    return borradorMensaje(db, ctxDe(s), d.tipo, d.id!);
  });
}

/**
 * Envía el mensaje y lo deja registrado en el historial (también si falla).
 * El envío va fuera de transacción: WhatsApp no se puede "deshacer".
 */
export async function enviarWhatsapp(input: EnvioWhatsappInput): Promise<ActionResult<{ numero: string }>> {
  return accion(async () => {
    const s = await requirePermiso(input.tipo === 'prueba' ? 'whatsapp.configurar' : 'whatsapp.enviar');
    const ctx = ctxDe(s);
    const d = validar(envioWhatsappInput, input);
    const m = await prepararMensaje(db, ctx, d);
    try {
      const mensajeId = await wa.enviarTextoWhatsapp(ctx.empresaId, m.numero, m.texto);
      await registrarMensaje(db, ctx, m, { ok: true, mensajeId });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await registrarMensaje(db, ctx, m, { ok: false, error: msg });
      throw e instanceof ErrorNegocio ? e : new ErrorNegocio(`No se pudo enviar por WhatsApp: ${msg}`);
    }
    return { numero: formatoNumeroWhatsapp(m.numero) };
  });
}
