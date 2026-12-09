'use client';

import { Input } from '@/components/ui';
import { formatAmount } from '@/lib/formatAmount.js';

/**
 * Read-only SAP Item Cost for a PR/PO line. Render it only for users allowed to see Item Cost
 * (the API leaves itemCost out for everyone else).
 */
export default function LineItemCost({ priceInfo, inputClassName = '' }) {
  const cost = priceInfo?.itemCost;
  const display = cost != null ? formatAmount(Math.round(Number(cost) * 100) / 100) : '—';
  return (
    <Input
      className={`${inputClassName} bg-muted`.trim()}
      readOnly
      tabIndex={-1}
      value={display}
      title={display}
    />
  );
}
