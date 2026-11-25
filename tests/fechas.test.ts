/**
 * Formato de fechas de la UI: dd/mm/aaaa para mostrar/ingresar y YYYY-MM-DD interno.
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { formatoFecha, formatoFechaHora, parseFecha } from '@/lib/ui/formato';

describe('formato de fechas dd/mm/aaaa', () => {
  test('formatoFecha: ISO, dd/mm/aaaa y Date', () => {
    assert.equal(formatoFecha('2026-11-24'), '24/11/2026');
    assert.equal(formatoFecha('24/11/2026'), '24/11/2026');
    assert.equal(formatoFecha('2026-11-24T02:00:00.000Z'), '23/11/2026');
    assert.equal(formatoFecha(new Date('2026-11-24T12:00:00.000Z')), '24/11/2026');
    assert.equal(formatoFecha(''), '');
    assert.equal(formatoFecha(null), '');
  });

  test('parseFecha: normaliza al ISO interno', () => {
    assert.equal(parseFecha('24/11/2026'), '2026-11-24');
    assert.equal(parseFecha('24-11-2026'), '2026-11-24');
    assert.equal(parseFecha('24.11.2026'), '2026-11-24');
    assert.equal(parseFecha('24112026'), '2026-11-24');
    assert.equal(parseFecha('2026-11-24'), '2026-11-24');
    assert.equal(parseFecha('2026-11-24T02:00:00.000Z'), '2026-11-23');
  });

  test('parseFecha: rechaza fechas inexistentes', () => {
    assert.equal(parseFecha('31/02/2026'), '');
    assert.equal(parseFecha('2026-02-29'), '');
    assert.equal(parseFecha('2024-02-29'), '2024-02-29');
    assert.equal(parseFecha('abc'), '');
    assert.equal(parseFecha(''), '');
  });

  test('formatoFechaHora: fecha dd/mm/aaaa + hora', () => {
    assert.equal(formatoFechaHora('2026-11-24'), '24/11/2026');
    assert.match(formatoFechaHora('2026-11-24T12:34:00.000Z'), /^24\/11\/2026 \d{2}:\d{2}$/);
  });
});
