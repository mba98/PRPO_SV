import { z } from 'zod';
import { ITEM_PRICE_INFO_MAX_CODES } from '@/lib/itemPrices.js';

export const sapLookupQuerySchema = z.object({
  query: z.string().max(200).optional().default(''),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
  page: z.coerce.number().int().min(1).optional().default(1),
});

export function parseSapLookupQuery(searchParams) {
  return sapLookupQuerySchema.parse({
    query: searchParams.get('query') ?? '',
    limit: searchParams.get('limit') ?? undefined,
    page: searchParams.get('page') ?? undefined,
  });
}

export const itemCreationLookupQuerySchema = z.object({
  query: z.string().max(200).optional().default(''),
  limit: z.coerce.number().int().min(1).max(50).optional().default(20),
});

export function parseItemCreationLookupQuery(searchParams) {
  return itemCreationLookupQuerySchema.parse({
    query: searchParams.get('query') ?? '',
    limit: searchParams.get('limit') ?? undefined,
  });
}

/** `codes` = comma-separated SAP item codes (deduplicated). */
export const itemPriceInfoQuerySchema = z.object({
  codes: z
    .string()
    .max(6000)
    .transform((value) => [
      ...new Set(
        value
          .split(',')
          .map((code) => code.trim())
          .filter(Boolean),
      ),
    ])
    .pipe(
      z
        .array(z.string().max(50))
        .min(1, 'At least one item code is required')
        .max(ITEM_PRICE_INFO_MAX_CODES, `At most ${ITEM_PRICE_INFO_MAX_CODES} item codes`),
    ),
});

export function parseItemPriceInfoQuery(searchParams) {
  return itemPriceInfoQuerySchema.safeParse({ codes: searchParams.get('codes') ?? '' });
}
