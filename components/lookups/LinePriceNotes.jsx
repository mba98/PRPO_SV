'use client';

import { useI18n } from '@/lib/hooks/useI18n';
import { formatAmount } from '@/lib/formatAmount.js';
import { isAboveLastPurchasePrice } from '@/lib/itemPrices.js';

function displayPrice(value) {
  return formatAmount(Math.round(Number(value) * 100) / 100);
}

/**
 * Notes under a PR/PO line:
 * - a warning for everyone when the price is above the item's last purchase price;
 * - the Item Cost, which the API only returns to users allowed to see it.
 */
export default function LinePriceNotes({
  priceInfo,
  price,
  docCurrency,
  docRate,
  localCurrency,
  showPriceWarning = true,
  className = '',
}) {
  const { itemPricing: t } = useI18n();
  if (!priceInfo) return null;

  const priceAboveLast =
    showPriceWarning &&
    isAboveLastPurchasePrice(price, priceInfo, { docCurrency, docRate, localCurrency });
  const showItemCost = priceInfo.itemCost != null;
  if (!priceAboveLast && !showItemCost) return null;

  const lastCurrency = priceInfo.lastPurchaseCurrency || localCurrency || '';

  return (
    <div className={`flex flex-wrap items-center gap-x-4 gap-y-1 text-xs ${className}`}>
      {priceAboveLast && (
        <p role="alert" className="font-semibold text-amber-700 dark:text-amber-300">
          ⚠ {t.priceAboveLastPurchase} — {t.lastPurchase}:{' '}
          {displayPrice(priceInfo.lastPurchasePrice)} {lastCurrency}
          {priceInfo.lastPurchaseDate ? ` (${priceInfo.lastPurchaseDate})` : ''}
        </p>
      )}
      {showItemCost && (
        <p className="text-muted-foreground">
          {t.itemCost}:{' '}
          <span className="font-semibold text-foreground">
            {displayPrice(priceInfo.itemCost)} {localCurrency || ''}
          </span>
        </p>
      )}
    </div>
  );
}
