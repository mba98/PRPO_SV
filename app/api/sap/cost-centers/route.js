import { withAuth } from '@/lib/auth';
import { searchSapCostCenters } from '@/lib/sapLookups.js';
import { jsonSuccessCached } from '@/lib/apiHelpers';
import { sapLookupFailureResponse } from '@/lib/sapLookupApi';
import { z } from 'zod';

const PERMS = ['pr.create', 'pr.approve.whs', 'pr.approve.pm', 'po.create', 'view.all'];

/** Contract lookup needs a high ceiling so all OPRC rows can load. */
const contractLookupQuerySchema = z.object({
  query: z.string().max(200).optional().default(''),
  limit: z.coerce.number().int().min(1).max(5000).optional().default(2000),
});

async function getHandler(request) {
  try {
    const { searchParams } = new URL(request.url);
    const { query, limit } = contractLookupQuerySchema.parse({
      query: searchParams.get('query') ?? '',
      limit: searchParams.get('limit') ?? undefined,
    });
    const items = await searchSapCostCenters(query, limit);
    return jsonSuccessCached(items);
  } catch (err) {
    return sapLookupFailureResponse('sap/cost-centers', err, 'Failed to load cost centers');
  }
}

export const GET = withAuth(getHandler, PERMS);
