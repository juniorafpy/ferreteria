/**
 * WhatsApp: normalización de números de Paraguay, textos de los mensajes, armado desde la base
 * (factura, nota, presupuesto, cuota) e historial de envíos solo-inserción.
 * La conexión real (Baileys) no se prueba acá: necesita un celular vinculado.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';
import * as ventas from '@/server/services/ventas';
import { borradorMensaje, prepararMensaje, registrarMensaje } from '@/server/services/whatsapp/documentos';
import { textoFactura, textoRecordatorioCuota } from '@/server/services/whatsapp/mensajes';
import { formatoNumeroWhatsapp, normalizarNumeroWhatsapp } from '@/server/services/whatsapp/numero';
import { envioWhatsappInput } from '@/server/validation/whatsapp';
import { crearEntorno, rechaza, s, type Entorno } from './helpers/db';

let E: Entorno;
before(async () => {
  E = await crearEntorno();
});
after(async () => E?.cerrar());

describe('whatsapp: números', () => {
  test('celulares y líneas bajas de Paraguay en cualquier formato', () => {
    assert.equal(normalizarNumeroWhatsapp('0981 123-456'), '595981123456');
    assert.equal(normalizarNumeroWhatsapp('(0981) 123456'), '595981123456');
    assert.equal(normalizarNumeroWhatsapp('981123456'), '595981123456');
    assert.equal(normalizarNumeroWhatsapp('595981123456'), '595981123456');
    assert.equal(normalizarNumeroWhatsapp('+595 981 123 456'), '595981123456');
    assert.equal(normalizarNumeroWhatsapp('021 123 456'), '59521123456');
  });
  test('extranjeros con + y basura', () => {
    assert.equal(normalizarNumeroWhatsapp('+54 9 11 2345 6789'), '5491123456789');
    assert.equal(normalizarNumeroWhatsapp('0054 9 11 2345 6789'), '5491123456789');
    assert.equal(normalizarNumeroWhatsapp('123'), null);
    assert.equal(normalizarNumeroWhatsapp(''), null);
    assert.equal(normalizarNumeroWhatsapp(null), null);
    assert.equal(normalizarNumeroWhatsapp('abc'), null);
  });
  test('formato para mostrar', () => {
    assert.equal(formatoNumeroWhatsapp('595981123456'), '+595 981 123 456');
  });
});

describe('whatsapp: textos', () => {
  test('factura a crédito muestra solo cuotas con saldo y el enlace de la SET', () => {
    const t = textoFactura({
      remitente: { nombre: 'Ferretería Demo', telefono: '021 555 555' },
      cliente: 'Juan Pérez',
      numero: '001-001-0000123',
      fecha: '2026-11-25',
      totalGs: 350000,
      condicion: 'credito',
      cuotas: [
        { numero: 1, vencimiento: '2026-12-25', saldoGs: 0 },
        { numero: 2, vencimiento: '2027-01-25', saldoGs: 175000 },
      ],
      qrUrl: 'https://ekuatia.set.gov.py/consultas/qr?x=1',
    });
    assert.match(t, /^Hola Juan Pérez/);
    assert.match(t, /\*Factura N° 001-001-0000123\*/);
    assert.match(t, /25\/11\/2026/);
    assert.match(t, /Gs\. 350\.000/);
    assert.doesNotMatch(t, /Cuota 1:/);
    assert.match(t, /Cuota 2: 25\/01\/2027 — Gs\. 175\.000/);
    assert.match(t, /ekuatia/);
    assert.match(t, /Ferretería Demo/);
  });
  test('consumidor final no se saluda como SIN NOMBRE; cuota vencida se marca', () => {
    const t = textoRecordatorioCuota({
      remitente: { nombre: 'X' },
      cliente: 'SIN NOMBRE',
      facturaNumero: '001-001-0000001',
      cuota: 1,
      vencimiento: '2026-01-01',
      saldoGs: 1000,
      hoy: '2026-02-01',
    });
    assert.match(t, /^Hola, le recordamos que tiene una cuota vencida/);
    assert.match(t, /\(vencida\)/);
  });
  test('validación: prueba exige número; documentos exigen id', () => {
    assert.equal(envioWhatsappInput.safeParse({ tipo: 'prueba' }).success, false);
    assert.ok(envioWhatsappInput.safeParse({ tipo: 'prueba', numero: '0981123456' }).success);
    assert.equal(envioWhatsappInput.safeParse({ tipo: 'factura_venta' }).success, false);
    assert.equal(envioWhatsappInput.safeParse({ tipo: 'tarjeta', id: 1 }).success, false);
  });
});

describe('whatsapp: armado desde la base e historial', () => {
  test('factura: usa el celular del cliente, valida número y registra envío y error', async () => {
    const martillo = await E.art('HM-0001');
    const f = await E.tx(async (t) => {
      const b = await ventas.guardarFacturaVenta(t, E.admin, {
        clienteId: E.cliente.id,
        condicionOperacion: 'credito',
        detalles: [{ articuloId: martillo.id, cantidad: 2, descuentoGs: 0 }],
      });
      return ventas.confirmarFacturaVenta(t, E.admin, b.id);
    });

    // Sin celular cargado: pide el número
    await E.db.update(s.personas).set({ celular: null, telefono: null }).where(eq(s.personas.id, E.cliente.persona_id));
    await rechaza(() => prepararMensaje(E.db, E.admin, { tipo: 'factura_venta', id: f.id }), /no tiene celular/);
    await rechaza(() => prepararMensaje(E.db, E.admin, { tipo: 'factura_venta', id: f.id, numero: '12' }), /no es válido/);

    await E.db.update(s.personas).set({ celular: '0981 222-333' }).where(eq(s.personas.id, E.cliente.persona_id));
    const b = await borradorMensaje(E.db, E.admin, 'factura_venta', f.id);
    assert.equal(b.telefono, '0981 222-333');
    assert.match(b.texto, /Factura N° \d{3}-\d{3}-\d{7}/);
    assert.match(b.texto, /Vencimientos/);

    const m = await prepararMensaje(E.db, E.admin, { tipo: 'factura_venta', id: f.id });
    assert.equal(m.numero, '595981222333');
    assert.equal(m.id, f.id);

    // Número y texto editados por el usuario tienen prioridad
    const m2 = await prepararMensaje(E.db, E.admin, { tipo: 'factura_venta', id: f.id, numero: '0971 000 111', texto: 'Hola!' });
    assert.equal(m2.numero, '595971000111');
    assert.equal(m2.texto, 'Hola!');

    const ok = await registrarMensaje(E.db, E.admin, m, { ok: true, mensajeId: 'ABC' });
    await registrarMensaje(E.db, E.admin, m2, { ok: false, error: 'El número no tiene WhatsApp' });
    const filas = await E.db.select().from(s.mensajesWhatsapp).where(eq(s.mensajesWhatsapp.documento_id, f.id));
    assert.deepEqual(filas.map((x) => x.estado).sort(), ['enviado', 'error']);
    assert.equal(filas.find((x) => x.estado === 'enviado')?.mensaje_id, 'ABC');

    // Historial solo-inserción
    await rechaza(() => E.db.update(s.mensajesWhatsapp).set({ texto: 'otro' }).where(eq(s.mensajesWhatsapp.id, ok.id)), /./);
    await rechaza(() => E.db.delete(s.mensajesWhatsapp).where(eq(s.mensajesWhatsapp.id, ok.id)), /./);

    // Recordatorio de la cuota pendiente
    const [cx] = await E.db.select().from(s.cuentasCobrar).where(eq(s.cuentasCobrar.factura_venta_id, f.id));
    const r = await borradorMensaje(E.db, E.admin, 'cuenta_cobrar', cx.id);
    assert.match(r.texto, /cuota 1/);
  });

  test('no envía borradores ni documentos de otra empresa', async () => {
    const martillo = await E.art('HM-0001');
    const b = await E.tx((t) =>
      ventas.guardarFacturaVenta(t, E.admin, {
        clienteId: E.cliente.id,
        condicionOperacion: 'contado',
        detalles: [{ articuloId: martillo.id, cantidad: 1, descuentoGs: 0 }],
      }),
    );
    await rechaza(() => borradorMensaje(E.db, E.admin, 'factura_venta', b.id), /confirmadas/);
    await rechaza(() => borradorMensaje(E.db, { ...E.admin, empresaId: 999 }, 'factura_venta', b.id), /no encontrado/);
  });

  test('prueba: texto fijo con el nombre de la empresa, sin documento', async () => {
    const m = await prepararMensaje(E.db, E.admin, { tipo: 'prueba', numero: '0981111222' });
    assert.equal(m.id, null);
    assert.match(m.texto, /prueba/);
  });
});
