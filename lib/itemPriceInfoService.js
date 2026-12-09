/**
 * Server side of item prices: reads SAP Item Master Data via HANA and adds the last purchase
 * price converted to local currency (`lastPurchasePriceLocal`) so the forms can compare prices.
 */
import { getCompanyLocalCurrency, getItemPriceRows } from '@/lib/sapHana.js';
import { getSapExchangeRate } from '@/lib/sap/exchangeRates.js';
import { cacheGet, cacheSet } from '@/lib/memoryCache.js';
import { mapItemPriceFields, withoutItemCostUnlessAllowed } from '@/lib/itemPrices.js';

const LOCAL_CURRENCY_CACHE_KEY = 'item-prices:local-currency';
const LOCAL_CURRENCY_TTL_MS = 60 * 60 * 1000;

export async function getCachedLocalCurrency() {
  const cached = cacheGet(LOCAL_CURRENCY_CACHE_KEY);
  if (cached) return cached;
  const localCurrency = await getCompanyLocalCurrency();
  if (localCurrency) cacheSet(LOCAL_CURRENCY_CACHE_KEY, localCurrency, LOCAL_CURRENCY_TTL_MS);
  return localCurrency;
}

/**
 * Last purchase price in local currency, or null when it cannot be known.
 * A foreign-currency price is converted at the SAP rate of the purchase date.
 */
export async function resolveLastPurchasePriceLocal(
  fields,
  localCurrency,
  getRate = getSapExchangeRate,
) {
  if (!fields?.lastPurchasePrice) return null;
  const currency = fields.lastPurchaseCurrency;
  if (!currency || !localCurrency || currency === localCurrency) return fields.lastPurchasePrice;
  if (!fields.lastPurchaseDate) return null;
  try {
    const { rate } = await getRate(currency, fields.lastPurchaseDate);
    return Number.isFinite(rate) && rate > 0 ? fields.lastPurchasePrice * rate : null;
  } catch {
    return null;
  }
}

/** Price fields for one item detail row, ready for the API response. */
export async function buildItemPriceFields(row, { canViewItemCost }) {
  const fields = mapItemPriceFields(row);
  const localCurrency = await getCachedLocalCurrency();
  const lastPurchasePriceLocal = await resolveLastPurchasePriceLocal(fields, localCurrency);
  return withoutItemCostUnlessAllowed(
    { ...fields, lastPurchasePriceLocal, localCurrency },
    canViewItemCost,
  );
}

/** Price fields for several items: { localCurrency, items: { [itemCode]: fields } }. */
export async function getItemPriceInfo(itemCodes, { canViewItemCost }) {
  const rows = await getItemPriceRows(itemCodes);
  const localCurrency = await getCachedLocalCurrency();
  const items = {};
  for (const row of rows || []) {
    const code = String(row.itemCode ?? row.ITEMCODE ?? row.ItemCode ?? '').trim();
    if (!code) continue;
    const fields = mapItemPriceFields(row);
    const lastPurchasePriceLocal = await resolveLastPurchasePriceLocal(fields, localCurrency);
    items[code] = withoutItemCostUnlessAllowed(
      { ...fields, lastPurchasePriceLocal },
      canViewItemCost,
    );
  }
  return { localCurrency, items };
}
