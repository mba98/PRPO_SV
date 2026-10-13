/**
 * SAP B1 employee / user code for Purchase Request "Requester".
 *
 * Precedence for SAP PR creation (via getSapPrSettings + mapPrToSap):
 * 1. user.sapRequesterCode on the PR requester
 * 2. Explicit config: SAP_REQUESTER_CODE_REQUESTER, DEFAULT_SAP_REQUESTER_CODE,
 *    or system_settings key sap_default_requester
 * 3. Otherwise fail validation before calling SAP
 *
 * Do not invent a portal username or hardcode a convenience code such as "manager".
 * "manager" is a known Postman example SAP employee code only when explicitly configured.
 */
export function resolveDefaultSapRequesterCode() {
  const fromRequester = process.env.SAP_REQUESTER_CODE_REQUESTER?.trim();
  if (fromRequester) return fromRequester;

  const fromDefault = process.env.DEFAULT_SAP_REQUESTER_CODE?.trim();
  if (fromDefault) return fromDefault;

  return null;
}
