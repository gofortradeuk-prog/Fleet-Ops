import React, { useEffect, useState } from 'react';
import { Building2, ImagePlus, Save, Trash2 } from 'lucide-react';
import { getDownloadURL, ref as storageRef, uploadBytes } from 'firebase/storage';
import { storage } from '../../config/firebase';
import { useToast } from '../../context/ToastContext';
import { DEFAULT_COMPANY_BILLING_SETTINGS, extractGstinStateCode } from '../../lib/billingMath';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import {
  getCompanyBillingSettings,
  saveCompanyBillingSettings,
} from '../../services/billing.service';
import type { UserRecord } from '../../types/auth';
import type { CompanyBillingSettings } from '../../types/billing';

interface CompanyBillingSettingsCardProps {
  currentUser: UserRecord;
  canEdit: boolean;
  onSaved?: (saved: CompanyBillingSettings) => void;
}

export const CompanyBillingSettingsCard: React.FC<CompanyBillingSettingsCardProps> = ({
  currentUser,
  canEdit,
  onSaved,
}) => {
  const { showToast } = useToast();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);

  const [form, setForm] = useState(() => ({
    ...DEFAULT_COMPANY_BILLING_SETTINGS,
  }));

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const s = await getCompanyBillingSettings();
        if (!active) return;
        setForm({
          id: 'company',
          legalName: s.legalName,
          tradeName: s.tradeName ?? s.legalName,
          address: s.address,
          stateName: s.stateName,
          stateCode: s.stateCode,
          gstin: s.gstin,
          pan: s.pan,
          email: s.email,
          phone: s.phone,
          logoUrl: s.logoUrl ?? '',
          bankName: s.bankName,
          accountHolder: s.accountHolder,
          accountNumber: s.accountNumber,
          ifsc: s.ifsc,
          branchName: s.branchName ?? '',
          defaultClientPrefix: s.defaultClientPrefix,
          defaultVendorPrefix: s.defaultVendorPrefix,
          defaultSubVendorPrefix: s.defaultSubVendorPrefix,
          defaultGstPct: s.defaultGstPct,
          defaultPaymentTermsDays: s.defaultPaymentTermsDays,
          defaultTermsAndConditions: s.defaultTermsAndConditions,
        });
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, []);

  const handleUploadLogo = async (file: File) => {
    if (!canEdit) return;
    if (!file.type.startsWith('image/')) {
      showToast({ variant: 'error', title: 'Select an image file (PNG, JPG, WEBP)' });
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      showToast({ variant: 'error', title: 'Logo image must be under 5 MB' });
      return;
    }
    setUploadingLogo(true);
    try {
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
      const path = `company/logo_${Date.now()}_${safeName}`;
      const sRef = storageRef(storage, path);
      await uploadBytes(sRef, file, { contentType: file.type });
      const url = await getDownloadURL(sRef);
      setForm((p) => ({ ...p, logoUrl: url }));
      showToast({
        variant: 'success',
        title: 'Logo uploaded',
        description: 'Click "Save Billing Profile" to publish on invoices.',
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Logo upload failed',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setUploadingLogo(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    const cleanGstin = form.gstin.trim().toUpperCase();
    const cleanPan = form.pan.trim().toUpperCase();
    const cleanIfsc = form.ifsc.trim().toUpperCase();
    if (cleanGstin && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(cleanGstin)) {
      showToast({
        variant: 'error',
        title: 'Invalid GSTIN format',
        description: 'Expected 15-character Indian GSTIN (e.g. 29AAACF1234A1Z5).',
      });
      return;
    }
    if (cleanPan && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(cleanPan)) {
      showToast({
        variant: 'error',
        title: 'Invalid PAN format',
        description: 'Expected 10-character PAN (e.g. AAACF1234A).',
      });
      return;
    }
    if (cleanIfsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(cleanIfsc)) {
      showToast({
        variant: 'error',
        title: 'Invalid IFSC code',
        description: 'Expected 11-character IFSC (e.g. HDFC0000123).',
      });
      return;
    }
    setSaving(true);
    try {
      const saved = await saveCompanyBillingSettings(form, currentUser);
      showToast({
        title: 'Company & GST billing profile saved',
        variant: 'success',
      });
      onSaved?.(saved);
    } catch (err) {
      showToast({
        title: 'Failed to save billing profile',
        description: extractFriendlyErrorMessage(err),
        variant: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-6 text-xs text-slate-500">
        Loading company billing profile...
      </div>
    );
  }

  return (
    <form
      onSubmit={(e) => void handleSave(e)}
      className="rounded-xl border border-slate-200 bg-white p-5 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
        <div className="flex items-center gap-2">
          <Building2 className="h-4 w-4 text-indigo-600" />
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Company Tax, Bank & Invoice Numbering Profile
            </h3>
            <p className="text-xs text-slate-500">
              Printed on Tax Invoices & Payable Statements; State Code drives CGST+SGST vs IGST.
            </p>
          </div>
        </div>
        {canEdit && (
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? 'Saving...' : 'Save Billing Profile'}
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 text-xs">
        <div>
          <label className="block font-medium text-slate-700">Legal Entity Name</label>
          <input
            type="text"
            required
            disabled={!canEdit}
            value={form.legalName}
            onChange={(e) => setForm((p) => ({ ...p, legalName: e.target.value }))}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5"
          />
        </div>
        <div>
          <label className="block font-medium text-slate-700">GSTIN</label>
          <input
            type="text"
            required
            disabled={!canEdit}
            value={form.gstin}
            onChange={(e) => {
              const gstin = e.target.value.toUpperCase();
              const sc = extractGstinStateCode(gstin);
              setForm((p) => ({
                ...p,
                gstin,
                stateCode: sc || p.stateCode,
              }));
            }}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono"
          />
        </div>
        <div>
          <label className="block font-medium text-slate-700">PAN & State Code</label>
          <div className="mt-1 flex gap-2">
            <input
              type="text"
              required
              disabled={!canEdit}
              value={form.pan}
              onChange={(e) => setForm((p) => ({ ...p, pan: e.target.value.toUpperCase() }))}
              className="w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono"
              placeholder="PAN"
            />
            <input
              type="text"
              required
              disabled={!canEdit}
              maxLength={2}
              value={form.stateCode}
              onChange={(e) => setForm((p) => ({ ...p, stateCode: e.target.value }))}
              className="w-16 rounded-lg border border-slate-300 px-2 py-1.5 text-center font-mono"
              placeholder="29"
            />
          </div>
        </div>

        <div className="sm:col-span-2">
          <label className="block font-medium text-slate-700">Registered Billing Address</label>
          <input
            type="text"
            required
            disabled={!canEdit}
            value={form.address}
            onChange={(e) => setForm((p) => ({ ...p, address: e.target.value }))}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5"
          />
        </div>
        <div>
          <label className="block font-medium text-slate-700">State Name</label>
          <input
            type="text"
            required
            disabled={!canEdit}
            value={form.stateName}
            onChange={(e) => setForm((p) => ({ ...p, stateName: e.target.value }))}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5"
          />
        </div>

        <div>
          <label className="block font-medium text-slate-700">Billing Email</label>
          <input
            type="email"
            required
            disabled={!canEdit}
            value={form.email}
            onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5"
          />
        </div>
        <div>
          <label className="block font-medium text-slate-700">Billing Phone</label>
          <input
            type="text"
            required
            disabled={!canEdit}
            value={form.phone}
            onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono"
          />
        </div>
        <div>
          <label className="block font-medium text-slate-700">Company Logo (Upload or URL)</label>
          <div className="mt-1 flex items-center gap-2">
            {form.logoUrl && (
              <img
                src={form.logoUrl}
                alt="Company logo"
                className="h-8 w-8 rounded border border-slate-200 object-contain bg-white"
              />
            )}
            <input
              type="url"
              disabled={!canEdit}
              value={form.logoUrl ?? ''}
              placeholder="https://..."
              onChange={(e) => setForm((p) => ({ ...p, logoUrl: e.target.value }))}
              className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-1.5"
            />
            {canEdit && (
              <label className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50">
                <ImagePlus className="h-3.5 w-3.5" />
                {uploadingLogo ? '…' : 'Upload'}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  disabled={uploadingLogo}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleUploadLogo(f);
                    e.target.value = '';
                  }}
                />
              </label>
            )}
            {canEdit && form.logoUrl && (
              <button
                type="button"
                onClick={() => setForm((p) => ({ ...p, logoUrl: '' }))}
                className="rounded-lg border border-slate-200 p-1.5 text-slate-400 hover:text-rose-600"
                title="Remove logo"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        <div>
          <label className="block font-medium text-slate-700">Bank Name & Branch</label>
          <input
            type="text"
            required
            disabled={!canEdit}
            value={form.bankName}
            onChange={(e) => setForm((p) => ({ ...p, bankName: e.target.value }))}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5"
          />
        </div>
        <div>
          <label className="block font-medium text-slate-700">Account Number</label>
          <input
            type="text"
            required
            disabled={!canEdit}
            value={form.accountNumber}
            onChange={(e) => setForm((p) => ({ ...p, accountNumber: e.target.value }))}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono"
          />
        </div>
        <div>
          <label className="block font-medium text-slate-700">IFSC Code</label>
          <input
            type="text"
            required
            disabled={!canEdit}
            value={form.ifsc}
            onChange={(e) => setForm((p) => ({ ...p, ifsc: e.target.value.toUpperCase() }))}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono"
          />
        </div>

        <div>
          <label className="block font-medium text-slate-700">
            Prefixes (Client / Vendor / Sub)
          </label>
          <div className="mt-1 grid grid-cols-3 gap-1.5">
            <input
              type="text"
              disabled={!canEdit}
              value={form.defaultClientPrefix}
              onChange={(e) => setForm((p) => ({ ...p, defaultClientPrefix: e.target.value }))}
              className="rounded-lg border border-slate-300 px-2 py-1.5 font-mono uppercase"
            />
            <input
              type="text"
              disabled={!canEdit}
              value={form.defaultVendorPrefix}
              onChange={(e) => setForm((p) => ({ ...p, defaultVendorPrefix: e.target.value }))}
              className="rounded-lg border border-slate-300 px-2 py-1.5 font-mono uppercase"
            />
            <input
              type="text"
              disabled={!canEdit}
              value={form.defaultSubVendorPrefix}
              onChange={(e) => setForm((p) => ({ ...p, defaultSubVendorPrefix: e.target.value }))}
              className="rounded-lg border border-slate-300 px-2 py-1.5 font-mono uppercase"
            />
          </div>
        </div>
        <div>
          <label className="block font-medium text-slate-700">Default Client GST (%)</label>
          <input
            type="number"
            min={0}
            max={28}
            step={0.5}
            disabled={!canEdit}
            value={form.defaultGstPct}
            onChange={(e) =>
              setForm((p) => ({ ...p, defaultGstPct: Number(e.target.value) || 0 }))
            }
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono"
          />
        </div>
        <div>
          <label className="block font-medium text-slate-700">Default Payment Terms (Days)</label>
          <input
            type="number"
            min={0}
            max={180}
            disabled={!canEdit}
            value={form.defaultPaymentTermsDays}
            onChange={(e) =>
              setForm((p) => ({ ...p, defaultPaymentTermsDays: Number(e.target.value) || 30 }))
            }
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono"
          />
        </div>

        <div className="sm:col-span-3">
          <label className="block font-medium text-slate-700">Default Invoice Terms & Conditions</label>
          <textarea
            rows={2}
            disabled={!canEdit}
            value={form.defaultTermsAndConditions}
            onChange={(e) => setForm((p) => ({ ...p, defaultTermsAndConditions: e.target.value }))}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5"
          />
        </div>
      </div>
    </form>
  );
};
