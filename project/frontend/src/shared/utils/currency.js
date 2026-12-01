/**
 * Format monetary amounts according to currency decimals (e.g. XOF/XAF 0 decimals, USD/EUR 2 decimals).
 */
export function formatMoney(amount, currency = 'USD', symbol = null, decimals = null, locale = 'fr-FR') {
  const code = (currency || 'USD').toUpperCase();
  const zeroDecimal = ['XOF', 'XAF', 'NGN', 'KES', 'JPY'].includes(code);
  const dec = decimals !== null && decimals !== undefined ? decimals : zeroDecimal ? 0 : 2;
  const num = Number(amount || 0);

  const formattedNum = new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'fr-FR', {
    minimumFractionDigits: dec === 0 ? 0 : (Number.isInteger(num) ? 0 : dec),
    maximumFractionDigits: dec,
  }).format(num);

  if (code === 'XOF' || code === 'XAF') return `${formattedNum} FCFA`;
  if (symbol) return `${formattedNum} ${symbol}`;
  return `${formattedNum} ${code}`;
}
