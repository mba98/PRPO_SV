import { getPurchaseOrder } from '@/lib/sapServiceLayer.js';

export const UNABLE_TO_RESOLVE_SAP_PO_BASE_LINE =
  'unable to resolve SAP PO base line safely';

/**
 * Map portal PO lines to SAP DocumentLines by submission order.
 * Order is the contract: standalone PO payload is built as
 * `(po.lines || []).map(...)` and SAP assigns LineNum 0..n-1 in that order.
 * ItemCode is only a confirmation check, never the primary match key.
 */
export function applySapPoLineNumsFromDocumentLines(portalLines, sapDocumentLines) {
  if (!Array.isArray(portalLines) || !Array.isArray(sapDocumentLines)) {
    throw new Error(UNABLE_TO_RESOLVE_SAP_PO_BASE_LINE);
  }
  if (portalLines.length !== sapDocumentLines.length) {
    throw new Error(UNABLE_TO_RESOLVE_SAP_PO_BASE_LINE);
  }

  return portalLines.map((line, idx) => {
    const base = typeof line?.toObject === 'function' ? line.toObject() : { ...line };
    const sapLine = sapDocumentLines[idx];
    if (sapLine?.LineNum == null || !Number.isFinite(Number(sapLine.LineNum))) {
      throw new Error(UNABLE_TO_RESOLVE_SAP_PO_BASE_LINE);
    }
    if (
      sapLine.ItemCode &&
      base.itemCode &&
      String(sapLine.ItemCode) !== String(base.itemCode)
    ) {
      throw new Error(UNABLE_TO_RESOLVE_SAP_PO_BASE_LINE);
    }
    return {
      ...base,
      sapPOLineNum: Number(sapLine.LineNum),
    };
  });
}

/**
 * Resolve actual SAP PO LineNum for one portal PO line.
 * Never uses sapPRBaseLine. Never matches by ItemCode alone.
 */
export function resolvePoSapLineNum(po, line, lineIndex) {
  if (line?.sapPOLineNum != null && Number.isFinite(Number(line.sapPOLineNum))) {
    return Number(line.sapPOLineNum);
  }

  const sapLines = po?.sapResponse?.DocumentLines;
  const portalLines = po?.lines || [];
  if (!Array.isArray(sapLines) || sapLines.length !== portalLines.length) {
    return null;
  }
  if (lineIndex == null || lineIndex < 0 || lineIndex >= sapLines.length) {
    return null;
  }

  const sapLine = sapLines[lineIndex];
  if (sapLine?.LineNum == null || !Number.isFinite(Number(sapLine.LineNum))) {
    return null;
  }
  if (
    sapLine.ItemCode &&
    line?.itemCode &&
    String(sapLine.ItemCode) !== String(line.itemCode)
  ) {
    return null;
  }
  return Number(sapLine.LineNum);
}

function allLinesHaveSapPoLineNum(lines) {
  return (
    Array.isArray(lines) &&
    lines.length > 0 &&
    lines.every((l) => l?.sapPOLineNum != null && Number.isFinite(Number(l.sapPOLineNum)))
  );
}

/**
 * Ensure every portal PO line has sapPOLineNum.
 * 1) already persisted
 * 2) unambiguous from stored sapResponse DocumentLines (order + ItemCode confirm)
 * 3) read-only GET PurchaseOrders(DocEntry)
 * Never falls back to sapPRBaseLine.
 */
export async function ensurePoSapLineNums(po, { persist } = {}) {
  if (!po?.lines?.length) {
    throw new Error(UNABLE_TO_RESOLVE_SAP_PO_BASE_LINE);
  }

  if (allLinesHaveSapPoLineNum(po.lines)) {
    return {
      lines: po.lines.map((l) => (typeof l?.toObject === 'function' ? l.toObject() : { ...l })),
      hydrated: false,
    };
  }

  let sapDocumentLines = po?.sapResponse?.DocumentLines;
  let usedGet = false;

  const canUseStored =
    Array.isArray(sapDocumentLines) && sapDocumentLines.length === po.lines.length;

  if (!canUseStored) {
    if (po.sapPODocEntry == null) {
      throw new Error(UNABLE_TO_RESOLVE_SAP_PO_BASE_LINE);
    }
    const remote = await getPurchaseOrder(po.sapPODocEntry);
    sapDocumentLines = remote?.DocumentLines;
    usedGet = true;
    if (!Array.isArray(sapDocumentLines) || sapDocumentLines.length !== po.lines.length) {
      throw new Error(UNABLE_TO_RESOLVE_SAP_PO_BASE_LINE);
    }
  }

  const lines = applySapPoLineNumsFromDocumentLines(po.lines, sapDocumentLines);

  if (typeof persist === 'function') {
    await persist(lines, { usedGet, sapDocumentLines });
  }

  return { lines, hydrated: true, usedGet };
}
