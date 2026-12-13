import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Building2,
  CheckCircle2,
  ExternalLink,
  FileCheck2,
  FileText,
  Plus,
  ShieldCheck,
  Upload,
  UserPlus,
  X,
  XCircle,
} from 'lucide-react';
import { Can } from '../auth/Can';
import { useToast } from '../../context/ToastContext';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import {
  computeVendorCompliance,
  createVendorDocument,
  normalizeVendorStatus,
  reviewVendorDocument,
  updateVendorStatus,
  uploadVendorDocumentFile,
} from '../../services/vendors.service';
import type { ClientRecord, UserRecord, VendorRecord } from '../../types/auth';
import type { SiteRecord, ZoneRecord } from '../../types/masters';
import {
  VENDOR_REQUIRED_DOC_TYPES,
  type VendorDocumentRecord,
  type VendorLifecycleStatus,
  type VendorScorecard,
} from '../../types/vendor';

interface VendorDetailDrawerProps {
  vendor: VendorRecord | null;
  currentUser: UserRecord;
  allVendors: VendorRecord[];
  clients: ClientRecord[];
  zones: ZoneRecord[];
  sites: SiteRecord[];
  documents: VendorDocumentRecord[];
  scorecard?: VendorScorecard;
  onClose: () => void;
  onEdit: (vendor: VendorRecord) => void;
  onCreatePortalUser: (vendor: VendorRecord) => void;
  onAddSubVendor?: (parentVendor: VendorRecord) => void;
  onRefresh: () => Promise<void>;
}

export const VendorDetailDrawer: React.FC<VendorDetailDrawerProps> = ({
  vendor,
  currentUser,
  allVendors,
  clients,
  zones,
  sites,
  documents,
  scorecard,
  onClose,
  onEdit,
  onCreatePortalUser,
  onAddSubVendor,
  onRefresh,
}) => {
  const { showToast } = useToast();
  const [activeTab, setActiveTab] = useState<'overview' | 'documents' | 'scorecard'>('overview');

  const [docType, setDocType] = useState<string>(VENDOR_REQUIRED_DOC_TYPES[0]);
  const [docNumber, setDocNumber] = useState('');
  const [issueDate, setIssueDate] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [manualFileUrl, setManualFileUrl] = useState('');
  const [uploadingDoc, setUploadingDoc] = useState(false);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [updatingStatus, setUpdatingStatus] = useState(false);

  const vendorDocs = useMemo(
    () =>
      vendor
        ? documents
            .filter((d) => d.entityId === vendor.id && !d.isDeleted)
            .sort((a, b) => (b.version || 0) - (a.version || 0))
        : [],
    [documents, vendor]
  );

  const compliance = useMemo(
    () => (vendor ? computeVendorCompliance(vendor.id, documents) : null),
    [vendor, documents]
  );

  const childSubVendors = useMemo(
    () =>
      vendor && vendor.level === 'vendor'
        ? allVendors.filter(
            (v) => v.level === 'subvendor' && v.parentVendorId === vendor.id && !v.isDeleted
          )
        : [],
    [allVendors, vendor]
  );

  const parentVendor = useMemo(
    () =>
      vendor?.parentVendorId
        ? allVendors.find((v) => v.id === vendor.parentVendorId) ?? null
        : null,
    [allVendors, vendor]
  );

  if (!vendor) return null;

  const moduleKey = vendor.level === 'vendor' ? 'vendors' : 'subVendors';
  const currentLifecycle = normalizeVendorStatus(vendor.status);
  const todayIso = new Date().toISOString().slice(0, 10);

  const handleLifecycleChange = async (nextStatus: VendorLifecycleStatus) => {
    if (!currentUser.uid || nextStatus === currentLifecycle) return;
    setUpdatingStatus(true);
    try {
      await updateVendorStatus(currentUser.uid, vendor, nextStatus);
      showToast({
        variant: 'success',
        title: `${vendor.legalName} marked ${nextStatus}`,
      });
      await onRefresh();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Status update failed',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setUpdatingStatus(false);
    }
  };

  const handleUploadDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser.uid) return;
    if (!file && !manualFileUrl.trim()) {
      showToast({
        variant: 'warning',
        title: 'Select a document file or paste a file URL',
      });
      return;
    }

    setUploadingDoc(true);
    try {
      let fileUrl = manualFileUrl.trim();
      let fileName = 'External Document Link';

      if (file) {
        try {
          const uploaded = await uploadVendorDocumentFile(vendor.id, docType, file);
          fileUrl = uploaded.fileUrl;
          fileName = uploaded.fileName;
        } catch (storageErr) {
          if (!fileUrl) {
            throw new Error(
              `Firebase Storage upload failed (${extractFriendlyErrorMessage(
                storageErr
              )}). Paste a document URL below if Storage rules are not enabled yet.`
            );
          }
        }
      }

      await createVendorDocument(currentUser.uid, {
        entityType: vendor.level,
        entityId: vendor.id,
        ownerVendorId: vendor.id,
        parentVendorId: vendor.parentVendorId ?? null,
        docType,
        docNumber,
        issueDate,
        expiryDate,
        fileUrl,
        fileName,
        existingDocs: documents,
      });

      setDocNumber('');
      setIssueDate('');
      setExpiryDate('');
      setFile(null);
      setManualFileUrl('');
      showToast({
        variant: 'success',
        title: `${docType} uploaded`,
        description: 'Document submitted for compliance review.',
      });
      await onRefresh();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Document upload failed',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setUploadingDoc(false);
    }
  };

  const handleReviewDoc = async (
    docItem: VendorDocumentRecord,
    decision: 'Verified' | 'Rejected'
  ) => {
    if (!currentUser.uid) return;
    try {
      await reviewVendorDocument(
        currentUser.uid,
        docItem,
        decision,
        decision === 'Rejected' ? rejectReason || 'Rejected by compliance reviewer' : undefined
      );
      setRejectingId(null);
      setRejectReason('');
      showToast({
        variant: 'success',
        title: `${docItem.docType} marked ${decision}`,
      });
      await onRefresh();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Review failed',
        description: extractFriendlyErrorMessage(err),
      });
    }
  };

  const statusColorClass = (st: VendorLifecycleStatus) => {
    if (st === 'Active') return 'text-emerald-700 bg-emerald-50 border-emerald-200';
    if (st === 'Pending Compliance') return 'text-amber-700 bg-amber-50 border-amber-200';
    if (st === 'Blacklisted' || st === 'Suspended')
      return 'text-red-700 bg-red-50 border-red-200';
    return 'text-slate-700 bg-slate-100 border-slate-200';
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/40">
      <div className="flex h-full w-full max-w-3xl flex-col bg-white shadow-2xl">
        {/* Header */}
        <div className="border-b border-slate-200 px-6 py-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-mono font-semibold text-slate-500">
                  {vendor.code}
                </span>
                <span
                  className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium ${statusColorClass(
                    currentLifecycle
                  )}`}
                >
                  {currentLifecycle}
                </span>
                <span className="text-xs text-slate-500">
                  {vendor.level === 'vendor'
                    ? 'Primary Vendor'
                    : `Sub-vendor${parentVendor ? ` of ${parentVendor.legalName}` : ''}`}
                </span>
              </div>
              <h2 className="mt-1 font-display text-xl font-bold text-slate-900">
                {vendor.legalName}
              </h2>
              {vendor.tradeName && (
                <p className="text-xs text-slate-500">Trade Name: {vendor.tradeName}</p>
              )}
            </div>

            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              aria-label="Close drawer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* Action Bar */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Can module="users" action="create">
                <button
                  type="button"
                  onClick={() => onCreatePortalUser(vendor)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  Create Portal User
                </button>
              </Can>
              <Can module={moduleKey} action="edit">
                <button
                  type="button"
                  onClick={() => onEdit(vendor)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  Edit Profile
                </button>
              </Can>
              {vendor.level === 'vendor' && onAddSubVendor && (
                <Can module="subVendors" action="create">
                  <button
                    type="button"
                    onClick={() => onAddSubVendor(vendor)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Sub-vendor
                  </button>
                </Can>
              )}
            </div>

            <Can module={moduleKey} action="approve">
              <select
                value={currentLifecycle}
                disabled={updatingStatus}
                onChange={(e) => handleLifecycleChange(e.target.value as VendorLifecycleStatus)}
                aria-label="Change lifecycle status"
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700"
              >
                <option value="Draft">Draft</option>
                <option value="Pending Compliance">Pending Compliance</option>
                <option value="Active">Active</option>
                <option value="Suspended">Suspended</option>
                <option value="Blacklisted">Blacklisted</option>
              </select>
            </Can>
          </div>

          {/* Drawer Tabs */}
          <div className="mt-4 flex gap-1 border-t border-slate-100 pt-3">
            {(
              [
                { id: 'overview', label: 'Overview & Allocations' },
                {
                  id: 'documents',
                  label: `Documents (${compliance?.verifiedDocsCount ?? 0}/${
                    compliance?.requiredDocsCount ?? 5
                  })`,
                },
                { id: 'scorecard', label: 'Scorecard' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  activeTab === tab.id
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Drawer Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {activeTab === 'overview' && (
            <>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="rounded-xl border border-slate-200 p-4 space-y-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Contact &amp; Address
                  </h3>
                  <div className="text-sm font-medium text-slate-900">
                    {vendor.contactPerson || 'No primary contact'}
                  </div>
                  <div className="text-xs text-slate-600">{vendor.phone || '—'}</div>
                  <div className="text-xs text-slate-600">{vendor.email || '—'}</div>
                  <div className="text-xs text-slate-500 pt-1">{vendor.address || '—'}</div>
                </div>

                <div className="rounded-xl border border-slate-200 p-4 space-y-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Tax &amp; Payment Terms
                  </h3>
                  <div className="grid grid-cols-2 gap-y-1.5 text-xs">
                    <span className="text-slate-500">GSTIN</span>
                    <span className="font-mono text-slate-900">{vendor.gst || '—'}</span>
                    <span className="text-slate-500">PAN</span>
                    <span className="font-mono text-slate-900">{vendor.pan || '—'}</span>
                    <span className="text-slate-500">TDS</span>
                    <span className="text-slate-900 tabular-nums">
                      {vendor.tdsApplicable === false
                        ? 'Not Applicable'
                        : `Yes (${vendor.tdsPct ?? 1}%)`}
                    </span>
                    <span className="text-slate-500">GST Rate</span>
                    <span className="text-slate-900 tabular-nums">
                      {vendor.gstApplicable === false
                        ? 'Not Applicable'
                        : `Yes (${vendor.gstPct ?? 5}%)`}
                    </span>
                    <span className="text-slate-500">Payment Terms</span>
                    <span className="text-slate-900">{vendor.paymentTerms || '30 Days'}</span>
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 p-4">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                  Bank Account Details
                </h3>
                <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
                  <div>
                    <div className="text-slate-500">Account Holder</div>
                    <div className="mt-0.5 font-medium text-slate-900">
                      {vendor.bank?.accountHolder || vendor.bank?.accountName || '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Bank Name</div>
                    <div className="mt-0.5 font-medium text-slate-900">
                      {vendor.bank?.bankName || '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Account No</div>
                    <div className="mt-0.5 font-mono text-slate-900">
                      {vendor.bank?.accountNumber || '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">IFSC</div>
                    <div className="mt-0.5 font-mono text-slate-900">
                      {vendor.bank?.ifsc || '—'}
                    </div>
                  </div>
                </div>
              </div>

              {/* Assigned Clients & Zones/Sites */}
              <div className="rounded-xl border border-slate-200 p-4 space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Assigned Clients, Zones &amp; Sites
                </h3>
                {(!vendor.clientIds || vendor.clientIds.length === 0) ? (
                  <p className="text-xs text-slate-500">No clients assigned yet.</p>
                ) : (
                  <div className="space-y-2.5">
                    {vendor.clientIds.map((cid) => {
                      const cli = clients.find((c) => c.id === cid);
                      const assign = vendor.clientAssignments?.find((a) => a.clientId === cid);
                      const assignedZones = (assign?.zoneIds ?? vendor.zoneIds ?? []).filter(
                        (zid) => zones.some((z) => z.id === zid && z.clientId === cid)
                      );
                      const assignedSites = (assign?.siteIds ?? vendor.siteIds ?? []).filter(
                        (sid) => sites.some((s) => s.id === sid && s.clientId === cid)
                      );

                      return (
                        <div
                          key={cid}
                          className="rounded-lg border border-slate-100 bg-slate-50/70 p-3"
                        >
                          <div className="flex items-center gap-2">
                            <Building2 className="h-4 w-4 text-slate-500" />
                            <span className="text-sm font-semibold text-slate-900">
                              {cli ? `${cli.name} (${cli.code})` : cid}
                            </span>
                          </div>
                          <div className="mt-2 grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
                            <div>
                              <span className="font-medium text-slate-600">Zones: </span>
                              <span className="text-slate-700">
                                {assignedZones.length > 0
                                  ? assignedZones
                                      .map((zid) => zones.find((z) => z.id === zid)?.code || zid)
                                      .join(', ')
                                  : 'All / Unspecified'}
                              </span>
                            </div>
                            <div>
                              <span className="font-medium text-slate-600">Sites: </span>
                              <span className="text-slate-700">
                                {assignedSites.length > 0
                                  ? assignedSites
                                      .map((sid) => sites.find((s) => s.id === sid)?.name || sid)
                                      .join(', ')
                                  : 'All / Unspecified'}
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {vendor.level === 'vendor' && (
                <div className="rounded-xl border border-slate-200 p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                      Linked Sub-vendors ({childSubVendors.length})
                    </h3>
                  </div>
                  {childSubVendors.length === 0 ? (
                    <p className="text-xs text-slate-500">No sub-vendors linked under this vendor.</p>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {childSubVendors.map((sub) => (
                        <div
                          key={sub.id}
                          className="flex items-center justify-between py-2 text-xs"
                        >
                          <div>
                            <span className="font-medium text-slate-900">{sub.legalName}</span>
                            <span className="ml-2 font-mono text-slate-400">{sub.code}</span>
                          </div>
                          <span className="text-slate-600">{normalizeVendorStatus(sub.status)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {activeTab === 'documents' && (
            <div className="space-y-6">
              {/* Compliance Checklist Summary */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="h-4 w-4 text-slate-700" />
                    <span className="text-sm font-semibold text-slate-900">
                      Onboarding Document Checklist
                    </span>
                  </div>
                  <span className="text-xs font-semibold text-slate-700 tabular-nums">
                    {compliance?.verifiedDocsCount ?? 0} / {compliance?.requiredDocsCount ?? 5}{' '}
                    Verified ({compliance?.compliancePct ?? 0}%)
                  </span>
                </div>
                <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {VENDOR_REQUIRED_DOC_TYPES.map((reqType) => {
                    const latest = vendorDocs.find((d) => d.docType === reqType);
                    const isExpired = Boolean(latest?.expiryDate && latest.expiryDate < todayIso);
                    return (
                      <div
                        key={reqType}
                        className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                      >
                        <span className="font-medium text-slate-800">{reqType}</span>
                        {!latest ? (
                          <span className="text-slate-400">Missing</span>
                        ) : isExpired ? (
                          <span className="inline-flex items-center gap-1 font-medium text-red-700">
                            <AlertTriangle className="h-3.5 w-3.5" />
                            Expired
                          </span>
                        ) : latest.status === 'Verified' ? (
                          <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Verified
                          </span>
                        ) : latest.status === 'Rejected' ? (
                          <span className="inline-flex items-center gap-1 font-medium text-red-700">
                            <XCircle className="h-3.5 w-3.5" />
                            Rejected
                          </span>
                        ) : (
                          <span className="font-medium text-amber-700">Pending</span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Upload New Document */}
              <form
                onSubmit={handleUploadDoc}
                className="rounded-xl border border-slate-200 p-4 space-y-4"
              >
                <div className="flex items-center gap-2">
                  <Upload className="h-4 w-4 text-slate-700" />
                  <h3 className="text-sm font-semibold text-slate-900">
                    Upload Compliance Document
                  </h3>
                </div>
                <p className="text-xs text-slate-500">
                  Files are stored in Firebase Storage under{' '}
                  <span className="font-mono">/vendors/{vendor.id}/…</span>.
                </p>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Document Type *
                    </label>
                    <select
                      value={docType}
                      onChange={(e) => setDocType(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                    >
                      {VENDOR_REQUIRED_DOC_TYPES.map((dt) => (
                        <option key={dt} value={dt}>
                          {dt}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Document / Policy Number
                    </label>
                    <input
                      type="text"
                      value={docNumber}
                      onChange={(e) => setDocNumber(e.target.value)}
                      placeholder="e.g. POL-2026-991"
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Issue Date</label>
                    <input
                      type="date"
                      value={issueDate}
                      onChange={(e) => setIssueDate(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Expiry Date (if applicable)
                    </label>
                    <input
                      type="date"
                      value={expiryDate}
                      onChange={(e) => setExpiryDate(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Upload File (PDF / Image)
                    </label>
                    <input
                      type="file"
                      accept=".pdf,.png,.jpg,.jpeg,.webp"
                      onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                      className="mt-1 block w-full text-xs text-slate-600 file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-slate-50 file:px-3 file:py-1.5 file:text-xs file:font-medium"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Or Document URL (optional fallback)
                    </label>
                    <input
                      type="url"
                      value={manualFileUrl}
                      onChange={(e) => setManualFileUrl(e.target.value)}
                      placeholder="https://..."
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                    />
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={uploadingDoc}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-60"
                  >
                    <FileCheck2 className="h-3.5 w-3.5" />
                    {uploadingDoc ? 'Uploading…' : 'Submit Document'}
                  </button>
                </div>
              </form>

              {/* Document History */}
              <div className="space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Uploaded Documents ({vendorDocs.length})
                </h3>
                {vendorDocs.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500">
                    No compliance documents uploaded yet.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {vendorDocs.map((docItem) => {
                      const isExpired = Boolean(
                        docItem.expiryDate && docItem.expiryDate < todayIso
                      );
                      return (
                        <div
                          key={docItem.id}
                          className="rounded-xl border border-slate-200 p-3.5 space-y-2"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="flex items-start gap-2.5">
                              <FileText className="mt-0.5 h-4 w-4 text-slate-500" />
                              <div>
                                <div className="flex items-center gap-2">
                                  <span className="text-sm font-semibold text-slate-900">
                                    {docItem.docType}
                                  </span>
                                  <span className="text-[11px] font-mono text-slate-400">
                                    v{docItem.version}
                                  </span>
                                </div>
                                <div className="text-xs text-slate-500">
                                  {docItem.fileName || 'Document'}
                                  {docItem.docNumber ? ` · #${docItem.docNumber}` : ''}
                                  {docItem.expiryDate
                                    ? ` · Expires ${docItem.expiryDate}`
                                    : ' · No expiry'}
                                </div>
                                {docItem.rejectReason && docItem.status === 'Rejected' && (
                                  <div className="mt-1 text-xs text-red-600">
                                    Reason: {docItem.rejectReason}
                                  </div>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center gap-2">
                              {isExpired && (
                                <span className="text-xs font-medium text-red-700">Expired</span>
                              )}
                              <span
                                className={`text-xs font-semibold ${
                                  docItem.status === 'Verified'
                                    ? 'text-emerald-700'
                                    : docItem.status === 'Rejected'
                                    ? 'text-red-700'
                                    : 'text-amber-700'
                                }`}
                              >
                                {docItem.status}
                              </span>
                              <a
                                href={docItem.fileUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                              >
                                <ExternalLink className="h-3 w-3" />
                                View
                              </a>
                            </div>
                          </div>

                          {docItem.status === 'Pending' && (
                            <Can module={moduleKey} action="approve">
                              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-2">
                                {rejectingId === docItem.id ? (
                                  <div className="flex w-full items-center gap-2">
                                    <input
                                      type="text"
                                      value={rejectReason}
                                      onChange={(e) => setRejectReason(e.target.value)}
                                      placeholder="Rejection reason…"
                                      className="flex-1 rounded-md border border-slate-300 px-2.5 py-1 text-xs"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => handleReviewDoc(docItem, 'Rejected')}
                                      className="rounded-md bg-red-600 px-2.5 py-1 text-xs font-medium text-white"
                                    >
                                      Confirm Reject
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setRejectingId(null)}
                                      className="rounded-md border border-slate-300 px-2.5 py-1 text-xs text-slate-600"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                ) : (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setRejectingId(docItem.id);
                                        setRejectReason('');
                                      }}
                                      className="rounded-md border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-100"
                                    >
                                      Reject
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleReviewDoc(docItem, 'Verified')}
                                      className="rounded-md bg-emerald-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-700"
                                    >
                                      Verify Document
                                    </button>
                                  </>
                                )}
                              </div>
                            </Can>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'scorecard' && (
            <div className="space-y-5">
              <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                <div>
                  <div className="text-xs font-medium text-slate-500">Overall Operator Rating</div>
                  <div className="mt-1 flex items-baseline gap-2">
                    <span className="font-display text-3xl font-bold text-slate-900 tabular-nums">
                      {scorecard?.overallRating.toFixed(1) ?? '—'}
                    </span>
                    <span className="text-xs text-slate-500">/ 5.0</span>
                  </div>
                </div>
                <Award className="h-9 w-9 text-amber-500" />
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {[
                  {
                    label: 'On-Time %',
                    value:
                      scorecard?.onTimePct !== null && scorecard?.onTimePct !== undefined
                        ? `${scorecard.onTimePct}%`
                        : '—',
                  },
                  { label: 'Trip Count', value: String(scorecard?.tripCount ?? 0) },
                  { label: 'Cancellations', value: String(scorecard?.cancellations ?? 0) },
                  { label: 'No-Shows', value: String(scorecard?.noShows ?? 0) },
                  { label: 'Complaints', value: String(scorecard?.complaints ?? 0) },
                  { label: 'Compliance %', value: `${scorecard?.compliancePct ?? 0}%` },
                  { label: 'Vehicles', value: String(scorecard?.fleetCount ?? 0) },
                  { label: 'Drivers', value: String(scorecard?.driverCount ?? 0) },
                  ...(vendor.level === 'vendor'
                    ? [{ label: 'Sub-vendors', value: String(scorecard?.subVendorCount ?? 0) }]
                    : []),
                ].map((metric) => (
                  <div key={metric.label} className="rounded-xl border border-slate-200 p-3.5">
                    <div className="text-xs text-slate-500">{metric.label}</div>
                    <div className="mt-1 font-display text-xl font-semibold text-slate-900 tabular-nums">
                      {metric.value}
                    </div>
                  </div>
                ))}
              </div>

              <p className="text-xs text-slate-500">
                Metrics aggregate live from verified compliance documents, assigned fleet/driver
                records, executed trips, and operational complaint alerts.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
