/**
 * Display-only monetary amount formatting (thousand separators).
 * Never use for SAP payloads, API storage, or calculations.
 */

const AMOUNT_FORMATTER = new Intl.NumberFormat('en-US', {
  useGrouping: true,
  maximumFractionDigits: 20,
});

/**
 * Format a numeric amount with comma thousands grouping.
 * Preserves meaningful decimals; does not force trailing ".00".
 *
 * @param {unknown} value
 * @param {{ empty?: string }} [options]
 * @returns {string}
 */
export function formatAmount(value, { empty = '—' } = {}) {
  if (value == null || value === '') return empty;
  const n = typeof value === 'number' ? value : Number(String(value).replace(/,/g, '').trim());
  if (!Number.isFinite(n)) return empty;
  return AMOUNT_FORMATTER.format(n);
}
