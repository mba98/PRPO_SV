/**
 * Presentation helpers for vendor code vs vendor name.
 * Business/SAP logic must continue to use the vendor CardCode.
 */

/**
 * @param {{ vendor?: string|null, vendorName?: string|null, vendorCode?: string|null }|string|null|undefined} value
 * @param {string|null|undefined} [vendorName]
 * @returns {string}
 */
function formatVendorCodeAndName(code, name) {
  const c = String(code || '').trim();
  const n = String(name || '').trim();
  if (c && n) return `${c} - ${n}`;
  return n || c || '—';
}

export function displayVendorName(value, vendorName) {
  if (value != null && typeof value === 'object') {
    const name = String(value.vendorName || '').trim();
    const code = String(value.vendor || value.vendorCode || '').trim();
    return formatVendorCodeAndName(code, name);
  }
  const name = String(vendorName || '').trim();
  const code = String(value || '').trim();
  return formatVendorCodeAndName(code, name);
}

/**
 * Attach vendorName onto sanitized docs that expose a header `vendor` CardCode.
 * Mutates nothing on the original codes; only adds display fields.
 *
 * @template T
 * @param {T[]} items
 * @param {Map<string, string>} nameByCode
 * @param {(item: T) => string|null|undefined} [getCode]
 * @returns {Array<T & { vendorName?: string }>}
 */
export function attachVendorNames(items, nameByCode, getCode = (item) => item?.vendor) {
  if (!Array.isArray(items) || !items.length) return items || [];
  const map = nameByCode instanceof Map ? nameByCode : new Map();
  return items.map((item) => {
    const code = String(getCode(item) || '').trim();
    if (!code) return { ...item, vendorName: item?.vendorName };
    const resolved = map.get(code) || item?.vendorName || undefined;
    return resolved ? { ...item, vendorName: resolved } : { ...item, vendorName: item?.vendorName };
  });
}

/**
 * Enrich PR-style line arrays with vendorName per line.vendor.
 *
 * @param {Array<object>} lines
 * @param {Map<string, string>} nameByCode
 * @returns {Array<object>}
 */
export function attachLineVendorNames(lines, nameByCode) {
  if (!Array.isArray(lines) || !lines.length) return lines || [];
  const map = nameByCode instanceof Map ? nameByCode : new Map();
  return lines.map((line) => {
    const code = String(line?.vendor || '').trim();
    if (!code) return line;
    const resolved = map.get(code) || line.vendorName;
    return resolved ? { ...line, vendorName: resolved } : line;
  });
}
