import {
  getWarehouses as slGetWarehouses,
  getProjects as slGetProjects,
  getCostCenters as slGetCostCenters,
  getDimensions as slGetDimensions,
} from '@/lib/sapServiceLayer.js';
import { searchVendors as hanaSearchVendors } from '@/lib/sapHana.js';
import { getLookupCache, setLookupCache } from '@/lib/sapLookupCache.js';
import {
  isSapAllCurrenciesToken,
  normalizeCurrencyCode,
} from '@/lib/sap/currencyTokens.js';

const DEFAULT_LIMIT = 20;

/** SAP dimension name to show in Contract lookup (DistributionRules.InWhichDimension). */
export function resolveCostCenterDimensionFilterName() {
  return (process.env.SAP_COST_CENTER_DIMENSION || 'Contract').trim() || 'Contract';
}

/** Optional numeric override when Dimensions master data is unavailable. */
export function resolveCostCenterDimensionCodeOverride() {
  const raw = (process.env.SAP_COST_CENTER_DIMENSION_CODE || '').trim();
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function slRows(payload) {
  if (Array.isArray(payload?.value)) return payload.value;
  if (Array.isArray(payload)) return payload;
  return [];
}

function filterByQuery(rows, query, fields, limit = DEFAULT_LIMIT) {
  const q = (query || '').trim().toLowerCase();
  if (!q) return rows.slice(0, limit);
  return rows
    .filter((row) =>
      fields.some((field) => String(row[field] ?? '').toLowerCase().includes(q)),
    )
    .slice(0, limit);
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
  const value = row.FactorCode || row.code;
  const label = row.FactorDescription || row.name;
  return {
    value,
    label,
    code: value,
    name: label,
    dimension: row.InWhichDimension ?? row.dimension,
  };
}

export function mapDimensionRow(row) {
  const code = Number(row.DimensionCode ?? row.DimCode ?? row.code);
  const name = String(
    row.DimensionDescription ?? row.DimensionName ?? row.Name ?? row.name ?? '',
  ).trim();
  return {
    code: Number.isFinite(code) ? code : null,
    name,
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

/**
 * Resolve SAP dimension number for a dimension name (e.g. "Contract" → 2).
 * Falls back to null when Dimensions API has no match.
 */
export async function resolveDimensionCodeByName(dimensionName) {
  const wanted = String(dimensionName || '').trim().toLowerCase();
  if (!wanted) return null;

  try {
    const rows = await loadCachedList('sap:dimensions', slGetDimensions);
    const mapped = rows.map(mapDimensionRow).filter((r) => r.code != null && r.name);
    const match = mapped.find((r) => r.name.toLowerCase() === wanted);
    return match?.code ?? null;
  } catch (err) {
    console.warn('[sapLookups] Failed to load SAP Dimensions:', err?.message || err);
    return null;
  }
}

/** Search vendors from SAP HANA OCRD (suppliers only). */
export async function searchSapVendors(query, limit = DEFAULT_LIMIT, page = 1) {
  const result = await hanaSearchVendors(query, { limit, page });
  return {
    items: result.items.map(mapHanaVendorRow).filter((r) => r.cardCode),
    pagination: result.pagination,
  };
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
 * Cost centers / distribution rules for the Contract dimension only (UI label: Contract).
 * Override dimension name with SAP_COST_CENTER_DIMENSION (default: Contract).
 */
export async function searchSapCostCenters(query, limit = DEFAULT_LIMIT, options = {}) {
  const dimensionName = options.dimensionName || resolveCostCenterDimensionFilterName();
  let dimensionCode =
    options.dimensionCode != null
      ? Number(options.dimensionCode)
      : await resolveDimensionCodeByName(dimensionName);

  if (dimensionCode == null || !Number.isFinite(dimensionCode)) {
    dimensionCode = resolveCostCenterDimensionCodeOverride();
  }

  const rows = await loadCachedList('sap:cost-centers', slGetCostCenters);
  let mapped = rows.map(mapCostCenterRow).filter((r) => r.code);

  if (dimensionCode != null && Number.isFinite(dimensionCode)) {
    mapped = mapped.filter((r) => Number(r.dimension) === Number(dimensionCode));
  } else {
    console.warn(
      `[sapLookups] Dimension "${dimensionName}" not found; returning no cost centers until Dimensions resolve.`,
    );
    mapped = [];
  }

  return filterByQuery(mapped, query, ['value', 'label', 'code', 'name'], limit);
}
