'use client';

import { useI18n } from '@/lib/hooks/useI18n';
import { formatAmount } from '@/lib/formatAmount.js';
import { compareWithLastPurchasePrice } from '@/lib/itemPrices.js';

function displayPrice(value) {
  return formatAmount(Math.round(Number(value) * 100) / 100);
}

function withCurrency(amount, currency) {
  return currency ? `${amount} ${currency}` : amount;
}

/** Numbers, currencies and dates read left-to-right even inside Arabic text. */
function Ltr({ children, className = '' }) {
  return (
    <bdi dir="ltr" className={className}>
      {children}
    </bdi>
  );
}

function WarningIcon() {
  return (
    <svg
      className="mt-0.5 h-5 w-5 shrink-0"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
      <line x1="12" y1="9" x2="12" y2="13" />
      <line x1="12" y1="17" x2="12.01" y2="17" />
    </svg>
  );
}

/**
 * Alert under a PR/PO line (all users) when its price is above the item's last purchase price:
 * shows the last purchase price, its date, and how much higher the line is (local currency).
 */
export default function LinePriceWarning({
  priceInfo,
  price,
  docCurrency,
  docRate,
  localCurrency,
  className = '',
}) {
  const { itemPricing: t } = useI18n();
  const comparison = compareWithLastPurchasePrice(price, priceInfo, {
    docCurrency,
    docRate,
    localCurrency,
  });
  if (!comparison) return null;

  const originalCurrency = priceInfo.lastPurchaseCurrency;
  const showOriginal = originalCurrency && localCurrency && originalCurrency !== localCurrency;

  return (
    <div
      role="alert"
      className={`flex items-start gap-2 rounded-xl border-2 border-amber-500 bg-amber-500/15 px-3 py-2 text-amber-800 dark:text-amber-200 ${className}`.trim()}
    >
      <WarningIcon />
      <div className="min-w-0 space-y-0.5">
        <p className="text-sm font-bold">{t.priceAboveLastPurchase}</p>
        <p className="text-[13px] leading-snug">
          {t.lastPurchase}:{' '}
          <Ltr className="font-semibold">
            {withCurrency(displayPrice(comparison.lastLocal), localCurrency)}
          </Ltr>
          {showOriginal && (
            <>
              {' '}
              <Ltr>
                ({withCurrency(displayPrice(priceInfo.lastPurchasePrice), originalCurrency)})
              </Ltr>
            </>
          )}
          {priceInfo.lastPurchaseDate && (
            <>
              {' '}
              {t.purchasedOn} <Ltr>{priceInfo.lastPurchaseDate}</Ltr>
            </>
          )}
          {' · '}
          {t.higherBy}{' '}
          <Ltr className="font-semibold">
            {withCurrency(displayPrice(comparison.difference), localCurrency)} (+
            {comparison.percent.toFixed(1)}%)
          </Ltr>
        </p>
      </div>
    </div>
  );
}
