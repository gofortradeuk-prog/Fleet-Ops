import React, { useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import { formatInr } from '../../lib/billingMath';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import { createAndApplyCreditDebitNote } from '../../services/billing.service';
import type { UserRecord } from '../../types/auth';
import type {
  CreditDebitNoteKind,
  CreditDebitNoteRecord,
  InvoiceRecord,
} from '../../types/billing';

interface CreditDebitNotesTabProps {
  currentUser: UserRecord;
  canApproveBilling: boolean;
  billingMonth: string;
  invoices: InvoiceRecord[];
  notes: CreditDebitNoteRecord[];
  onReload: () => Promise<void>;
  onOpenInvoice: (inv: InvoiceRecord) => void;
}

export const CreditDebitNotesTab: React.FC<CreditDebitNotesTabProps> = ({
  currentUser,
  canApproveBilling,
  billingMonth,
  invoices,
  notes,
  onReload,
  onOpenInvoice,
}) => {
  const { showToast } = useToast();
  const isPlatform = currentUser.orgType === 'platform';

  const [invoiceId, setInvoiceId] = useState('');
  const [kind, setKind] = useState<CreditDebitNoteKind>('CREDIT_NOTE');
  const [baseAmount, setBaseAmount] = useState('');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const eligibleInvoices = useMemo(
    () =>
      invoices.filter((i) =>
        ['Approved', 'Sent', 'Partially Paid', 'Paid'].includes(i.status)
      ),
    [invoices]
  );

  const filteredNotes = useMemo(
    () =>
      notes.filter((n) => billingMonth === 'ALL' || n.billingMonth === billingMonth),
    [notes, billingMonth]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = eligibleInvoices.find((i) => i.id === invoiceId);
    if (!target) {
      showToast({ title: 'Select an Approved/Sent invoice first', variant: 'error' });
      return;
    }
    setSubmitting(true);
    try {
      const created = await createAndApplyCreditDebitNote({
        currentUser,
        invoice: target,
        kind,
        baseAmount: Number(baseAmount),
        reason,
      });
      setInvoiceId('');
      setBaseAmount('');
      setReason('');
      await onReload();
      showToast({ title: `${created.noteNumber} created & applied`, variant: 'success' });
    } catch (err) {
      showToast({
        title: 'Failed to create note',
        description: extractFriendlyErrorMessage(err),
        variant: 'error',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5 text-xs">
      {isPlatform && canApproveBilling && (
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="rounded-xl border border-slate-200 bg-white p-5 space-y-3"
        >
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Issue Credit / Debit Note
            </h3>
            <p className="text-xs text-slate-500">
              Required for financial adjustments after an invoice or statement is Approved & Locked.
            </p>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-5">
            <select
              required
              value={invoiceId}
              onChange={(e) => setInvoiceId(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 sm:col-span-2"
            >
              <option value="">Select Approved Invoice / Statement...</option>
              {eligibleInvoices.map((inv) => (
                <option key={inv.id} value={inv.id}>
                  {inv.invoiceNumber} · {inv.partyName} ({formatInr(inv.netPayableAmount, false)})
                </option>
              ))}
            </select>
            <select
              value={kind}
              onChange={(e) => setKind(e.target.value as CreditDebitNoteKind)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2"
            >
              <option value="CREDIT_NOTE">Credit Note (-)</option>
              <option value="DEBIT_NOTE">Debit Note (+)</option>
            </select>
            <input
              type="number"
              required
              step="0.01"
              placeholder="Base Amount"
              value={baseAmount}
              onChange={(e) => setBaseAmount(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-2 font-mono"
            />
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              {submitting ? 'Issuing...' : 'Issue Note'}
            </button>
          </div>
          <input
            type="text"
            required
            placeholder="Adjustment justification (dispute settlement, missed toll, rate correction...)"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2"
          />
        </form>
      )}

      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200">
            <thead className="bg-slate-50 text-slate-500">
              <tr>
                <th className="px-4 py-2.5 text-left font-semibold">Note No</th>
                <th className="px-4 py-2.5 text-left font-semibold">Against Invoice</th>
                <th className="px-4 py-2.5 text-left font-semibold">Party</th>
                <th className="px-4 py-2.5 text-left font-semibold">Type & Reason</th>
                <th className="px-4 py-2.5 text-right font-semibold">Base + GST</th>
                <th className="px-4 py-2.5 text-right font-semibold">Total Impact</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredNotes.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-400">
                    No Credit or Debit Notes issued for this period.
                  </td>
                </tr>
              ) : (
                filteredNotes.map((n) => {
                  const inv = invoices.find((i) => i.id === n.invoiceId);
                  return (
                    <tr key={n.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-mono font-bold text-slate-900">
                        {n.noteNumber}
                      </td>
                      <td className="px-4 py-2.5">
                        {inv ? (
                          <button
                            type="button"
                            onClick={() => onOpenInvoice(inv)}
                            className="font-mono font-semibold text-indigo-700 hover:underline"
                          >
                            {n.invoiceNumber}
                          </button>
                        ) : (
                          <span className="font-mono">{n.invoiceNumber}</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 font-medium text-slate-800">{n.partyName}</td>
                      <td className="px-4 py-2.5 text-slate-700">
                        <span className="font-semibold">
                          {n.kind === 'CREDIT_NOTE' ? 'Credit Note' : 'Debit Note'}
                        </span>{' '}
                        · {n.reason}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                        {formatInr(n.baseAmount)} +{' '}
                        {formatInr(n.cgstAmount + n.sgstAmount + n.igstAmount)}
                      </td>
                      <td
                        className={`px-4 py-2.5 text-right font-mono font-bold tabular-nums ${
                          n.kind === 'CREDIT_NOTE' ? 'text-rose-700' : 'text-emerald-700'
                        }`}
                      >
                        {n.kind === 'CREDIT_NOTE' ? '-' : '+'}
                        {formatInr(n.totalAmount)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
