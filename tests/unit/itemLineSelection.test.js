import { describe, expect, it } from 'vitest';
import { mapItemDetailsToLinePatch } from '@/lib/itemLineSelection';

describe('itemLineSelection', () => {
  it('mapItemDetailsToLinePatch maps warehouse, UoM, and last purchase price', () => {
    expect(
      mapItemDetailsToLinePatch({
        itemCode: 'ITM0000271',
        itemName: 'Widget',
        itemCost: 999,
        lastPurchasePriceLocal: 100,
        ugpEntry: 1,
        uom: 'قطعة',
        uomCode: 'PCS',
        warehouseCode: '01',
        warehouseName: 'Smart Vision',
        warehouseLabel: '01 — Smart Vision',
        itemGroupName: 'كهربائيات',
      }),
    ).toMatchObject({
      itemCode: 'ITM0000271',
      itemName: 'Widget',
      estimatedUnitPrice: '100',
      unitPrice: '100',
      ugpEntry: 1,
      ugpName: 'قطعة',
      uomCode: 'PCS',
      warehouseCode: '01',
      warehouseLabel: '01 — Smart Vision',
      itemGroupName: 'كهربائيات',
    });
  });

  it('mapItemDetailsToLinePatch clears warehouse when missing', () => {
    expect(
      mapItemDetailsToLinePatch({
        itemCode: 'ITM1',
        itemName: 'X',
        warehouseCode: '',
        warehouseName: '',
      }),
    ).toMatchObject({
      warehouseCode: '',
      warehouseLabel: '',
    });
  });

  it('mapItemDetailsToLinePatch builds warehouse label when only code and name provided', () => {
    expect(
      mapItemDetailsToLinePatch({
        itemCode: 'ITM1',
        warehouseCode: 'KRA004',
        warehouseName: 'Main Warehouse',
      }).warehouseLabel,
    ).toBe('KRA004 — Main Warehouse');
  });
});

describe('itemLineSelection price prefill', () => {
  it('never prefills the price with Item Cost', () => {
    const patch = mapItemDetailsToLinePatch({ itemCode: 'ITM1', itemName: 'X', itemCost: 2500 });
    expect(patch.estimatedUnitPrice).toBe('');
    expect(patch.unitPrice).toBe('');
  });

  it('rounds a converted last purchase price', () => {
    const patch = mapItemDetailsToLinePatch({
      itemCode: 'ITM1',
      itemName: 'X',
      lastPurchasePriceLocal: 13500.0000001,
    });
    expect(patch.estimatedUnitPrice).toBe('13500');
  });
});
