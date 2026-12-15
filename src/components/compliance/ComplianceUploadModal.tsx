import React, { useEffect, useMemo, useState } from 'react';
import { FileText, Upload, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import {
  createComplianceDocumentRecord,
  getEffectiveDocTypes,
  uploadComplianceStorageFile,
  validateComplianceFile,
  type ComplianceWorkspaceData,
} from '../../services/compliance.service';
import type { ComplianceAssetEntityType } from '../../types/compliance';

interface ComplianceUploadModalProps {
  open: boolean;
  data: ComplianceWorkspaceData;
  initialEntityType?: ComplianceAssetEntityType;
  initialEntityId?: string;
  initialDocType?: string;
  onClose: () => void;
  onUploaded: () => Promise<void>;
}

export const ComplianceUploadModal: React.FC<ComplianceUploadModalProps> = ({
  open,
  data,
  initialEntityType,
  initialEntityId,
  initialDocType,
  onClose,
  onUploaded,
}) => {
  const { userProfile } = useAuth();
  const { showToast } = useToast();

  const [entityType, setEntityType] = useState<ComplianceAssetEntityType>(
    initialEntityType || 'vehicle'
  );
  const [entityId, setEntityId] = useState(initialEntityId || '');
  const [docType, setDocType] = useState(initialDocType || '');
  const [docNumber, setDocNumber] = useState('');
  const [issueDate, setIssueDate] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setEntityType(initialEntityType || 'vehicle');
    setEntityId(initialEntityId || '');
    setDocType(initialDocType || '');
    setDocNumber('');
    setIssueDate('');
    setExpiryDate('');
    setFile(null);
    setPreviewUrl(null);
    setFileError(null);
  }, [open, initialEntityType, initialEntityId, initialDocType]);

  useEffect(() => {
    if (!file) {
      setPreviewUrl(null);
      return;
    }
    if (file.type.startsWith('image/')) {
      const objUrl = URL.createObjectURL(file);
      setPreviewUrl(objUrl);
      return () => URL.revokeObjectURL(objUrl);
    }
    setPreviewUrl(null);
  }, [file]);

  const vendorById = useMemo(
    () => new Map(data.vendors.map((v) => [v.id, v])),
    [data.vendors]
  );

  const entityOptions = useMemo(() => {
    if (entityType === 'vehicle') {
      return data.vehicles.map((v) => ({
        id: v.id,
        label: v.regNo,
        subLabel: vendorById.get(v.ownerVendorId)?.legalName || v.ownerVendorId,
        ownerVendorId: v.ownerVendorId,
        parentVendorId: v.parentVendorId,
        clientIds: v.assignedClientIds || vendorById.get(v.ownerVendorId)?.clientIds || [],
      }));
    }
    if (entityType === 'driver') {
      return data.drivers.map((d) => ({
        id: d.id,
        label: d.name,
        subLabel: `${d.licenceNo} • ${vendorById.get(d.ownerVendorId)?.legalName || d.ownerVendorId}`,
        ownerVendorId: d.ownerVendorId,
        parentVendorId: d.parentVendorId,
        clientIds: vendorById.get(d.ownerVendorId)?.clientIds || [],
      }));
    }
    if (entityType === 'guard') {
      return (data.guards || []).map((g) => ({
        id: g.id,
        label: g.name,
        subLabel: `${g.suppliedBy} • ${g.phone}`,
        ownerVendorId: g.supplierId,
        parentVendorId: g.parentVendorId,
        clientIds: g.assignedClientIds || [],
      }));
    }
    return data.vendors
      .filter((v) => v.level === entityType)
      .map((v) => ({
        id: v.id,
        label: v.legalName,
        subLabel: v.code,
        ownerVendorId: v.id,
        parentVendorId: v.parentVendorId,
        clientIds: v.clientIds || [],
      }));
  }, [data.drivers, data.guards, data.vehicles, data.vendors, entityType, vendorById]);

  useEffect(() => {
    if (!open) return;
    if (entityOptions.length > 0 && !entityOptions.some((o) => o.id === entityId)) {
      setEntityId(entityOptions[0].id);
    }
  }, [open, entityOptions, entityId]);

  const selectedEntity = useMemo(
    () => entityOptions.find((o) => o.id === entityId) ?? null,
    [entityOptions, entityId]
  );

  const availableDocTypes = useMemo(() => {
    const category = entityType === 'subvendor' ? 'vendor' : entityType;
    const effective = getEffectiveDocTypes(data.docTypes);
    const clientIds = selectedEntity?.clientIds || [];
    return effective.filter((dt) => {
      if (dt.entityType !== category) return false;
      if (!dt.applicableClientIds || dt.applicableClientIds.length === 0) return true;
      if (clientIds.length === 0) return true;
      return clientIds.some((cid) => dt.applicableClientIds.includes(cid));
    });
  }, [data.docTypes, entityType, selectedEntity]);

  useEffect(() => {
    if (!open) return;
    if (availableDocTypes.length > 0 && !availableDocTypes.some((d) => d.name === docType)) {
      setDocType(availableDocTypes[0].name);
    }
  }, [open, availableDocTypes, docType]);

  const selectedRule = useMemo(
    () => availableDocTypes.find((d) => d.name === docType) ?? null,
    [availableDocTypes, docType]
  );

  if (!open) return null;

  const handleFilePick = (picked: File | null) => {
    if (!picked) {
      setFile(null);
      setFileError(null);
      return;
    }
    const err = validateComplianceFile(picked);
    if (err) {
      setFile(null);
      setFileError(err);
      return;
    }
    setFileError(null);
    setFile(picked);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const actorUid = userProfile?.uid;
    if (!actorUid || !selectedEntity || !docType || !file) return;

    if (selectedRule?.hasExpiry && !expiryDate) {
      showToast({
        variant: 'error',
        title: 'Expiry date required',
        description: `${docType} is configured with mandatory expiry tracking.`,
      });
      return;
    }

    setSubmitting(true);
    try {
      const uploaded = await uploadComplianceStorageFile(
        entityType,
        selectedEntity.id,
        docType,
        file
      );

      await createComplianceDocumentRecord(actorUid, {
        entityType,
        entityId: selectedEntity.id,
        entityLabel: selectedEntity.label,
        ownerVendorId: selectedEntity.ownerVendorId,
        parentVendorId: selectedEntity.parentVendorId,
        docTypeId: selectedRule?.id ?? null,
        docType,
        docNumber,
        issueDate,
        expiryDate,
        fileUrl: uploaded.fileUrl,
        fileName: uploaded.fileName,
        mimeType: uploaded.mimeType,
        fileSizeBytes: uploaded.fileSizeBytes,
        storagePath: uploaded.storagePath,
        existingDocs: data.documents,
        docTypes: data.docTypes,
        vehicle:
          entityType === 'vehicle'
            ? data.vehicles.find((v) => v.id === selectedEntity.id)
            : undefined,
        driver:
          entityType === 'driver'
            ? data.drivers.find((d) => d.id === selectedEntity.id)
            : undefined,
        guard:
          entityType === 'guard'
            ? (data.guards || []).find((g) => g.id === selectedEntity.id)
            : undefined,
        vendor: vendorById.get(selectedEntity.ownerVendorId),
      });

      showToast({
        variant: 'success',
        title: 'Compliance document uploaded',
        description: `${docType} for ${selectedEntity.label} queued for Compliance review.`,
      });
      await onUploaded();
      onClose();
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Upload failed',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
      <div className="flex max-h-[92vh] w-full max-w-xl flex-col rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div>
            <h3 className="text-base font-semibold text-slate-900">Upload Compliance Document</h3>
            <p className="text-xs text-slate-500">
              PDF, JPG, or PNG up to 5 MB • Stored under /compliance/&#123;entityType&#125;/...
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 space-y-4 overflow-y-auto p-5 text-sm">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-slate-700">Entity Type</label>
              <select
                value={entityType}
                onChange={(e) => setEntityType(e.target.value as ComplianceAssetEntityType)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="vehicle">Vehicle</option>
                <option value="driver">Driver</option>
                <option value="guard">Guard</option>
                <option value="vendor">Vendor</option>
                <option value="subvendor">Sub-vendor</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Select Entity</label>
              <select
                value={entityId}
                onChange={(e) => setEntityId(e.target.value)}
                required
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {entityOptions.length === 0 ? (
                  <option value="">No entities in your scope</option>
                ) : (
                  entityOptions.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label} ({opt.subLabel})
                    </option>
                  ))
                )}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-slate-700">Document Type</label>
              <select
                value={docType}
                onChange={(e) => setDocType(e.target.value)}
                required
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {availableDocTypes.map((dt) => (
                  <option key={dt.id} value={dt.name}>
                    {dt.name} {dt.mandatory ? '(Mandatory)' : '(Optional)'}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Document Number</label>
              <input
                type="text"
                value={docNumber}
                onChange={(e) => setDocNumber(e.target.value)}
                placeholder="e.g. KA01-INS-99201"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-slate-700">Issue Date</label>
              <input
                type="date"
                value={issueDate}
                onChange={(e) => setIssueDate(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Expiry Date {selectedRule?.hasExpiry ? '*' : '(Optional)'}
              </label>
              <input
                type="date"
                value={expiryDate}
                onChange={(e) => setExpiryDate(e.target.value)}
                required={Boolean(selectedRule?.hasExpiry)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          {/* File Picker + Preview Thumbnail */}
          <div>
            <label className="block text-xs font-medium text-slate-700">
              Document File (PDF, JPG, PNG — Max 5 MB) *
            </label>
            <label className="mt-1 flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 px-4 py-5 text-center hover:border-blue-400 hover:bg-blue-50/40">
              <Upload className="h-6 w-6 text-slate-400" />
              <span className="mt-1.5 text-xs font-medium text-slate-700">
                {file ? file.name : 'Click to choose PDF, JPG, or PNG file'}
              </span>
              {file && (
                <span className="mt-0.5 text-[11px] text-slate-500">
                  {(file.size / 1024).toFixed(0)} KB • {file.type || 'document'}
                </span>
              )}
              <input
                type="file"
                accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                className="hidden"
                onChange={(e) => handleFilePick(e.target.files?.[0] ?? null)}
              />
            </label>

            {fileError && (
              <p className="mt-1.5 text-xs font-medium text-red-600">{fileError}</p>
            )}

            {file && previewUrl && (
              <div className="mt-3 flex items-center gap-3 rounded-lg border border-slate-200 bg-white p-2">
                <img
                  src={previewUrl}
                  alt="Preview thumbnail"
                  className="h-16 w-16 rounded-md object-cover border border-slate-200"
                />
                <div className="min-w-0 flex-1 text-xs">
                  <p className="truncate font-medium text-slate-800">{file.name}</p>
                  <p className="text-slate-500">Image thumbnail preview ready</p>
                </div>
              </div>
            )}

            {file && !previewUrl && (
              <div className="mt-3 flex items-center gap-3 rounded-lg border border-slate-200 bg-white p-2.5 text-xs">
                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-rose-50 text-rose-600">
                  <FileText className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-slate-800">{file.name}</p>
                  <p className="text-slate-500">PDF document ready for upload</p>
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !selectedEntity || !file}
              className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {submitting ? 'Uploading...' : 'Upload & Queue for Review'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
