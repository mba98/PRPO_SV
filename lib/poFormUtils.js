export const PO_COMPACT_INPUT = 'input-field-compact';

export function toPoDateInput(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

import { parseNumberAllowZero } from '@/lib/numberParsing.js';

export function recalcPoLineTotal(line) {
  const q = parseNumberAllowZero(line.quantity, 0);
  const p = parseNumberAllowZero(line.unitPrice, 0);
  return q * p;
}

export function sumPoLineTotals(lines = []) {
  return lines.reduce((sum, line) => sum + recalcPoLineTotal(line), 0);
}

export function parsePoFormDate(value) {
  if (!value) return undefined;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? undefined : d;
}
