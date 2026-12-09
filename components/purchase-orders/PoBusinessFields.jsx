'use client';

import { useEffect, useState } from 'react';
import { useI18n } from '@/lib/hooks/useI18n';
import { useVendorCurrencyConfig } from '@/lib/hooks/useVendorCurrencyConfig.js';
import { usePoExchangeRate } from '@/lib/hooks/usePoExchangeRate.js';
import VendorSelect from '@/components/lookups/VendorSelect';
import WarehouseSelect from '@/components/lookups/WarehouseSelect';
import LineUomDisplay from '@/components/lookups/LineUomDisplay';
import ItemSearchInput from '@/components/lookups/ItemSearchInput';
import LinePriceWarning from '@/components/lookups/LinePriceWarning';
import LineItemCost from '@/components/lookups/LineItemCost';
import { useItemPriceInfo } from '@/lib/hooks/useItemPriceInfo.js';
import { isAboveLastPurchasePrice, userCanViewItemCost } from '@/lib/itemPrices.js';
import {
  LINE_AMOUNT_FIELDS,
  LINE_CARD,
  LINE_FIELDS,
  LINE_FIELD_LABEL,
  PRICE_ABOVE_LAST_INPUT,
} from '@/lib/lineItemLayout.js';
import { useAuthStore } from '@/stores/authStore';
import { DateInput, FormField, Input, Button } from '@/components/ui';
import { fetchSapItemDetails, mapItemDetailsToLinePatch } from '@/lib/itemLineSelection';
import {
  applyCurrencyChangeToHeader,
  formatPoCurrencyOptionLabel,
  getAllowedCurrencyCodes,
  isCurrencyDropdownReadOnly,
  requiresPoDocRate,
} from '@/lib/poCurrency.js';
import {
  PO_COMPACT_INPUT,
  recalcPoLineTotal,
  sumPoLineTotals,
} from '@/lib/poFormUtils.js';
import { formatAmount } from '@/lib/formatAmount.js';
import { displayVendorName } from '@/lib/vendorDisplay.js';

export default function PoBusinessFields({
  header,
  setHeader,
  lines,
  setLines,
  vendorEditable = true,
  disabled = false,
  showDocumentTotal = false,
  onVendorChange,
  onExchangeRateStateChange,
}) {
  const { po: poI18n, itemPricing } = useI18n();
  const t = poI18n.edit;
  const c = poI18n.create;
  const [lineDetailLoading, setLineDetailLoading] = useState({});
  const itemPrices = useItemPriceInfo(lines.map((line) => line.itemCode));
  const currentUser = useAuthStore((s) => s.user);
  const canViewItemCost = userCanViewItemCost(currentUser);

  const vendorCode = String(header?.vendor || '').trim();
  const { vendorCurrencyConfig, currencyLoading, currencyError } = useVendorCurrencyConfig(
    vendorCode,
    setHeader,
    { failedLoadMessage: c.failedLoadVendorCurrencies },
  );

  function updateLine(idx, patch) {
    setLines((prev) =>
      prev.map((l, i) => {
        if (i !== idx) return l;
        const next = { ...l, ...patch };
        next.lineTotal = recalcPoLineTotal(next);
        return next;
      }),
    );
  }

  async function handleItemSelected(itemCode, lineIndex) {
    const code = String(itemCode || '').trim();
    if (!code) return;

    setLineDetailLoading((prev) => ({ ...prev, [lineIndex]: true }));
    try {
      const details = await fetchSapItemDetails(code);
      const patch = mapItemDetailsToLinePatch(details);
      updateLine(lineIndex, {
        itemCode: patch.itemCode,
        itemName: patch.itemName,
        uomCode: patch.uomCode || patch.ugpName || '',
        unitPrice: patch.unitPrice,
        warehouseCode: patch.warehouseCode,
        warehouseLabel: patch.warehouseLabel,
      });
    } catch (err) {
      console.error('[item-select] failed to load item details', err);
      updateLine(lineIndex, { itemCode: code });
    } finally {
      setLineDetailLoading((prev) => ({ ...prev, [lineIndex]: false }));
    }
  }

  const documentTotal = sumPoLineTotals(lines);
  const allowedCurrencies = vendorCurrencyConfig?.allowedCurrencies || [];
  const currencyOptions =
    allowedCurrencies.length > 0
      ? allowedCurrencies
      : getAllowedCurrencyCodes(vendorCurrencyConfig).map((code) => ({ code, name: code }));
  const currencyReadOnly =
    !currencyLoading && !currencyError && isCurrencyDropdownReadOnly(vendorCurrencyConfig);
  const localCurrency =
    vendorCurrencyConfig?.companyLocalCurrency || header.companyLocalCurrency;
  const itemCostCurrency = localCurrency || itemPrices.localCurrency;
  const itemCostLabel = itemCostCurrency
    ? `${itemPricing.itemCost} (${itemCostCurrency})`
    : itemPricing.itemCost;
  const priceInputClass = (line) =>
    isAboveLastPurchasePrice(line.unitPrice, itemPrices.items[line.itemCode], {
      docCurrency: header.docCurrency,
      docRate: header.docRate,
      localCurrency: itemCostCurrency,
    })
      ? `${PO_COMPACT_INPUT} ${PRICE_ABOVE_LAST_INPUT}`
      : PO_COMPACT_INPUT;
  const docRateRequired = requiresPoDocRate(header.docCurrency, localCurrency);
  const { rateLoading, rateError, loadingMessage, reloadRate } = usePoExchangeRate(
    header.docCurrency,
    header.documentDate,
    localCurrency,
    setHeader,
    {
      failedLoadMessage: c.sapExchangeRateMissing,
      loadingMessage: c.loadingExchangeRate,
    },
  );

  useEffect(() => {
    onExchangeRateStateChange?.({
      rateLoading,
      rateError,
      needsRate: docRateRequired,
    });
  }, [onExchangeRateStateChange, rateLoading, rateError, docRateRequired]);

  const currencySourceLabels = {
    local: c.currencySourceLocal,
    system: c.currencySourceSystem,
    bp: c.currencySourceBp,
  };
  const showMultiCurrencyHint = currencyOptions.length > 1;

  return (
    <>
      <section className="rounded-3xl border border-border bg-card p-4 shadow-xl shadow-black/5 sm:p-5">
        <h2 className="text-base font-bold text-foreground">{t.title}</h2>

        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <FormField label={t.vendor} required className="sm:col-span-2 lg:col-span-1">
            {vendorEditable ? (
              <VendorSelect
                loadAllOnFocus
                valueCode={header.vendor}
                valueLabel={header.vendorLabel}
                disabled={disabled}
                placeholder={c.searchVendor}
                emptyMessage={c.noVendorsFound}
                loadingMessage={c.loadingVendors}
                failedMessage={c.failedLoadVendors}
                inputClassName={PO_COMPACT_INPUT}
                onSelect={(code, label, vendor) => {
                  const nextHeader = {
                    ...header,
                    vendor: code,
                    vendorLabel: label || code,
                  };
                  setHeader(nextHeader);
                  onVendorChange?.(code, label, vendor, nextHeader);
                }}
              />
            ) : (
              <Input
                className={PO_COMPACT_INPUT}
                readOnly
                value={displayVendorName({
                  vendor: header.vendor,
                  vendorName: header.vendorLabel || header.vendorName,
                })}
              />
            )}
          </FormField>
          <FormField label={t.docCurrency}>
            <select
              className={`${PO_COMPACT_INPUT} w-full`}
              value={header.docCurrency}
              disabled={disabled || currencyLoading || Boolean(currencyError) || currencyReadOnly}
              onChange={(e) =>
                setHeader((h) => ({
                  ...h,
                  ...applyCurrencyChangeToHeader(e.target.value, h, localCurrency),
                }))
              }
            >
              {currencyLoading && (
                <option value={header.docCurrency || ''}>
                  {header.docCurrency || c.loadingVendorCurrencies}
                </option>
              )}
              {!currencyLoading && currencyError && (
                <option value="">{currencyError}</option>
              )}
              {!currencyLoading && !currencyError && currencyOptions.length === 0 && (
                <option value="">{c.noVendorCurrencies}</option>
              )}
              {!currencyLoading &&
                !currencyError &&
                currencyOptions.map((entry) => (
                  <option key={entry.code} value={entry.code}>
                    {formatPoCurrencyOptionLabel(entry, currencySourceLabels)}
                  </option>
                ))}
            </select>
            {currencyError && (
              <p className="mt-1 text-xs text-destructive" role="alert">
                {currencyError}
              </p>
            )}
            {showMultiCurrencyHint && (
              <p className="mt-1 text-xs text-muted-foreground">{c.multiCurrencyVendorHint}</p>
            )}
          </FormField>
          <FormField label={t.docRate} required={docRateRequired}>
            <Input
              type="text"
              inputMode="decimal"
              className={PO_COMPACT_INPUT}
              value={rateLoading ? '' : header.docRate}
              placeholder={rateLoading ? loadingMessage : ''}
              readOnly
              disabled={disabled || !docRateRequired || rateLoading}
              aria-readonly="true"
            />
            {rateLoading && (
              <p className="mt-1 text-xs text-muted-foreground" role="status">
                {loadingMessage}
              </p>
            )}
            {rateError && (
              <div className="mt-1 space-y-1">
                <p className="text-xs text-destructive" role="alert">
                  {rateError}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={disabled || rateLoading}
                  onClick={reloadRate}
                >
                  {c.reloadExchangeRate}
                </Button>
              </div>
            )}
            {docRateRequired && !rateLoading && !rateError && (
              <p className="mt-1 text-xs text-muted-foreground">{c.exchangeRateFromSapHint}</p>
            )}
          </FormField>
          <FormField label={t.postingDate}>
            <DateInput
              className={PO_COMPACT_INPUT}
              value={header.postingDate}
              disabled={disabled}
              onChange={(e) => setHeader((h) => ({ ...h, postingDate: e.target.value }))}
            />
          </FormField>
          <FormField label={t.documentDate}>
            <DateInput
              className={PO_COMPACT_INPUT}
              value={header.documentDate}
              disabled={disabled}
              onChange={(e) => setHeader((h) => ({ ...h, documentDate: e.target.value }))}
            />
          </FormField>
          <FormField label={t.dueDate}>
            <DateInput
              className={PO_COMPACT_INPUT}
              value={header.dueDate}
              disabled={disabled}
              onChange={(e) => setHeader((h) => ({ ...h, dueDate: e.target.value }))}
            />
          </FormField>
          <FormField label={t.requiredDate}>
            <DateInput
              className={PO_COMPACT_INPUT}
              value={header.requiredDate}
              disabled={disabled}
              onChange={(e) => setHeader((h) => ({ ...h, requiredDate: e.target.value }))}
            />
          </FormField>
        </div>
        <FormField label={t.remarks} className="mt-3">
          <textarea
            className={`${PO_COMPACT_INPUT} max-h-24 resize-y`}
            rows={2}
            value={header.remarks}
            disabled={disabled}
            onChange={(e) => setHeader((h) => ({ ...h, remarks: e.target.value }))}
          />
        </FormField>
        {showDocumentTotal && (
          <p className="mt-3 text-sm font-semibold text-foreground">
            {t.documentTotal}: {formatAmount(documentTotal, { empty: '0' })}
          </p>
        )}
      </section>

      <section className="rounded-3xl border border-border bg-card p-4 shadow-xl shadow-black/5 sm:p-5">
        <h2 className="text-base font-bold text-foreground">{t.lineItems}</h2>

        <div className="mt-3 space-y-3">
          {lines.map((line, idx) => (
            <div
              key={line._id || line.relatedPRLineId || idx}
              className={`${LINE_CARD} rounded-2xl border border-border bg-muted/20 p-3 text-sm`}
            >
              <p className="mb-2 font-semibold text-foreground">
                {t.lineNumber} {idx + 1}
              </p>

              <div className={LINE_FIELDS}>
                <FormField>
                  <span className={LINE_FIELD_LABEL}>{t.item}</span>
                  <ItemSearchInput
                    value={line}
                    inputClassName={PO_COMPACT_INPUT}
                    searchingLabel={c.searching}
                    loadingItemDetailsLabel={c.loadingItemDetails}
                    detailLoading={Boolean(lineDetailLoading[idx])}
                    onItemCodeSelected={(itemCode) => handleItemSelected(itemCode, idx)}
                  />
                </FormField>

                <FormField>
                  <span className={LINE_FIELD_LABEL}>{t.itemName}</span>
                  <Input
                    className={PO_COMPACT_INPUT}
                    value={line.itemName}
                    title={line.itemName || undefined}
                    disabled={disabled}
                    onChange={(e) => updateLine(idx, { itemName: e.target.value })}
                  />
                </FormField>

                <FormField>
                  <span className={LINE_FIELD_LABEL}>{t.warehouse}</span>
                  <WarehouseSelect
                    key={`wh-${idx}-${line.itemCode}`}
                    syncKey={`${line.itemCode}|${line.warehouseCode}|${line.warehouseLabel}`}
                    valueCode={line.warehouseCode}
                    valueLabel={line.warehouseLabel}
                    inputClassName={PO_COMPACT_INPUT}
                    disabled={disabled || Boolean(lineDetailLoading[idx])}
                    onSelect={(code, label) =>
                      updateLine(idx, { warehouseCode: code, warehouseLabel: label })
                    }
                  />
                </FormField>

                <FormField>
                  <span className={LINE_FIELD_LABEL}>{t.project}</span>
                  <Input
                    className={`${PO_COMPACT_INPUT} bg-muted`}
                    readOnly
                    value={line.projectCode || '—'}
                    placeholder="—"
                  />
                </FormField>

                <FormField>
                  <span className={LINE_FIELD_LABEL}>{t.contract || t.ocrCode}</span>
                  <Input
                    className={`${PO_COMPACT_INPUT} bg-muted`}
                    readOnly
                    value={line.costCenter || '—'}
                    title={line.costCenter || undefined}
                    placeholder="—"
                  />
                </FormField>
              </div>

              <div className={LINE_AMOUNT_FIELDS}>
                <FormField>
                  <span className={LINE_FIELD_LABEL}>{t.quantity}</span>
                  <Input
                    type="number"
                    min="0.01"
                    step="any"
                    className={PO_COMPACT_INPUT}
                    required
                    value={line.quantity}
                    disabled={disabled}
                    onChange={(e) => updateLine(idx, { quantity: e.target.value })}
                  />
                </FormField>

                <FormField>
                  <span className={LINE_FIELD_LABEL}>{t.uomCode}</span>
                  <LineUomDisplay line={line} inputClassName={PO_COMPACT_INPUT} />
                </FormField>

                <FormField>
                  <span className={LINE_FIELD_LABEL}>{t.unitPrice}</span>
                  <Input
                    type="number"
                    min="0"
                    step="any"
                    className={priceInputClass(line)}
                    required
                    value={line.unitPrice}
                    disabled={disabled || Boolean(lineDetailLoading[idx])}
                    onChange={(e) => updateLine(idx, { unitPrice: e.target.value })}
                  />
                </FormField>

                {canViewItemCost && (
                  <FormField>
                    <span className={LINE_FIELD_LABEL}>{itemCostLabel}</span>
                    <LineItemCost
                      priceInfo={itemPrices.items[line.itemCode]}
                      inputClassName={PO_COMPACT_INPUT}
                    />
                  </FormField>
                )}

                <FormField>
                  <span className={LINE_FIELD_LABEL}>{t.total}</span>
                  <Input
                    className={`${PO_COMPACT_INPUT} bg-muted font-semibold`}
                    readOnly
                    tabIndex={-1}
                    value={formatAmount(line.lineTotal)}
                  />
                </FormField>
              </div>

              <LinePriceWarning
                className="mt-2"
                priceInfo={itemPrices.items[line.itemCode]}
                price={line.unitPrice}
                docCurrency={header.docCurrency}
                docRate={header.docRate}
                localCurrency={localCurrency || itemPrices.localCurrency}
              />
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
