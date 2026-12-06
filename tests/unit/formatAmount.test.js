import { describe, expect, it } from 'vitest';
import { formatAmount } from '@/lib/formatAmount.js';
import { formatDocumentTotalAmount } from '@/lib/documentTotals.js';

describe('formatAmount', () => {
  it('formats zero and small integers with grouping when needed', () => {
    expect(formatAmount(0)).toBe('0');
    expect(formatAmount(1000)).toBe('1,000');
    expect(formatAmount(1000000)).toBe('1,000,000');
  });

  it('preserves meaningful decimals without forcing .00', () => {
    expect(formatAmount(30240262.3)).toBe('30,240,262.3');
    expect(formatAmount(82470.08)).toBe('82,470.08');
    expect(formatAmount(4500000)).toBe('4,500,000');
    expect(formatAmount(773000)).toBe('773,000');
  });

  it('returns empty fallback for null/undefined/invalid', () => {
    expect(formatAmount(null)).toBe('—');
    expect(formatAmount(undefined)).toBe('—');
    expect(formatAmount('')).toBe('—');
    expect(formatAmount('abc')).toBe('—');
  });

  it('accepts numeric strings', () => {
    expect(formatAmount('13739207.3')).toBe('13,739,207.3');
  });
});

describe('formatDocumentTotalAmount', () => {
  it('uses en-US grouping regardless of locale argument', () => {
    expect(formatDocumentTotalAmount(30240262.3, 'ar')).toBe('30,240,262.3');
    expect(formatDocumentTotalAmount(0)).toBe('0');
    expect(formatDocumentTotalAmount(null)).toBe('0');
  });
});
