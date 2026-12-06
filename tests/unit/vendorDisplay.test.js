import { describe, expect, it } from 'vitest';
import {
  attachLineVendorNames,
  attachVendorNames,
  displayVendorName,
} from '@/lib/vendorDisplay.js';

describe('displayVendorName', () => {
  it('shows "Code - Name" when both exist', () => {
    expect(
      displayVendorName({ vendor: 'V000153', vendorName: 'بحر العرب' }),
    ).toBe('V000153 - بحر العرب');
    expect(displayVendorName('V000153', 'بحر العرب')).toBe('V000153 - بحر العرب');
  });

  it('falls back to vendor code when name missing', () => {
    expect(displayVendorName({ vendor: 'V000153' })).toBe('V000153');
    expect(displayVendorName('V000005', null)).toBe('V000005');
  });

  it('falls back to vendor name when code missing', () => {
    expect(displayVendorName({ vendorName: 'بحر العرب' })).toBe('بحر العرب');
    expect(displayVendorName(null, 'بحر العرب')).toBe('بحر العرب');
  });

  it('returns dash when both missing', () => {
    expect(displayVendorName({})).toBe('—');
    expect(displayVendorName(null)).toBe('—');
    expect(displayVendorName(null, null)).toBe('—');
  });
});

describe('attachVendorNames', () => {
  it('attaches names from map without changing vendor code', () => {
    const map = new Map([['V000153', 'بحر العرب']]);
    const out = attachVendorNames([{ vendor: 'V000153', id: '1' }], map);
    expect(out[0].vendor).toBe('V000153');
    expect(out[0].vendorName).toBe('بحر العرب');
  });
});

describe('attachLineVendorNames', () => {
  it('enriches PR line vendors', () => {
    const map = new Map([['V1', 'One']]);
    const lines = attachLineVendorNames([{ vendor: 'V1', quantity: 2 }], map);
    expect(lines[0].vendor).toBe('V1');
    expect(lines[0].vendorName).toBe('One');
  });
});
