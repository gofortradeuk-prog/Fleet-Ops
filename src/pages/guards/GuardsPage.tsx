import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  Download,
  Edit3,
  FileSpreadsheet,
  FileText,
  History,
  Plus,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  ToggleLeft,
  ToggleRight,
  Upload,
  X,
} from 'lucide-react';
import { Can } from '../../components/auth/Can';
import { ConfirmDialog } from '../../components/common/ConfirmDialog';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import {
  createComplianceDocumentRecord,
  listComplianceDocTypes,
  uploadComplianceStorageFile,
  validateComplianceFile,
} from '../../services/compliance.service';
import {
  cancelAvailabilityBlock,
  createAvailabilityBlock,
  getTodayIso,
  listScopedAvailability,
} from '../../services/fleet.service';
import {
  bulkImportGuards,
  downloadGuardTemplate,
  evaluateGuardCompliance,
  listGuardTripHistory,
  listScopedGuards,
  parseGuardExcel,
  saveGuard,
  toggleGuardStatus,
  uploadGuardPhoto,
  type GuardImportRow,
} from '../../services/guards.service';
import {
  listScopedClientsSitesZones,
  listScopedDocuments,
  listScopedVendors,
} from '../../services/vendors.service';
import type { ClientRecord, VendorRecord } from '../../types/auth';
import type { ComplianceDocTypeRecord } from '../../types/compliance';
import type {
  AvailabilityReason,
  FleetAvailabilityRecord,
} from '../../types/fleet';
import {
  GUARD_ALL_DOC_TYPES,
  type GuardGender,
  type GuardRecord,
  type GuardStatus,
  type GuardSuppliedBy,
} from '../../types/guard';
import type { TripRecord } from '../../types/roster';
import type { VendorDocumentRecord } from '../../types/vendor';

export const GuardsPage: React.FC = () => {
  const { userProfile } = useAuth();
  const { showToast } = useToast();
  const todayIso = getTodayIso();

  const [guards, setGuards] = useState<GuardRecord[]>([]);
  const [vendors, setVendors] = useState<VendorRecord[]>([]);
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [documents, setDocuments] = useState<VendorDocumentRecord[]>([]);
  const [docTypes, setDocTypes] = useState<ComplianceDocTypeRecord[]>([]);
  const [availability, setAvailability] = useState<FleetAvailabilityRecord[]>([]);
  const [pendingStatusGuard, setPendingStatusGuard] = useState<GuardRecord | null>(null);
  const [togglingStatus, setTogglingStatus] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [suppliedByFilter, setSuppliedByFilter] = useState<'ALL' | GuardSuppliedBy>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | GuardStatus>('ALL');
  const [complianceFilter, setComplianceFilter] = useState<'ALL' | 'ALLOCATABLE' | 'BLOCKED'>('ALL');

  // Add/Edit Modal
  const [formOpen, setFormOpen] = useState(false);
  const [editingGuard, setEditingGuard] = useState<GuardRecord | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [gender, setGender] = useState<GuardGender>('Male');
  const [idProofType, setIdProofType] = useState('Aadhaar');
  const [idProofNumber, setIdProofNumber] = useState('');
  const [suppliedBy, setSuppliedBy] = useState<GuardSuppliedBy>('Company');
  const [supplierId, setSupplierId] = useState('platform');
  const [assignedClientIds, setAssignedClientIds] = useState<string[]>([]);
  const [status, setStatus] = useState<GuardStatus>('Active');
  const [notes, setNotes] = useState('');
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);

  // Docs Drawer
  const [docsGuard, setDocsGuard] = useState<GuardRecord | null>(null);
  const [docTypeInput, setDocTypeInput] = useState<string>('ID Proof');
  const [docNumberInput, setDocNumberInput] = useState('');
  const [docIssueDate, setDocIssueDate] = useState('');
  const [docExpiryDate, setDocExpiryDate] = useState('');
  const [docFile, setDocFile] = useState<File | null>(null);
  const [uploadingDoc, setUploadingDoc] = useState(false);

  // Availability Drawer
  const [availGuard, setAvailGuard] = useState<GuardRecord | null>(null);
  const [availStart, setAvailStart] = useState(todayIso);
  const [availEnd, setAvailEnd] = useState(todayIso);
  const [availReason, setAvailReason] = useState<AvailabilityReason>('Leave');
  const [availNotes, setAvailNotes] = useState('');
  const [savingAvail, setSavingAvail] = useState(false);

  // Trip History Drawer
  const [historyGuard, setHistoryGuard] = useState<GuardRecord | null>(null);
  const [historyTrips, setHistoryTrips] = useState<TripRecord[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  // Bulk Excel Import Modal
  const [importOpen, setImportOpen] = useState(false);
  const [importRows, setImportRows] = useState<GuardImportRow[]>([]);
  const [importing, setImporting] = useState(false);

  const loadData = useCallback(async () => {
    if (!userProfile) return;
    setLoading(true);
    setError(null);
    try {
      const [gList, vList, dList, dtList, avList] = await Promise.all([
        listScopedGuards(userProfile),
        listScopedVendors(userProfile),
        listScopedDocuments(userProfile),
        listComplianceDocTypes().catch(() => [] as ComplianceDocTypeRecord[]),
        listScopedAvailability(userProfile).catch(() => [] as FleetAvailabilityRecord[]),
      ]);
      const { clients: cList } = await listScopedClientsSitesZones(userProfile, vList);
      setGuards(gList);
      setVendors(vList);
      setClients(cList);
      setDocuments(dList);
      setDocTypes(dtList);
      setAvailability(avList.filter((a) => a.assetType === 'guard'));
    } catch (err) {
      setError(extractFriendlyErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [userProfile]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const evalByGuardId = useMemo(() => {
    const map = new Map<string, ReturnType<typeof evaluateGuardCompliance>>();
    for (const g of guards) {
      map.set(g.id, evaluateGuardCompliance(g, documents, todayIso));
    }
    return map;
  }, [guards, documents, todayIso]);

  const activeBlockByGuardId = useMemo(() => {
    const map = new Map<string, FleetAvailabilityRecord>();
    for (const a of availability) {
      if (
        a.assetType === 'guard' &&
        a.status === 'Active' &&
        !a.isDeleted &&
        a.startDate <= todayIso &&
        a.endDate >= todayIso
      ) {
        map.set(a.assetId, a);
      }
    }
    return map;
  }, [availability, todayIso]);

  const filteredGuards = useMemo(() => {
    const q = search.trim().toLowerCase();
    return guards.filter((g) => {
      if (suppliedByFilter !== 'ALL' && g.suppliedBy !== suppliedByFilter) return false;
      if (statusFilter !== 'ALL' && g.status !== statusFilter) return false;
      const ev = evalByGuardId.get(g.id);
      if (complianceFilter === 'ALLOCATABLE' && !ev?.allocatable) return false;
      if (complianceFilter === 'BLOCKED' && ev?.allocatable) return false;
      if (!q) return true;
      return (
        g.name.toLowerCase().includes(q) ||
        g.phone.toLowerCase().includes(q) ||
        (g.idProofNumber || '').toLowerCase().includes(q) ||
        (g.supplierName || '').toLowerCase().includes(q)
      );
    });
  }, [guards, search, suppliedByFilter, statusFilter, complianceFilter, evalByGuardId]);

  const metrics = useMemo(() => {
    let allocatable = 0;
    let blocked = 0;
    let unavailableToday = 0;
    for (const g of guards) {
      const ev = evalByGuardId.get(g.id);
      if (ev?.allocatable) allocatable++;
      else blocked++;
      if (activeBlockByGuardId.has(g.id)) unavailableToday++;
    }
    return { total: guards.length, allocatable, blocked, unavailableToday };
  }, [guards, evalByGuardId, activeBlockByGuardId]);

  const canManageGuard = (g: GuardRecord): boolean => {
    if (!userProfile) return false;
    if (userProfile.orgType === 'platform') return true;
    if (userProfile.orgType === 'vendor') {
      return (
        (g.suppliedBy === 'Vendor' || g.suppliedBy === 'Sub-vendor') &&
        (g.supplierId === userProfile.orgId || g.parentVendorId === userProfile.orgId)
      );
    }
    if (userProfile.orgType === 'subvendor') {
      return g.suppliedBy === 'Sub-vendor' && g.supplierId === userProfile.orgId;
    }
    if (userProfile.orgType === 'client') {
      return g.suppliedBy === 'Client' && g.supplierId === userProfile.orgId;
    }
    return false;
  };

  const openCreate = () => {
    setEditingGuard(null);
    setName('');
    setPhone('');
    setGender('Male');
    setIdProofType('Aadhaar');
    setIdProofNumber('');
    if (userProfile?.orgType === 'vendor') {
      setSuppliedBy('Vendor');
      setSupplierId(userProfile.orgId);
    } else if (userProfile?.orgType === 'subvendor') {
      setSuppliedBy('Sub-vendor');
      setSupplierId(userProfile.orgId);
    } else if (userProfile?.orgType === 'client') {
      setSuppliedBy('Client');
      setSupplierId(userProfile.orgId);
    } else {
      setSuppliedBy('Company');
      setSupplierId('platform');
    }
    setAssignedClientIds(userProfile?.orgType === 'client' ? [userProfile.orgId] : []);
    setStatus('Active');
    setNotes('');
    setPhotoUrl(null);
    setPhotoFile(null);
    setFormOpen(true);
  };

  const openEdit = (g: GuardRecord) => {
    setEditingGuard(g);
    setName(g.name);
    setPhone(g.phone);
    setGender(g.gender);
    setIdProofType(g.idProofType || 'Aadhaar');
    setIdProofNumber(g.idProofNumber || '');
    setSuppliedBy(g.suppliedBy);
    setSupplierId(g.supplierId);
    setAssignedClientIds(g.assignedClientIds || []);
    setStatus(g.status);
    setNotes(g.notes || '');
    setPhotoUrl(g.photoUrl || null);
    setPhotoFile(null);
    setFormOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userProfile?.uid) return;
    setSaving(true);
    try {
      let resolvedSupplierName = 'Company (FleetOps)';
      let parentVendorId: string | null = null;
      let finalSupplierId = supplierId;

      if (suppliedBy === 'Company') {
        finalSupplierId = 'platform';
        resolvedSupplierName = 'Company (FleetOps)';
      } else if (suppliedBy === 'Vendor' || suppliedBy === 'Sub-vendor') {
        const v = vendors.find((item) => item.id === supplierId);
        if (!v) throw new Error('Select a valid supplier vendor/sub-vendor.');
        resolvedSupplierName = v.legalName;
        parentVendorId = v.level === 'subvendor' ? v.parentVendorId : null;
      } else if (suppliedBy === 'Client') {
        const c = clients.find((item) => item.id === supplierId);
        resolvedSupplierName = c?.name || userProfile.orgName;
      }

      const saved = await saveGuard(
        userProfile.uid,
        {
          name,
          phone,
          gender,
          photoUrl,
          idProofType,
          idProofNumber,
          suppliedBy,
          supplierId: finalSupplierId,
          supplierName: resolvedSupplierName,
          parentVendorId,
          assignedClientIds,
          status,
          notes,
        },
        editingGuard ?? undefined,
        documents
      );

      if (photoFile) {
        const uploadedPhotoUrl = await uploadGuardPhoto(saved.id, photoFile);
        await saveGuard(
          userProfile.uid,
          {
            name,
            phone,
            gender,
            photoUrl: uploadedPhotoUrl,
            idProofType,
            idProofNumber,
            suppliedBy,
            supplierId: finalSupplierId,
            supplierName: resolvedSupplierName,
            parentVendorId,
            assignedClientIds,
            status,
            notes,
          },
          saved,
          documents
        );
      }

      showToast({
        variant: 'success',
        title: editingGuard ? 'Guard updated' : 'Guard added',
      });
      setFormOpen(false);
      await loadData();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Could not save guard',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async (g: GuardRecord) => {
    if (!userProfile?.uid) return;
    try {
      const next = await toggleGuardStatus(userProfile.uid, g, documents);
      showToast({ variant: 'success', title: `${g.name} marked ${next}` });
      await loadData();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Status update failed',
        description: extractFriendlyErrorMessage(err),
      });
    }
  };

  const handleUploadDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userProfile?.uid || !docsGuard || !docFile) return;
    const errMsg = validateComplianceFile(docFile);
    if (errMsg) {
      showToast({ variant: 'error', title: 'Invalid file', description: errMsg });
      return;
    }
    setUploadingDoc(true);
    try {
      const uploaded = await uploadComplianceStorageFile('guard', docsGuard.id, docTypeInput, docFile);
      await createComplianceDocumentRecord(userProfile.uid, {
        entityType: 'guard',
        entityId: docsGuard.id,
        entityLabel: docsGuard.name,
        ownerVendorId: docsGuard.supplierId,
        parentVendorId: docsGuard.parentVendorId,
        docType: docTypeInput,
        docNumber: docNumberInput,
        issueDate: docIssueDate,
        expiryDate: docExpiryDate,
        fileUrl: uploaded.fileUrl,
        fileName: uploaded.fileName,
        mimeType: uploaded.mimeType,
        fileSizeBytes: uploaded.fileSizeBytes,
        storagePath: uploaded.storagePath,
        existingDocs: documents,
        docTypes,
        guard: docsGuard,
      });
      showToast({
        variant: 'success',
        title: 'Document uploaded',
        description: `${docTypeInput} uploaded for ${docsGuard.name} and queued for compliance review.`,
      });
      setDocFile(null);
      setDocNumberInput('');
      setDocExpiryDate('');
      await loadData();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Upload failed',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setUploadingDoc(false);
    }
  };

  const handleAddAvailability = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userProfile?.uid || !availGuard) return;
    setSavingAvail(true);
    try {
      await createAvailabilityBlock(userProfile.uid, {
        assetType: 'guard',
        assetId: availGuard.id,
        assetLabel: availGuard.name,
        ownerVendorId: availGuard.supplierId,
        parentVendorId: availGuard.parentVendorId,
        startDate: availStart,
        endDate: availEnd,
        reason: availReason,
        notes: availNotes,
      });
      showToast({ variant: 'success', title: 'Unavailability block added' });
      setAvailNotes('');
      await loadData();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Failed to add block',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setSavingAvail(false);
    }
  };

  const handleCancelAvailability = async (block: FleetAvailabilityRecord) => {
    if (!userProfile?.uid) return;
    try {
      await cancelAvailabilityBlock(userProfile.uid, block);
      showToast({ variant: 'success', title: 'Availability block cancelled' });
      await loadData();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Cancel failed',
        description: extractFriendlyErrorMessage(err),
      });
    }
  };

  const openTripHistory = async (g: GuardRecord) => {
    if (!userProfile) return;
    setHistoryGuard(g);
    setLoadingHistory(true);
    try {
      const trips = await listGuardTripHistory(userProfile, g.id);
      setHistoryTrips(trips);
    } finally {
      setLoadingHistory(false);
    }
  };

  const handleExportExcel = async () => {
    const XLSX = await import('xlsx');
    const rows = filteredGuards.map((g) => {
      const ev = evalByGuardId.get(g.id);
      return {
        'Guard Name': g.name,
        Phone: g.phone,
        Gender: g.gender,
        'ID Proof Type': g.idProofType || '',
        'ID Proof Number': g.idProofNumber || '',
        'Supplied By': g.suppliedBy,
        Supplier: g.supplierName || g.supplierId,
        Status: g.status,
        'Compliance Status': ev?.complianceStatus || g.complianceStatus,
        Allocatable: ev?.allocatable ? 'Yes' : 'No',
        'Blocking Reasons': (ev?.blockingReasons || []).join('; '),
      };
    });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Guards');
    XLSX.writeFile(wb, `guards_export_${todayIso}.xlsx`);
    showToast({ variant: 'success', title: 'Guards Excel exported' });
  };

  const handleBulkFilePick = async (file: File | null) => {
    if (!file || !userProfile) return;
    try {
      const parsed = await parseGuardExcel(file, userProfile, vendors, clients);
      setImportRows(parsed);
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Could not read Excel',
        description: extractFriendlyErrorMessage(err),
      });
    }
  };

  const handleConfirmImport = async () => {
    if (!userProfile?.uid) return;
    setImporting(true);
    try {
      const res = await bulkImportGuards(userProfile.uid, importRows);
      showToast({
        variant: 'success',
        title: `Imported ${res.createdCount} guard(s)`,
        description:
          res.skippedCount > 0 ? `${res.skippedCount} invalid row(s) skipped.` : undefined,
      });
      setImportOpen(false);
      setImportRows([]);
      await loadData();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Bulk import failed',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setImporting(false);
    }
  };

  const docsForSelectedGuard = useMemo(() => {
    if (!docsGuard) return [];
    return documents
      .filter((d) => d.entityType === 'guard' && d.entityId === docsGuard.id && !d.isDeleted)
      .sort((a, b) => (b.version || 0) - (a.version || 0));
  }, [documents, docsGuard]);

  const availForSelectedGuard = useMemo(() => {
    if (!availGuard) return [];
    return availability
      .filter((a) => a.assetType === 'guard' && a.assetId === availGuard.id && !a.isDeleted)
      .sort((a, b) => b.startDate.localeCompare(a.startDate));
  }, [availability, availGuard]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Shield className="h-6 w-6 text-teal-600" />
            <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
              Security Guards
            </h1>
          </div>
          <p className="mt-1 text-sm text-slate-500">
            Manage company, vendor, sub-vendor, and client guards with document expiry gating and availability calendars.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Can module="guards" action="export">
            <button
              type="button"
              onClick={handleExportExcel}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
              Export Excel
            </button>
          </Can>
          <Can module="guards" action="create">
            <button
              type="button"
              onClick={() => {
                setImportRows([]);
                setImportOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Upload className="h-4 w-4" />
              Bulk Upload
            </button>
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-4 py-2 text-sm font-medium text-white shadow-xs hover:bg-teal-700"
            >
              <Plus className="h-4 w-4" />
              Add Guard
            </button>
          </Can>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Total Guards</p>
          <p className="mt-1 text-2xl font-bold text-slate-900">{metrics.total}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-emerald-700">Active &amp; Allocatable</p>
          <p className="mt-1 text-2xl font-bold text-emerald-700">{metrics.allocatable}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-red-600">Compliance / Status Blocked</p>
          <p className="mt-1 text-2xl font-bold text-red-600">{metrics.blocked}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-amber-700">On Leave / Unavailable Today</p>
          <p className="mt-1 text-2xl font-bold text-amber-700">{metrics.unavailableToday}</p>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, phone, ID, supplier..."
            className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-xs focus:border-teal-500 focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={suppliedByFilter}
            onChange={(e) => setSuppliedByFilter(e.target.value as 'ALL' | GuardSuppliedBy)}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-700"
          >
            <option value="ALL">All Suppliers</option>
            <option value="Company">Company</option>
            <option value="Vendor">Vendor</option>
            <option value="Sub-vendor">Sub-vendor</option>
            <option value="Client">Client</option>
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'ALL' | GuardStatus)}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-700"
          >
            <option value="ALL">All Statuses</option>
            <option value="Active">Active</option>
            <option value="Inactive">Inactive</option>
          </select>
          <select
            value={complianceFilter}
            onChange={(e) =>
              setComplianceFilter(e.target.value as 'ALL' | 'ALLOCATABLE' | 'BLOCKED')
            }
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-700"
          >
            <option value="ALL">All Compliance</option>
            <option value="ALLOCATABLE">Allocatable Only</option>
            <option value="BLOCKED">Blocked / Expired</option>
          </select>
        </div>
      </div>

      {/* Guards Table */}
      {loading ? (
        <div className="rounded-xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
          Loading security guards...
        </div>
      ) : error ? (
        <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-800">
          {error}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-xs">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-xs font-medium text-slate-500">
              <tr>
                <th className="px-4 py-3 text-left">Guard</th>
                <th className="px-4 py-3 text-left">ID Proof</th>
                <th className="px-4 py-3 text-left">Supplied By &amp; Supplier</th>
                <th className="px-4 py-3 text-left">Compliance &amp; Allocatable</th>
                <th className="px-4 py-3 text-left">Today</th>
                <th className="px-4 py-3 text-left">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredGuards.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-sm text-slate-500">
                    No guards match your filter. Add a guard or import via Excel.
                  </td>
                </tr>
              ) : (
                filteredGuards.map((g) => {
                  const ev = evalByGuardId.get(g.id);
                  const blockedToday = activeBlockByGuardId.get(g.id);
                  const editable = canManageGuard(g);
                  return (
                    <tr key={g.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          {g.photoUrl ? (
                            <img
                              src={g.photoUrl}
                              alt={g.name}
                              className="h-9 w-9 rounded-full object-cover border border-slate-200"
                            />
                          ) : (
                            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-teal-50 text-xs font-bold text-teal-700">
                              {g.name.slice(0, 2).toUpperCase()}
                            </div>
                          )}
                          <div>
                            <div className="font-medium text-slate-900">{g.name}</div>
                            <div className="text-xs text-slate-500">
                              {g.phone} • {g.gender}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700">
                        <div>{g.idProofType || 'ID Proof'}</div>
                        <div className="font-mono text-[11px] text-slate-500">
                          {g.idProofNumber || '—'}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <span className="inline-flex rounded-md bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
                          {g.suppliedBy}
                        </span>
                        <div className="mt-0.5 text-slate-600">{g.supplierName || g.supplierId}</div>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <span
                          className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium ${
                            ev?.allocatable
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-red-50 text-red-700'
                          }`}
                        >
                          {ev?.allocatable ? (
                            <ShieldCheck className="h-3.5 w-3.5" />
                          ) : (
                            <ShieldAlert className="h-3.5 w-3.5" />
                          )}
                          {ev?.allocatable ? 'Allocatable' : ev?.complianceStatus || 'Blocked'}
                        </span>
                        {ev && ev.blockingReasons.length > 0 && (
                          <p className="mt-1 text-[11px] text-red-600">
                            {ev.blockingReasons[0]}
                          </p>
                        )}
                        {ev && ev.missingMandatoryTypes.length > 0 && (
                          <p className="mt-0.5 text-[11px] text-amber-700">
                            Docs pending upload: {ev.missingMandatoryTypes.join(', ')}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {blockedToday ? (
                          <span className="inline-flex rounded-md bg-amber-50 px-2 py-0.5 font-medium text-amber-700">
                            {blockedToday.reason}
                          </span>
                        ) : (
                          <span className="text-emerald-700">Available</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex rounded-md px-2 py-0.5 text-xs font-medium ${
                            g.status === 'Active'
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {g.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setDocsGuard(g)}
                            className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100"
                            title="Guard Documents & Expiry"
                          >
                            <FileText className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setAvailGuard(g)}
                            className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100"
                            title="Availability Calendar"
                          >
                            <Calendar className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void openTripHistory(g)}
                            className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100"
                            title="Trip History"
                          >
                            <History className="h-3.5 w-3.5" />
                          </button>
                          {editable && (
                            <Can module="guards" action="edit">
                              <button
                                type="button"
                                onClick={() => openEdit(g)}
                                className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100"
                                title="Edit Guard"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setPendingStatusGuard(g)}
                                className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100"
                                title={g.status === 'Active' ? 'Deactivate' : 'Activate'}
                              >
                                {g.status === 'Active' ? (
                                  <ToggleRight className="h-4 w-4 text-emerald-600" />
                                ) : (
                                  <ToggleLeft className="h-4 w-4 text-slate-400" />
                                )}
                              </button>
                            </Can>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Add / Edit Guard Modal */}
      {formOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="flex max-h-[92vh] w-full max-w-xl flex-col rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <h3 className="text-base font-semibold text-slate-900">
                {editingGuard ? `Edit Guard — ${editingGuard.name}` : 'Add Security Guard'}
              </h3>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleSave} className="flex-1 space-y-4 overflow-y-auto p-5 text-sm">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Guard Name *</label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Phone *</label>
                  <input
                    type="text"
                    required
                    minLength={6}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Gender</label>
                  <select
                    value={gender}
                    onChange={(e) => setGender(e.target.value as GuardGender)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="Male">Male</option>
                    <option value="Female">Female</option>
                    <option value="Other">Other</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">ID Proof Type</label>
                  <select
                    value={idProofType}
                    onChange={(e) => setIdProofType(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="Aadhaar">Aadhaar</option>
                    <option value="Security Licence">Security Licence</option>
                    <option value="PAN">PAN</option>
                    <option value="Voter ID">Voter ID</option>
                    <option value="Driving Licence">Driving Licence</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">ID Proof Number</label>
                  <input
                    type="text"
                    value={idProofNumber}
                    onChange={(e) => setIdProofNumber(e.target.value)}
                    placeholder="e.g. XXXX-4412"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Supplied By *</label>
                  <select
                    value={suppliedBy}
                    disabled={userProfile?.orgType === 'subvendor' || userProfile?.orgType === 'client'}
                    onChange={(e) => {
                      const next = e.target.value as GuardSuppliedBy;
                      setSuppliedBy(next);
                      if (next === 'Company') setSupplierId('platform');
                      else if (next === 'Vendor') {
                        const firstV =
                          userProfile?.orgType === 'vendor'
                            ? userProfile.orgId
                            : vendors.find((v) => v.level === 'vendor')?.id || '';
                        setSupplierId(firstV);
                      } else if (next === 'Sub-vendor') {
                        const firstS = vendors.find((v) => v.level === 'subvendor')?.id || '';
                        setSupplierId(firstS);
                      } else if (next === 'Client') {
                        setSupplierId(clients[0]?.id || '');
                      }
                    }}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm disabled:bg-slate-50"
                  >
                    {userProfile?.orgType === 'platform' && (
                      <>
                        <option value="Company">Company</option>
                        <option value="Vendor">Vendor</option>
                        <option value="Sub-vendor">Sub-vendor</option>
                        <option value="Client">Client</option>
                      </>
                    )}
                    {userProfile?.orgType === 'vendor' && (
                      <>
                        <option value="Vendor">Vendor (Own)</option>
                        <option value="Sub-vendor">Sub-vendor</option>
                      </>
                    )}
                    {userProfile?.orgType === 'subvendor' && (
                      <option value="Sub-vendor">Sub-vendor</option>
                    )}
                    {userProfile?.orgType === 'client' && <option value="Client">Client</option>}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">Supplier *</label>
                  {suppliedBy === 'Company' ? (
                    <input
                      type="text"
                      readOnly
                      value="Company (FleetOps)"
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-600"
                    />
                  ) : suppliedBy === 'Client' ? (
                    <select
                      value={supplierId}
                      disabled={userProfile?.orgType === 'client'}
                      onChange={(e) => setSupplierId(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    >
                      {clients.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <select
                      value={supplierId}
                      disabled={
                        userProfile?.orgType === 'subvendor' ||
                        (userProfile?.orgType === 'vendor' && suppliedBy === 'Vendor')
                      }
                      onChange={(e) => setSupplierId(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    >
                      {vendors
                        .filter((v) =>
                          suppliedBy === 'Sub-vendor' ? v.level === 'subvendor' : v.level === 'vendor'
                        )
                        .map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.legalName} ({v.code})
                          </option>
                        ))}
                    </select>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Status</label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as GuardStatus)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="Active">Active</option>
                    <option value="Inactive">Inactive</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Guard Photo (Optional)
                  </label>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/jpg"
                    onChange={(e) => setPhotoFile(e.target.files?.[0] ?? null)}
                    className="mt-1 block w-full text-xs text-slate-600"
                  />
                </div>
              </div>

              {clients.length > 0 && userProfile?.orgType !== 'client' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Assigned Clients (leave empty for All Clients)
                  </label>
                  <div className="mt-1 flex flex-wrap gap-1.5 rounded-lg border border-slate-200 p-2 max-h-28 overflow-y-auto">
                    {clients.map((c) => {
                      const checked = assignedClientIds.includes(c.id);
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() =>
                            setAssignedClientIds((prev) =>
                              prev.includes(c.id)
                                ? prev.filter((id) => id !== c.id)
                                : [...prev, c.id]
                            )
                          }
                          className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                            checked
                              ? 'bg-teal-600 text-white'
                              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                          }`}
                        >
                          {c.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700">Notes</label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-teal-600 px-4 py-2 text-xs font-medium text-white hover:bg-teal-700 disabled:opacity-50"
                >
                  {saving ? 'Saving...' : 'Save Guard'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Documents Drawer */}
      {docsGuard && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/40">
          <div className="flex h-full w-full max-w-lg flex-col bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Documents — {docsGuard.name}
                </h3>
                <p className="text-xs text-slate-500">
                  Expired mandatory documents automatically block roster allocation.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDocsGuard(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto p-5 text-sm">
              {canManageGuard(docsGuard) && (
                <form
                  onSubmit={handleUploadDoc}
                  className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4"
                >
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                    Upload Guard Compliance Document
                  </h4>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600">
                        Document Type
                      </label>
                      <select
                        value={docTypeInput}
                        onChange={(e) => setDocTypeInput(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      >
                        {GUARD_ALL_DOC_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600">
                        Document No.
                      </label>
                      <input
                        type="text"
                        value={docNumberInput}
                        onChange={(e) => setDocNumberInput(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600">
                        Issue Date
                      </label>
                      <input
                        type="date"
                        value={docIssueDate}
                        onChange={(e) => setDocIssueDate(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600">
                        Expiry Date
                      </label>
                      <input
                        type="date"
                        value={docExpiryDate}
                        onChange={(e) => setDocExpiryDate(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      />
                    </div>
                  </div>
                  <div>
                    <input
                      type="file"
                      required
                      accept=".pdf,.jpg,.jpeg,.png"
                      onChange={(e) => setDocFile(e.target.files?.[0] ?? null)}
                      className="block w-full text-xs text-slate-600"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={uploadingDoc || !docFile}
                    className="w-full rounded-lg bg-teal-600 py-2 text-xs font-medium text-white hover:bg-teal-700 disabled:opacity-50"
                  >
                    {uploadingDoc ? 'Uploading...' : 'Upload Document'}
                  </button>
                </form>
              )}

              <div className="space-y-2">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                  Uploaded Versions ({docsForSelectedGuard.length})
                </h4>
                {docsForSelectedGuard.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">
                    No compliance documents uploaded for this guard yet.
                  </p>
                ) : (
                  docsForSelectedGuard.map((d) => {
                    const expired =
                      d.status === 'Expired' || (d.expiryDate && d.expiryDate < todayIso);
                    return (
                      <div
                        key={d.id}
                        className="flex items-center justify-between rounded-lg border border-slate-200 p-3 text-xs"
                      >
                        <div>
                          <div className="font-medium text-slate-900">
                            {d.docType} <span className="text-slate-400">v{d.version}</span>
                          </div>
                          <div className="text-slate-500">
                            {d.docNumber ? `${d.docNumber} • ` : ''}
                            Expiry: {d.expiryDate || 'N/A'}
                          </div>
                          {d.rejectReason && (
                            <div className="text-red-600">Reason: {d.rejectReason}</div>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <span
                            className={`rounded-md px-2 py-0.5 font-medium ${
                              expired || d.status === 'Rejected'
                                ? 'bg-red-50 text-red-700'
                                : d.status === 'Approved' || d.status === 'Verified'
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-amber-50 text-amber-700'
                            }`}
                          >
                            {expired ? 'Expired' : d.status}
                          </span>
                          <a
                            href={d.fileUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium text-teal-600 hover:bg-teal-50"
                          >
                            View
                          </a>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Availability Drawer */}
      {availGuard && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/40">
          <div className="flex h-full w-full max-w-md flex-col bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Availability Calendar — {availGuard.name}
                </h3>
                <p className="text-xs text-slate-500">
                  Blocked dates prevent roster allocation for this guard.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAvailGuard(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto p-5 text-sm">
              {canManageGuard(availGuard) && (
                <form
                  onSubmit={handleAddAvailability}
                  className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4"
                >
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600">From</label>
                      <input
                        type="date"
                        required
                        value={availStart}
                        onChange={(e) => setAvailStart(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600">To</label>
                      <input
                        type="date"
                        required
                        value={availEnd}
                        onChange={(e) => setAvailEnd(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600">Reason</label>
                    <select
                      value={availReason}
                      onChange={(e) => setAvailReason(e.target.value as AvailabilityReason)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    >
                      <option value="Leave">Leave</option>
                      <option value="Training">Training</option>
                      <option value="Compliance Hold">Compliance Hold</option>
                      <option value="Other">Other</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600">Notes</label>
                    <input
                      type="text"
                      value={availNotes}
                      onChange={(e) => setAvailNotes(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={savingAvail}
                    className="w-full rounded-lg bg-slate-900 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    {savingAvail ? 'Saving...' : 'Block Dates'}
                  </button>
                </form>
              )}

              <div className="space-y-2">
                {availForSelectedGuard.length === 0 ? (
                  <p className="text-center text-xs text-slate-500">
                    No unavailability blocks recorded.
                  </p>
                ) : (
                  availForSelectedGuard.map((b) => (
                    <div
                      key={b.id}
                      className="flex items-center justify-between rounded-lg border border-slate-200 p-3 text-xs"
                    >
                      <div>
                        <div className="font-medium text-slate-900">
                          {b.startDate} → {b.endDate} ({b.reason})
                        </div>
                        {b.notes && <div className="text-slate-500">{b.notes}</div>}
                      </div>
                      {b.status === 'Active' ? (
                        <button
                          type="button"
                          onClick={() => void handleCancelAvailability(b)}
                          className="rounded-md border border-slate-300 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                        >
                          Cancel
                        </button>
                      ) : (
                        <span className="text-[11px] text-slate-400">Cancelled</span>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Trip History Drawer */}
      {historyGuard && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/40">
          <div className="flex h-full w-full max-w-lg flex-col bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Trip History — {historyGuard.name}
                </h3>
                <p className="text-xs text-slate-500">Completed and scheduled guard duties</p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryGuard(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex-1 space-y-2 overflow-y-auto p-5 text-xs">
              {loadingHistory ? (
                <p className="text-center text-slate-500 py-8">Loading trips...</p>
              ) : historyTrips.length === 0 ? (
                <p className="text-center text-slate-500 py-8">
                  No trips recorded for this guard yet.
                </p>
              ) : (
                historyTrips.map((t) => (
                  <div key={t.id} className="rounded-lg border border-slate-200 p-3">
                    <div className="flex items-center justify-between font-medium text-slate-900">
                      <span>
                        {t.date} • {t.routeCode || t.routeId} ({t.direction})
                      </span>
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px]">
                        {t.status}
                      </span>
                    </div>
                    <div className="mt-1 text-slate-600">
                      Cab: {t.vehicleRegNo || 'Unassigned'} • Boarded:{' '}
                      <span className={t.guard?.boarded ? 'text-emerald-700 font-medium' : 'text-slate-600'}>
                        {t.guard?.boarded ? 'Yes' : 'No'}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Bulk Upload Modal */}
      {importOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="flex max-h-[90vh] w-full max-w-3xl flex-col rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <div>
                <h3 className="text-base font-semibold text-slate-900">Bulk Upload Guards</h3>
                <p className="text-xs text-slate-500">
                  Download the Excel template, populate guards, and upload to validate before importing.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex-1 space-y-4 overflow-y-auto p-5 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
                <button
                  type="button"
                  onClick={downloadGuardTemplate}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download Excel Template
                </button>
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  onChange={(e) => void handleBulkFilePick(e.target.files?.[0] ?? null)}
                  className="text-xs text-slate-700"
                />
              </div>

              {importRows.length > 0 && (
                <div className="overflow-x-auto rounded-lg border border-slate-200">
                  <table className="min-w-full divide-y divide-slate-200 text-xs">
                    <thead className="bg-slate-50 text-slate-600">
                      <tr>
                        <th className="px-3 py-2 text-left">Row</th>
                        <th className="px-3 py-2 text-left">Name</th>
                        <th className="px-3 py-2 text-left">Phone</th>
                        <th className="px-3 py-2 text-left">Supplied By</th>
                        <th className="px-3 py-2 text-left">Validation</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {importRows.map((r) => (
                        <tr key={r.rowNumber} className={r.errors.length > 0 ? 'bg-red-50' : ''}>
                          <td className="px-3 py-2">{r.rowNumber}</td>
                          <td className="px-3 py-2 font-medium">{r.name}</td>
                          <td className="px-3 py-2">{r.phone}</td>
                          <td className="px-3 py-2">
                            {r.suppliedBy} ({r.supplierName})
                          </td>
                          <td className="px-3 py-2">
                            {r.errors.length === 0 ? (
                              <span className="inline-flex items-center gap-1 text-emerald-700">
                                <CheckCircle2 className="h-3.5 w-3.5" /> Ready
                              </span>
                            ) : (
                              <span className="text-red-600">{r.errors.join('; ')}</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-5 py-3.5">
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={importing || importRows.filter((r) => r.errors.length === 0).length === 0}
                onClick={() => void handleConfirmImport()}
                className="rounded-lg bg-teal-600 px-4 py-2 text-xs font-medium text-white hover:bg-teal-700 disabled:opacity-50"
              >
                {importing
                  ? 'Importing...'
                  : `Import ${importRows.filter((r) => r.errors.length === 0).length} Valid Guard(s)`}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(pendingStatusGuard)}
        title={
          pendingStatusGuard?.status === 'Active'
            ? `Deactivate guard ${pendingStatusGuard?.name}?`
            : `Activate guard ${pendingStatusGuard?.name}?`
        }
        description={
          pendingStatusGuard?.status === 'Active'
            ? 'Deactivated guards cannot be assigned to night escort routes.'
            : 'Re-enables this guard for night route assignment when compliance documents are valid.'
        }
        confirmLabel={pendingStatusGuard?.status === 'Active' ? 'Deactivate' : 'Activate'}
        variant={pendingStatusGuard?.status === 'Active' ? 'danger' : 'primary'}
        loading={togglingStatus}
        onCancel={() => setPendingStatusGuard(null)}
        onConfirm={async () => {
          if (!pendingStatusGuard) return;
          setTogglingStatus(true);
          try {
            await handleToggleStatus(pendingStatusGuard);
            setPendingStatusGuard(null);
          } finally {
            setTogglingStatus(false);
          }
        }}
      />
    </div>
  );
};
