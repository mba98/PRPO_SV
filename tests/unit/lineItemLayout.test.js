import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LINE_AMOUNT_FIELDS, LINE_CARD, LINE_FIELDS, LINE_FIELD_LABEL } from '@/lib/lineItemLayout';

const read = (rel) => fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');

const FORMS = [
  'components/purchase-requests/PrCreateForm.jsx',
  'components/purchase-requests/PrEditForm.jsx',
  'components/purchase-orders/PoBusinessFields.jsx',
];
const DETAIL_VIEWS = [
  'components/purchase-requests/PrDetailView.jsx',
  'components/purchase-orders/PoDetailView.jsx',
];

describe('PR/PO line item layout', () => {
  it('lays line fields out by the card width, not fixed screen-wide columns', () => {
    const css = read('app/globals.css');
    expect(LINE_CARD).toBe('line-card');
    expect(LINE_FIELDS).toBe('line-fields');
    expect(LINE_AMOUNT_FIELDS).toContain('line-fields--amounts');
    expect(LINE_FIELD_LABEL).toContain('truncate');
    expect(css).toMatch(/\.line-card\s*\{\s*container-type: inline-size;/);
    expect(css).toContain('@container (min-width: 56rem)');
    expect(css).toContain('grid-template-columns: minmax(0, 1fr);');
  });

  it.each(FORMS)('%s uses the shared two-row line layout', (file) => {
    const src = read(file);
    expect(src).toContain('LINE_CARD');
    expect(src).toContain('className={LINE_FIELDS}');
    expect(src).toContain('className={LINE_AMOUNT_FIELDS}');
    expect(src).not.toMatch(/LINE_GRID|lg:grid-cols-\[/);
    expect(src).not.toContain('min-w-[20rem]');
  });

  it.each(FORMS)('%s shows the Item Cost field only to allowed users', (file) => {
    const src = read(file);
    expect(src).toContain('const canViewItemCost = userCanViewItemCost(currentUser);');
    expect(src).toMatch(/\{canViewItemCost && \(\s*<FormField>[\s\S]*?<LineItemCost/);
    expect(src).toContain('<LinePriceWarning');
  });

  it.each(DETAIL_VIEWS)('%s shows the Item Cost column only to allowed users', (file) => {
    const src = read(file);
    expect(src).toMatch(/\{canViewItemCost && \(\s*<th[^>]*>\{itemCostLabel\}<\/th>/);
    expect(src).toMatch(/\{canViewItemCost && \(\s*<td[\s\S]*?formatItemCost/);
    expect(src).toContain('enabled: canViewItemCost');
  });
});
