import React, { useMemo, useState } from 'react';
import { Check, Edit3, Plus, Sparkles, ToggleLeft, ToggleRight, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import {
  getEffectiveDocTypes,
  saveComplianceDocType,
  seedStandardComplianceDocTypes,
} from '../../services/compliance.service';
import type { ClientRecord } from '../../types/auth';
import type {
  ComplianceDocEntityCategory,
  ComplianceDocTypeRecord,
} from '../../types/compliance';
import { ConfirmDialog } from '../common/ConfirmDialog';

interface ComplianceDocTypesManagerProps {
  docTypes: ComplianceDocTypeRecord[];
  clients: ClientRecord[];
  canManage: boolean;
  onRefresh: () => Promise<void>;
}

export const ComplianceDocTypesManager: React.FC<ComplianceDocTypesManagerProps> = ({
  docTypes,
  clients,
  canManage,
  onRefresh,
}) => {
  const { userProfile } = useAuth();
  const { showToast } = useToast();

  const [categoryTab, setCategoryTab] = useState<ComplianceDocEntityCategory>('vehicle');
  const [seeding, setSeeding] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState<ComplianceDocTypeRecord | null>(null);

  const [entityType, setEntityType] = useState<ComplianceDocEntityCategory>('vehicle');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [mandatory, setMandatory] = useState(true);
  const [hasExpiry, setHasExpiry] = useState(true);
  const [reminderInput, setReminderInput] = useState('30, 15, 7');
  const [selectedClientIds, setSelectedClientIds] = useState<string[]>([]);
  const [status, setStatus] = useState<'active' | 'inactive'>('active');
  const [saving, setSaving] = useState(false);
  const [toggleTarget, setToggleTarget] = useState<ComplianceDocTypeRecord | null>(null);
  const [togglingStatus, setTogglingStatus] = useState(false);

  const isSeeded = docTypes.length > 0;
  const displayedDocTypes = useMemo(() => {
    const source = isSeeded ? docTypes : getEffectiveDocTypes(docTypes);
    return source
      .filter((d) => d.entityType === categoryTab && !d.isDeleted)
      .sort((a, b) => Number(b.mandatory) - Number(a.mandatory) || a.name.localeCompare(b.name));
  }, [docTypes, isSeeded, categoryTab]);

  const clientById = useMemo(
    () => new Map(clients.map((c) => [c.id, c])),
    [clients]
  );

  const handleSeedStandards = async () => {
    const actorUid = userProfile?.uid;
    if (!actorUid) return;
    setSeeding(true);
    try {
      const createdCount = await seedStandardComplianceDocTypes(actorUid, docTypes);
      await onRefresh();
      showToast({
        variant: 'success',
        title:
          createdCount > 0
            ? `Loaded ${createdCount} standard compliance document types`
            : 'All standard document types are already loaded',
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Seed failed',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setSeeding(false);
    }
  };

  const openCreateModal = () => {
    setEditingRecord(null);
    setEntityType(categoryTab);
    setName('');
    setCode('');
    setMandatory(true);
    setHasExpiry(true);
    setReminderInput('30, 15, 7');
    setSelectedClientIds([]);
    setStatus('active');
    setModalOpen(true);
  };

  const openEditModal = (rec: ComplianceDocTypeRecord) => {
    setEditingRecord(isSeeded ? rec : null);
    setEntityType(rec.entityType);
    setName(rec.name);
    setCode(rec.code);
    setMandatory(rec.mandatory);
    setHasExpiry(rec.hasExpiry);
    setReminderInput((rec.reminderDays || [30, 15, 7]).join(', '));
    setSelectedClientIds(rec.applicableClientIds || []);
    setStatus(rec.status);
    setModalOpen(true);
  };

  const handleConfirmToggleStatus = async () => {
    const rec = toggleTarget;
    const actorUid = userProfile?.uid;
    if (!rec || !actorUid || !isSeeded) return;
    setTogglingStatus(true);
    try {
      await saveComplianceDocType(
        actorUid,
        {
          entityType: rec.entityType,
          code: rec.code,
          name: rec.name,
          mandatory: rec.mandatory,
          hasExpiry: rec.hasExpiry,
          applicableClientIds: rec.applicableClientIds,
          reminderDays: rec.reminderDays,
          status: rec.status === 'active' ? 'inactive' : 'active',
        },
        rec.id
      );
      await onRefresh();
      showToast({ variant: 'success', title: `Updated "${rec.name}" status` });
      setToggleTarget(null);
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Update failed',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setTogglingStatus(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const actorUid = userProfile?.uid;
    if (!actorUid || name.trim().length < 2) return;
    setSaving(true);
    try {
      const reminderDays = reminderInput
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isFinite(n) && n > 0);

      const generatedCode =
        code.trim() ||
        `${entityType.slice(0, 3).toUpperCase()}_${name
          .trim()
          .toUpperCase()
          .replace(/[^A-Z0-9]+/g, '_')}`;

      await saveComplianceDocType(
        actorUid,
        {
          entityType,
          code: generatedCode,
          name,
          mandatory,
          hasExpiry,
          applicableClientIds: selectedClientIds,
          reminderDays: reminderDays.length > 0 ? reminderDays : [30, 15, 7],
          status,
        },
        editingRecord?.id
      );

      await onRefresh();
      setModalOpen(false);
      showToast({
        variant: 'success',
        title: editingRecord ? 'Document type updated' : 'Document type created',
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Save failed',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setSaving(false);
    }
  };

  const toggleClientScope = (clientId: string) => {
    setSelectedClientIds((prev) =>
      prev.includes(clientId) ? prev.filter((id) => id !== clientId) : [...prev, clientId]
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-xs">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Configurable Document Types Master
          </h2>
          <p className="text-xs text-slate-500">
            Configure mandatory requirements, expiry tracking, applicable clients, and reminder days (30, 15, 7).
          </p>
        </div>

        {canManage && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleSeedStandards}
              disabled={seeding}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5 text-amber-500" />
              {seeding ? 'Loading...' : isSeeded ? 'Sync Standard Doc Types' : 'Load Standard 26 Doc Types'}
            </button>
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Doc Type
            </button>
          </div>
        )}
      </div>

      {!isSeeded && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
          Showing built-in standard compliance rules preview. Click{' '}
          <span className="font-semibold">Load Standard 26 Doc Types</span> to persist and customize them in Firestore.
        </div>
      )}

      {/* Category Switcher */}
      <div className="flex items-center gap-2 border-b border-slate-200 pb-2">
        {(['vehicle', 'driver', 'guard', 'vendor'] as ComplianceDocEntityCategory[]).map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setCategoryTab(cat)}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-medium capitalize transition-colors ${
              categoryTab === cat
                ? 'bg-slate-900 text-white'
                : 'bg-white text-slate-600 hover:bg-slate-100'
            }`}
          >
            {cat === 'vendor' ? 'Vendor & Sub-vendor' : `${cat} Documents`}
          </button>
        ))}
      </div>

      {/* Table */}
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-xs">
        <table className="min-w-full divide-y divide-slate-200 text-sm">
          <thead className="bg-slate-50 text-xs font-medium text-slate-500">
            <tr>
              <th className="px-4 py-2.5 text-left">Document Name &amp; Code</th>
              <th className="px-4 py-2.5 text-left">Mandatory</th>
              <th className="px-4 py-2.5 text-left">Has Expiry</th>
              <th className="px-4 py-2.5 text-left">Applicable Clients</th>
              <th className="px-4 py-2.5 text-left">Reminder Days</th>
              <th className="px-4 py-2.5 text-left">Status</th>
              {canManage && <th className="px-4 py-2.5 text-right">Actions</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {displayedDocTypes.map((dt) => (
              <tr key={dt.id} className="hover:bg-slate-50/70">
                <td className="px-4 py-2.5">
                  <div className="font-medium text-slate-900">{dt.name}</div>
                  <div className="font-mono text-[11px] text-slate-500">{dt.code}</div>
                </td>
                <td className="px-4 py-2.5">
                  <span
                    className={`inline-flex rounded-md px-2 py-0.5 text-xs font-medium ${
                      dt.mandatory
                        ? 'bg-red-50 text-red-700'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {dt.mandatory ? 'Yes (Mandatory)' : 'Optional'}
                  </span>
                </td>
                <td className="px-4 py-2.5 text-xs text-slate-700">
                  {dt.hasExpiry ? 'Yes' : 'No'}
                </td>
                <td className="px-4 py-2.5 text-xs text-slate-600">
                  {!dt.applicableClientIds || dt.applicableClientIds.length === 0
                    ? 'All Clients'
                    : dt.applicableClientIds
                        .map((cid) => clientById.get(cid)?.name || cid)
                        .join(', ')}
                </td>
                <td className="px-4 py-2.5 text-xs text-slate-700">
                  {(dt.reminderDays || [30, 15, 7]).join(', ')}d
                </td>
                <td className="px-4 py-2.5">
                  <span
                    className={`inline-flex rounded-md px-2 py-0.5 text-xs font-medium ${
                      dt.status === 'active'
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {dt.status}
                  </span>
                </td>
                {canManage && (
                  <td className="px-4 py-2.5 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openEditModal(dt)}
                        className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100"
                        title="Edit document rule"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      {isSeeded && (
                        <button
                          type="button"
                          onClick={() => setToggleTarget(dt)}
                          className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100"
                          title={dt.status === 'active' ? 'Deactivate' : 'Activate'}
                        >
                          {dt.status === 'active' ? (
                            <ToggleRight className="h-4 w-4 text-emerald-600" />
                          ) : (
                            <ToggleLeft className="h-4 w-4 text-slate-400" />
                          )}
                        </button>
                      )}
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Add/Edit Doc Type Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="flex max-h-[90vh] w-full max-w-lg flex-col rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <h3 className="text-base font-semibold text-slate-900">
                {editingRecord ? `Edit "${editingRecord.name}"` : 'Add Document Type'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="flex-1 space-y-4 overflow-y-auto p-5 text-sm">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Category</label>
                  <select
                    value={entityType}
                    onChange={(e) => setEntityType(e.target.value as ComplianceDocEntityCategory)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="vehicle">Vehicle</option>
                    <option value="driver">Driver</option>
                    <option value="guard">Guard</option>
                    <option value="vendor">Vendor / Sub-vendor</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Code</label>
                  <input
                    type="text"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    placeholder="Auto-generated if blank"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">Document Name *</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. State Commercial Permit"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={mandatory}
                    onChange={(e) => setMandatory(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Mandatory for Compliance
                </label>
                <label className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={hasExpiry}
                    onChange={(e) => setHasExpiry(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Has Expiry Date
                </label>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Reminder Days (comma-separated, e.g. 30, 15, 7)
                </label>
                <input
                  type="text"
                  value={reminderInput}
                  onChange={(e) => setReminderInput(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-medium text-slate-700">
                    Applicable Clients (leave empty for All Clients)
                  </label>
                  {selectedClientIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedClientIds([])}
                      className="text-[11px] text-blue-600 hover:underline"
                    >
                      Reset to All Clients
                    </button>
                  )}
                </div>
                <div className="mt-1.5 max-h-36 space-y-1 overflow-y-auto rounded-lg border border-slate-200 p-2">
                  {clients.length === 0 ? (
                    <p className="text-xs text-slate-400">No clients configured yet.</p>
                  ) : (
                    clients.map((c) => {
                      const checked = selectedClientIds.includes(c.id);
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => toggleClientScope(c.id)}
                          className={`flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-xs ${
                            checked
                              ? 'bg-blue-50 font-medium text-blue-800'
                              : 'text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <span>
                            {c.name} ({c.code})
                          </span>
                          {checked && <Check className="h-3.5 w-3.5 text-blue-600" />}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">Status</label>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as 'active' | 'inactive')}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </div>

              <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  {saving ? 'Saving...' : 'Save Rule'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(toggleTarget)}
        title={
          toggleTarget?.status === 'active'
            ? `Deactivate "${toggleTarget?.name}"?`
            : `Activate "${toggleTarget?.name}"?`
        }
        description={
          toggleTarget?.status === 'active'
            ? 'Deactivating this document rule removes it from mandatory compliance checks going forward.'
            : 'Activating this document rule enforces it across applicable fleet or vendor entities.'
        }
        confirmLabel={toggleTarget?.status === 'active' ? 'Deactivate' : 'Activate'}
        variant={toggleTarget?.status === 'active' ? 'warning' : 'primary'}
        busy={togglingStatus}
        onConfirm={handleConfirmToggleStatus}
        onCancel={() => setToggleTarget(null)}
      />
    </div>
  );
};
