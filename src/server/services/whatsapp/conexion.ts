/**
 * Conexión a WhatsApp con Baileys (WhatsApp Web, no oficial). Una conexión por empresa,
 * guardada en globalThis para que sobreviva a las recargas de Next en desarrollo.
 *
 * La sesión vinculada (lo que se obtiene al escanear el QR) se guarda en disco, en
 * WHATSAPP_SESION_DIR (por defecto ./.whatsapp-sesion/empresa-<id>). Si el servidor se reinicia,
 * la conexión se recupera sola al consultar el estado o al enviar, sin volver a escanear.
 *
 * Requiere un servidor Node que quede corriendo (next dev / next start); no funciona en serverless.
 */
import { existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import makeWASocket, { Browsers, DisconnectReason, fetchLatestBaileysVersion, useMultiFileAuthState as sesionEnArchivos, type WASocket } from 'baileys';
import { ErrorNegocio } from '../../lib/result';

export type EstadoWhatsapp = 'desconectado' | 'iniciando' | 'esperando_qr' | 'conectado';

interface Conexion {
  estado: EstadoWhatsapp;
  /** Texto del QR a escanear (mientras estado = esperando_qr). */
  qr: string | null;
  numero: string | null;
  nombre: string | null;
  error: string | null;
  sock: WASocket | null;
  arrancando: boolean;
  cerrando: boolean;
  intentos: number;
}

export interface InfoConexion {
  estado: EstadoWhatsapp;
  qr: string | null;
  numero: string | null;
  nombre: string | null;
  error: string | null;
}

type Logger = Parameters<typeof makeWASocket>[0]['logger'];
const silencioso: NonNullable<Logger> = {
  level: 'silent',
  child: () => silencioso,
  trace: () => {},
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};

const G = globalThis as unknown as { __ferreWhatsapp?: Map<number, Conexion> };
const conexiones = (G.__ferreWhatsapp ??= new Map());

const MAX_REINTENTOS = 6;

export const carpetaSesion = (empresaId: number) =>
  path.join(process.env.WHATSAPP_SESION_DIR || path.join(process.cwd(), '.whatsapp-sesion'), `empresa-${empresaId}`);

const tieneSesion = (empresaId: number) => existsSync(path.join(carpetaSesion(empresaId), 'creds.json'));

function conexionDe(empresaId: number): Conexion {
  let c = conexiones.get(empresaId);
  if (!c) {
    c = { estado: 'desconectado', qr: null, numero: null, nombre: null, error: null, sock: null, arrancando: false, cerrando: false, intentos: 0 };
    conexiones.set(empresaId, c);
  }
  return c;
}

const info = (c: Conexion): InfoConexion => ({ estado: c.estado, qr: c.qr, numero: c.numero, nombre: c.nombre, error: c.error });

const codigoCierre = (err: unknown) => (err as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;

/** Abre la conexión (muestra QR si no hay sesión vinculada). No hace nada si ya está abierta o abriéndose. */
export async function iniciarWhatsapp(empresaId: number): Promise<InfoConexion> {
  const c = conexionDe(empresaId);
  if (c.sock || c.arrancando) return info(c);
  c.arrancando = true;
  c.cerrando = false;
  c.error = null;
  c.estado = 'iniciando';
  try {
    const { state, saveCreds } = await sesionEnArchivos(carpetaSesion(empresaId));
    // Versión actual de WhatsApp Web; si no hay internet para consultarla, Baileys usa la suya.
    const version = await fetchLatestBaileysVersion()
      .then((v) => v.version)
      .catch(() => undefined);
    const sock = makeWASocket({
      auth: state,
      logger: silencioso,
      browser: Browsers.windows('Ferre ERP'),
      markOnlineOnConnect: false,
      syncFullHistory: false,
      ...(version ? { version } : {}),
    });
    c.sock = sock;
    sock.ev.on('creds.update', saveCreds);
    sock.ev.on('connection.update', (u) => {
      if (c.sock !== sock) return; // evento de un socket viejo
      if (u.qr) {
        c.qr = u.qr;
        c.estado = 'esperando_qr';
      }
      if (u.connection === 'open') {
        c.estado = 'conectado';
        c.qr = null;
        c.error = null;
        c.intentos = 0;
        const jid = sock.user?.id ?? '';
        c.numero = jid.split('@')[0].split(':')[0] || null;
        c.nombre = sock.user?.name ?? null;
      }
      if (u.connection === 'close') {
        const codigo = codigoCierre(u.lastDisconnect?.error);
        c.sock = null;
        c.qr = null;
        if (c.cerrando) {
          c.estado = 'desconectado';
          return;
        }
        if (codigo === DisconnectReason.loggedOut) {
          rmSync(carpetaSesion(empresaId), { recursive: true, force: true });
          Object.assign(c, { estado: 'desconectado', numero: null, nombre: null, error: 'La sesión se cerró desde el celular. Vuelva a vincular escaneando el QR.' });
          return;
        }
        if (codigo === DisconnectReason.timedOut && !tieneSesion(empresaId)) {
          Object.assign(c, { estado: 'desconectado', error: 'Venció el código QR sin escanearse. Toque «Conectar» para generar otro.' });
          return;
        }
        // Reconexión (incluye el reinicio que pide WhatsApp justo después de escanear el QR).
        c.intentos += 1;
        if (c.intentos > MAX_REINTENTOS) {
          Object.assign(c, { estado: 'desconectado', error: `No se pudo reconectar (código ${codigo ?? '?'}). Toque «Conectar» para reintentar.` });
          return;
        }
        c.estado = 'iniciando';
        setTimeout(() => void iniciarWhatsapp(empresaId), Math.min(1000 * c.intentos, 10_000));
      }
    });
  } catch (e) {
    c.sock = null;
    c.estado = 'desconectado';
    c.error = `No se pudo iniciar WhatsApp: ${e instanceof Error ? e.message : String(e)}`;
  } finally {
    c.arrancando = false;
  }
  return info(c);
}

/** Estado actual. Si hay una sesión guardada y no está conectada (p. ej. tras reiniciar el servidor), reconecta. */
export async function estadoWhatsapp(empresaId: number): Promise<InfoConexion> {
  const c = conexionDe(empresaId);
  if (!c.sock && !c.arrancando && !c.cerrando && c.estado === 'desconectado' && tieneSesion(empresaId) && !c.error) {
    await iniciarWhatsapp(empresaId);
  }
  return info(c);
}

/** Cierra la sesión en WhatsApp y borra la vinculación guardada. */
export async function desconectarWhatsapp(empresaId: number): Promise<InfoConexion> {
  const c = conexionDe(empresaId);
  c.cerrando = true;
  try {
    await c.sock?.logout();
  } catch {
    /* si ya estaba caída, igual se borra la sesión */
  }
  c.sock?.end(undefined);
  rmSync(carpetaSesion(empresaId), { recursive: true, force: true });
  Object.assign(c, { sock: null, estado: 'desconectado', qr: null, numero: null, nombre: null, error: null, intentos: 0 });
  return info(c);
}

async function esperarConexion(c: Conexion, ms: number) {
  const fin = Date.now() + ms;
  while (Date.now() < fin && c.estado !== 'conectado' && c.estado !== 'desconectado') {
    await new Promise((r) => setTimeout(r, 300));
  }
}

/** Envía un texto. Devuelve el id del mensaje de WhatsApp. Lanza ErrorNegocio con un mensaje legible. */
export async function enviarTextoWhatsapp(empresaId: number, numero: string, texto: string): Promise<string | null> {
  const c = conexionDe(empresaId);
  if (c.estado !== 'conectado' && tieneSesion(empresaId)) {
    await iniciarWhatsapp(empresaId);
    await esperarConexion(c, 15_000);
  }
  const sock = c.sock;
  if (!sock || c.estado !== 'conectado') {
    throw new ErrorNegocio('WhatsApp no está conectado. Vincúlelo en Ajustes › WhatsApp.');
  }
  const [r] = (await sock.onWhatsApp(numero)) ?? [];
  if (!r?.exists) throw new ErrorNegocio(`El número +${numero} no tiene WhatsApp.`);
  const m = await sock.sendMessage(r.jid, { text: texto });
  return m?.key.id ?? null;
}
