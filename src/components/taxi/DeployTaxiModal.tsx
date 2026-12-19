import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Car,
  CheckCircle2,
  Copy,
  Link as LinkIcon,
  MessageCircle,
  MessageSquare,
  Plus,
  Send,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import {
  buildEmployeeTaxiUpdateMessages,
  buildTaxiDriverShareText,
  buildTaxiDriverSmsUrl,
  buildTaxiDriverWhatsAppUrl,
  createTaxiSupplier,
  DEFAULT_PAYABLE_BY_REASON,
  deployTaxiReplacement,
  listTaxiSuppliers,
  TAXI_REASONS,
  uploadTaxiEvidenceFile,
} from '../../services/taxi.service';
import type { UserRecord, VendorRecord } from '../../types/auth';
import type { SiteRecord, VehicleTypeRecord } from '../../types/masters';
import type { RosterConfigRecord, TripRecord } from '../../types/roster';
import type {
  CabDeductionRecord,
  OriginalTripPayableMode,
  TaxiDeploymentRecord,
  TaxiReasonCode,
  TaxiSupplierRecord,
} from '../../types/taxi';

export interface DeployTaxiModalProps {
  isOpen: boolean;
  currentUser: UserRecord;
  initialTrip?: TripRecord | null;
  initialReason?: TaxiReasonCode;
  triggerAlertId?: string | null;
  eligibleTrips: TripRecord[];
  vendors: VendorRecord[];
  vehicleTypes: VehicleTypeRecord[];
  sites?: SiteRecord[];
  configsMap: Map<string, RosterConfigRecord>;
  onClose: () => void;
  onDeployed: (res: {
    deployment: TaxiDeploymentRecord;
    deduction: CabDeductionRecord;
    trackingUrl: string | null;
  }) => Promise<void> | void;
}

export const DeployTaxiModal: React.FC<DeployTaxiModalProps> = ({
  isOpen,
  currentUser,
  initialTrip,
  initialReason = 'CAB_DENIED',
  triggerAlertId = null,
  eligibleTrips,
  vendors,
  vehicleTypes,
  sites = [],
  configsMap,
  onClose,
  onDeployed,
}) => {
  const [selectedTripIds, setSelectedTripIds] = useState<string[]>([]);
  const [reason, setReason] = useState<TaxiReasonCode>(initialReason);
  const [delayMinutes, setDelayMinutes] = useState<string>('20');

  const [suppliers, setSuppliers] = useState<TaxiSupplierRecord[]>([]);
  const [supplierId, setSupplierId] = useState<string>('');
  const [showQuickSupplier, setShowQuickSupplier] = useState(false);
  const [newSupName, setNewSupName] = useState('');
  const [newSupContact, setNewSupContact] = useState('');
  const [newSupPhone, setNewSupPhone] = useState('');
  const [newSupRate, setNewSupRate] = useState('');
  const [creatingSupplier, setCreatingSupplier] = useState(false);

  const [taxiRegNo, setTaxiRegNo] = useState('');
  const [taxiDriverName, setTaxiDriverName] = useState('');
  const [taxiDriverPhone, setTaxiDriverPhone] = useState('');
  const [taxiVehicleTypeId, setTaxiVehicleTypeId] = useState('');

  const [taxiAmount, setTaxiAmount] = useState('');
  const [deductionAmount, setDeductionAmount] = useState('');
  const [deductionEditedManually, setDeductionEditedManually] = useState(false);
  const [deductionDiffRemark, setDeductionDiffRemark] = useState('');
  const [remarks, setRemarks] = useState('');

  const [payableMode, setPayableMode] = useState<OriginalTripPayableMode>('NOT_PAYABLE');
  const [payableModeTouched, setPayableModeTouched] = useState(false);
  const [partialAmount, setPartialAmount] = useState('0');
  const [generateTrackingLink, setGenerateTrackingLink] = useState(true);

  const [evidenceFile, setEvidenceFile] = useState<File | null>(null);
  const [evidenceUrl, setEvidenceUrl] = useState<string | null>(null);
  const [evidenceFileName, setEvidenceFileName] = useState<string | null>(null);
  const [uploadingEvidence, setUploadingEvidence] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deployedResult, setDeployedResult] = useState<{
    deployment: TaxiDeploymentRecord;
    deduction: CabDeductionRecord;
    trackingUrl: string | null;
    trips: TripRecord[];
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const vendorMap = useMemo(() => new Map(vendors.map((v) => [v.id, v])), [vendors]);
  const siteMap = useMemo(() => new Map(sites.map((s) => [s.id, s])), [sites]);

  const selectableTrips = useMemo(
    () =>
      eligibleTrips.filter(
        (t) =>
          !t.rateLocked &&
          t.status !== 'Cancelled' &&
          t.status !== 'No-show' &&
          t.status !== 'Completed'
      ),
    [eligibleTrips]
  );

  const selectedTrips = useMemo(() => {
    const idSet = new Set(selectedTripIds);
    const matches = selectableTrips.filter((t) => idSet.has(t.id));
    if (matches.length === 0 && initialTrip) return [initialTrip];
    return matches;
  }, [selectedTripIds, selectableTrips, initialTrip]);

  const primaryTrip = selectedTrips[0] ?? initialTrip ?? null;
  const activeConfig = primaryTrip ? configsMap.get(primaryTrip.clientId) ?? null : null;

  useEffect(() => {
    if (!isOpen) return;
    setDeployedResult(null);
    setError(null);
    setReason(initialReason);
    setDelayMinutes('20');
    setShowQuickSupplier(false);
    setTaxiRegNo('');
    setTaxiDriverName('');
    setTaxiDriverPhone('');
    setTaxiAmount('');
    setDeductionAmount('');
    setDeductionEditedManually(false);
    setDeductionDiffRemark('');
    setRemarks('');
    setPayableModeTouched(false);
    setPartialAmount('0');
    setGenerateTrackingLink(true);
    setEvidenceFile(null);
    setEvidenceUrl(null);
    setEvidenceFileName(null);

    if (initialTrip) {
      setSelectedTripIds([initialTrip.id]);
      setTaxiVehicleTypeId(initialTrip.vehicleTypeId || vehicleTypes[0]?.id || '');
    } else if (selectableTrips.length > 0) {
      setSelectedTripIds([selectableTrips[0].id]);
      setTaxiVehicleTypeId(selectableTrips[0].vehicleTypeId || vehicleTypes[0]?.id || '');
    } else {
      setSelectedTripIds([]);
      setTaxiVehicleTypeId(vehicleTypes[0]?.id || '');
    }

    listTaxiSuppliers()
      .then((list) => {
        const active = list.filter((s) => s.status === 'active');
        setSuppliers(active);
        if (active[0]) {
          setSupplierId(active[0].id);
        }
      })
      .catch(() => setSuppliers([]));
  }, [isOpen, initialTrip, initialReason]);

  // Apply client default payable mode when reason changes (unless user touched it)
  useEffect(() => {
    if (!isOpen || payableModeTouched) return;
    const mapped =
      activeConfig?.defaultTripPayableByReason?.[reason] ??
      DEFAULT_PAYABLE_BY_REASON[reason] ??
      'NOT_PAYABLE';
    setPayableMode(mapped);
  }, [isOpen, reason, activeConfig, payableModeTouched]);

  // Keep deduction amount synced to taxi amount until edited
  const handleTaxiAmountChange = (val: string) => {
    setTaxiAmount(val);
    if (!deductionEditedManually) {
      setDeductionAmount(val);
    }
  };

  const handleSelectSupplier = (id: string) => {
    setSupplierId(id);
    const sup = suppliers.find((s) => s.id === id);
    if (sup?.defaultBaseRate && !taxiAmount) {
      handleTaxiAmountChange(String(sup.defaultBaseRate));
    }
  };

  const handleQuickCreateSupplier = async () => {
    setError(null);
    setCreatingSupplier(true);
    try {
      const created = await createTaxiSupplier(currentUser.uid ?? currentUser.email, {
        name: newSupName,
        contactPerson: newSupContact || newSupName,
        phone: newSupPhone,
        defaultBaseRate: newSupRate ? Number(newSupRate) : null,
      });
      setSuppliers((prev) => [...prev, created].sort((a, b) => a.name.localeCompare(b.name)));
      setSupplierId(created.id);
      if (created.defaultBaseRate && !taxiAmount) {
        handleTaxiAmountChange(String(created.defaultBaseRate));
      }
      setNewSupName('');
      setNewSupContact('');
      setNewSupPhone('');
      setNewSupRate('');
      setShowQuickSupplier(false);
    } catch (err) {
      setError(extractFriendlyErrorMessage(err));
    } finally {
      setCreatingSupplier(false);
    }
  };

  const handleUploadEvidence = async (file: File) => {
    if (!primaryTrip) return;
    setUploadingEvidence(true);
    setError(null);
    try {
      const res = await uploadTaxiEvidenceFile(primaryTrip.id, file);
      setEvidenceFile(file);
      setEvidenceUrl(res.fileUrl);
      setEvidenceFileName(res.fileName);
    } catch (err) {
      setError(extractFriendlyErrorMessage(err));
    } finally {
      setUploadingEvidence(false);
    }
  };

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const reasonRequiresDelay = Boolean(
    TAXI_REASONS.find((r) => r.code === reason)?.requiresDelayMinutes
  );

  const amountDiffers =
    Math.abs((Number(deductionAmount) || 0) - (Number(taxiAmount) || 0)) > 0.01;

  const autoApproveLimit = Number(activeConfig?.taxiAutoApproveLimit ?? 2000);
  const willAutoApprove = (Number(deductionAmount) || 0) <= autoApproveLimit;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTrips.length || !primaryTrip) {
      setError('Select at least one trip to deploy a taxi.');
      return;
    }
    setError(null);
    setSubmitting(true);

    try {
      let uploadedUrl = evidenceUrl;
      let uploadedName = evidenceFileName;
      if (evidenceFile && !uploadedUrl) {
        const up = await uploadTaxiEvidenceFile(primaryTrip.id, evidenceFile);
        uploadedUrl = up.fileUrl;
        uploadedName = up.fileName;
      }

      const sup = suppliers.find((s) => s.id === supplierId);
      const vt = vehicleTypes.find((v) => v.id === taxiVehicleTypeId);
      const siteName = siteMap.get(primaryTrip.siteId)?.name ?? primaryTrip.siteId;

      const res = await deployTaxiReplacement({
        currentUser,
        trips: selectedTrips,
        reason,
        delayMinutes: reasonRequiresDelay ? Number(delayMinutes) || 0 : null,
        supplierId: sup?.id || 'manual',
        supplierName: sup?.name || 'External Taxi Partner',
        taxiRegNo,
        taxiDriverName,
        taxiDriverPhone,
        taxiVehicleTypeId: vt?.id || primaryTrip.vehicleTypeId,
        taxiVehicleTypeName: vt?.name || primaryTrip.vehicleTypeName || 'Sedan',
        taxiAmount: Number(taxiAmount),
        deductionAmount: Number(deductionAmount),
        deductionDiffRemark: amountDiffers ? deductionDiffRemark : undefined,
        remarks,
        originalTripPayableMode: payableMode,
        originalTripPayableAmount: payableMode === 'PARTIAL' ? Number(partialAmount) || 0 : null,
        evidenceUrl: uploadedUrl,
        evidenceFileName: uploadedName,
        generateTrackingLink,
        siteName,
        triggerAlertId,
        config: activeConfig,
      });

      setDeployedResult({
        ...res,
        trips: selectedTrips,
      });
      await onDeployed(res);
    } catch (err) {
      setError(extractFriendlyErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  if (!isOpen) return null;

  const affectedEmployees = Array.from(
    new Map(
      selectedTrips
        .flatMap((t) => t.stops)
        .map((s) => [s.employeeDocId, s] as const)
    ).values()
  );

  const origVendorName = primaryTrip?.vendorId
    ? vendorMap.get(primaryTrip.vendorId)?.tradeName ||
      vendorMap.get(primaryTrip.vendorId)?.legalName ||
      primaryTrip.vendorId
    : 'Unassigned';
  const origSubVendorName = primaryTrip?.subVendorId
    ? vendorMap.get(primaryTrip.subVendorId)?.tradeName ||
      vendorMap.get(primaryTrip.subVendorId)?.legalName ||
      primaryTrip.subVendorId
    : null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/70">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-amber-100 text-amber-800 flex items-center justify-center">
              <Car className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                {deployedResult
                  ? 'Replacement Taxi Deployed'
                  : 'Deploy External Taxi & Record Cab Deduction'}
              </h2>
              <p className="text-xs text-slate-500">
                {primaryTrip
                  ? `${primaryTrip.routeCode || primaryTrip.routeId} · ${primaryTrip.date} · Original Cab: ${
                      primaryTrip.originalVehicleRegNo || primaryTrip.vehicleRegNo || 'Unassigned'
                    }`
                  : 'Select affected trip(s) to replace with an external taxi'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-200/70"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Post-Deploy Share & Employee Notification Screen */}
        {deployedResult ? (
          <div className="p-5 overflow-y-auto space-y-5">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
                <div className="text-xs space-y-1">
                  <div className="font-bold text-emerald-950 text-sm">
                    Taxi {deployedResult.deployment.taxiRegNo} assigned to{' '}
                    {deployedResult.deployment.routeCodes.join(', ')}
                  </div>
                  <div className="text-emerald-800">
                    Deduction{' '}
                    <span className="font-mono font-semibold">
                      ₹{deployedResult.deduction.amount.toLocaleString('en-IN')}
                    </span>{' '}
                    recorded ({deployedResult.deduction.status}) against{' '}
                    <span className="font-mono font-semibold">
                      {deployedResult.deployment.originalVehicleRegNo || 'Unassigned Cab'}
                    </span>
                    . Vendor/Sub-vendor and Admins notified.
                  </div>
                </div>
              </div>
              {deployedResult.trackingUrl && (
                <button
                  type="button"
                  onClick={() => void copyText('trk', deployedResult.trackingUrl!)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-emerald-300 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 shrink-0"
                >
                  <LinkIcon className="w-3.5 h-3.5" />
                  {copiedKey === 'trk' ? 'Tracking Link Copied' : 'Copy Share Link'}
                </button>
              )}
            </div>

            {/* Share with Taxi Driver */}
            <div className="rounded-xl border border-slate-200 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Share Trip Sheet with Taxi Driver
                  </h3>
                  <p className="text-xs text-slate-500">
                    {deployedResult.deployment.taxiDriverName} ·{' '}
                    {deployedResult.deployment.taxiDriverPhone} ·{' '}
                    {deployedResult.deployment.taxiRegNo}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      void copyText(
                        'drv',
                        buildTaxiDriverShareText({
                          trips: deployedResult.trips,
                          taxiRegNo: deployedResult.deployment.taxiRegNo,
                          taxiDriverName: deployedResult.deployment.taxiDriverName,
                          siteName:
                            siteMap.get(deployedResult.trips[0]?.siteId ?? '')?.name ??
                            deployedResult.trips[0]?.siteId,
                          trackingUrl: deployedResult.trackingUrl,
                        })
                      )
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    {copiedKey === 'drv' ? 'Copied' : 'Copy Text'}
                  </button>
                  <a
                    href={buildTaxiDriverWhatsAppUrl({
                      trips: deployedResult.trips,
                      taxiRegNo: deployedResult.deployment.taxiRegNo,
                      taxiDriverName: deployedResult.deployment.taxiDriverName,
                      taxiDriverPhone: deployedResult.deployment.taxiDriverPhone,
                      siteName:
                        siteMap.get(deployedResult.trips[0]?.siteId ?? '')?.name ??
                        deployedResult.trips[0]?.siteId,
                      trackingUrl: deployedResult.trackingUrl,
                    })}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    WhatsApp Driver
                  </a>
                  <a
                    href={buildTaxiDriverSmsUrl({
                      trips: deployedResult.trips,
                      taxiRegNo: deployedResult.deployment.taxiRegNo,
                      taxiDriverName: deployedResult.deployment.taxiDriverName,
                      taxiDriverPhone: deployedResult.deployment.taxiDriverPhone,
                      siteName:
                        siteMap.get(deployedResult.trips[0]?.siteId ?? '')?.name ??
                        deployedResult.trips[0]?.siteId,
                      trackingUrl: deployedResult.trackingUrl,
                    })}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    SMS
                  </a>
                </div>
              </div>
            </div>

            {/* Notify Affected Employees */}
            <div className="rounded-xl border border-slate-200 overflow-hidden">
              <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Users className="w-4 h-4 text-slate-600" />
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                    Updated Cab Details for Employees ({affectedEmployees.length})
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const msgs = buildEmployeeTaxiUpdateMessages({
                      trips: deployedResult.trips,
                      taxiRegNo: deployedResult.deployment.taxiRegNo,
                      taxiDriverName: deployedResult.deployment.taxiDriverName,
                      taxiDriverPhone: deployedResult.deployment.taxiDriverPhone,
                    });
                    void copyText(
                      'all_emp',
                      msgs.map((m) => `${m.employeeName} (${m.phone}): ${m.message}`).join('\n')
                    );
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Copy className="w-3 h-3" />
                  {copiedKey === 'all_emp' ? 'All Copied' : 'Copy All'}
                </button>
              </div>
              <div className="divide-y divide-slate-100 max-h-56 overflow-y-auto">
                {buildEmployeeTaxiUpdateMessages({
                  trips: deployedResult.trips,
                  taxiRegNo: deployedResult.deployment.taxiRegNo,
                  taxiDriverName: deployedResult.deployment.taxiDriverName,
                  taxiDriverPhone: deployedResult.deployment.taxiDriverPhone,
                }).map((emp) => (
                  <div
                    key={`${emp.routeCode}_${emp.employeeDocId}`}
                    className="p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900">
                        {emp.employeeName}{' '}
                        <span className="font-mono font-normal text-slate-500">
                          {emp.phone || 'No phone'} · {emp.plannedTime}
                        </span>
                      </div>
                      <div className="text-slate-600 mt-0.5">{emp.message}</div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => void copyText(emp.employeeDocId, emp.message)}
                        className="px-2 py-1 rounded border border-slate-200 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                      >
                        {copiedKey === emp.employeeDocId ? 'Copied' : 'Copy'}
                      </button>
                      <a
                        href={emp.whatsappUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-2 py-1 rounded border border-emerald-200 bg-emerald-50 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100"
                      >
                        WhatsApp
                      </a>
                      <a
                        href={emp.smsUrl}
                        className="px-2 py-1 rounded border border-slate-200 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                      >
                        SMS
                      </a>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex justify-end pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-2 rounded-lg bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          /* Deploy Taxi Form */
          <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-4">
            {error && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {/* Trip(s) & Auto-filled Context */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3 text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <div className="text-slate-500">Original Cab</div>
                  <div className="font-mono font-bold text-slate-900 mt-0.5">
                    {primaryTrip?.originalVehicleRegNo || primaryTrip?.vehicleRegNo || 'Unassigned'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Original Driver</div>
                  <div className="font-semibold text-slate-900 mt-0.5">
                    {primaryTrip?.originalDriverName || primaryTrip?.driverName || '—'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Owner Party</div>
                  <div className="font-semibold text-slate-900 mt-0.5">
                    {origSubVendorName ? `${origSubVendorName} (Sub)` : origVendorName}
                  </div>
                  {origSubVendorName && (
                    <div className="text-[11px] text-slate-500">Parent: {origVendorName}</div>
                  )}
                </div>
                <div>
                  <div className="text-slate-500">Affected Employees</div>
                  <div className="font-semibold text-slate-900 mt-0.5 font-mono tabular-nums">
                    {affectedEmployees.length} pax
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">
                    {affectedEmployees.map((s) => s.employeeName).join(', ') || 'No passengers'}
                  </div>
                </div>
              </div>

              {selectableTrips.length > 0 && (
                <div className="pt-2 border-t border-slate-200/80">
                  <div className="text-[11px] font-semibold text-slate-600 mb-1.5">
                    Affected Trip(s) ({selectedTrips.length} selected)
                  </div>
                  <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                    {selectableTrips.slice(0, 20).map((t) => {
                      const checked = selectedTripIds.includes(t.id);
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() =>
                            setSelectedTripIds((prev) =>
                              prev.includes(t.id)
                                ? prev.length > 1
                                  ? prev.filter((id) => id !== t.id)
                                  : prev
                                : [...prev, t.id]
                            )
                          }
                          className={`px-2.5 py-1 rounded-md border text-[11px] font-mono ${
                            checked
                              ? 'border-slate-900 bg-slate-900 text-white'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          {t.routeCode || t.routeId} · {t.vehicleRegNo || 'No Cab'} ·{' '}
                          {t.shiftTime || t.date}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Reason + Delay Minutes */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="block text-xs font-medium text-slate-700 sm:col-span-2">
                Reason for Taxi Replacement *
                <select
                  value={reason}
                  onChange={(e) => setReason(e.target.value as TaxiReasonCode)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  {TAXI_REASONS.map((r) => (
                    <option key={r.code} value={r.code}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </label>

              {reasonRequiresDelay ? (
                <label className="block text-xs font-medium text-slate-700">
                  Delay (Minutes) *
                  <input
                    type="number"
                    min={1}
                    max={480}
                    required
                    value={delayMinutes}
                    onChange={(e) => setDelayMinutes(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                  />
                </label>
              ) : (
                <label className="block text-xs font-medium text-slate-700">
                  Taxi Vehicle Type
                  <select
                    value={taxiVehicleTypeId}
                    onChange={(e) => setTaxiVehicleTypeId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    {vehicleTypes.map((vt) => (
                      <option key={vt.id} value={vt.id}>
                        {vt.name} ({vt.usableSeats ?? vt.totalSeats} seats)
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            {/* Taxi Supplier + Quick Add */}
            <div className="rounded-xl border border-slate-200 p-3.5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Taxi Supplier &amp; Vehicle Details
                </span>
                <button
                  type="button"
                  onClick={() => setShowQuickSupplier((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:underline"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {showQuickSupplier ? 'Cancel Quick Add' : 'Quick Add Supplier'}
                </button>
              </div>

              {showQuickSupplier && (
                <div className="rounded-lg border border-teal-200 bg-teal-50/70 p-3 space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                    <input
                      type="text"
                      value={newSupName}
                      onChange={(e) => setNewSupName(e.target.value)}
                      placeholder="Supplier Name *"
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                    <input
                      type="text"
                      value={newSupContact}
                      onChange={(e) => setNewSupContact(e.target.value)}
                      placeholder="Contact Person"
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                    <input
                      type="text"
                      value={newSupPhone}
                      onChange={(e) => setNewSupPhone(e.target.value)}
                      placeholder="Phone *"
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                    <input
                      type="number"
                      min={0}
                      value={newSupRate}
                      onChange={(e) => setNewSupRate(e.target.value)}
                      placeholder="Default Rate ₹"
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
                    />
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={creatingSupplier}
                      onClick={() => void handleQuickCreateSupplier()}
                      className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-50"
                    >
                      {creatingSupplier ? 'Adding...' : 'Save Supplier'}
                    </button>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block text-xs font-medium text-slate-700">
                  Taxi Supplier
                  <select
                    value={supplierId}
                    onChange={(e) => handleSelectSupplier(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="">Direct / Walk-in External Taxi</option>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.phone})
                        {s.defaultBaseRate ? ` · Default ₹${s.defaultBaseRate}` : ''}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block text-xs font-medium text-slate-700">
                  Taxi Registration Number *
                  <input
                    type="text"
                    required
                    value={taxiRegNo}
                    onChange={(e) => setTaxiRegNo(e.target.value.toUpperCase())}
                    placeholder="KA01TX9988"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono uppercase"
                  />
                </label>

                <label className="block text-xs font-medium text-slate-700">
                  Taxi Driver Name *
                  <input
                    type="text"
                    required
                    value={taxiDriverName}
                    onChange={(e) => setTaxiDriverName(e.target.value)}
                    placeholder="Driver full name"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </label>

                <label className="block text-xs font-medium text-slate-700">
                  Taxi Driver Phone *
                  <input
                    type="tel"
                    required
                    value={taxiDriverPhone}
                    onChange={(e) => setTaxiDriverPhone(e.target.value)}
                    placeholder="98XXXXXXXX"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                  />
                </label>
              </div>
            </div>

            {/* Taxi Amount, Deduction Amount, Payable Mode */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block text-xs font-medium text-slate-700">
                Taxi Amount Paid to Supplier (₹) *
                <input
                  type="number"
                  min={1}
                  step="0.01"
                  required
                  value={taxiAmount}
                  onChange={(e) => handleTaxiAmountChange(e.target.value)}
                  placeholder="1500"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                />
              </label>

              <label className="block text-xs font-medium text-slate-700">
                <span className="flex items-center justify-between">
                  <span>Deduction Amount from Original Cab (₹) *</span>
                  <span
                    className={`text-[11px] font-semibold ${
                      willAutoApprove ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    {willAutoApprove
                      ? `Auto-approve (<= ₹${autoApproveLimit})`
                      : `Pending Approval (> ₹${autoApproveLimit})`}
                  </span>
                </span>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  required
                  value={deductionAmount}
                  onChange={(e) => {
                    setDeductionEditedManually(true);
                    setDeductionAmount(e.target.value);
                  }}
                  placeholder="1500"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                />
              </label>
            </div>

            {amountDiffers && (
              <label className="block text-xs font-medium text-amber-900 bg-amber-50 border border-amber-200 rounded-lg p-3">
                Deduction Change Remark (Mandatory because Deduction differs from Taxi Cost) *
                <input
                  type="text"
                  required
                  value={deductionDiffRemark}
                  onChange={(e) => setDeductionDiffRemark(e.target.value)}
                  placeholder="e.g. Capped per vendor agreement / company absorbs ₹300 surge"
                  className="mt-1 w-full rounded-lg border border-amber-300 bg-white px-3 py-2 text-sm text-slate-900"
                />
              </label>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
              <div className="text-xs font-medium text-slate-700">
                Original trip payable to the cab?
                <div className="grid grid-cols-3 gap-1.5 mt-1">
                  {(
                    [
                      { id: 'NOT_PAYABLE', label: 'Not payable' },
                      { id: 'PAYABLE', label: 'Payable' },
                      { id: 'PARTIAL', label: 'Partial' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setPayableModeTouched(true);
                        setPayableMode(opt.id);
                      }}
                      className={`px-2 py-2 rounded-lg border text-xs font-semibold ${
                        payableMode === opt.id
                          ? 'border-slate-900 bg-slate-900 text-white'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                {payableMode === 'PARTIAL' && (
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={partialAmount}
                    onChange={(e) => setPartialAmount(e.target.value)}
                    placeholder="Partial payable amount ₹"
                    className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-mono tabular-nums"
                  />
                )}
              </div>

              <div className="text-xs font-medium text-slate-700">
                Evidence Photo / Chat Screenshot (Optional)
                <label className="mt-1 flex items-center gap-2 rounded-lg border border-dashed border-slate-300 px-3 py-2 cursor-pointer hover:bg-slate-50">
                  <Upload className="w-4 h-4 text-slate-500 shrink-0" />
                  <span className="truncate text-slate-600">
                    {uploadingEvidence
                      ? 'Uploading evidence...'
                      : evidenceFileName || 'Upload photo or screenshot'}
                  </span>
                  <input
                    type="file"
                    accept="image/*,.pdf"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleUploadEvidence(f);
                    }}
                  />
                </label>
              </div>
            </div>

            <label className="block text-xs font-medium text-slate-700">
              Remarks (Mandatory, min 10 characters) *
              <textarea
                rows={2}
                required
                minLength={10}
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                placeholder="Explain denial/delay context, who spoke to driver, and approval notes..."
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>

            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={generateTrackingLink}
                onChange={(e) => setGenerateTrackingLink(e.target.checked)}
                className="rounded border-slate-300"
              />
              Generate expiring zero-PII live tracking share link for taxi dispatch
            </label>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting || uploadingEvidence}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700 disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                {submitting ? 'Deploying Taxi...' : 'Deploy Taxi & Record Deduction'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
