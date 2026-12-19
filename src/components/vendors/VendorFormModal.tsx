import React, { useEffect, useMemo, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import {
  createVendor,
  generateVendorCode,
  normalizeVendorStatus,
  updateVendor,
} from '../../services/vendors.service';
import type { ClientRecord, UserRecord, VendorRecord } from '../../types/auth';
import type { SiteRecord, ZoneRecord } from '../../types/masters';
import type { VendorClientAssignment, VendorLifecycleStatus } from '../../types/vendor';

interface VendorFormModalProps {
  isOpen: boolean;
  mode: 'create' | 'edit';
  level: 'vendor' | 'subvendor';
  currentUser: UserRecord;
  editingVendor: VendorRecord | null;
  defaultParentVendorId?: string | null;
  primaryVendors: VendorRecord[];
  clients: ClientRecord[];
  zones: ZoneRecord[];
  sites: SiteRecord[];
  onSaved: (savedVendor?: VendorRecord) => Promise<void>;
  onClose: () => void;
}

const LIFECYCLE_STATUSES: VendorLifecycleStatus[] = [
  'Draft',
  'Pending Compliance',
  'Active',
  'Suspended',
  'Blacklisted',
];

export const VendorFormModal: React.FC<VendorFormModalProps> = ({
  isOpen,
  mode,
  level,
  currentUser,
  editingVendor,
  defaultParentVendorId = null,
  primaryVendors,
  clients,
  zones,
  sites,
  onSaved,
  onClose,
}) => {
  const { showToast } = useToast();
  const [submitting, setSubmitting] = useState(false);
  const [codeEditedManually, setCodeEditedManually] = useState(false);

  const [legalName, setLegalName] = useState('');
  const [tradeName, setTradeName] = useState('');
  const [code, setCode] = useState('');
  const [parentVendorId, setParentVendorId] = useState('');
  const [contactPerson, setContactPerson] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [gst, setGst] = useState('');
  const [pan, setPan] = useState('');

  const [accountHolder, setAccountHolder] = useState('');
  const [bankName, setBankName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [ifsc, setIfsc] = useState('');

  const [tdsApplicable, setTdsApplicable] = useState(true);
  const [tdsPct, setTdsPct] = useState('1');
  const [gstApplicable, setGstApplicable] = useState(true);
  const [gstPct, setGstPct] = useState('5');
  const [paymentTerms, setPaymentTerms] = useState('30 Days');
  const [status, setStatus] = useState<VendorLifecycleStatus>('Pending Compliance');
  const [assignments, setAssignments] = useState<VendorClientAssignment[]>([]);

  const effectiveLevel = mode === 'edit' && editingVendor ? editingVendor.level : level;
  const isParentLocked =
    mode === 'edit' ||
    currentUser.orgType === 'vendor' ||
    Boolean(defaultParentVendorId && effectiveLevel === 'subvendor');

  useEffect(() => {
    if (!isOpen) return;

    if (mode === 'edit' && editingVendor) {
      setCodeEditedManually(true);
      setLegalName(editingVendor.legalName || '');
      setTradeName(editingVendor.tradeName || '');
      setCode(editingVendor.code || '');
      setParentVendorId(editingVendor.parentVendorId || '');
      setContactPerson(editingVendor.contactPerson || '');
      setPhone(editingVendor.phone || '');
      setEmail(editingVendor.email || '');
      setAddress(editingVendor.address || '');
      setGst(editingVendor.gst || '');
      setPan(editingVendor.pan || '');
      setAccountHolder(
        editingVendor.bank?.accountHolder || editingVendor.bank?.accountName || ''
      );
      setBankName(editingVendor.bank?.bankName || '');
      setAccountNumber(editingVendor.bank?.accountNumber || '');
      setIfsc(editingVendor.bank?.ifsc || '');
      setTdsApplicable(editingVendor.tdsApplicable ?? true);
      setTdsPct(String(editingVendor.tdsPct ?? 1));
      setGstApplicable(editingVendor.gstApplicable ?? true);
      setGstPct(String(editingVendor.gstPct ?? 5));
      setPaymentTerms(editingVendor.paymentTerms || '30 Days');
      setStatus(normalizeVendorStatus(editingVendor.status));

      if (editingVendor.clientAssignments && editingVendor.clientAssignments.length > 0) {
        setAssignments(editingVendor.clientAssignments);
      } else if (editingVendor.clientIds && editingVendor.clientIds.length > 0) {
        const zIds = new Set(editingVendor.zoneIds || []);
        const sIds = new Set(editingVendor.siteIds || []);
        setAssignments(
          editingVendor.clientIds.map((cid) => ({
            clientId: cid,
            zoneIds: zones.filter((z) => z.clientId === cid && zIds.has(z.id)).map((z) => z.id),
            siteIds: sites.filter((s) => s.clientId === cid && sIds.has(s.id)).map((s) => s.id),
          }))
        );
      } else {
        setAssignments([]);
      }
    } else {
      setCodeEditedManually(false);
      setLegalName('');
      setTradeName('');
      setCode(generateVendorCode('OPR', effectiveLevel));
      const resolvedParent =
        effectiveLevel === 'subvendor'
          ? currentUser.orgType === 'vendor'
            ? currentUser.orgId
            : defaultParentVendorId || primaryVendors[0]?.id || ''
          : '';
      setParentVendorId(resolvedParent);
      setContactPerson('');
      setPhone('');
      setEmail('');
      setAddress('');
      setGst('');
      setPan('');
      setAccountHolder('');
      setBankName('');
      setAccountNumber('');
      setIfsc('');
      setTdsApplicable(true);
      setTdsPct('1');
      setGstApplicable(true);
      setGstPct('5');
      setPaymentTerms('30 Days');
      setStatus('Pending Compliance');
      setAssignments([]);
    }
  }, [
    isOpen,
    mode,
    editingVendor,
    effectiveLevel,
    currentUser.orgType,
    currentUser.orgId,
    defaultParentVendorId,
    primaryVendors,
    zones,
    sites,
  ]);

  const availableClients = useMemo(() => {
    if (effectiveLevel === 'subvendor' && parentVendorId) {
      const parent = primaryVendors.find((v) => v.id === parentVendorId);
      if (parent?.clientIds && parent.clientIds.length > 0) {
        return clients.filter((c) => parent.clientIds!.includes(c.id));
      }
    }
    return clients;
  }, [clients, effectiveLevel, parentVendorId, primaryVendors]);

  const handleLegalNameChange = (val: string) => {
    setLegalName(val);
    if (mode === 'create' && !codeEditedManually && val.trim().length >= 3) {
      setCode(generateVendorCode(val, effectiveLevel));
    }
  };

  const toggleClientAssignment = (clientId: string) => {
    setAssignments((prev) => {
      const exists = prev.some((a) => a.clientId === clientId);
      if (exists) return prev.filter((a) => a.clientId !== clientId);
      return [...prev, { clientId, zoneIds: [], siteIds: [] }];
    });
  };

  const toggleAssignmentZone = (clientId: string, zoneId: string) => {
    setAssignments((prev) =>
      prev.map((a) => {
        if (a.clientId !== clientId) return a;
        const has = a.zoneIds.includes(zoneId);
        return {
          ...a,
          zoneIds: has ? a.zoneIds.filter((id) => id !== zoneId) : [...a.zoneIds, zoneId],
        };
      })
    );
  };

  const toggleAssignmentSite = (clientId: string, siteId: string) => {
    setAssignments((prev) =>
      prev.map((a) => {
        if (a.clientId !== clientId) return a;
        const has = a.siteIds.includes(siteId);
        return {
          ...a,
          siteIds: has ? a.siteIds.filter((id) => id !== siteId) : [...a.siteIds, siteId],
        };
      })
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser.uid) return;
    if (legalName.trim().length < 2) {
      showToast({ variant: 'warning', title: 'Legal name must be at least 2 characters' });
      return;
    }
    if (code.trim().length < 2) {
      showToast({ variant: 'warning', title: 'Operator code is required' });
      return;
    }
    if (effectiveLevel === 'subvendor' && !parentVendorId) {
      showToast({
        variant: 'warning',
        title: 'Parent vendor required',
        description: 'Every sub-vendor must belong to a primary vendor.',
      });
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        legalName,
        tradeName,
        code,
        level: effectiveLevel,
        parentVendorId: effectiveLevel === 'subvendor' ? parentVendorId : null,
        contactPerson,
        phone,
        email,
        address,
        gst,
        pan,
        bank: {
          accountHolder,
          bankName,
          accountNumber,
          ifsc,
        },
        tdsApplicable,
        tdsPct: Number(tdsPct) || 0,
        gstApplicable,
        gstPct: Number(gstPct) || 0,
        paymentTerms,
        clientAssignments: assignments,
        status,
      };

      let saved: VendorRecord | undefined;
      if (mode === 'create') {
        saved = await createVendor(currentUser.uid, payload);
        showToast({
          variant: 'success',
          title: `${effectiveLevel === 'vendor' ? 'Vendor' : 'Sub-vendor'} onboarded`,
          description: `${saved.legalName} (${saved.code}) saved.`,
        });
      } else if (editingVendor) {
        await updateVendor(currentUser.uid, editingVendor.id, payload);
        showToast({
          variant: 'success',
          title: `${effectiveLevel === 'vendor' ? 'Vendor' : 'Sub-vendor'} updated`,
        });
      }
      await onSaved(saved);
      onClose();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Could not save operator',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setSubmitting(false);
    }
  };

  if (!isOpen) return null;

  const entityLabel = effectiveLevel === 'vendor' ? 'Vendor' : 'Sub-vendor';

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/55 p-4 overflow-y-auto backdrop-blur-[1px]">
      <div className="my-6 w-full max-w-4xl rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900">
              {mode === 'create'
                ? `Onboard ${entityLabel}`
                : `Edit ${entityLabel} · ${editingVendor?.legalName}`}
            </h2>
            <p className="text-xs text-slate-500">
              Legal entity, GST/PAN, bank &amp; tax setup, and client/zone/site allocations.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            aria-label="Close modal"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-6 max-h-[82vh] overflow-y-auto">
          {/* Identity & Hierarchy */}
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-3">
              Entity &amp; Onboarding Status
            </h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label className="block text-xs font-medium text-slate-700">Legal Name *</label>
                <input
                  type="text"
                  required
                  value={legalName}
                  onChange={(e) => handleLegalNameChange(e.target.value)}
                  placeholder="e.g. Sri Sai Fleet Logistics Pvt Ltd"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">Trade Name</label>
                <input
                  type="text"
                  value={tradeName}
                  onChange={(e) => setTradeName(e.target.value)}
                  placeholder="e.g. Sai Cabs"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-medium text-slate-700">
                    {entityLabel} Code *
                  </label>
                  {mode === 'create' && (
                    <button
                      type="button"
                      onClick={() => {
                        setCodeEditedManually(false);
                        setCode(generateVendorCode(legalName || 'OPR', effectiveLevel));
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-teal-600 hover:text-teal-700"
                    >
                      <RefreshCw className="h-3 w-3" />
                      Auto-gen
                    </button>
                  )}
                </div>
                <input
                  type="text"
                  required
                  value={code}
                  onChange={(e) => {
                    setCodeEditedManually(true);
                    setCode(e.target.value.toUpperCase());
                  }}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono uppercase"
                />
              </div>

              {effectiveLevel === 'subvendor' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Parent Vendor *
                  </label>
                  <select
                    value={parentVendorId}
                    disabled={isParentLocked}
                    onChange={(e) => setParentVendorId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm disabled:bg-slate-100 disabled:text-slate-600"
                  >
                    <option value="">Select parent vendor…</option>
                    {primaryVendors.map((pv) => (
                      <option key={pv.id} value={pv.id}>
                        {pv.legalName} ({pv.code})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Onboarding Status *
                </label>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as VendorLifecycleStatus)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  {LIFECYCLE_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">Payment Terms</label>
                <input
                  type="text"
                  value={paymentTerms}
                  onChange={(e) => setPaymentTerms(e.target.value)}
                  placeholder="e.g. 30 Days from Invoice"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>
          </div>

          {/* Contact & Address */}
          <div className="border-t border-slate-200 pt-5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-3">
              Primary Contact &amp; Registered Office
            </h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className="block text-xs font-medium text-slate-700">Contact Person</label>
                <input
                  type="text"
                  value={contactPerson}
                  onChange={(e) => setContactPerson(e.target.value)}
                  placeholder="Operations Manager"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Phone</label>
                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+91 98450 00000"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Email</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="ops@vendor.com"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="sm:col-span-3">
                <label className="block text-xs font-medium text-slate-700">Office Address</label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Street, Area, City, Pincode"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>
          </div>

          {/* Tax & Bank Details */}
          <div className="border-t border-slate-200 pt-5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-3">
              Statutory &amp; Bank Details
            </h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="block text-xs font-medium text-slate-700">GST Number</label>
                <input
                  type="text"
                  value={gst}
                  onChange={(e) => setGst(e.target.value.toUpperCase())}
                  placeholder="29ABCDE1234F1Z5"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono uppercase"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">PAN Number</label>
                <input
                  type="text"
                  value={pan}
                  onChange={(e) => setPan(e.target.value.toUpperCase())}
                  placeholder="ABCDE1234F"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono uppercase"
                />
              </div>

              <div className="rounded-lg border border-slate-200 p-2.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-slate-700">TDS Applicable</label>
                  <input
                    type="checkbox"
                    checked={tdsApplicable}
                    onChange={(e) => setTdsApplicable(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-teal-600"
                  />
                </div>
                {tdsApplicable && (
                  <div className="mt-2 flex items-center gap-1.5">
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step="0.1"
                      value={tdsPct}
                      onChange={(e) => setTdsPct(e.target.value)}
                      className="w-full rounded border border-slate-300 px-2 py-1 text-xs tabular-nums"
                    />
                    <span className="text-xs text-slate-500">%</span>
                  </div>
                )}
              </div>

              <div className="rounded-lg border border-slate-200 p-2.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-slate-700">GST Applicable</label>
                  <input
                    type="checkbox"
                    checked={gstApplicable}
                    onChange={(e) => setGstApplicable(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-teal-600"
                  />
                </div>
                {gstApplicable && (
                  <div className="mt-2 flex items-center gap-1.5">
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step="0.1"
                      value={gstPct}
                      onChange={(e) => setGstPct(e.target.value)}
                      className="w-full rounded border border-slate-300 px-2 py-1 text-xs tabular-nums"
                    />
                    <span className="text-xs text-slate-500">%</span>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">Account Holder</label>
                <input
                  type="text"
                  value={accountHolder}
                  onChange={(e) => setAccountHolder(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Bank Name</label>
                <input
                  type="text"
                  value={bankName}
                  onChange={(e) => setBankName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Account No</label>
                <input
                  type="text"
                  value={accountNumber}
                  onChange={(e) => setAccountNumber(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">IFSC Code</label>
                <input
                  type="text"
                  value={ifsc}
                  onChange={(e) => setIfsc(e.target.value.toUpperCase())}
                  placeholder="HDFC0001234"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono uppercase"
                />
              </div>
            </div>
          </div>

          {/* Client, Zone & Site Allocation */}
          <div className="border-t border-slate-200 pt-5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1">
              Client, Zone &amp; Site Allocation
            </h3>
            <p className="text-xs text-slate-500 mb-3">
              Assign this {entityLabel.toLowerCase()} to corporate clients and select authorized
              zones &amp; pickup/drop sites.
            </p>

            {availableClients.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-300 p-4 text-xs text-slate-500">
                No active clients available to assign.
              </div>
            ) : (
              <div className="space-y-3">
                {availableClients.map((client) => {
                  const activeAssign = assignments.find((a) => a.clientId === client.id);
                  const clientZones = zones.filter((z) => z.clientId === client.id && !z.isDeleted);
                  const clientSites = sites.filter((s) => s.clientId === client.id && !s.isDeleted);

                  return (
                    <div
                      key={client.id}
                      className={`rounded-lg border p-3.5 transition-colors ${
                        activeAssign
                          ? 'border-teal-200 bg-teal-50/40'
                          : 'border-slate-200 bg-white'
                      }`}
                    >
                      <label className="flex items-center justify-between cursor-pointer">
                        <div className="flex items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={Boolean(activeAssign)}
                            onChange={() => toggleClientAssignment(client.id)}
                            className="h-4 w-4 rounded border-slate-300 text-teal-600"
                          />
                          <span className="text-sm font-semibold text-slate-900">
                            {client.name}
                          </span>
                          <span className="text-xs font-mono text-slate-500">{client.code}</span>
                        </div>
                        {activeAssign && (
                          <span className="text-xs text-teal-700 tabular-nums">
                            {activeAssign.zoneIds.length} zone(s) · {activeAssign.siteIds.length}{' '}
                            site(s)
                          </span>
                        )}
                      </label>

                      {activeAssign && (
                        <div className="mt-3 grid grid-cols-1 gap-3 border-t border-teal-100 pt-3 sm:grid-cols-2">
                          <div>
                            <div className="text-[11px] font-medium text-slate-600 mb-1.5">
                              Authorized Zones
                            </div>
                            {clientZones.length === 0 ? (
                              <span className="text-xs text-slate-400">No zones configured</span>
                            ) : (
                              <div className="flex flex-wrap gap-1.5">
                                {clientZones.map((z) => {
                                  const selected = activeAssign.zoneIds.includes(z.id);
                                  return (
                                    <button
                                      key={z.id}
                                      type="button"
                                      onClick={() => toggleAssignmentZone(client.id, z.id)}
                                      className={`rounded-md border px-2 py-1 text-xs transition-colors ${
                                        selected
                                          ? 'border-teal-600 bg-teal-600 text-white'
                                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                                      }`}
                                    >
                                      {z.code} · {z.name}
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>

                          <div>
                            <div className="text-[11px] font-medium text-slate-600 mb-1.5">
                              Authorized Sites
                            </div>
                            {clientSites.length === 0 ? (
                              <span className="text-xs text-slate-400">No sites configured</span>
                            ) : (
                              <div className="flex flex-wrap gap-1.5">
                                {clientSites.map((s) => {
                                  const selected = activeAssign.siteIds.includes(s.id);
                                  return (
                                    <button
                                      key={s.id}
                                      type="button"
                                      onClick={() => toggleAssignmentSite(client.id, s.id)}
                                      className={`rounded-md border px-2 py-1 text-xs transition-colors ${
                                        selected
                                          ? 'border-slate-900 bg-slate-900 text-white'
                                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                                      }`}
                                    >
                                      {s.name}
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-3 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60"
            >
              {submitting ? 'Saving…' : mode === 'create' ? `Onboard ${entityLabel}` : 'Save Changes'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
