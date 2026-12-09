import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/sapHana.js', () => ({
  getItemPriceRows: vi.fn(),
  getCompanyLocalCurrency: vi.fn(),
}));
vi.mock('@/lib/sap/exchangeRates.js', () => ({
  getSapExchangeRate: vi.fn(),
}));

import { getCompanyLocalCurrency, getItemPriceRows } from '@/lib/sapHana.js';
import { getSapExchangeRate } from '@/lib/sap/exchangeRates.js';
import { cacheClear } from '@/lib/memoryCache.js';
import {
  ITEM_COST_VIEW_PERMISSION,
  compareWithLastPurchasePrice,
  isAboveLastPurchasePrice,
  mapItemPriceFields,
  toLocalCurrencyAmount,
  userCanViewItemCost,
  withoutItemCostUnlessAllowed,
} from '@/lib/itemPrices';
import { getItemPriceInfo, resolveLastPurchasePriceLocal } from '@/lib/itemPriceInfoService';
import { buildItemPriceInfoSql } from '@/lib/sap/hanaSql';
import { parseItemPriceInfoQuery } from '@/lib/validators/sapLookup';
import { PERMISSION_REGISTRY } from '@/lib/permissionRegistry';
import { DEFAULT_ROLES } from '@/seed/roles';

describe('mapItemPriceFields', () => {
  it('maps OITM price columns', () => {
    expect(
      mapItemPriceFields({
        itemCost: '2831.5',
        lastPurchasePrice: 3000,
        lastPurchaseCurrency: 'iqd',
        lastPurchaseDate: new Date('2026-10-01T00:00:00Z'),
      }),
    ).toEqual({
      itemCost: 2831.5,
      lastPurchasePrice: 3000,
      lastPurchaseCurrency: 'IQD',
      lastPurchaseDate: '2026-10-01',
    });
  });

  it('reads upper-case column names', () => {
    expect(
      mapItemPriceFields({
        ITEMCOST: 5,
        LASTPURCHASEPRICE: 7,
        LASTPURCHASEDATE: '2026-01-02 00:00:00',
      }),
    ).toMatchObject({ itemCost: 5, lastPurchasePrice: 7, lastPurchaseDate: '2026-01-02' });
  });

  it('treats zero / missing prices as unknown', () => {
    expect(
      mapItemPriceFields({ itemCost: 0, lastPurchasePrice: 0, lastPurchaseCurrency: 'IQD' }),
    ).toEqual({
      itemCost: null,
      lastPurchasePrice: null,
      lastPurchaseCurrency: null,
      lastPurchaseDate: null,
    });
    expect(mapItemPriceFields(null).lastPurchasePrice).toBeNull();
  });
});

describe('item cost visibility', () => {
  it('removes itemCost unless allowed', () => {
    const item = { itemCode: 'A', itemCost: 10, lastPurchasePrice: 12 };
    expect(withoutItemCostUnlessAllowed(item, false)).toEqual({
      itemCode: 'A',
      lastPurchasePrice: 12,
    });
    expect(withoutItemCostUnlessAllowed(item, true)).toBe(item);
  });

  it('allows the permission from the role, the user, or super admin only', () => {
    expect(userCanViewItemCost({ role: { permissions: [ITEM_COST_VIEW_PERMISSION] } })).toBe(true);
    expect(
      userCanViewItemCost({ role: { permissions: [] }, permissions: [ITEM_COST_VIEW_PERMISSION] }),
    ).toBe(true);
    expect(userCanViewItemCost({ role: { permissions: ['system.super_admin'] } })).toBe(true);
    expect(
      userCanViewItemCost({ role: { permissions: ['pr.create', 'items.create', 'view.all'] } }),
    ).toBe(false);
    expect(userCanViewItemCost(null)).toBe(false);
  });

  it('is registered and given to the warehouse role by default', () => {
    expect(PERMISSION_REGISTRY.some((p) => p.key === ITEM_COST_VIEW_PERMISSION && p.active)).toBe(
      true,
    );
    const whs = DEFAULT_ROLES.find((r) => r.name === 'WHS Approver');
    expect(whs.permissions).toContain(ITEM_COST_VIEW_PERMISSION);
    for (const role of DEFAULT_ROLES.filter((r) => !['Admin', 'WHS Approver'].includes(r.name))) {
      expect(role.permissions).not.toContain(ITEM_COST_VIEW_PERMISSION);
    }
  });
});

describe('isAboveLastPurchasePrice', () => {
  const info = { lastPurchasePriceLocal: 3000 };
  const local = { localCurrency: 'IQD' };

  it('warns only when the price is higher (PR, local currency)', () => {
    expect(isAboveLastPurchasePrice('3500', info, local)).toBe(true);
    expect(isAboveLastPurchasePrice('3000', info, local)).toBe(false);
    expect(isAboveLastPurchasePrice('2999', info, local)).toBe(false);
  });

  it('converts a foreign-currency PO price with the document rate', () => {
    const usd = { docCurrency: 'USD', docRate: 1350, localCurrency: 'IQD' };
    expect(isAboveLastPurchasePrice('2.5', info, usd)).toBe(true); // 3375 IQD
    expect(isAboveLastPurchasePrice('2', info, usd)).toBe(false); // 2700 IQD
  });

  it('stays silent when something is unknown', () => {
    expect(isAboveLastPurchasePrice('', info, local)).toBe(false);
    expect(isAboveLastPurchasePrice('5000', {}, local)).toBe(false);
    expect(isAboveLastPurchasePrice('5000', { lastPurchasePriceLocal: null }, local)).toBe(false);
    expect(
      isAboveLastPurchasePrice('5', info, {
        docCurrency: 'USD',
        docRate: '',
        localCurrency: 'IQD',
      }),
    ).toBe(false);
  });

  it('toLocalCurrencyAmount keeps local prices as they are', () => {
    expect(toLocalCurrencyAmount('100', { docCurrency: 'IQD', localCurrency: 'IQD' })).toBe(100);
    expect(toLocalCurrencyAmount('100', {})).toBe(100);
    expect(toLocalCurrencyAmount('abc', {})).toBeNull();
  });
});

describe('compareWithLastPurchasePrice', () => {
  it('returns how much higher the price is, in local currency', () => {
    const result = compareWithLastPurchasePrice(
      '3500',
      { lastPurchasePriceLocal: 3000 },
      { localCurrency: 'IQD' },
    );
    expect(result.enteredLocal).toBe(3500);
    expect(result.lastLocal).toBe(3000);
    expect(result.difference).toBe(500);
    expect(result.percent).toBeCloseTo(16.667, 2);
  });

  it('converts a foreign-currency PO price before comparing', () => {
    const result = compareWithLastPurchasePrice(
      '2.5',
      { lastPurchasePriceLocal: 3000 },
      { docCurrency: 'USD', docRate: 1350, localCurrency: 'IQD' },
    );
    expect(result.difference).toBe(375);
  });

  it('is null when the price is not higher or unknown', () => {
    expect(compareWithLastPurchasePrice('3000', { lastPurchasePriceLocal: 3000 })).toBeNull();
    expect(compareWithLastPurchasePrice('', { lastPurchasePriceLocal: 3000 })).toBeNull();
    expect(compareWithLastPurchasePrice('5000', undefined)).toBeNull();
  });
});

describe('resolveLastPurchasePriceLocal', () => {
  it('returns local prices directly', async () => {
    const getRate = vi.fn();
    await expect(
      resolveLastPurchasePriceLocal(
        { lastPurchasePrice: 3000, lastPurchaseCurrency: 'IQD' },
        'IQD',
        getRate,
      ),
    ).resolves.toBe(3000);
    expect(getRate).not.toHaveBeenCalled();
  });

  it('converts foreign prices at the purchase-date rate', async () => {
    const getRate = vi.fn().mockResolvedValue({ rate: 1310 });
    await expect(
      resolveLastPurchasePriceLocal(
        { lastPurchasePrice: 10, lastPurchaseCurrency: 'USD', lastPurchaseDate: '2026-09-01' },
        'IQD',
        getRate,
      ),
    ).resolves.toBe(13100);
    expect(getRate).toHaveBeenCalledWith('USD', '2026-09-01');
  });

  it('returns null when the rate is missing', async () => {
    const getRate = vi.fn().mockRejectedValue(new Error('not found'));
    await expect(
      resolveLastPurchasePriceLocal(
        { lastPurchasePrice: 10, lastPurchaseCurrency: 'USD', lastPurchaseDate: '2026-09-01' },
        'IQD',
        getRate,
      ),
    ).resolves.toBeNull();
    await expect(
      resolveLastPurchasePriceLocal({ lastPurchasePrice: null }, 'IQD', getRate),
    ).resolves.toBeNull();
  });
});

describe('getItemPriceInfo', () => {
  beforeEach(() => {
    cacheClear();
    vi.mocked(getCompanyLocalCurrency).mockResolvedValue('IQD');
    vi.mocked(getSapExchangeRate).mockResolvedValue({ rate: 1300 });
    vi.mocked(getItemPriceRows).mockResolvedValue([
      { itemCode: 'A', itemCost: 2800, lastPurchasePrice: 3000, lastPurchaseCurrency: 'IQD' },
      {
        itemCode: 'B',
        itemCost: 12000,
        lastPurchasePrice: 10,
        lastPurchaseCurrency: 'USD',
        lastPurchaseDate: '2026-08-15',
      },
    ]);
  });

  it('hides Item Cost from users without the permission', async () => {
    const result = await getItemPriceInfo(['A', 'B'], { canViewItemCost: false });
    expect(result.localCurrency).toBe('IQD');
    expect(result.items.A).toEqual({
      lastPurchasePrice: 3000,
      lastPurchaseCurrency: 'IQD',
      lastPurchaseDate: null,
      lastPurchasePriceLocal: 3000,
    });
    expect(result.items.B.lastPurchasePriceLocal).toBe(13000);
    expect(result.items.B).not.toHaveProperty('itemCost');
  });

  it('includes Item Cost for allowed users', async () => {
    const result = await getItemPriceInfo(['A'], { canViewItemCost: true });
    expect(result.items.A.itemCost).toBe(2800);
  });
});

describe('price lookup SQL and validation', () => {
  it('builds one placeholder per code and caps the count', () => {
    const sql = buildItemPriceInfoSql('MYCO', 3);
    expect(sql).toContain('"MYCO"."OITM" T0');
    expect(sql).toContain('IN (?, ?, ?)');
    expect(sql).toContain('T0."LastPurPrc" AS "lastPurchasePrice"');
    expect(buildItemPriceInfoSql('MYCO', 500).match(/\?/g)).toHaveLength(100);
  });

  it('parses and deduplicates codes', () => {
    const parsed = parseItemPriceInfoQuery(new URLSearchParams('codes= A ,B,A,,'));
    expect(parsed.success).toBe(true);
    expect(parsed.data.codes).toEqual(['A', 'B']);
  });

  it('rejects empty or too many codes', () => {
    expect(parseItemPriceInfoQuery(new URLSearchParams('codes=')).success).toBe(false);
    const many = Array.from({ length: 101 }, (_, i) => `I${i}`).join(',');
    expect(parseItemPriceInfoQuery(new URLSearchParams({ codes: many })).success).toBe(false);
  });
});

describe('item price API routes', () => {
  const read = (rel) => fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');

  it('price-info route requires auth and form or item-cost permissions', () => {
    const src = read('app/api/sap/items/price-info/route.js');
    expect(src).toMatch(/withAuth\(getHandler, PERMS\)/);
    expect(src).toContain(
      "'pr.create', 'pr.edit', 'po.create', 'po.edit', ITEM_COST_VIEW_PERMISSION",
    );
    expect(src).toContain('canViewItemCost: userCanViewItemCost(user)');
  });

  it('item details route decides Item Cost visibility from the user', () => {
    const src = read('app/api/sap/items/[itemCode]/details/route.js');
    expect(src).toContain('canViewItemCost: userCanViewItemCost(user)');
  });
});
