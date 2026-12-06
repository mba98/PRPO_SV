import { resolveVendorNameMap } from '@/lib/sapLookups.js';
import { attachLineVendorNames, attachVendorNames } from '@/lib/vendorDisplay.js';

/**
 * Enrich documents that expose a header `vendor` CardCode with `vendorName`.
 * One batch HANA lookup for the whole page — never N+1.
 */
export async function enrichDocumentsWithVendorNames(items) {
  if (!Array.isArray(items) || !items.length) return items || [];
  const codes = items.map((item) => item?.vendor).filter(Boolean);
  const map = await resolveVendorNameMap(codes);
  return attachVendorNames(items, map);
}

/**
 * Enrich a single document header vendorName.
 */
export async function enrichDocumentWithVendorName(doc) {
  if (!doc) return doc;
  const [enriched] = await enrichDocumentsWithVendorNames([doc]);
  return enriched;
}

/**
 * Enrich PR lines (and related PO vendor fields) with vendorName.
 */
export async function enrichPrDetailVendorNames(pr, relatedOrders = []) {
  if (!pr) return { pr, relatedOrders };
  const lineCodes = (pr.lines || []).map((l) => l?.vendor).filter(Boolean);
  const orderCodes = (relatedOrders || []).map((o) => o?.vendor).filter(Boolean);
  const map = await resolveVendorNameMap([...lineCodes, ...orderCodes]);
  return {
    pr: {
      ...pr,
      lines: attachLineVendorNames(pr.lines || [], map),
    },
    relatedOrders: attachVendorNames(relatedOrders || [], map),
  };
}
