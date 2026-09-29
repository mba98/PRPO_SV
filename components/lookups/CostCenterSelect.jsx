'use client';

import SearchableLookup from './SearchableLookup';

/**
 * SAP Contract centers from HANA OPRC (DimCode=1, Active=Y).
 */
export default function CostCenterSelect({
  valueCode,
  valueLabel,
  onSelect,
  disabled,
  placeholder = 'Search contract',
  emptyMessage = 'No contracts found',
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
      limit={2000}
    />
  );
}
