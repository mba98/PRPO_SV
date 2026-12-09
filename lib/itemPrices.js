/**
 * Item price helpers shared by the API and the PR/PO forms (no server-only imports).
 *
 * - Last purchase price (SAP Item Master Data): visible to everyone; a line priced above it
 *   gets a warning.
 * - Item Cost (SAP Item Master Data, AvgPrice): only for users with ITEM_COST_VIEW_PERMISSION.
 */
import { userHasEffectivePermission } from '@/lib/effectivePermissions.js';

export const ITEM_COST_VIEW_PERMISSION = 'items.cost.view';

/** Most item codes one price lookup accepts. */
export const ITEM_PRICE_INFO_MAX_CODES = 100;

export function userCanViewItemCost(user) {
  return userHasEffectivePermission(user, ITEM_COST_VIEW_PERMISSION);
}

function toPositiveNumber(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function toIsoDate(value) {
  if (!value) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  }
  const text = String(value).trim();
  const match = text.match(/^\d{4}-\d{2}-\d{2}/);
  return match ? match[0] : null;
}

function normalizeCurrency(value) {
  const code = String(value || '')
    .trim()
    .toUpperCase();
  return code || null;
}

/** Read a HANA column whatever case the driver returned it in. */
function readRowField(row, key) {
  if (!row) return undefined;
  if (row[key] != null) return row[key];
  const found = Object.keys(row).find((k) => k.toLowerCase() === key.toLowerCase());
  return found ? row[found] : undefined;
}

/** Price fields from a HANA row (OITM aliases from hanaSql ITEM_PRICE_COLUMNS). */
export function mapItemPriceFields(row) {
  const lastPurchasePrice = toPositiveNumber(readRowField(row, 'lastPurchasePrice'));
  return {
    itemCost: toPositiveNumber(readRowField(row, 'itemCost')),
    lastPurchasePrice,
    lastPurchaseCurrency: lastPurchasePrice
      ? normalizeCurrency(readRowField(row, 'lastPurchaseCurrency'))
      : null,
    lastPurchaseDate: lastPurchasePrice ? toIsoDate(readRowField(row, 'lastPurchaseDate')) : null,
  };
}

/** Remove Item Cost from an item payload unless the user may see it. */
export function withoutItemCostUnlessAllowed(item, canViewItemCost) {
  if (!item || canViewItemCost) return item;
  const { itemCost: _hidden, ...rest } = item;
  return rest;
}

/**
 * Convert a document price to the company local currency.
 * docRate is local units per 1 unit of the document currency (SAP direct rate).
 * Returns null when it cannot be converted.
 */
export function toLocalCurrencyAmount(price, { docCurrency, docRate, localCurrency } = {}) {
  const amount = Number(price);
  if (price === '' || price == null || !Number.isFinite(amount)) return null;
  const doc = normalizeCurrency(docCurrency);
  const local = normalizeCurrency(localCurrency);
  if (!doc || !local || doc === local) return amount;
  const rate = Number(docRate);
  return Number.isFinite(rate) && rate > 0 ? amount * rate : null;
}

/**
 * How far the entered price is above the item's last purchase price, in local currency:
 * { enteredLocal, lastLocal, difference, percent }. Null when it is not higher or anything
 * is unknown (no warning).
 */
export function compareWithLastPurchasePrice(price, priceInfo, docContext = {}) {
  const lastLocal = Number(priceInfo?.lastPurchasePriceLocal);
  if (!Number.isFinite(lastLocal) || lastLocal <= 0) return null;
  const enteredLocal = toLocalCurrencyAmount(price, docContext);
  if (enteredLocal == null) return null;
  const difference = enteredLocal - lastLocal;
  if (difference <= 0.0001) return null;
  return { enteredLocal, lastLocal, difference, percent: (difference / lastLocal) * 100 };
}

/** True when the entered price is above the item's last purchase price (see above). */
export function isAboveLastPurchasePrice(price, priceInfo, docContext = {}) {
  return compareWithLastPurchasePrice(price, priceInfo, docContext) != null;
}
