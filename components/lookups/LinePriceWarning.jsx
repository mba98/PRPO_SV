'use client';

import { useI18n } from '@/lib/hooks/useI18n';
import { formatAmount } from '@/lib/formatAmount.js';
import { isAboveLastPurchasePrice } from '@/lib/itemPrices.js';

function displayPrice(value) {
  return formatAmount(Math.round(Number(value) * 100) / 100);
}

/** Warning under a PR/PO line (all users) when its price is above the item's last purchase price. */
export default function LinePriceWarning({
  priceInfo,
  price,
  docCurrency,
  docRate,
  localCurrency,
  className = '',
}) {
  const { itemPricing: t } = useI18n();
  if (!isAboveLastPurchasePrice(price, priceInfo, { docCurrency, docRate, localCurrency })) {
    return null;
  }
  const lastCurrency = priceInfo.lastPurchaseCurrency || localCurrency || '';

  return (
    <p
      role="alert"
      className={`text-xs font-semibold text-amber-700 dark:text-amber-300 ${className}`.trim()}
    >
      ⚠ {t.priceAboveLastPurchase} — {t.lastPurchase}: {displayPrice(priceInfo.lastPurchasePrice)}{' '}
      {lastCurrency}
      {priceInfo.lastPurchaseDate ? ` (${priceInfo.lastPurchaseDate})` : ''}
    </p>
  );
}
