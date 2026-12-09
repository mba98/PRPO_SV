import { withAuth } from '@/lib/auth';
import { getSapItemDetails } from '@/lib/sapItems.js';
import { jsonSuccess, jsonError } from '@/lib/apiHelpers';
import { sapLookupFailureResponse } from '@/lib/sapLookupApi';
import { userCanViewItemCost } from '@/lib/itemPrices.js';

const PERMS = ['pr.create', 'items.create', 'pr.approve.whs', 'po.create', 'view.all'];

async function getHandler(_request, { params }, user) {
  try {
    const item = await getSapItemDetails(params.itemCode, {
      canViewItemCost: userCanViewItemCost(user),
    });
    if (!item) {
      return jsonError('Item not found', 'NOT_FOUND', 404);
    }
    return jsonSuccess(item);
  } catch (err) {
    const clientMessage = err?.message || 'Failed to load item details';
    return sapLookupFailureResponse('sap/items/details', err, clientMessage);
  }
}

export const GET = withAuth(getHandler, PERMS);
