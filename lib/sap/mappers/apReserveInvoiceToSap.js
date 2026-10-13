import { toSapDate } from '@/lib/dateUtils.js';
import {
  isUsdPoCurrency,
  normalizePoDocCurrency,
  normalizePoDocRateForStorage,
} from '@/lib/poCurrency.js';
import {
  resolveDefaultPoDocCurrency,
  resolveDefaultPoDocRate,
} from '@/lib/sap/sapPoConfig.js';
import {
  UNABLE_TO_RESOLVE_SAP_PO_BASE_LINE,
  resolvePoSapLineNum,
} from '@/lib/sap/poSapLineNums.js';

export const SAP_PO_BASE_TYPE = 22;

export { resolvePoSapLineNum, UNABLE_TO_RESOLVE_SAP_PO_BASE_LINE };

/**
 * Build APRI lines with required PO base references.
 * Item / warehouse / price are kept for portal display only — SAP receives
 * only Base* + Quantity (see mapApReserveInvoiceToSap).
 *
 * relatedPOLineNum is always the actual SAP PO LineNum (via sapPOLineNum /
 * unambiguous sapResponse order). Never sapPRBaseLine.
 */
export function buildApriLinesFromPo(po) {
  const portalLines = po.lines || [];
  if (!portalLines.length) {
    throw new Error(UNABLE_TO_RESOLVE_SAP_PO_BASE_LINE);
  }

  const lines = [];
  for (let idx = 0; idx < portalLines.length; idx += 1) {
    const line = portalLines[idx];
    const relatedPOLineNum = resolvePoSapLineNum(po, line, idx);
    if (relatedPOLineNum == null) {
      throw new Error(UNABLE_TO_RESOLVE_SAP_PO_BASE_LINE);
    }
    lines.push({
      relatedPOLineId: line._id,
      relatedPOLineNum,
      itemCode: line.itemCode,
      itemName: line.itemName,
      quantity: line.quantity,
      uom: line.uom,
      warehouseCode: line.warehouseCode || po.warehouse,
      projectCode: line.projectCode || po.project,
      costCenter: line.costCenter,
      unitPrice: line.unitPrice,
      lineTotal: line.lineTotal,
      remarks: line.remarks,
    });
  }
  return lines;
}

/**
 * Detect incorrect duplicate BaseLine lineage (e.g. historical 0,0,2,3,4)
 * while allowing legitimate partial draws of the same SAP PO line.
 */
export function assertApriBaseLineLineage(apri, po) {
  const baseEntry = apri?.relatedSAPPODocEntry;
  if (baseEntry == null) {
    throw new Error('Related SAP PO DocEntry is required');
  }

  const apriLines = apri.lines || [];
  if (!apriLines.length) {
    throw new Error('At least one line with valid PO base reference is required');
  }

  const byBaseLine = new Map();
  for (const line of apriLines) {
    if (line.relatedPOLineNum == null || !Number.isFinite(Number(line.relatedPOLineNum))) {
      throw new Error(UNABLE_TO_RESOLVE_SAP_PO_BASE_LINE);
    }
    const key = Number(line.relatedPOLineNum);
    if (!byBaseLine.has(key)) byBaseLine.set(key, []);
    byBaseLine.get(key).push(line);
  }

  if (!po?.lines?.length) {
    return;
  }

  const poBySapLineNum = new Map();
  (po.lines || []).forEach((poLine, idx) => {
    const sapLineNum = resolvePoSapLineNum(po, poLine, idx);
    if (sapLineNum != null) {
      poBySapLineNum.set(Number(sapLineNum), poLine);
    }
  });

  for (const [baseLine, group] of byBaseLine.entries()) {
    const poLine = poBySapLineNum.get(baseLine);
    if (!poLine) {
      throw new Error(
        `${UNABLE_TO_RESOLVE_SAP_PO_BASE_LINE}: BaseLine ${baseLine} is not a SAP PO line`,
      );
    }

    const itemCodes = new Set(group.map((l) => l.itemCode).filter(Boolean));
    if (itemCodes.size > 1) {
      throw new Error(
        `Invalid APRI base line lineage: BaseLine ${baseLine} references multiple ItemCodes`,
      );
    }
    if (group[0].itemCode && poLine.itemCode && group[0].itemCode !== poLine.itemCode) {
      throw new Error(
        `Invalid APRI base line lineage: BaseLine ${baseLine} ItemCode mismatch`,
      );
    }

    const sumQty = group.reduce((sum, l) => sum + Number(l.quantity || 0), 0);
    const poQty = Number(poLine.quantity || 0);
    if (sumQty > poQty + 1e-9) {
      throw new Error(
        `Invalid APRI base line lineage: BaseLine ${baseLine} quantity ${sumQty} exceeds PO line quantity ${poQty}`,
      );
    }
  }

  // Distinct portal PO lines must not collapse onto one BaseLine when their
  // persisted SAP LineNums differ (the APRI-20261012-0021 failure mode).
  if (po.lines.length === apriLines.length) {
    const expected = po.lines.map((poLine, idx) => resolvePoSapLineNum(po, poLine, idx));
    if (expected.every((n) => n != null)) {
      const actual = apriLines.map((l) => Number(l.relatedPOLineNum));
      const expectedNums = expected.map(Number);
      if (actual.join(',') !== expectedNums.join(',')) {
        throw new Error(
          `Invalid APRI base line lineage: expected BaseLines [${expectedNums.join(',')}] but got [${actual.join(',')}]`,
        );
      }
    }
  }
}

function resolveDocCurrency(apri, options) {
  return normalizePoDocCurrency(
    apri.docCurrency || options.docCurrency,
    resolveDefaultPoDocCurrency(),
  );
}

/**
 * DocRate is only for USD (foreign currency). IQD local-currency APRI must not send DocRate
 * or SAP may treat FC amount fields incorrectly (Amount FC "From" validation with currency code).
 */
function resolveDocRate(apri, options) {
  const docCurrency = resolveDocCurrency(apri, options);
  if (!isUsdPoCurrency(docCurrency)) return null;
  const stored = normalizePoDocRateForStorage(docCurrency, apri.docRate ?? options.docRate);
  if (stored != null) return stored;
  const fallback = resolveDefaultPoDocRate();
  return fallback != null && fallback > 0 ? fallback : null;
}

/** Guard: currency codes must not appear in numeric SAP amount fields. */
export function assertApriSapPayloadNumericFields(payload) {
  const currencyCodes = new Set(['USD', 'IQD']);
  const numericHeaderKeys = ['DocRate'];
  for (const key of numericHeaderKeys) {
    const val = payload[key];
    if (val != null && typeof val === 'string' && currencyCodes.has(val.trim().toUpperCase())) {
      throw new Error(`SAP APRI payload field ${key} must be numeric, not currency code`);
    }
  }
  for (const line of payload.DocumentLines || []) {
    for (const [key, val] of Object.entries(line)) {
      if (key === 'Quantity' && typeof val !== 'number') {
        throw new Error(`SAP APRI line ${key} must be numeric`);
      }
      if (
        typeof val === 'string' &&
        currencyCodes.has(val.trim().toUpperCase()) &&
        key !== 'Currency'
      ) {
        throw new Error(`SAP APRI line field ${key} must not be a currency code`);
      }
    }
  }
}

function resolveComments(apri) {
  const remarks = apri.remarks?.trim();
  if (remarks) return remarks;
  const ref = apri.relatedSAPPODocNum || apri.relatedPONumber;
  return ref ? `AP Reserve Invoice based on PO ${ref}` : 'AP Reserve Invoice';
}

/**
 * MongoDB APReserveInvoice → SAP Service Layer /PurchaseInvoices (reserve).
 *
 * Postman-confirmed payload shape:
 *   { CardCode, DocDate, DocDueDate, TaxDate, DocCurrency, DocRate,
 *     ReserveInvoice: "tYES", Comments,
 *     DocumentLines: [{ BaseType: 22, BaseEntry, BaseLine, Quantity }] }
 *
 * ItemCode / WarehouseCode / UoMCode / Currency / Rate are deliberately
 * omitted on lines — SAP copies them from the referenced PO line and any
 * mismatch triggers exchange-rate or pricing errors.
 */
export function mapApReserveInvoiceToSap(apri, options = {}) {
  const baseEntry = apri.relatedSAPPODocEntry;
  if (baseEntry == null) {
    throw new Error('Related SAP PO DocEntry is required');
  }

  if (options.po) {
    assertApriBaseLineLineage(apri, options.po);
  }

  const documentLines = (apri.lines || []).map((line) => {
    if (line.relatedPOLineNum == null) {
      throw new Error(
        `Line ${line.itemCode || ''} is missing valid PO base reference`,
      );
    }
    return {
      BaseType: SAP_PO_BASE_TYPE,
      BaseEntry: baseEntry,
      BaseLine: line.relatedPOLineNum,
      Quantity: Number(line.quantity),
    };
  });

  if (!documentLines.length) {
    throw new Error('At least one line with valid PO base reference is required');
  }

  const docDate = toSapDate(apri.documentDate || apri.postingDate);
  const docDueDate = toSapDate(
    apri.dueDate || apri.documentDate || apri.postingDate,
  );
  const taxDate = toSapDate(
    apri.taxDate || apri.documentDate || apri.postingDate,
  );

  const payload = {
    CardCode: apri.vendor,
    DocDate: docDate,
    DocDueDate: docDueDate,
    TaxDate: taxDate,
    DocCurrency: resolveDocCurrency(apri, options),
    ReserveInvoice: 'tYES',
    Comments: resolveComments(apri),
    DocumentLines: documentLines,
  };

  const docRate = resolveDocRate(apri, options);
  if (docRate != null) {
    payload.DocRate = docRate;
  }

  assertApriSapPayloadNumericFields(payload);
  return payload;
}
