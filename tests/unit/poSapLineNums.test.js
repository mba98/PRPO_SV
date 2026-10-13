import { describe, expect, it, vi, beforeEach } from 'vitest';

vi.mock('@/lib/sapServiceLayer.js', () => ({
  getPurchaseOrder: vi.fn(),
}));

import { getPurchaseOrder } from '@/lib/sapServiceLayer.js';
import {
  applySapPoLineNumsFromDocumentLines,
  resolvePoSapLineNum,
  ensurePoSapLineNums,
  UNABLE_TO_RESOLVE_SAP_PO_BASE_LINE,
} from '@/lib/sap/poSapLineNums.js';
import {
  buildApriLinesFromPo,
  mapApReserveInvoiceToSap,
  assertApriBaseLineLineage,
} from '@/lib/sap/mappers/apReserveInvoiceToSap.js';

describe('PO SAP LineNum persistence and APRI BaseLine lineage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('A — unique-item PO LineNums 0,1,2 → APRI BaseLines 0,1,2', () => {
    const po = {
      sapPODocEntry: 100,
      lines: [
        { _id: 'a', itemCode: 'A', quantity: 1, sapPOLineNum: 0, sapPRBaseLine: 0 },
        { _id: 'b', itemCode: 'B', quantity: 2, sapPOLineNum: 1, sapPRBaseLine: 1 },
        { _id: 'c', itemCode: 'C', quantity: 3, sapPOLineNum: 2, sapPRBaseLine: 2 },
      ],
    };
    const lines = buildApriLinesFromPo(po);
    expect(lines.map((l) => l.relatedPOLineNum)).toEqual([0, 1, 2]);
    const payload = mapApReserveInvoiceToSap({
      vendor: 'V1',
      relatedSAPPODocEntry: 100,
      documentDate: new Date('2026-10-03'),
      docCurrency: 'IQD',
      lines,
    });
    expect(payload.DocumentLines.map((l) => l.BaseLine)).toEqual([0, 1, 2]);
  });

  it('B — duplicate ItemCode lines keep distinct SAP PO LineNums', () => {
    const po = {
      sapPODocEntry: 127,
      lines: [
        {
          _id: 'l0',
          itemCode: 'ITM0001524',
          quantity: 5305,
          sapPRBaseLine: 0,
          sapPOLineNum: 0,
        },
        {
          _id: 'l1',
          itemCode: 'ITM0001524',
          quantity: 2000,
          sapPRBaseLine: 0,
          sapPOLineNum: 1,
        },
      ],
    };
    const lines = buildApriLinesFromPo(po);
    expect(lines[0].relatedPOLineNum).toBe(0);
    expect(lines[1].relatedPOLineNum).toBe(1);
    expect(lines[0].itemCode).toBe(lines[1].itemCode);
  });

  it('C — sapPRBaseLine 0,0,2,3,4 must NOT become APRI BaseLines (use sapPOLineNum)', () => {
    const po = {
      sapPODocEntry: 127,
      lines: [
        { _id: '0', itemCode: 'ITM0001524', quantity: 5305, sapPRBaseLine: 0, sapPOLineNum: 0 },
        { _id: '1', itemCode: 'ITM0001524', quantity: 2000, sapPRBaseLine: 0, sapPOLineNum: 1 },
        { _id: '2', itemCode: 'ITM0001525', quantity: 2000, sapPRBaseLine: 2, sapPOLineNum: 2 },
        { _id: '3', itemCode: 'ITM0001526', quantity: 537, sapPRBaseLine: 3, sapPOLineNum: 3 },
        { _id: '4', itemCode: 'FCH1', quantity: 1, sapPRBaseLine: 4, sapPOLineNum: 4 },
      ],
    };
    const lines = buildApriLinesFromPo(po);
    expect(lines.map((l) => l.relatedPOLineNum)).toEqual([0, 1, 2, 3, 4]);
    const payload = mapApReserveInvoiceToSap({
      vendor: 'V000153',
      relatedSAPPODocEntry: 127,
      documentDate: new Date('2026-10-03'),
      docCurrency: 'IQD',
      lines,
    });
    expect(payload.DocumentLines.map((l) => l.BaseLine)).toEqual([0, 1, 2, 3, 4]);
  });

  it('C regression — ItemCode-only matching must not win when sapPOLineNum absent but order is clear', () => {
    const po = {
      sapPODocEntry: 127,
      sapResponse: {
        DocumentLines: [
          { ItemCode: 'ITM0001524', LineNum: 0, Quantity: 5305 },
          { ItemCode: 'ITM0001524', LineNum: 1, Quantity: 2000 },
          { ItemCode: 'ITM0001525', LineNum: 2, Quantity: 2000 },
          { ItemCode: 'ITM0001526', LineNum: 3, Quantity: 537 },
          { ItemCode: 'FCH1', LineNum: 4, Quantity: 1 },
        ],
      },
      lines: [
        { _id: '0', itemCode: 'ITM0001524', quantity: 5305, sapPRBaseLine: 0 },
        { _id: '1', itemCode: 'ITM0001524', quantity: 2000, sapPRBaseLine: 0 },
        { _id: '2', itemCode: 'ITM0001525', quantity: 2000, sapPRBaseLine: 2 },
        { _id: '3', itemCode: 'ITM0001526', quantity: 537, sapPRBaseLine: 3 },
        { _id: '4', itemCode: 'FCH1', quantity: 1, sapPRBaseLine: 4 },
      ],
    };
    expect(resolvePoSapLineNum(po, po.lines[1], 1)).toBe(1);
    expect(buildApriLinesFromPo(po).map((l) => l.relatedPOLineNum)).toEqual([0, 1, 2, 3, 4]);
  });

  it('D — legacy PO without sapPOLineNum and without usable sapResponse fails locally', () => {
    const po = {
      sapPODocEntry: 127,
      sapResponse: null,
      lines: [
        { _id: '0', itemCode: 'ITM0001524', quantity: 5305, sapPRBaseLine: 0 },
        { _id: '1', itemCode: 'ITM0001524', quantity: 2000, sapPRBaseLine: 0 },
      ],
    };
    expect(resolvePoSapLineNum(po, po.lines[1], 1)).toBeNull();
    expect(() => buildApriLinesFromPo(po)).toThrow(UNABLE_TO_RESOLVE_SAP_PO_BASE_LINE);
  });

  it('D — legacy PO hydrates via read-only GET, never sapPRBaseLine', async () => {
    getPurchaseOrder.mockResolvedValue({
      DocumentLines: [
        { ItemCode: 'ITM0001524', LineNum: 0 },
        { ItemCode: 'ITM0001524', LineNum: 1 },
      ],
    });
    const po = {
      _id: 'po1',
      sapPODocEntry: 127,
      sapResponse: { DocumentLines: [] },
      lines: [
        { _id: '0', itemCode: 'ITM0001524', quantity: 5305, sapPRBaseLine: 0 },
        { _id: '1', itemCode: 'ITM0001524', quantity: 2000, sapPRBaseLine: 0 },
      ],
    };
    const persist = vi.fn().mockResolvedValue(undefined);
    const { lines } = await ensurePoSapLineNums(po, { persist });
    expect(getPurchaseOrder).toHaveBeenCalledWith(127);
    expect(lines.map((l) => l.sapPOLineNum)).toEqual([0, 1]);
    expect(persist).toHaveBeenCalled();
    expect(buildApriLinesFromPo({ ...po, lines }).map((l) => l.relatedPOLineNum)).toEqual([
      0, 1,
    ]);
  });

  it('E — SAP payload BaseLine equals resolved SAP PO LineNum', () => {
    const po = {
      lines: [
        { _id: 'x', itemCode: 'A', quantity: 5, sapPOLineNum: 7, sapPRBaseLine: 0 },
      ],
    };
    const lines = buildApriLinesFromPo(po);
    const payload = mapApReserveInvoiceToSap({
      vendor: 'V',
      relatedSAPPODocEntry: 50,
      documentDate: new Date('2026-10-03'),
      docCurrency: 'IQD',
      lines,
    });
    expect(payload.DocumentLines[0].BaseLine).toBe(7);
    expect(payload.DocumentLines[0].BaseType).toBe(22);
    expect(payload.DocumentLines[0].BaseEntry).toBe(50);
  });

  it('detects historical incorrect lineage 0,0,2,3,4 before SAP', () => {
    const po = {
      sapPODocEntry: 127,
      lines: [
        { _id: '0', itemCode: 'ITM0001524', quantity: 5305, sapPOLineNum: 0 },
        { _id: '1', itemCode: 'ITM0001524', quantity: 2000, sapPOLineNum: 1 },
        { _id: '2', itemCode: 'ITM0001525', quantity: 2000, sapPOLineNum: 2 },
        { _id: '3', itemCode: 'ITM0001526', quantity: 537, sapPOLineNum: 3 },
        { _id: '4', itemCode: 'FCH1', quantity: 1, sapPOLineNum: 4 },
      ],
    };
    const badApri = {
      relatedSAPPODocEntry: 127,
      lines: [
        { relatedPOLineId: '0', relatedPOLineNum: 0, itemCode: 'ITM0001524', quantity: 5305 },
        { relatedPOLineId: '1', relatedPOLineNum: 0, itemCode: 'ITM0001524', quantity: 2000 },
        { relatedPOLineId: '2', relatedPOLineNum: 2, itemCode: 'ITM0001525', quantity: 2000 },
        { relatedPOLineId: '3', relatedPOLineNum: 3, itemCode: 'ITM0001526', quantity: 537 },
        { relatedPOLineId: '4', relatedPOLineNum: 4, itemCode: 'FCH1', quantity: 1 },
      ],
    };
    expect(() => assertApriBaseLineLineage(badApri, po)).toThrow(/Invalid APRI base line lineage/);
    expect(() => mapApReserveInvoiceToSap(badApri, { po })).toThrow(/Invalid APRI base line lineage/);
  });

  it('allows legitimate partial draws of the same SAP PO base line', () => {
    const po = {
      sapPODocEntry: 10,
      lines: [{ _id: '0', itemCode: 'A', quantity: 100, sapPOLineNum: 0 }],
    };
    const apri = {
      relatedSAPPODocEntry: 10,
      lines: [
        { relatedPOLineId: '0', relatedPOLineNum: 0, itemCode: 'A', quantity: 40 },
        { relatedPOLineId: '0', relatedPOLineNum: 0, itemCode: 'A', quantity: 30 },
      ],
    };
    expect(() => assertApriBaseLineLineage(apri, po)).not.toThrow();
  });

  it('applySapPoLineNumsFromDocumentLines uses order, not ItemCode uniqueness', () => {
    const portalLines = [
      { itemCode: 'ITM0001524', quantity: 5305, sapPRBaseLine: 0 },
      { itemCode: 'ITM0001524', quantity: 2000, sapPRBaseLine: 0 },
    ];
    const sapLines = [
      { ItemCode: 'ITM0001524', LineNum: 0 },
      { ItemCode: 'ITM0001524', LineNum: 1 },
    ];
    const out = applySapPoLineNumsFromDocumentLines(portalLines, sapLines);
    expect(out.map((l) => l.sapPOLineNum)).toEqual([0, 1]);
  });

  it('never resolves from sapPRBaseLine alone', () => {
    const po = {
      lines: [{ itemCode: 'X', quantity: 1, sapPRBaseLine: 99 }],
      sapResponse: null,
    };
    expect(resolvePoSapLineNum(po, po.lines[0], 0)).toBeNull();
  });
});
