'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { apiFetch } from '@/lib/apiClient';
import { ITEM_PRICE_INFO_MAX_CODES } from '@/lib/itemPrices.js';

const FETCH_DELAY_MS = 300;

function uniqueCodesKey(itemCodes) {
  const codes = (itemCodes || []).map((code) => String(code || '').trim()).filter(Boolean);
  return [...new Set(codes)].sort().join(',');
}

/**
 * Last purchase price (and Item Cost, when the API allows it) for the given item codes.
 * Loads each code once; a failed lookup just leaves those lines without price notes.
 *
 * @returns {{ localCurrency: string | null, items: Record<string, object> }}
 */
export function useItemPriceInfo(itemCodes, { enabled = true } = {}) {
  const codesKey = useMemo(() => uniqueCodesKey(itemCodes), [itemCodes]);
  const [state, setState] = useState({ localCurrency: null, items: {} });
  const requestedCodes = useRef(new Set());

  useEffect(() => {
    if (!enabled || !codesKey) return undefined;
    const missing = codesKey
      .split(',')
      .filter((code) => !requestedCodes.current.has(code))
      .slice(0, ITEM_PRICE_INFO_MAX_CODES);
    if (!missing.length) return undefined;

    const timer = setTimeout(async () => {
      missing.forEach((code) => requestedCodes.current.add(code));
      const { json } = await apiFetch(
        `/api/sap/items/price-info?codes=${encodeURIComponent(missing.join(','))}`,
        { source: 'item-price-info' },
      );
      if (!json?.success || !json.data) {
        missing.forEach((code) => requestedCodes.current.delete(code));
        return;
      }
      setState((prev) => ({
        localCurrency: json.data.localCurrency || prev.localCurrency,
        items: { ...prev.items, ...json.data.items },
      }));
    }, FETCH_DELAY_MS);

    return () => clearTimeout(timer);
  }, [codesKey, enabled]);

  return state;
}
