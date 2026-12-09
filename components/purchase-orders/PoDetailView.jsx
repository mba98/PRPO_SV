'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { apiFetch } from '@/lib/apiClient';
import { useAuthStore } from '@/stores/authStore';
import { PortalLoader, AnimatedStatusBadge, AnimatedTabs, Button } from '@/components/ui';
import { useI18n } from '@/lib/hooks/useI18n';
import { formatDocumentTotalAmount } from '@/lib/documentTotals.js';
import { formatAmount } from '@/lib/formatAmount.js';
import { displayVendorName } from '@/lib/vendorDisplay.js';
import { usePortalDocument } from '@/lib/hooks/usePortalDocument';
import { primePortalDocument } from '@/lib/documentClientCache';
import { WorkflowStepper } from '@/components/workflow';
import PoEditForm from '@/components/purchase-orders/PoEditForm';
import { useItemPriceInfo } from '@/lib/hooks/useItemPriceInfo.js';
import { userCanViewItemCost } from '@/lib/itemPrices.js';
import AttachmentPanel from '@/components/attachments/AttachmentPanel';
import CommentsPanel from '@/components/comments/CommentsPanel';
import ApprovalTimeline from '@/components/approval-history/ApprovalTimeline';
import { isPendingPoApprovalStatus, PO_STATUS } from '@/lib/poStatus.js';
import { PO_VIEW_PERMISSIONS } from '@/lib/poPermissions.js';

function formatItemCost(priceInfo) {
  const cost = priceInfo?.itemCost;
  return cost != null ? formatAmount(Math.round(Number(cost) * 100) / 100) : '—';
}

export default function PoDetailView({ id }) {
  const { common, detail, po: poI18n, itemPricing } = useI18n();
  const searchParams = useSearchParams();
  const attachmentWarning = searchParams.get('attachmentWarning');
  const hasAnyPermission = useAuthStore((s) => s.hasAnyPermission);
  const userId = useAuthStore((s) => s.user?.id);
  const { doc: po, loading, error, refresh, setDocument } = usePortalDocument('PO', id, 'PoDetailView');
  const currentUser = useAuthStore((s) => s.user);
  const canViewItemCost = userCanViewItemCost(currentUser);
  const itemPrices = useItemPriceInfo((po?.lines || []).map((line) => line.itemCode), {
    enabled: canViewItemCost,
  });
  const itemCostLabel = itemPrices.localCurrency
    ? `${itemPricing.itemCost} (${itemPrices.localCurrency})`
    : itemPricing.itemCost;
  const [retryingSap, setRetryingSap] = useState(false);
  const [resubmitting, setResubmitting] = useState(false);
  const [actionError, setActionError] = useState('');
  const [activeTab, setActiveTab] = useState('details');
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (attachmentWarning) setActiveTab('attachments');
  }, [attachmentWarning]);

  async function retrySap() {
    if (retryingSap) return;
    setRetryingSap(true);
    setActionError('');
    try {
      const { json } = await apiFetch(`/api/purchase-orders/${id}/retry-sap`, {
        method: 'POST',
        dedupe: false,
      });
      if (json.success) {
        if (json.data?.po) setDocument(json.data.po);
        else await refresh();
      } else {
        setActionError(json.message || common.errorLoad);
      }
    } finally {
      setRetryingSap(false);
    }
  }

  async function resubmitForApproval() {
    if (resubmitting) return;
    setResubmitting(true);
    setActionError('');
    try {
      const { json } = await apiFetch(`/api/purchase-orders/${id}/resubmit`, {
        method: 'POST',
        body: JSON.stringify({ __v: po.__v }),
        dedupe: false,
      });
      if (json.success) {
        const updated = json.data;
        if (updated) {
          setDocument(updated);
          primePortalDocument('PO', id, updated, userId);
        } else {
          await refresh();
        }
        setEditing(false);
      } else {
        setActionError(json.message || poI18n.resubmitFailed);
      }
    } finally {
      setResubmitting(false);
    }
  }

  if (loading) return <PortalLoader fullScreen />;
  if (!po) return <p className="text-red-600">{error || actionError || detail.notFound}</p>;

  const displayError = actionError || error;

  const canApprove = po.canApproveCurrentStep === true;
  const approveHref = po.approveUrl || `/purchase-orders/${id}/approve`;
  const currentWorkflowStep = po.workflowSteps?.find((s) => s.state === 'current');
  const waitingForApproval =
    !canApprove &&
    isPendingPoApprovalStatus(po.status) &&
    currentWorkflowStep?.stepName;
  const showRetryDeniedNote =
    (po.status === PO_STATUS.FAILED_SAP || po.status === 'failed_sap') && !po.canRetrySap;
  const showSapFailurePanel = Boolean(po.sapErrorMessage) && !po.sapPODocEntry;

  const tabs = [
    { id: 'details', label: common.details },
    { id: 'attachments', label: common.attachments },
    { id: 'comments', label: common.comments },
    { id: 'history', label: common.approvalHistory },
  ];

  return (
    <div className="space-y-6">
      {attachmentWarning && (
        <p className="rounded-md bg-amber-50 px-4 py-3 text-sm text-amber-800" role="status">
          {attachmentWarning}
        </p>
      )}
      {displayError && (
        <p
          role="alert"
          className="rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          {displayError}
        </p>
      )}
      {po.rejectionReason && (
        <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm">
          {poI18n.rejectionReason}: {po.rejectionReason}
          {po.rejectedByName ? ` — ${po.rejectedByName}` : ''}
          {po.rejectionStepName ? ` (${po.rejectionStepName})` : ''}
        </p>
      )}
      {po.rejectionReason && !po.canResubmit && (
        <p className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-muted-foreground">
          {poI18n.returnedToProcurement}
        </p>
      )}
      {po.canResubmit && !editing && (
        <p className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-muted-foreground">
          {poI18n.returnedToProcurement}
        </p>
      )}
      {showSapFailurePanel && (
        <p className="rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {detail.sapFailed}: {po.sapErrorMessage}
        </p>
      )}
      {po.showEditLockedMessage && !editing && (
        <p className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-muted-foreground">
          {detail.editLockedAfterApproval}
        </p>
      )}
      {showRetryDeniedNote && (
        <p className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-muted-foreground">
          {detail.sapRetryAdmin}
        </p>
      )}
      {po.workflowSteps?.length > 0 && (
        <WorkflowStepper steps={po.workflowSteps} documentType="PO" />
      )}

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm text-muted-foreground">
            <Link href="/purchase-orders" className="text-primary hover:underline">
              {poI18n.title}
            </Link>
            {' / '}
            {po.portalPONumber}
          </p>
          <h1 className="mt-1 text-2xl font-semibold text-foreground">{po.portalPONumber}</h1>
          <div className="mt-2">
            <AnimatedStatusBadge status={po.status} />
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {po.canEdit && !editing && (
            <button type="button" className="btn-secondary min-h-10" onClick={() => setEditing(true)}>
              {common.edit}
            </button>
          )}
          {po.canResubmit && !editing && (
            <Button
              type="button"
              variant="secondary"
              className="min-h-10"
              loading={resubmitting}
              disabled={resubmitting}
              onClick={resubmitForApproval}
            >
              {resubmitting ? poI18n.resubmitting : poI18n.resubmit}
            </Button>
          )}
          {canApprove && (
            <Link
              href={approveHref}
              className="btn-primary min-h-10"
              onClick={() => primePortalDocument('PO', id, po, userId)}
            >
              {common.approveReject}
            </Link>
          )}
          {waitingForApproval && (
            <span className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">
              {common.waitingForApproval}: {currentWorkflowStep.stepName}
            </span>
          )}
          {po.canRetrySap && (
            <Button
              type="button"
              variant="secondary"
              className="min-h-10"
              loading={retryingSap}
              disabled={retryingSap}
              onClick={retrySap}
            >
              {retryingSap ? detail.retrying : common.retrySap}
            </Button>
          )}
        </div>
      </div>

      <AnimatedTabs tabs={tabs} activeId={activeTab} onChange={setActiveTab} className="max-w-2xl" />

      {activeTab === 'details' && editing && po.canEdit && (
        <PoEditForm
          po={po}
          onSaved={(data) => {
            setEditing(false);
            if (data) setDocument(data);
            else refresh();
          }}
          onCancel={() => setEditing(false)}
        />
      )}

      {activeTab === 'details' && !editing && (
        <>
          <section className="card grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[
              [detail.vendor, displayVendorName(po)],
              [detail.department, po.department],
              [detail.project, po.project || '—'],
              [detail.currency, po.docCurrency || null],
              [
                detail.exchangeRate,
                po.docCurrency === 'IQD' ? null : po.docRate != null ? po.docRate : null,
              ],
              [detail.relatedPr, po.relatedPRNumber],
              [detail.sapPr, po.relatedSAPPRDocNum],
              [detail.sapPo, po.sapPODocNum],
            ].map(([label, val]) => (
              <div key={label}>
                <p className="text-xs font-medium uppercase text-muted-foreground">{label}</p>
                <p className="mt-1 text-sm">{val || '—'}</p>
              </div>
            ))}
            {po.relatedPRId && (
              <div>
                <p className="text-xs font-medium uppercase text-muted-foreground">{detail.prLink}</p>
                <Link
                  href={`/purchase-requests/${po.relatedPRId}`}
                  className="mt-1 text-sm text-primary hover:underline"
                >
                  {detail.viewPr}
                </Link>
              </div>
            )}
            {po.sapWarnings && (
              <div className="sm:col-span-2">
                <p className="text-xs font-medium uppercase text-amber-600">{detail.sapWarnings}</p>
                <p className="mt-1 text-sm text-amber-800">{po.sapWarnings}</p>
              </div>
            )}
          </section>
          <section className="card overflow-x-auto">
            <h2 className="mb-4 text-lg font-semibold">{detail.lineItems}</h2>
            <table className="min-w-full text-sm">
              <thead className="text-left text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="pb-2 pr-4">{detail.item}</th>
                  <th className="pb-2 pr-4">{detail.qty}</th>
                  <th className="min-w-[7.5rem] whitespace-nowrap pb-2 pr-4">{detail.unitPrice}</th>
                  {canViewItemCost && (
                    <th className="min-w-[7rem] whitespace-nowrap pb-2 pr-4">{itemCostLabel}</th>
                  )}
                  <th className="pb-2 pr-4">{detail.uomCode}</th>
                  <th className="pb-2 pr-4">{detail.warehouse}</th>
                  <th className="pb-2 pr-4">{detail.project}</th>
                  <th className="pb-2 pr-4">{detail.contract || detail.ocrCode}</th>
                  <th className="min-w-[7rem] whitespace-nowrap pb-2">{detail.total}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(po.lines || []).map((line, i) => (
                  <tr key={line._id || i}>
                    <td className="py-2 pr-4">
                      <span className="font-medium">{line.itemCode}</span>
                      <span className="ml-2 text-muted-foreground">{line.itemName}</span>
                    </td>
                    <td className="py-2 pr-4">{line.quantity}</td>
                    <td className="min-w-[7.5rem] whitespace-nowrap py-2 pr-4">
                      {formatAmount(line.unitPrice)}
                    </td>
                    {canViewItemCost && (
                      <td className="min-w-[7rem] whitespace-nowrap py-2 pr-4">
                        {formatItemCost(itemPrices.items[line.itemCode])}
                      </td>
                    )}
                    <td className="py-2 pr-4">{line.uomCode || line.uom || '—'}</td>
                    <td className="py-2 pr-4">{line.warehouseCode || '—'}</td>
                    <td className="py-2 pr-4">{line.projectCode || po.project || '—'}</td>
                    <td className="py-2 pr-4">{line.costCenter || '—'}</td>
                    <td className="min-w-[7rem] whitespace-nowrap py-2">
                      {formatAmount(line.lineTotal)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-4 text-sm font-semibold text-foreground">
              {detail.documentTotal}:{' '}
              {formatDocumentTotalAmount(po.documentTotal ?? 0)}
            </p>
          </section>
        </>
      )}

      {activeTab === 'attachments' && (
        <AttachmentPanel
          documentType="PO"
          documentId={id}
          canUpload={hasAnyPermission(PO_VIEW_PERMISSIONS)}
          approvalStep={po.currentApprovalStep}
        />
      )}

      {activeTab === 'comments' && (
        <CommentsPanel documentType="PO" documentId={id} />
      )}

      {activeTab === 'history' && (
        <ApprovalTimeline documentType="PO" documentId={id} />
      )}
    </div>
  );
}
