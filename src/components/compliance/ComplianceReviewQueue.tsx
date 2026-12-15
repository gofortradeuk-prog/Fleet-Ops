import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  History,
  Play,
  Search,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import {
  getTodayIso,
  isDocApprovedStatus,
  isDocExpiredStatus,
  isDocPendingReviewStatus,
  normalizeDocTypeKey,
  transitionComplianceDocumentStatus,
  type ComplianceWorkspaceData,
} from '../../services/compliance.service';
import type { VendorDocumentRecord } from '../../types/vendor';

interface ComplianceReviewQueueProps {
  data: ComplianceWorkspaceData;
  canApprove: boolean;
  onRefresh: () => Promise<void>;
  preselectedDocId?: string | null;
}

type StatusQueueFilter =
  | 'QUEUE'
  | 'Uploaded'
  | 'Under Review'
  | 'Approved'
  | 'Rejected'
  | 'Expired'
  | 'ALL';

function isImageDoc(docRecord: VendorDocumentRecord): boolean {
  const mime = (docRecord.mimeType || '').toLowerCase();
  if (mime.startsWith('image/')) return true;
  const target = (docRecord.fileName || docRecord.fileUrl || '').toLowerCase();
  return /\.(png|jpe?g|webp|gif)(\?|$)/i.test(target);
}

export const ComplianceReviewQueue: React.FC<ComplianceReviewQueueProps> = ({
  data,
  canApprove,
  onRefresh,
  preselectedDocId,
}) => {
  const { userProfile } = useAuth();
  const { showToast } = useToast();
  const todayIso = getTodayIso();

  const [statusFilter, setStatusFilter] = useState<StatusQueueFilter>('QUEUE');
  const [entityTypeFilter, setEntityTypeFilter] = useState<
    'ALL' | 'vehicle' | 'driver' | 'guard' | 'vendor' | 'subvendor'
  >('ALL');
  const [search, setSearch] = useState('');
  const [selectedDocId, setSelectedDocId] = useState<string | null>(preselectedDocId ?? null);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [busyAction, setBusyAction] = useState(false);

  useEffect(() => {
    if (preselectedDocId) {
      setSelectedDocId(preselectedDocId);
    }
  }, [preselectedDocId]);

  const vendorById = useMemo(
    () => new Map(data.vendors.map((v) => [v.id, v])),
    [data.vendors]
  );
  const vehicleById = useMemo(
    () => new Map(data.vehicles.map((v) => [v.id, v])),
    [data.vehicles]
  );
  const driverById = useMemo(
    () => new Map(data.drivers.map((d) => [d.id, d])),
    [data.drivers]
  );
  const guardById = useMemo(
    () => new Map((data.guards || []).map((g) => [g.id, g])),
    [data.guards]
  );

  // Latest version per entity + docType for the main review queue
  const latestDocs = useMemo(() => {
    const map = new Map<string, VendorDocumentRecord>();
    for (const d of data.documents) {
      if (d.isDeleted) continue;
      const key = `${d.entityType}:${d.entityId}:${normalizeDocTypeKey(d.docType)}`;
      const prev = map.get(key);
      if (!prev || (d.version || 0) > (prev.version || 0)) {
        map.set(key, d);
      }
    }
    return Array.from(map.values()).sort((a, b) => (b.version || 1) - (a.version || 1));
  }, [data.documents]);

  const getEntityDisplay = (d: VendorDocumentRecord) => {
    if (d.entityLabel) return d.entityLabel;
    if (d.entityType === 'vehicle') return vehicleById.get(d.entityId)?.regNo || d.entityId;
    if (d.entityType === 'driver') return driverById.get(d.entityId)?.name || d.entityId;
    if (d.entityType === 'guard') return guardById.get(d.entityId)?.name || d.entityId;
    return vendorById.get(d.entityId)?.legalName || d.entityId;
  };

  const filteredQueue = useMemo(() => {
    const q = search.trim().toLowerCase();
    return latestDocs.filter((d) => {
      const expired = isDocExpiredStatus(d, todayIso);
      if (statusFilter === 'QUEUE') {
        if (expired || !isDocPendingReviewStatus(d.status)) return false;
      } else if (statusFilter === 'Approved') {
        if (expired || !isDocApprovedStatus(d.status)) return false;
      } else if (statusFilter === 'Expired') {
        if (!expired) return false;
      } else if (statusFilter === 'Uploaded') {
        if (expired || (d.status !== 'Uploaded' && d.status !== 'Pending')) return false;
      } else if (statusFilter !== 'ALL') {
        if (expired || d.status !== statusFilter) return false;
      }

      if (entityTypeFilter !== 'ALL' && d.entityType !== entityTypeFilter) return false;

      if (!q) return true;
      const entityName = getEntityDisplay(d).toLowerCase();
      const vendorName = (vendorById.get(d.ownerVendorId)?.legalName || '').toLowerCase();
      return (
        entityName.includes(q) ||
        vendorName.includes(q) ||
        d.docType.toLowerCase().includes(q) ||
        (d.docNumber || '').toLowerCase().includes(q)
      );
    });
  }, [latestDocs, statusFilter, entityTypeFilter, search, todayIso, vendorById, vehicleById, driverById]);

  const selectedDoc = useMemo(() => {
    if (!selectedDocId) return filteredQueue[0] ?? null;
    return (
      data.documents.find((d) => d.id === selectedDocId) ??
      filteredQueue[0] ??
      null
    );
  }, [data.documents, filteredQueue, selectedDocId]);

  const versionHistory = useMemo(() => {
    if (!selectedDoc) return [];
    const key = normalizeDocTypeKey(selectedDoc.docType);
    return data.documents
      .filter(
        (d) =>
          !d.isDeleted &&
          d.entityId === selectedDoc.entityId &&
          normalizeDocTypeKey(d.docType) === key
      )
      .sort((a, b) => (b.version || 0) - (a.version || 0));
  }, [data.documents, selectedDoc]);

  const handleTransition = async (
    nextStatus: 'Under Review' | 'Approved' | 'Rejected',
    reason?: string
  ) => {
    const actorUid = userProfile?.uid;
    if (!actorUid || !selectedDoc) return;
    setBusyAction(true);
    try {
      const res = await transitionComplianceDocumentStatus(
        actorUid,
        selectedDoc,
        nextStatus,
        {
          rejectReason: reason,
          allDocuments: data.documents,
          docTypes: data.docTypes,
          vehicle:
            selectedDoc.entityType === 'vehicle'
              ? vehicleById.get(selectedDoc.entityId)
              : undefined,
          driver:
            selectedDoc.entityType === 'driver'
              ? driverById.get(selectedDoc.entityId)
              : undefined,
          guard:
            selectedDoc.entityType === 'guard'
              ? guardById.get(selectedDoc.entityId)
              : undefined,
          vendor: vendorById.get(selectedDoc.ownerVendorId),
        }
      );

      setRejectOpen(false);
      setRejectReason('');
      await onRefresh();

      if (nextStatus === 'Rejected') {
        showToast({
          variant: 'success',
          title: 'Document rejected',
          description:
            res.notifiedUsersCount > 0
              ? `Vendor portal notified (${res.notifiedUsersCount} recipient(s)).`
              : 'Asset marked Non-Compliant until a replacement version is approved.',
        });
      } else {
        showToast({
          variant: 'success',
          title:
            nextStatus === 'Approved'
              ? 'Document approved & compliance recalculated'
              : 'Document moved to Under Review',
        });
      }
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Status update failed',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setBusyAction(false);
    }
  };

  const statusBadge = (d: VendorDocumentRecord) => {
    if (isDocExpiredStatus(d, todayIso)) {
      return (
        <span className="inline-flex rounded-md bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700">
          Expired
        </span>
      );
    }
    if (isDocApprovedStatus(d.status)) {
      return (
        <span className="inline-flex rounded-md bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">
          Approved
        </span>
      );
    }
    if (d.status === 'Rejected') {
      return (
        <span className="inline-flex rounded-md bg-rose-50 px-2 py-0.5 text-xs font-medium text-rose-700">
          Rejected
        </span>
      );
    }
    if (d.status === 'Under Review') {
      return (
        <span className="inline-flex rounded-md bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700">
          Under Review
        </span>
      );
    }
    return (
      <span className="inline-flex rounded-md bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700">
        {d.status === 'Pending' ? 'Uploaded' : d.status}
      </span>
    );
  };

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      {/* Left Queue Pane */}
      <div className="flex flex-col rounded-xl border border-slate-200 bg-white shadow-xs lg:col-span-5">
        <div className="space-y-3 border-b border-slate-200 p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Verification Queue</h2>
            <span className="text-xs text-slate-500">{filteredQueue.length} item(s)</span>
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search cab reg, driver, vendor, doc type..."
              className="w-full rounded-lg border border-slate-300 py-1.5 pl-8 pr-3 text-xs focus:border-blue-500 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as StatusQueueFilter)}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700"
            >
              <option value="QUEUE">Review Queue (Pending/Review)</option>
              <option value="Uploaded">Uploaded</option>
              <option value="Under Review">Under Review</option>
              <option value="Approved">Approved</option>
              <option value="Rejected">Rejected</option>
              <option value="Expired">Expired</option>
              <option value="ALL">All Latest Docs</option>
            </select>
            <select
              value={entityTypeFilter}
              onChange={(e) =>
                setEntityTypeFilter(
                  e.target.value as 'ALL' | 'vehicle' | 'driver' | 'guard' | 'vendor' | 'subvendor'
                )
              }
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700"
            >
              <option value="ALL">All Entities</option>
              <option value="vehicle">Vehicles</option>
              <option value="driver">Drivers</option>
              <option value="guard">Guards</option>
              <option value="vendor">Vendors</option>
              <option value="subvendor">Sub-vendors</option>
            </select>
          </div>
        </div>

        <div className="max-h-[650px] divide-y divide-slate-100 overflow-y-auto">
          {filteredQueue.length === 0 ? (
            <div className="px-4 py-12 text-center text-sm text-slate-500">
              No documents match the current review filter.
            </div>
          ) : (
            filteredQueue.map((d) => {
              const active = selectedDoc?.id === d.id;
              return (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => {
                    setSelectedDocId(d.id);
                    setRejectOpen(false);
                  }}
                  className={`w-full px-4 py-3 text-left transition-colors ${
                    active ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-slate-900">
                        {d.docType} <span className="text-xs font-normal text-slate-500">v{d.version}</span>
                      </p>
                      <p className="truncate text-xs text-slate-600">
                        <span className="capitalize">{d.entityType}</span>: {getEntityDisplay(d)}
                      </p>
                      <p className="truncate text-[11px] text-slate-500">
                        {vendorById.get(d.ownerVendorId)?.legalName || d.ownerVendorId}
                        {d.expiryDate ? ` • Exp: ${d.expiryDate}` : ''}
                      </p>
                    </div>
                    <div className="shrink-0">{statusBadge(d)}</div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Right Side-by-Side Document Viewer & Approval Controls */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-xs lg:col-span-7">
        {!selectedDoc ? (
          <div className="flex h-96 flex-col items-center justify-center p-8 text-center text-slate-500">
            <FileText className="h-10 w-10 text-slate-300" />
            <p className="mt-2 text-sm font-medium text-slate-700">
              Select a document from the queue to inspect
            </p>
            <p className="mt-1 text-xs text-slate-500">
              View the uploaded PDF/image side-by-side with metadata and version history.
            </p>
          </div>
        ) : (
          <div className="flex flex-col divide-y divide-slate-200">
            {/* Header & Action Buttons */}
            <div className="space-y-3 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-semibold text-slate-900">
                      {selectedDoc.docType} (v{selectedDoc.version})
                    </h3>
                    {statusBadge(selectedDoc)}
                  </div>
                  <p className="mt-0.5 text-xs text-slate-600">
                    <span className="capitalize font-medium">{selectedDoc.entityType}</span>:{' '}
                    {getEntityDisplay(selectedDoc)} • Vendor:{' '}
                    {vendorById.get(selectedDoc.ownerVendorId)?.legalName ||
                      selectedDoc.ownerVendorId}
                  </p>
                </div>

                <a
                  href={selectedDoc.fileUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Open Full File
                </a>
              </div>

              {/* Metadata Grid */}
              <div className="grid grid-cols-2 gap-3 rounded-lg bg-slate-50 p-3 text-xs sm:grid-cols-4">
                <div>
                  <span className="text-slate-500">Document No</span>
                  <p className="mt-0.5 font-medium text-slate-900">
                    {selectedDoc.docNumber || '—'}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">Issue Date</span>
                  <p className="mt-0.5 font-medium text-slate-900">
                    {selectedDoc.issueDate || '—'}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">Expiry Date</span>
                  <p className="mt-0.5 font-medium text-slate-900">
                    {selectedDoc.expiryDate || 'No Expiry'}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">File Size</span>
                  <p className="mt-0.5 font-medium text-slate-900">
                    {selectedDoc.fileSizeBytes
                      ? `${(selectedDoc.fileSizeBytes / 1024).toFixed(0)} KB`
                      : selectedDoc.fileName || 'Uploaded'}
                  </p>
                </div>
              </div>

              {selectedDoc.rejectReason && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                  <span className="font-semibold">Rejection Reason:</span> {selectedDoc.rejectReason}
                </div>
              )}

              {/* Approval Controls */}
              {canApprove && (
                <div className="space-y-3 pt-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {(selectedDoc.status === 'Uploaded' || selectedDoc.status === 'Pending') && (
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => handleTransition('Under Review')}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-300 bg-indigo-50 px-3 py-1.5 text-xs font-medium text-indigo-700 hover:bg-indigo-100 disabled:opacity-50"
                      >
                        <Play className="h-3.5 w-3.5" />
                        Mark Under Review
                      </button>
                    )}

                    {!isDocApprovedStatus(selectedDoc.status) && (
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => handleTransition('Approved')}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Approve Document
                      </button>
                    )}

                    {selectedDoc.status !== 'Rejected' && (
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => setRejectOpen((o) => !o)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3.5 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Reject Document
                      </button>
                    )}
                  </div>

                  {rejectOpen && (
                    <div className="rounded-lg border border-rose-200 bg-rose-50/70 p-3 space-y-2">
                      <label className="block text-xs font-medium text-rose-900">
                        Rejection Reason (sent as notification to vendor)
                      </label>
                      <textarea
                        value={rejectReason}
                        onChange={(e) => setRejectReason(e.target.value)}
                        rows={2}
                        placeholder="e.g. Blurry scan, chassis number mismatch, or expired policy stamp..."
                        className="w-full rounded-lg border border-rose-300 bg-white p-2 text-xs text-slate-900 focus:border-rose-500 focus:outline-none"
                      />
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setRejectOpen(false)}
                          className="rounded-lg border border-slate-300 bg-white px-3 py-1 text-xs font-medium text-slate-700"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={busyAction || rejectReason.trim().length < 3}
                          onClick={() => handleTransition('Rejected', rejectReason)}
                          className="rounded-lg bg-rose-600 px-3 py-1 text-xs font-medium text-white hover:bg-rose-700 disabled:opacity-50"
                        >
                          Confirm Rejection &amp; Notify Vendor
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Inline Document Preview */}
            <div className="bg-slate-900/95 p-4">
              {isImageDoc(selectedDoc) ? (
                <div className="flex max-h-[420px] items-center justify-center overflow-hidden rounded-lg bg-slate-950">
                  <img
                    src={selectedDoc.fileUrl}
                    alt={`${selectedDoc.docType} preview`}
                    className="max-h-[420px] w-auto object-contain"
                  />
                </div>
              ) : (
                <div className="overflow-hidden rounded-lg bg-white">
                  <iframe
                    src={selectedDoc.fileUrl}
                    title={`${selectedDoc.docType} PDF preview`}
                    className="h-[420px] w-full border-0"
                  />
                </div>
              )}
            </div>

            {/* Version History */}
            <div className="p-4">
              <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                <History className="h-4 w-4 text-slate-500" />
                Version History ({versionHistory.length})
              </div>
              <div className="space-y-1.5">
                {versionHistory.map((ver) => {
                  const isCurrent = ver.id === selectedDoc.id;
                  return (
                    <div
                      key={ver.id}
                      onClick={() => setSelectedDocId(ver.id)}
                      className={`flex cursor-pointer flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs transition-colors ${
                        isCurrent
                          ? 'border-blue-400 bg-blue-50/50'
                          : 'border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-slate-900">v{ver.version}</span>
                        {statusBadge(ver)}
                        <span className="text-slate-600">
                          {ver.fileName || ver.docNumber || 'Uploaded file'}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 text-slate-500">
                        {ver.expiryDate && (
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3 w-3" /> Exp: {ver.expiryDate}
                          </span>
                        )}
                        <a
                          href={ver.fileUrl}
                          target="_blank"
                          rel="noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="text-blue-600 hover:underline"
                        >
                          View
                        </a>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
