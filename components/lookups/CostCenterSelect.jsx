'use client';

import SearchableLookup from './SearchableLookup';

/**
 * SAP distribution rule / OcrCode (CostingCode) lookup.
 */
export default function CostCenterSelect({
  valueCode,
  valueLabel,
  onSelect,
  disabled,
  placeholder = 'Search OcrCode',
  emptyMessage = 'No OcrCodes found',
  loadingMessage = 'Loading…',
  inputClassName = 'input-field',
}) {
  return (
    <SearchableLookup
      endpoint="/api/sap/cost-centers"
      value={valueCode}
      label={valueLabel}
      onSelect={(code, label) => onSelect(code, label)}
      placeholder={placeholder}
      emptyMessage={emptyMessage}
      loadingMessage={loadingMessage}
      inputClassName={inputClassName}
      disabled={disabled}
      loadAllOnFocus
      minChars={0}
    />
  );
}
