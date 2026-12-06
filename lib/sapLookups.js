import {
  getWarehouses as slGetWarehouses,
  getProjects as slGetProjects,
} from '@/lib/sapServiceLayer.js';
import {
  searchVendors as hanaSearchVendors,
  listContractCenters as hanaListContractCenters,
  getVendorNamesByCodes as hanaGetVendorNamesByCodes,
} from '@/lib/sapHana.js';
import { getLookupCache, setLookupCache } from '@/lib/sapLookupCache.js';
import {
  isSapAllCurrenciesToken,
  normalizeCurrencyCode,
} from '@/lib/sap/currencyTokens.js';

const DEFAULT_LIMIT = 20;
const CONTRACT_LOOKUP_LIMIT = 2000;

/** DimCode for Contract cost centers in OPRC (default 1). */
export function resolveContractDimCode() {
  const raw = (
    process.env.SAP_CONTRACT_DIM_CODE ||
    process.env.SAP_COST_CENTER_DIMENSION_CODE ||
    '1'
  ).trim();
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : 1;
}

function slRows(payload) {
  if (Array.isArray(payload?.value)) return payload.value;
  if (Array.isArray(payload)) return payload;
  return [];
}

function filterByQuery(rows, query, fields, limit = DEFAULT_LIMIT) {
  const q = (query || '').trim().toLowerCase();
  const capped = Math.min(Math.max(1, Number(limit) || DEFAULT_LIMIT), 5000);
  if (!q) return rows.slice(0, capped);
  return rows
    .filter((row) =>
      fields.some((field) => String(row[field] ?? '').toLowerCase().includes(q)),
    )
    .slice(0, capped);
}

function resolveVendorListCurrency(raw) {
  if (!raw) return undefined;
  if (isSapAllCurrenciesToken(raw)) return undefined;
  return normalizeCurrencyCode(raw) || undefined;
}

export function mapHanaVendorRow(row) {
  const vendorCode = row.vendorCode || row.cardCode;
  const vendorName = row.vendorName || row.cardName;
  return {
    vendorCode,
    vendorName,
    foreignName: row.foreignName || undefined,
    cardCode: vendorCode,
    cardName: vendorName,
    currency: resolveVendorListCurrency(row.currency),
    phone: row.phone,
    email: row.email,
  };
}

export function mapVendorRow(row) {
  const raw =
    row.Currency ||
    row.CardCurrency ||
    row.DocCurrency ||
    row.currency ||
    row.cardCurrency;
  return {
    cardCode: row.CardCode || row.cardCode || row.vendorCode,
    cardName: row.CardName || row.cardName || row.vendorName,
    currency: resolveVendorListCurrency(raw),
    phone: row.Phone1 || row.phone,
    email: row.E_Mail || row.EmailAddress || row.email,
  };
}

export function mapWarehouseRow(row) {
  const value = row.value ?? row.WarehouseCode ?? row.WhsCode ?? row.warehouseCode;
  const label = row.label ?? row.WarehouseName ?? row.WhsName ?? row.warehouseName;
  return {
    value,
    label,
    code: row.code ?? value,
    warehouseCode: value,
    warehouseName: label,
  };
}

export function mapProjectRow(row) {
  const value = row.Code || row.projectCode;
  const label = row.Name || row.projectName;
  return {
    value,
    label,
    code: value,
    projectCode: value,
    projectName: label,
  };
}

export function mapCostCenterRow(row) {
  const value = row.FactorCode || row.PrcCode || row.code;
  const label = row.FactorDescription || row.PrcName || row.name;
  return {
    value,
    label,
    code: value,
    name: label,
    dimension: row.InWhichDimension ?? row.DimCode ?? row.dimension,
  };
}

export function mapOprcContractRow(row) {
  const value = row.code || row.PrcCode;
  const label = row.name || row.PrcName || '';
  return {
    value,
    label,
    code: value,
    name: label,
    dimension: row.dimension ?? row.DimCode ?? 1,
  };
}

async function loadCachedList(cacheKey, loader) {
  const cached = getLookupCache(cacheKey);
  if (cached) return cached;
  const raw = await loader();
  const rows = slRows(raw);
  setLookupCache(cacheKey, rows);
  return rows;
}

/** Search vendors from SAP HANA OCRD (suppliers only). */
export async function searchSapVendors(query, limit = DEFAULT_LIMIT, page = 1) {
  const result = await hanaSearchVendors(query, { limit, page });
  return {
    items: result.items.map(mapHanaVendorRow).filter((r) => r.cardCode),
    pagination: result.pagination,
  };
}

/**
 * Batch-resolve vendor CardNames for display enrichment.
 * Fails soft (empty map) so list/detail APIs stay available if HANA is down.
 * @param {Iterable<string>} codes
 * @returns {Promise<Map<string, string>>}
 */
export async function resolveVendorNameMap(codes) {
  const list = [...(codes || [])].map((c) => String(c || '').trim()).filter(Boolean);
  if (!list.length) return new Map();
  try {
    return await hanaGetVendorNamesByCodes(list);
  } catch (err) {
    console.warn('[vendor-names] batch resolve failed:', err?.message || err);
    return new Map();
  }
}

export async function searchSapWarehouses(query, limit = DEFAULT_LIMIT) {
  const rows = await loadCachedList('sap:warehouses', slGetWarehouses);
  const mapped = rows.map(mapWarehouseRow).filter((r) => r.warehouseCode);
  return filterByQuery(mapped, query, ['value', 'label', 'code', 'warehouseCode', 'warehouseName'], limit);
}

export async function searchSapProjects(query, limit = DEFAULT_LIMIT) {
  const rows = await loadCachedList('sap:projects', slGetProjects);
  const mapped = rows.map(mapProjectRow).filter((r) => r.projectCode);
  return filterByQuery(mapped, query, ['value', 'label', 'code', 'projectCode', 'projectName'], limit);
}

/**
 * Contract lookup via HANA OPRC:
 *   SELECT PrcCode, PrcName FROM OPRC
 *   WHERE DimCode = 1 AND Active = 'Y' AND PrcCode <> 'Centr_z'
 */
export async function searchSapCostCenters(query, limit = CONTRACT_LOOKUP_LIMIT, options = {}) {
  const dimCode = options.dimCode != null ? Number(options.dimCode) : resolveContractDimCode();
  const fetchLimit = Math.min(
    Math.max(Number(limit) || CONTRACT_LOOKUP_LIMIT, 1),
    5000,
  );
  const cacheKey = `hana:oprc-contracts:dim${dimCode}`;

  let rows = getLookupCache(cacheKey);
  if (!rows) {
    rows = await hanaListContractCenters({ dimCode, limit: Math.max(fetchLimit, CONTRACT_LOOKUP_LIMIT) });
    setLookupCache(cacheKey, rows);
  }

  const mapped = (rows || []).map(mapOprcContractRow).filter((r) => r.code);
  return filterByQuery(mapped, query, ['value', 'label', 'code', 'name'], fetchLimit);
}
