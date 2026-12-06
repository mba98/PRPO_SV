import mongoose from 'mongoose';
import '@/models/index.js';
import PurchaseRequest from '@/models/PurchaseRequest.js';
import PurchaseOrder from '@/models/PurchaseOrder.js';
import User from '@/models/User.js';
import { connectDB } from '@/lib/mongodb';
import { buildPagination } from '@/lib/errors';
import { PR_SORT_FIELDS, resolveSortField } from '@/lib/listQuery.js';
import { nextNumber } from '@/lib/numbering.js';
import {
  getApprovalSteps,
  getCurrentStep,
  getInitialSubmitState,
  getStateAfterApproval,
  pendingStatusForStep,
} from '@/lib/approvalEngine.js';
import { getEffectivePermissions } from '@/lib/effectivePermissions.js';
import {
  limitApprovedTabToOwnRequester,
  PR_POST_APPROVAL_STATUSES,
} from '@/lib/prPermissions.js';
import {
  canUserRetrySapDocument,
  isDocumentEligibleForSapRetry,
} from '@/lib/sapRetryAuth.js';
import {
  canEditPurchaseRequest,
  canResubmitPurchaseRequest,
  getPrEditForbiddenMessage,
  isEditablePrStatus,
  isResubmittablePrStatus,
  normalizePrStatus,
  userCanProcurementEditPr,
} from '@/lib/prEditPermissions.js';
import { logApprovalHistory, getApprovalHistory } from '@/lib/auditHistory.js';
import { enrichPrDetailVendorNames } from '@/lib/enrichVendorNames.js';
import { loadPrWorkflow } from '@/lib/workflowSteps.js';
import { assertUserCanApproveDocument, buildDocumentApprovalAccess } from '@/lib/documentApprovalAuth.js';
import { assertImplementedCompletionPolicy } from '@/lib/approvalPolicies.js';
import {
  assertApprovalVersionMatches,
  atomicDocumentStepTransition,
  buildAtomicStepFilter,
  logStepApprovalHistory,
  rejectedStatusForDocumentType,
} from '@/lib/approvalTransition.js';
import { notifyWorkflowEmailSafe } from '@/lib/emailNotify.js';
import { buildPrEmailContext } from '@/lib/emailContext.js';
import SapIntegrationLog from '@/models/SapIntegrationLog.js';
import { formatSapReferenceSummary } from '@/lib/sap/mappers/prToSap.js';
import { createSapPurchaseRequest } from '@/lib/sap/prSap.js';
import { enrichPrForPoList } from '@/lib/prPoReadiness.js';
import { canShowCreatePoAction } from '@/lib/poPermissions.js';
import { buildApprovalActionResult } from '@/lib/approvalActionResponse.js';
import { PR_LIST_SELECT, lineCount } from '@/lib/listFields.js';
import { perfAsync } from '@/lib/perfLog.js';
import { enforcePrLinesUom } from '@/lib/lineUomEnforcement.js';
import { sumPrDocumentTotal } from '@/lib/documentTotals.js';

function parseDate(value) {
  if (!value) return undefined;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

function normalizeLines(lines = []) {
  return lines.map((line) => {
    const qty = line.quantity;
    const unit = line.estimatedUnitPrice;
    let estimatedTotal = line.estimatedTotal;
    if (estimatedTotal == null && unit != null && qty != null) {
      estimatedTotal = unit * qty;
    }
    const uomCode = (line.uomCode || line.uom || '').trim() || undefined;
    return {
      ...line,
      uomCode,
      requiredDate: parseDate(line.requiredDate),
      uDelDate: parseDate(line.uDelDate),
      estimatedTotal,
    };
  });
}

/**
 * Header project is the source of truth — stamp every line with projectCode.
 */
function applyHeaderProjectToLines(lines, project) {
  const code = typeof project === 'string' ? project.trim() : '';
  if (!code || !Array.isArray(lines)) return lines;
  return lines.map((line) => ({
    ...line,
    projectCode: code,
  }));
}

function normalizeHeader(data) {
  const requiredDate = parseDate(data.requiredDate);
  const project = typeof data.project === 'string' ? data.project.trim() : data.project;
  const lines = applyHeaderProjectToLines(normalizeLines(data.lines), project);
  return {
    department: data.department,
    project: project || undefined,
    requiredDate,
    dueDate: parseDate(data.dueDate) || requiredDate,
    postingDate: parseDate(data.postingDate),
    documentDate: parseDate(data.documentDate) || requiredDate,
    warehouse: data.warehouse,
    remarks: data.remarks,
    lines,
  };
}

export function sanitizePr(doc) {
  if (!doc) return null;
  const id = doc._id?.toString() || doc.id;
  return {
    id,
    portalPRNumber: doc.portalPRNumber,
    requester: doc.requester?._id?.toString() || doc.requester?.toString(),
    requesterName: doc.requester?.name || doc.requesterName,
    requesterEmail: doc.requesterEmail || doc.requester?.email,
    requesterSapRequesterCode: doc.requester?.sapRequesterCode || null,
    department: doc.department,
    project: doc.project,
    requiredDate: doc.requiredDate,
    dueDate: doc.dueDate,
    postingDate: doc.postingDate,
    documentDate: doc.documentDate,
    warehouse: doc.warehouse,
    remarks: doc.remarks,
    status: doc.status,
    currentApprovalStep: doc.currentApprovalStep,
    sapPRDocEntry: doc.sapPRDocEntry,
    sapPRDocNum: doc.sapPRDocNum,
    sapCreationStatus: doc.sapCreationStatus,
    sapErrorMessage: doc.sapErrorMessage,
    sapPODocEntry: doc.sapPODocEntry,
    sapPODocNum: doc.sapPODocNum,
    sapPOCreationStatus: doc.sapPOCreationStatus,
    sapPOErrorMessage: doc.sapPOErrorMessage,
    relatedPortalPONumber: doc.relatedPortalPONumber,
    lines: doc.lines || [],
    documentTotal: sumPrDocumentTotal(doc.lines || []),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    __v: doc.__v,
  };
}

export function sanitizePrListItem(doc) {
  const base = sanitizePr(doc);
  if (!base) return null;
  const { lines, ...rest } = base;
  return { ...rest, lineCount: lineCount(doc) };
}

function userCanViewPr(user, pr) {
  const permissions = getEffectivePermissions(user);
  if (permissions.includes('view.all')) return true;
  const requesterId = pr.requester?._id?.toString() || pr.requester?.toString();
  if (requesterId === user._id.toString()) return true;
  if (permissions.includes('pr.approve.whs') || permissions.includes('pr.approve.pm')) {
    return true;
  }
  return false;
}

export async function buildPrPendingApprovalFilter(user) {
  const steps = await getApprovalSteps('PR');
  const permissions = getEffectivePermissions(user);

  if (permissions.includes('view.all')) {
    const statuses = steps.map((s) => pendingStatusForStep(s, 'PR'));
    return { status: { $in: statuses } };
  }

  const or = [];
  for (const step of steps) {
    if (permissions.includes(step.requiredPermission)) {
      or.push({
        status: pendingStatusForStep(step, 'PR'),
        currentApprovalStep: step.stepOrder,
      });
    }
  }
  return or.length ? { $or: or } : { _id: null };
}

export async function buildListFilter(user, params) {
  const filter = {};
  const { searchParams, tab } = params;
  const permissions = getEffectivePermissions(user);

  if (tab === 'my') {
    filter.requester = user._id;
  } else if (tab === 'pending') {
    Object.assign(filter, await buildPrPendingApprovalFilter(user));
  } else if (tab === 'approved') {
    filter.status = { $in: PR_POST_APPROVAL_STATUSES };
    if (limitApprovedTabToOwnRequester(user)) {
      filter.requester = user._id;
    }
  } else if (tab === 'failed-sap') {
    filter.status = 'Failed to Create in SAP';
    if (!permissions.includes('view.all') && !permissions.includes('admin.settings')) {
      if (limitApprovedTabToOwnRequester(user)) {
        filter.requester = user._id;
      }
    }
  } else if (tab === 'rejected') {
    filter.status = 'Rejected';
    if (!permissions.includes('view.all') && !permissions.includes('pr.create')) {
      filter.requester = user._id;
    }
  } else if (tab === 'sap') {
    filter.status = 'Created in SAP';
  } else if (tab === 'all') {
    if (!permissions.includes('view.all')) {
      const err = new Error('Forbidden');
      err.code = 'FORBIDDEN';
      throw err;
    }
  } else if (!permissions.includes('view.all')) {
    filter.requester = user._id;
  }

  const portalPRNumber = searchParams.get('portalPRNumber');
  if (portalPRNumber) filter.portalPRNumber = { $regex: portalPRNumber, $options: 'i' };
  const sapPRDocNum = searchParams.get('sapPRDocNum');
  if (sapPRDocNum) filter.sapPRDocNum = { $regex: sapPRDocNum, $options: 'i' };
  const department = searchParams.get('department');
  if (department) filter.department = { $regex: department, $options: 'i' };
  const project = searchParams.get('project');
  if (project) filter.project = { $regex: project, $options: 'i' };
  const warehouse = searchParams.get('warehouse');
  if (warehouse) filter.warehouse = { $regex: warehouse, $options: 'i' };
  const status = searchParams.get('status');
  if (status) filter.status = status;
  const step = searchParams.get('currentApprovalStep');
  if (step) filter.currentApprovalStep = parseInt(step, 10);
  const requester = searchParams.get('requester');
  if (requester && mongoose.Types.ObjectId.isValid(requester)) {
    filter.requester = requester;
  }
  const from = searchParams.get('from');
  const to = searchParams.get('to');
  if (from || to) {
    filter.createdAt = {};
    if (from) filter.createdAt.$gte = new Date(from);
    if (to) {
      const end = new Date(to);
      end.setHours(23, 59, 59, 999);
      filter.createdAt.$lte = end;
    }
  }

  const q = searchParams.get('q')?.trim();
  if (q) {
    const qFilter = {
      $or: [
        { portalPRNumber: { $regex: q, $options: 'i' } },
        { sapPRDocNum: { $regex: q, $options: 'i' } },
        { department: { $regex: q, $options: 'i' } },
        { project: { $regex: q, $options: 'i' } },
        { warehouse: { $regex: q, $options: 'i' } },
      ],
    };
    if (Object.keys(filter).length) {
      return { $and: [filter, qFilter] };
    }
    return qFilter;
  }

  return filter;
}

export async function listPurchaseRequests(user, { page, limit, sort, order, searchParams }) {
  return perfAsync('listPurchaseRequests', async () => {
    await connectDB();
    const tab = searchParams.get('tab') || 'my';
    const filter = await buildListFilter(user, { searchParams, tab });
    const sortDir = order === 'asc' ? 1 : -1;
    const sortField = resolveSortField(sort, PR_SORT_FIELDS);

    const [total, rows] = await Promise.all([
      PurchaseRequest.countDocuments(filter),
      PurchaseRequest.find(filter)
        .select(PR_LIST_SELECT)
        .populate('requester', 'name email sapRequesterCode')
        .sort({ [sortField]: sortDir })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
    ]);

    return {
      items: rows.map(sanitizePrListItem),
      pagination: buildPagination(page, limit, total),
    };
  });
}

export async function fetchPurchaseRequestsForExport(user, { searchParams, sort, order, limit }) {
  await connectDB();
  const tab = searchParams.get('tab') || 'my';
  const filter = await buildListFilter(user, { searchParams, tab });
  const sortDir = order === 'asc' ? 1 : -1;
  const sortField = resolveSortField(sort, PR_SORT_FIELDS);
  const rows = await PurchaseRequest.find(filter)
    .populate('requester', 'name email sapRequesterCode')
    .sort({ [sortField]: sortDir })
    .limit(limit)
    .lean();
  return rows.map(sanitizePr);
}

function getLatestRejectionFromHistory(history = []) {
  for (let i = history.length - 1; i >= 0; i -= 1) {
    if (history[i].action === 'Rejected') {
      return {
        reason: history[i].comment || null,
        rejectedBy: history[i].actionByName || history[i].actionBy?.name || null,
        stepName: history[i].stepName || null,
      };
    }
  }
  return null;
}

export async function getPurchaseRequestById(id, user) {
  return perfAsync(`getPurchaseRequestById ${id}`, async () => {
    await connectDB();
    if (!mongoose.Types.ObjectId.isValid(id)) return null;
    const pr = await PurchaseRequest.findById(id)
      .populate('requester', 'name email sapRequesterCode username')
      .lean();
    if (!pr) return null;
    if (!userCanViewPr(user, pr)) {
      const err = new Error('Forbidden');
      err.code = 'FORBIDDEN';
      throw err;
    }

    const [workflowSteps, relatedOrders, matrixSteps, approvalHistory] = await Promise.all([
      loadPrWorkflow(pr, user),
      PurchaseOrder.find({ relatedPRId: id })
        .select('portalPONumber status sapPODocNum sapPODocEntry vendor')
        .lean(),
      getApprovalSteps('PR'),
      getApprovalHistory('PR', id),
    ]);
    const poMetaBase = enrichPrForPoList(pr, relatedOrders);
    const { pr: sanitized, relatedOrders: existingPOs } = await enrichPrDetailVendorNames(
      sanitizePr(pr),
      poMetaBase.existingPOs || [],
    );
    const poMeta = { ...poMetaBase, existingPOs };
    const requesterSapCode = pr.requester?.sapRequesterCode?.trim() || null;
    let sapReferenceSummary = null;
    if (pr.status === 'Failed to Create in SAP') {
      const lastLog = await SapIntegrationLog.findOne({
        documentType: 'PR',
        documentId: id,
        status: 'Failed',
      })
        .sort({ createdAt: -1 })
        .select('requestPayload')
        .lean();
      if (lastLog?.requestPayload) {
        sapReferenceSummary = formatSapReferenceSummary(
          lastLog.requestPayload.sap,
          lastLog.requestPayload.debug,
        );
      }
    }
    const approvalAccess = buildDocumentApprovalAccess({
      documentType: 'PR',
      document: sanitized,
      user,
      approvalSteps: matrixSteps,
    });
    const rejection = getLatestRejectionFromHistory(approvalHistory);
    const canEdit = canEditPurchaseRequest(user, pr);
    return {
      ...sanitized,
      ...poMeta,
      workflowSteps,
      ...approvalAccess,
      canEdit,
      canResubmit: canResubmitPurchaseRequest(user, pr),
      rejectionReason: rejection?.reason || null,
      rejectionStepName: rejection?.stepName || null,
      rejectedByName: rejection?.rejectedBy || null,
      canCreatePo: canShowCreatePoAction(user, pr, { poReady: poMeta.poReady }),
      canRetrySap:
        isDocumentEligibleForSapRetry(pr, 'PR') &&
        canUserRetrySapDocument({
          user,
          documentType: 'PR',
          document: pr,
          approvalSteps: matrixSteps,
          approvalHistory,
        }),
      requesterMissingSapCode: !requesterSapCode,
      sapReferenceSummary,
    };
  });
}

async function loadPrForUpdate(id, user) {
  const pr = await PurchaseRequest.findById(id);
  if (!pr) {
    const err = new Error('Purchase request not found');
    err.code = 'NOT_FOUND';
    throw err;
  }
  if (!userCanViewPr(user, pr.toObject())) {
    const err = new Error('Forbidden');
    err.code = 'FORBIDDEN';
    throw err;
  }
  return pr;
}

// Internal default so SAP branch mapping resolves without a user-entered department.
const DEFAULT_PR_DEPARTMENT = 'Procurement';

export async function createPurchaseRequest(data, user) {
  await connectDB();
  const portalPRNumber = await nextNumber('PR');
  const header = normalizeHeader(data);
  header.lines = await enforcePrLinesUom(header.lines || []);
  // Department is no longer collected from the user. Fall back to the
  // requester's department, then a safe internal default, so the SAP branch
  // mapping still resolves. Warehouse/project/cost center are left untouched.
  if (!header.department || !String(header.department).trim()) {
    header.department = user.department || DEFAULT_PR_DEPARTMENT;
  }
  const doc = await PurchaseRequest.create({
    ...header,
    portalPRNumber,
    requester: user._id,
    requesterEmail: user.email,
    createdBy: user._id,
    status: 'Draft',
    currentApprovalStep: 0,
  });

  await logApprovalHistory({
    documentType: 'PR',
    documentId: doc._id,
    stepName: 'Draft',
    action: 'Created',
    actionBy: user,
    actionByRole: user.roleName,
    previousStatus: null,
    newStatus: 'Draft',
  });

  return sanitizePr(doc.toObject());
}

export async function updatePurchaseRequest(id, data, user) {
  await connectDB();
  const pr = await loadPrForUpdate(id, user);
  const denialMessage = getPrEditForbiddenMessage(user, pr.toObject());
  if (denialMessage) {
    const err = new Error(denialMessage);
    err.code = denialMessage.includes('permission') ? 'FORBIDDEN' : 'INVALID_STATUS';
    throw err;
  }
  if (data.__v != null && data.__v !== pr.__v) {
    const err = new Error('Document changed');
    err.code = 'VERSION_CONFLICT';
    throw err;
  }
  const header = normalizeHeader(data);
  if (header.lines != null) {
    header.lines = await enforcePrLinesUom(header.lines, pr.lines);
  }
  if (header.requiredDate != null) pr.requiredDate = header.requiredDate;
  if (header.documentDate != null) pr.documentDate = header.documentDate;
  if (header.dueDate != null) pr.dueDate = header.dueDate;
  if (header.postingDate != null) pr.postingDate = header.postingDate;
  if (header.project != null) pr.project = header.project;
  if (header.department != null) pr.department = header.department;
  if (header.warehouse != null) pr.warehouse = header.warehouse;
  if (header.remarks != null) pr.remarks = header.remarks;
  if (header.lines != null) {
    pr.lines = header.lines;
    pr.markModified('lines');
  }
  await pr.save();

  await logApprovalHistory({
    documentType: 'PR',
    documentId: pr._id,
    stepName: 'Edit',
    action: 'Updated',
    actionBy: user,
    actionByRole: user.roleName,
    previousStatus: pr.status,
    newStatus: pr.status,
    comment: 'Purchase request updated',
  });

  return getPurchaseRequestById(id, user);
}

function assertProcurementCanSubmitPr(user) {
  if (!userCanProcurementEditPr(user)) {
    const err = new Error('Only Procurement can submit or resubmit purchase requests');
    err.code = 'FORBIDDEN';
    throw err;
  }
}

export async function submitPurchaseRequest(id, user, { __v } = {}) {
  await connectDB();
  const pr = await loadPrForUpdate(id, user);
  assertProcurementCanSubmitPr(user);
  if (!isEditablePrStatus(pr.status)) {
    const err = new Error('Only draft or rejected purchase requests can be submitted');
    err.code = 'INVALID_STATUS';
    throw err;
  }
  if (pr.sapPRDocEntry) {
    const err = new Error('Purchase request cannot be resubmitted after SAP creation');
    err.code = 'INVALID_STATUS';
    throw err;
  }
  if (normalizePrStatus(pr.status) === 'Creating in SAP') {
    const err = new Error('Purchase request cannot be submitted while SAP creation is in progress');
    err.code = 'INVALID_STATUS';
    throw err;
  }
  if (__v != null && __v !== pr.__v) {
    const err = new Error('Document changed');
    err.code = 'VERSION_CONFLICT';
    throw err;
  }
  const steps = await getApprovalSteps('PR');
  const next = getInitialSubmitState(steps);
  const previousStatus = pr.status;
  const isResubmit = isResubmittablePrStatus(pr.status);
  pr.status = next.status;
  pr.currentApprovalStep = next.currentApprovalStep;
  await pr.save();

  const step = getCurrentStep(steps, pr.currentApprovalStep);
  await logApprovalHistory({
    documentType: 'PR',
    documentId: pr._id,
    stepName: isResubmit ? 'Resubmit' : step?.stepName || 'Submit',
    action: isResubmit ? 'Resubmitted' : 'Submitted',
    actionBy: user,
    actionByRole: user.roleName,
    previousStatus,
    newStatus: pr.status,
  });

  notifyWorkflowEmailSafe(
    'pr.created',
    {
      ...buildPrEmailContext(pr),
      status: pr.status,
      documentTypeLabel: 'Purchase Request',
    },
    { documentType: 'PR', documentId: pr._id.toString() },
  );

  return getPurchaseRequestById(id, user);
}

export async function approvePurchaseRequest(id, user, { comment, __v } = {}) {
  await connectDB();
  const pr = await loadPrForUpdate(id, user);
  const steps = await getApprovalSteps('PR');
  const step = getCurrentStep(steps, pr.currentApprovalStep);
  if (!step) {
    const err = new Error('No pending approval step');
    err.code = 'INVALID_STATUS';
    throw err;
  }
  assertUserCanApproveDocument({
    documentType: 'PR',
    document: pr.toObject(),
    user,
    approvalSteps: steps,
    step,
    action: 'approve',
  });
  assertImplementedCompletionPolicy(step);
  assertApprovalVersionMatches(pr, __v);

  const previousStatus = pr.status;
  const after = getStateAfterApproval(steps, pr.currentApprovalStep);

  const updated = await atomicDocumentStepTransition(
    PurchaseRequest,
    buildAtomicStepFilter(pr, __v),
    {
      status: after.status,
      currentApprovalStep: after.currentApprovalStep,
    },
  );

  await logStepApprovalHistory({
    documentType: 'PR',
    documentId: pr._id,
    step,
    action: 'Approved',
    user,
    comment,
    previousStatus,
    newStatus: after.status,
  });

  if (after.isFinal) {
    notifyWorkflowEmailSafe(
      'pr.pm.approved',
      {
        ...buildPrEmailContext(updated),
        status: 'Approved — SAP creation has started',
        documentTypeLabel: 'Purchase Request',
      },
      { documentType: 'PR', documentId: updated._id.toString() },
    );

    const sapResult = await createSapPurchaseRequest(updated._id.toString(), user);
    const refreshed = await PurchaseRequest.findById(id).lean();
    return buildApprovalActionResult('PR', sanitizePr(refreshed), user, {
      message: 'Approved successfully',
      sapResult,
    });
  }

  notifyWorkflowEmailSafe(
    'pr.whs.approved',
    {
      ...buildPrEmailContext(updated),
      status: after.status,
      documentTypeLabel: 'Purchase Request',
    },
    { documentType: 'PR', documentId: updated._id.toString() },
  );

  return buildApprovalActionResult('PR', sanitizePr(updated.toObject()), user, {
    message: 'Approved successfully',
    sapResult: null,
  });
}

export async function rejectPurchaseRequest(id, user, { comment, __v } = {}) {
  await connectDB();
  const pr = await loadPrForUpdate(id, user);
  const steps = await getApprovalSteps('PR');
  const step = getCurrentStep(steps, pr.currentApprovalStep);
  if (!step) {
    const err = new Error('No pending approval step');
    err.code = 'INVALID_STATUS';
    throw err;
  }
  assertUserCanApproveDocument({
    documentType: 'PR',
    document: pr.toObject(),
    user,
    approvalSteps: steps,
    step,
    action: 'reject',
  });
  assertImplementedCompletionPolicy(step);
  assertApprovalVersionMatches(pr, __v);

  const previousStatus = pr.status;
  const rejectedStatus = rejectedStatusForDocumentType('PR');

  const updated = await atomicDocumentStepTransition(
    PurchaseRequest,
    buildAtomicStepFilter(pr, __v),
    {
      status: rejectedStatus,
      currentApprovalStep: 0,
    },
  );

  await logStepApprovalHistory({
    documentType: 'PR',
    documentId: pr._id,
    step,
    action: 'Rejected',
    user,
    comment,
    previousStatus,
    newStatus: rejectedStatus,
  });

  notifyWorkflowEmailSafe(
    'pr.rejected',
    {
      ...buildPrEmailContext(updated),
      status: rejectedStatus,
      comment,
      rejectionReason: comment,
      rejectingStep: step?.stepName || null,
      rejectingStepName: step?.stepName || null,
      rejectingUserName: user.name || user.username || user.email,
      rejectedAt: new Date().toISOString(),
      documentTypeLabel: 'Purchase Request',
    },
    { documentType: 'PR', documentId: updated._id.toString() },
  );

  return buildApprovalActionResult('PR', sanitizePr(updated.toObject()), user, {
    message: 'Rejected successfully',
    sapResult: null,
  });
}

export async function retrySapPurchaseRequest(id, user) {
  await connectDB();
  const pr = await PurchaseRequest.findById(id).lean();
  if (!pr) {
    const err = new Error('Purchase request not found');
    err.code = 'NOT_FOUND';
    throw err;
  }
  const [matrixSteps, approvalHistory] = await Promise.all([
    getApprovalSteps('PR'),
    getApprovalHistory('PR', id),
  ]);
  if (
    !canUserRetrySapDocument({
      user,
      documentType: 'PR',
      document: pr,
      approvalSteps: matrixSteps,
      approvalHistory,
    })
  ) {
    const err = new Error('You do not have permission to retry SAP creation');
    err.code = 'FORBIDDEN';
    throw err;
  }
  if (pr.sapPRDocEntry) {
    const err = new Error('SAP PR already exists');
    err.code = 'DUPLICATE_SAP';
    throw err;
  }
  if (!['Approved', 'Failed to Create in SAP'].includes(pr.status)) {
    const err = new Error('Purchase request is not eligible for SAP retry');
    err.code = 'INVALID_STATUS';
    throw err;
  }
  const result = await createSapPurchaseRequest(id, user);
  const refreshed = await PurchaseRequest.findById(id).lean();
  return { pr: sanitizePr(refreshed), sapResult: result };
}

/** @deprecated Use listPrsReadyForPo from purchaseOrdersService (approved-for-po API). */
export async function listApprovedForPo(user, { page, limit }) {
  const { listPrsReadyForPo } = await import('@/lib/purchaseOrdersService.js');
  return listPrsReadyForPo(user, { page, limit });
}
