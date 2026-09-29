import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveMatchedOptionDisplay } from '@/components/lookups/SearchableLookup.jsx';
import { formatContractOption } from '@/components/lookups/CostCenterSelect.jsx';

const KUT_ROWS = [
  {
    value: 'KUT001',
    label: 'Living/Prod Street Light',
    code: 'KUT001',
    name: 'Living/Prod Street Light',
    dimension: 1,
  },
  {
    value: 'KUT002',
    label: '1600 kVA Substation',
    code: 'KUT002',
    name: '1600 kVA Substation',
    dimension: 1,
  },
];

describe('Contract label resolution (edit/reload)', () => {
  it('resolves KUT001 code-only form state to PrcName for display', () => {
    const resolved = resolveMatchedOptionDisplay({
      rows: KUT_ROWS,
      value: 'KUT001',
      label: '',
      formatOption: formatContractOption,
    });
    expect(resolved).toEqual({
      matched: true,
      display: 'Living/Prod Street Light',
      shouldApply: true,
      code: 'KUT001',
    });
  });

  it('also applies when parent incorrectly seeded label as the code', () => {
    const resolved = resolveMatchedOptionDisplay({
      rows: KUT_ROWS,
      value: 'KUT001',
      label: 'KUT001',
      formatOption: formatContractOption,
    });
    expect(resolved.shouldApply).toBe(true);
    expect(resolved.display).toBe('Living/Prod Street Light');
    expect(resolved.code).toBe('KUT001');
  });

  it('keeps technical code unchanged after resolution (form state shape)', () => {
    const before = { costCenter: 'KUT001', costCenterLabel: '' };
    const resolved = resolveMatchedOptionDisplay({
      rows: KUT_ROWS,
      value: before.costCenter,
      label: before.costCenterLabel,
      formatOption: formatContractOption,
    });
    const after = {
      costCenter: before.costCenter,
      costCenterLabel: resolved.shouldApply ? resolved.display : before.costCenterLabel,
    };
    expect(after.costCenter).toBe('KUT001');
    expect(after.costCenterLabel).toBe('Living/Prod Street Light');
  });

  it('does not overwrite an already-resolved distinct description', () => {
    const resolved = resolveMatchedOptionDisplay({
      rows: KUT_ROWS,
      value: 'KUT001',
      label: 'Living/Prod Street Light',
      formatOption: formatContractOption,
    });
    expect(resolved.matched).toBe(true);
    expect(resolved.shouldApply).toBe(false);
  });

  it('falls back safely when code is missing from lookup', () => {
    const resolved = resolveMatchedOptionDisplay({
      rows: KUT_ROWS,
      value: 'KUT999',
      label: '',
      formatOption: formatContractOption,
    });
    expect(resolved.matched).toBe(false);
    expect(resolved.shouldApply).toBe(false);
    const form = { costCenter: 'KUT999', costCenterLabel: '' };
    expect(form.costCenter).toBe('KUT999');
  });

  it('falls back to code when PrcName is empty', () => {
    const rows = [{ value: 'KUT001', label: '', code: 'KUT001', name: '' }];
    const display = formatContractOption(rows[0]);
    expect(display).toBe('KUT001');
    const resolved = resolveMatchedOptionDisplay({
      rows,
      value: 'KUT001',
      label: '',
      formatOption: formatContractOption,
    });
    expect(resolved.display).toBe('KUT001');
    expect(resolved.shouldApply).toBe(true);
  });

  it('create submit payload still sends only costCenter code, not description', () => {
    const form = fs.readFileSync(
      path.resolve(process.cwd(), 'components/purchase-requests/PrCreateForm.jsx'),
      'utf8',
    );
    expect(form).toMatch(/costCenter:\s*l\.costCenter/);
    expect(form).not.toMatch(/costCenter:\s*l\.costCenterLabel/);
    expect(form).toContain('onResolvedLabel');
    expect(form).toContain("costCenter: code, costCenterLabel: label || code");
  });

  it('edit form seeds empty costCenterLabel and wires onResolvedLabel (not onSelect)', () => {
    const edit = fs.readFileSync(
      path.resolve(process.cwd(), 'components/purchase-requests/PrEditForm.jsx'),
      'utf8',
    );
    expect(edit).toContain('costCenterLabel: \'\'');
    expect(edit).not.toContain('costCenterLabel: line.costCenter || \'\'');
    expect(edit).toContain('onResolvedLabel');
    expect(edit).toMatch(/costCenter:\s*l\.costCenter/);
    expect(edit).not.toMatch(/costCenter:\s*l\.costCenterLabel/);
  });

  it('CostCenterSelect opts into onResolvedLabel without treating it as onSelect', () => {
    const select = fs.readFileSync(
      path.resolve(process.cwd(), 'components/lookups/CostCenterSelect.jsx'),
      'utf8',
    );
    const searchable = fs.readFileSync(
      path.resolve(process.cwd(), 'components/lookups/SearchableLookup.jsx'),
      'utf8',
    );
    expect(select).toContain('onResolvedLabel');
    expect(searchable).toContain('onResolvedLabel');
    expect(searchable).toContain('resolveMatchedOptionDisplay');
    expect(searchable).toContain('resolveLabelOnLoad');
    expect(searchable).toMatch(/onResolvedLabelRef\.current\(resolved\.code, resolved\.display\)/);
    // ProjectSelect must not get automatic onSelect-style resolution side effects.
    const project = fs.readFileSync(
      path.resolve(process.cwd(), 'components/lookups/ProjectSelect.jsx'),
      'utf8',
    );
    expect(project).not.toContain('onResolvedLabel');
  });

  it('SAP CostingCode mapping remains line.costCenter (unchanged)', () => {
    const mapper = fs.readFileSync(
      path.resolve(process.cwd(), 'lib/sap/mappers/prToSap.js'),
      'utf8',
    );
    expect(mapper).toContain("const costingCode = (line?.costCenter || '').trim()");
    expect(mapper).toContain('docLine.CostingCode = costingCode');
    expect(mapper).not.toContain('costCenterLabel');
  });
});
