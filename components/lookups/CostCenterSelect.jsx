'use client';

import SearchableLookup from './SearchableLookup';

/** Show Contract name only in the UI; code is still selected for SAP. */
function formatContractOption(row) {
  if (!row) return '';
  return String(row.label || row.name || '').trim() || String(row.value || row.code || '');
}

/**
 * SAP Contract centers from HANA OPRC (DimCode=1, Active=Y).
 * UI shows PrcName; stored/sent value remains PrcCode.
 *
 * `onResolvedLabel` is opt-in: used after edit/reload when Mongo only has the
 * code, so parent form can keep costCenterLabel = description without treating
 * resolution as a user selection (`onSelect`).
 */
export default function CostCenterSelect({
  valueCode,
  valueLabel,
  onSelect,
  onResolvedLabel,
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
      onSelect={(code, _display, row) => {
        const name = formatContractOption(row) || _display || '';
        onSelect(code, name, row);
      }}
      onResolvedLabel={
        onResolvedLabel
          ? (code, display) => {
              onResolvedLabel(code, display);
            }
          : undefined
      }
      resolveLabelOnLoad={Boolean(onResolvedLabel)}
      formatOption={formatContractOption}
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

export { formatContractOption };
