import { withAuth } from '@/lib/auth';
import { jsonSuccess, jsonValidation } from '@/lib/apiHelpers';
import { sapLookupFailureResponse } from '@/lib/sapLookupApi';
import { parseItemPriceInfoQuery } from '@/lib/validators/sapLookup';
import { getItemPriceInfo } from '@/lib/itemPriceInfoService.js';
import { ITEM_COST_VIEW_PERMISSION, userCanViewItemCost } from '@/lib/itemPrices.js';

/** PR/PO form users (price warning) and Item Cost viewers (PR/PO detail pages). */
const PERMS = ['pr.create', 'pr.edit', 'po.create', 'po.edit', ITEM_COST_VIEW_PERMISSION];

async function getHandler(request, _context, user) {
  const parsed = parseItemPriceInfoQuery(new URL(request.url).searchParams);
  if (!parsed.success) {
    return jsonValidation(parsed.error);
  }
  try {
    const data = await getItemPriceInfo(parsed.data.codes, {
      canViewItemCost: userCanViewItemCost(user),
    });
    return jsonSuccess(data);
  } catch (err) {
    return sapLookupFailureResponse('sap/items/price-info', err, 'Failed to load item prices');
  }
}

export const GET = withAuth(getHandler, PERMS);
