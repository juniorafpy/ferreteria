/**
 * Normaliza un teléfono al formato que usa WhatsApp: código de país + número, solo dígitos
 * (ej. "0981 123-456" -> "595981123456"). Sin "+" se asume Paraguay (595).
 * Devuelve null si no parece un número válido.
 */
export function normalizarNumeroWhatsapp(valor: string | null | undefined): string | null {
  if (!valor) return null;
  const t = valor.trim();
  let d = t.replace(/\D/g, '');
  if (!d) return null;

  // Con prefijo internacional explícito (+54..., 0054...) se respeta el país indicado.
  if (t.startsWith('+') || t.startsWith('00')) {
    if (t.startsWith('00')) d = d.slice(2);
    return d.length >= 10 && d.length <= 15 ? d : null;
  }
  if (d.startsWith('595')) return d.length === 11 || d.length === 12 ? d : null;
  if (d.startsWith('0')) d = d.slice(1);
  const n = `595${d}`;
  // Celular: 595 9XX XXXXXX (12 dígitos). Línea baja: 595 21 XXXXXX (11 dígitos).
  return n.length === 11 || n.length === 12 ? n : null;
}

/** "595981123456" -> "+595 981 123 456" (solo para mostrar). */
export function formatoNumeroWhatsapp(n: string): string {
  if (n.startsWith('595') && n.length === 12) return `+595 ${n.slice(3, 6)} ${n.slice(6, 9)} ${n.slice(9)}`;
  return `+${n}`;
}
