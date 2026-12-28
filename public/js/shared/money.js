// Amounts are whole đồng.

export const plain = (text) =>
  String(text ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .trim();

export const formatMoney = (n) => `${Math.round(n).toLocaleString('vi-VN')}đ`;

// Reads one amount as people type it: 45k, 1tr2, 1.5tr, 35.500, 125000đ.
export function parseAmount(text) {
  const s = plain(text).replace(/\s+/g, '');
  let m = s.match(/^(\d+)(?:tr|trieu|m)(\d{1,3})$/);
  if (m) return Math.round(Number(`${m[1]}.${m[2]}`) * 1e6);
  m = s.match(/^([\d.,]+)(k|ng|nghin|ngan|tr|trieu|m)$/);
  if (m) {
    const n = /^\d{1,3}([.,]\d{3})+$/.test(m[1])
      ? Number(m[1].replace(/[.,]/g, ''))
      : Number(m[1].replace(',', '.'));
    const value = Math.round(n * (/^(tr|m)/.test(m[2]) ? 1e6 : 1e3));
    return value > 0 ? value : null;
  }
  m = s.match(/^(\d{1,3}(?:[.,]\d{3})+|\d+)(?:d|vnd)?$/);
  const value = m ? Number(m[1].replace(/[.,]/g, '')) : 0;
  return value > 0 ? value : null;
}

// "45k lunch" becomes { amount: 45000, note: 'lunch' }.
export function parseQuick(text) {
  const words = String(text).trim().split(/\s+/);
  const found = words
    .map((word, i) => ({ i, amount: parseAmount(word), unit: /[^\d.,]/.test(word) }))
    .filter((w) => w.amount);
  if (!found.length) return null;
  // Prefer a number with a unit, so "2 coffees 70k" is 70k; then the largest.
  found.sort((a, b) => b.unit - a.unit || b.amount - a.amount);
  const { i, amount } = found[0];
  return { amount, note: words.filter((_, j) => j !== i).join(' ') };
}
