import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Lock,
  Mail,
  MessageSquareWarning,
  Plus,
  Send,
  X,
  XCircle,
} from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import { computeAgeingBucket, formatInr } from '../../lib/billingMath';
import {
  buildInvoiceEmailMailtoHref,
  downloadInvoicePdf,
  exportInvoiceToExcel,
} from '../../lib/billingExport';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import {
  createAndApplyCreditDebitNote,
  raiseInvoiceDispute,
  recordInvoicePayment,
  resolveInvoiceDispute,
  transitionInvoiceStatus,
} from '../../services/billing.service';
import type { UserRecord } from '../../types/auth';
import type {
  CreditDebitNoteKind,
  CreditDebitNoteRecord,
  InvoiceRecord,
  PaymentMode,
} from '../../types/billing';

interface InvoiceDetailDrawerProps {
  invoice: InvoiceRecord | null;
  onClose: () => void;
  currentUser: UserRecord;
  canApproveBilling: boolean;
  canEditBilling: boolean;
  notes: CreditDebitNoteRecord[];
  onReload: () => Promise<void>;
}

type DrawerTab = 'SUMMARY' | 'ANNEXURE' | 'PAYMENTS' | 'DISPUTES' | 'NOTES';

export const InvoiceDetailDrawer: React.FC<InvoiceDetailDrawerProps> = ({
  invoice,
  onClose,
  currentUser,
  canApproveBilling,
  canEditBilling,
  notes,
  onReload,
}) => {
  const { showToast } = useToast();
  const [tab, setTab] = useState<DrawerTab>('SUMMARY');
  const [busy, setBusy] = useState(false);

  // Payment form state
  const [payDate, setPayDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [payAmt, setPayAmt] = useState('');
  const [payMode, setPayMode] = useState<PaymentMode>('NEFT');
  const [payRef, setPayRef] = useState('');
  const [payRemark, setPayRemark] = useState('');

  // Dispute raise state
  const [disputeLineId, setDisputeLineId] = useState('');
  const [disputeCabReg, setDisputeCabReg] = useState('');
  const [disputeAmt, setDisputeAmt] = useState('');
  const [disputeReason, setDisputeReason] = useState('');
  const [resolveRemarkMap, setResolveRemarkMap] = useState<Record<string, string>>({});

  // Credit / Debit note form
  const [noteKind, setNoteKind] = useState<CreditDebitNoteKind>('CREDIT_NOTE');
  const [noteBaseAmt, setNoteBaseAmt] = useState('');
  const [noteReason, setNoteReason] = useState('');

  // Cancel confirmation inline
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cancelReason, setCancelReason] = useState('');

  const invNotes = useMemo(
    () => (invoice ? notes.filter((n) => n.invoiceId === invoice.id) : []),
    [notes, invoice]
  );

  if (!invoice) return null;

  const isPlatform = currentUser.orgType === 'platform';
  const isVendorSide =
    currentUser.orgType === 'vendor' || currentUser.orgType === 'subvendor';
  const isLocked = ['Approved', 'Sent', 'Partially Paid', 'Paid'].includes(invoice.status);
  const ageing = computeAgeingBucket(invoice.dueDate, invoice.status);
  const supplierState = invoice.companySnapshot.stateCode || '—';
  const placeOfSupplyState =
    invoice.partySnapshot.stateCode || invoice.companySnapshot.stateCode || '—';

  const handleTransition = async (
    nextStatus: 'Under Review' | 'Approved' | 'Sent' | 'Cancelled',
    reason?: string
  ) => {
    setBusy(true);
    try {
      await transitionInvoiceStatus({
        currentUser,
        invoice,
        nextStatus,
        reason,
      });
      await onReload();
      setConfirmCancel(false);
      showToast({
        title: `Invoice marked ${nextStatus}`,
        variant: 'success',
      });
    } catch (err) {
      showToast({
        title: 'Status update failed',
        description: extractFriendlyErrorMessage(err),
        variant: 'error',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await recordInvoicePayment({
        currentUser,
        invoice,
        date: payDate,
        amount: Number(payAmt),
        mode: payMode,
        reference: payRef,
        remarks: payRemark,
      });
      setPayAmt('');
      setPayRef('');
      setPayRemark('');
      await onReload();
      showToast({ title: 'Payment recorded', variant: 'success' });
    } catch (err) {
      showToast({
        title: 'Payment failed',
        description: extractFriendlyErrorMessage(err),
        variant: 'error',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRaiseDispute = async (e: React.FormEvent) => {
    e.preventDefault();
    const matchedLine = invoice.groupedLines.find((l) => l.id === disputeLineId);
    setBusy(true);
    try {
      await raiseInvoiceDispute({
        currentUser,
        invoice,
        lineId: matchedLine?.id ?? null,
        lineDescription: matchedLine?.description ?? (disputeCabReg ? `Cab ${disputeCabReg}` : 'General Invoice Dispute'),
        vehicleRegNo: disputeCabReg || null,
        reason: disputeReason,
        disputedAmount: disputeAmt ? Number(disputeAmt) : null,
      });
      setDisputeReason('');
      setDisputeAmt('');
      setDisputeLineId('');
      setDisputeCabReg('');
      await onReload();
      showToast({ title: 'Dispute submitted', variant: 'success' });
    } catch (err) {
      showToast({
        title: 'Failed to raise dispute',
        description: extractFriendlyErrorMessage(err),
        variant: 'error',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleResolveDispute = async (
    disputeId: string,
    resolutionStatus: 'Accepted' | 'Rejected'
  ) => {
    const remark = resolveRemarkMap[disputeId] ?? '';
    setBusy(true);
    try {
      await resolveInvoiceDispute({
        currentUser,
        invoice,
        disputeId,
        resolutionStatus,
        resolutionRemark: remark,
      });
      await onReload();
      showToast({ title: `Dispute ${resolutionStatus}`, variant: 'success' });
    } catch (err) {
      showToast({
        title: 'Resolution failed',
        description: extractFriendlyErrorMessage(err),
        variant: 'error',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleIssueNote = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const created = await createAndApplyCreditDebitNote({
        currentUser,
        invoice,
        kind: noteKind,
        baseAmount: Number(noteBaseAmt),
        reason: noteReason,
      });
      setNoteBaseAmt('');
      setNoteReason('');
      await onReload();
      showToast({
        title: `${created.noteNumber} issued & applied`,
        variant: 'success',
      });
    } catch (err) {
      showToast({
        title: 'Failed to issue Credit/Debit Note',
        description: extractFriendlyErrorMessage(err),
        variant: 'error',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/50">
      <div className="flex h-full w-full max-w-5xl flex-col bg-white shadow-2xl">
        {/* Top Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-6 py-4">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-bold font-mono text-slate-900">
                {invoice.invoiceNumber}
              </h2>
              {isLocked && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                  <Lock className="h-3.5 w-3.5" /> Read-Only Locked
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500">
              {invoice.partyName} · {invoice.billingMonth} · Status:{' '}
              <strong className="text-slate-800">{invoice.status}</strong> · Due {invoice.dueDate}
              {ageing.overdueDays > 0 ? ` (${ageing.overdueDays}d overdue)` : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void downloadInvoicePdf(invoice, notes, { includeRateInfo: !isVendorSide })}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" />
              PDF
            </button>
            <button
              type="button"
              onClick={() => exportInvoiceToExcel(invoice, notes, { includeRateInfo: !isVendorSide })}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Excel
            </button>
            <a
              href={buildInvoiceEmailMailtoHref(invoice)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Mail className="h-3.5 w-3.5" />
              Email Draft
            </a>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Lifecycle Action Bar (Platform Only) */}
        {isPlatform && invoice.status !== 'Paid' && invoice.status !== 'Cancelled' && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-6 py-2.5 text-xs">
            <div className="text-slate-600">
              {isLocked
                ? 'Financial lines locked after approval. Use Credit/Debit Notes for post-approval adjustments.'
                : 'Review grouped lines & cab annexure, then Approve to lock for dispatch.'}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {canEditBilling && invoice.status === 'Draft' && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleTransition('Under Review')}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-100"
                >
                  Mark Under Review
                </button>
              )}
              {canApproveBilling &&
                (invoice.status === 'Draft' || invoice.status === 'Under Review') && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleTransition('Approved')}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3 py-1.5 font-semibold text-white hover:bg-emerald-800"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Approve & Lock
                  </button>
                )}
              {canEditBilling && invoice.status === 'Approved' && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleTransition('Sent')}
                  className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800"
                >
                  <Send className="h-3.5 w-3.5" />
                  Mark Sent
                </button>
              )}
              {canApproveBilling && isLocked && (
                <button
                  type="button"
                  onClick={() => setTab('NOTES')}
                  className="inline-flex items-center gap-1 rounded-lg border border-teal-300 bg-white px-3 py-1.5 font-semibold text-teal-800 hover:bg-teal-50"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Issue Credit / Debit Note
                </button>
              )}
              {canApproveBilling && !isLocked && invoice.paidAmount === 0 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmCancel((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-3 py-1.5 font-medium text-rose-700 hover:bg-rose-50"
                >
                  <XCircle className="h-3.5 w-3.5" />
                  Cancel Draft
                </button>
              )}
            </div>
          </div>
        )}

        {confirmCancel && (
          <div className="flex flex-wrap items-center gap-2 border-b border-rose-200 bg-rose-50 px-6 py-2.5 text-xs">
            <input
              type="text"
              placeholder="Cancellation reason (releases trips back to Billable)"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              className="flex-1 rounded-lg border border-rose-300 bg-white px-3 py-1.5"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleTransition('Cancelled', cancelReason)}
              className="rounded-lg bg-rose-700 px-3 py-1.5 font-semibold text-white hover:bg-rose-800"
            >
              Confirm Cancel Invoice
            </button>
          </div>
        )}

        {/* Sub-Tabs */}
        <div className="flex gap-1 border-b border-slate-200 px-6 pt-2 text-xs">
          {(
            [
              { id: 'SUMMARY', label: 'Summary & Grouped Lines' },
              {
                id: 'ANNEXURE',
                label: `Cab-Wise Annexure (${invoice.cabAnnexure.length} cabs · ${invoice.tripCount} trips)`,
              },
              { id: 'PAYMENTS', label: `Payments (${invoice.payments.length})` },
              { id: 'DISPUTES', label: `Disputes (${invoice.disputes.length})` },
              { id: 'NOTES', label: `Credit / Debit Notes (${invNotes.length})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`border-b-2 px-3 py-2 font-medium transition ${
                tab === t.id
                  ? 'border-slate-900 text-slate-900 font-semibold'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Tab Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5 text-xs">
          {tab === 'SUMMARY' && (
            <>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="rounded-xl border border-slate-200 p-4 space-y-1">
                  <p className="text-[11px] font-semibold uppercase text-slate-500">From (Issuer)</p>
                  <p className="text-sm font-bold text-slate-900">
                    {invoice.companySnapshot.legalName}
                  </p>
                  <p className="text-slate-600">{invoice.companySnapshot.address}</p>
                  <p className="font-mono text-slate-700">
                    GSTIN: {invoice.companySnapshot.gstin} · PAN: {invoice.companySnapshot.pan} · State:{' '}
                    {invoice.companySnapshot.stateCode}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 p-4 space-y-1">
                  <p className="text-[11px] font-semibold uppercase text-slate-500">
                    {invoice.invoiceType === 'CLIENT_INVOICE' ? 'Bill To' : 'Operator Statement For'}
                  </p>
                  <p className="text-sm font-bold text-slate-900">{invoice.partyName}</p>
                  <p className="text-slate-600">
                    {invoice.partySnapshot.address || 'Address on record'}
                  </p>
                  <p className="font-mono text-slate-700">
                    GSTIN: {invoice.partySnapshot.gstin || 'NA'} · Terms:{' '}
                    {invoice.partySnapshot.paymentTerms}
                  </p>
                </div>
              </div>

              {/* Grouped Line Items Table */}
              <div className="rounded-xl border border-slate-200 overflow-hidden">
                <table className="min-w-full divide-y divide-slate-200">
                  <thead className="bg-slate-50 text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5 text-left font-semibold">#</th>
                      <th className="px-4 py-2.5 text-left font-semibold">
                        Grouped Description (Zone · Vehicle · Trip Type / Guard / Deduction)
                      </th>
                      <th className="px-4 py-2.5 text-center font-semibold">SAC</th>
                      <th className="px-4 py-2.5 text-right font-semibold">Trips / Qty</th>
                      {!isVendorSide && (
                        <th className="px-4 py-2.5 text-right font-semibold">Unit Rate</th>
                      )}
                      <th className="px-4 py-2.5 text-right font-semibold">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {invoice.groupedLines.map((ln, idx) => (
                      <tr key={ln.id}>
                        <td className="px-4 py-2.5 text-slate-400 font-mono">{idx + 1}</td>
                        <td className="px-4 py-2.5">
                          <p className="font-medium text-slate-900">{ln.description}</p>
                          {ln.remarks && !isVendorSide && (
                            <p className="text-[11px] text-slate-500">{ln.remarks}</p>
                          )}
                          {ln.remarks && isVendorSide && ln.lineKind === 'DEDUCTION' && (
                            <p className="text-[11px] text-slate-500">{ln.remarks}</p>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-center font-mono text-slate-500">
                          {ln.sacCode || '—'}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          {ln.tripCount}
                        </td>
                        {!isVendorSide && (
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                            {formatInr(ln.unitRate)}
                          </td>
                        )}
                        <td
                          className={`px-4 py-2.5 text-right font-mono font-semibold tabular-nums ${
                            ln.amount < 0 ? 'text-rose-700' : 'text-slate-900'
                          }`}
                        >
                          {formatInr(ln.amount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Tax Summary */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-2">
                  <p className="text-[11px] font-semibold uppercase text-slate-500">
                    Amount in Words & Bank Info
                  </p>
                  <p className="font-semibold text-slate-900">{invoice.amountInWords}</p>
                  <p className="text-slate-600 pt-1">
                    Bank: {invoice.companySnapshot.bankName} · A/C{' '}
                    <span className="font-mono">{invoice.companySnapshot.accountNumber}</span> · IFSC{' '}
                    <span className="font-mono">{invoice.companySnapshot.ifsc}</span>
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 p-4 space-y-1.5">
                  <div className="flex justify-between text-[11px] text-slate-500 pb-1 border-b border-slate-100">
                    <span>Supply Type &amp; States</span>
                    <span className="font-mono font-medium text-slate-700">
                      {invoice.supplyType === 'INTRA_STATE'
                        ? `Intra-State (${supplierState} = ${placeOfSupplyState}) · CGST+SGST`
                        : invoice.supplyType === 'INTER_STATE'
                        ? `Inter-State (${supplierState} ≠ ${placeOfSupplyState}) · IGST`
                        : 'Exempt'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">Taxable Subtotal</span>
                    <span className="font-mono font-semibold">
                      {formatInr(invoice.taxableSubtotal)}
                    </span>
                  </div>
                  {invoice.supplyType === 'INTRA_STATE' && invoice.gstPct > 0 && (
                    <>
                      <div className="flex justify-between">
                        <span className="text-slate-600">CGST ({invoice.cgstPct}%)</span>
                        <span className="font-mono">{formatInr(invoice.cgstAmount)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-600">SGST ({invoice.sgstPct}%)</span>
                        <span className="font-mono">{formatInr(invoice.sgstAmount)}</span>
                      </div>
                    </>
                  )}
                  {invoice.supplyType === 'INTER_STATE' && invoice.gstPct > 0 && (
                    <div className="flex justify-between">
                      <span className="text-slate-600">IGST ({invoice.igstPct}%)</span>
                      <span className="font-mono">{formatInr(invoice.igstAmount)}</span>
                    </div>
                  )}
                  {invoice.tdsApplicable && invoice.tdsAmount > 0 && (
                    <div className="flex justify-between text-rose-700">
                      <span>Less: TDS ({invoice.tdsPct}%)</span>
                      <span className="font-mono">-{formatInr(invoice.tdsAmount)}</span>
                    </div>
                  )}
                  {invoice.roundOff !== 0 && (
                    <div className="flex justify-between text-slate-500">
                      <span>Round-Off</span>
                      <span className="font-mono">
                        {invoice.roundOff >= 0 ? '+' : ''}
                        {invoice.roundOff.toFixed(2)}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between border-t border-slate-200 pt-2 text-sm font-bold text-slate-900">
                    <span>Grand Total</span>
                    <span className="font-mono">{formatInr(invoice.grandTotal)}</span>
                  </div>
                  {invoice.creditDebitAdjustmentTotal !== 0 && (
                    <div className="flex justify-between text-teal-700 font-semibold">
                      <span>Post-Approval Credit/Debit Notes</span>
                      <span className="font-mono">
                        {formatInr(invoice.creditDebitAdjustmentTotal)}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between border-t border-slate-200 pt-2 text-sm font-bold text-slate-900">
                    <span>Net Payable / Outstanding</span>
                    <span className="font-mono">
                      {formatInr(invoice.netPayableAmount)} /{' '}
                      <span className="text-amber-700">
                        {formatInr(invoice.outstandingAmount)}
                      </span>
                    </span>
                  </div>
                </div>
              </div>
            </>
          )}

          {tab === 'ANNEXURE' && (
            <div className="space-y-4">
              {invoice.cabAnnexure.map((cab) => (
                <div
                  key={cab.vehicleRegNo}
                  className="rounded-xl border border-slate-200 overflow-hidden"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2.5">
                    <div>
                      <span className="font-mono font-bold text-slate-900">
                        {cab.vehicleRegNo}
                      </span>{' '}
                      <span className="text-slate-600">
                        · {cab.vehicleTypeName} · {cab.tripCount} trips · {cab.totalKm.toFixed(1)} km
                      </span>
                    </div>
                    <div className="font-mono text-right">
                      <span className="text-slate-600">Gross {formatInr(cab.grossTotal)}</span>
                      {cab.deductionsTotal > 0 && (
                        <span className="text-rose-700">
                          {' '}
                          · Ded -{formatInr(cab.deductionsTotal)}
                        </span>
                      )}
                      <span className="font-bold text-slate-900">
                        {' '}
                        · Net {formatInr(cab.netPayable)}
                      </span>
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="min-w-full divide-y divide-slate-100">
                      <thead className="bg-white text-slate-500">
                        <tr>
                          <th className="px-3 py-2 text-left font-semibold">Date</th>
                          <th className="px-3 py-2 text-left font-semibold">Route</th>
                          <th className="px-3 py-2 text-left font-semibold">Employees</th>
                          <th className="px-3 py-2 text-right font-semibold">Km</th>
                          {!isVendorSide && (
                            <th className="px-3 py-2 text-right font-semibold">Base</th>
                          )}
                          <th className="px-3 py-2 text-right font-semibold">Guard</th>
                          {!isVendorSide && (
                            <th className="px-3 py-2 text-right font-semibold">Extras</th>
                          )}
                          <th className="px-3 py-2 text-right font-semibold">Total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {cab.trips.map((tr) => (
                          <tr key={tr.tripId}>
                            <td className="px-3 py-2 font-mono">{tr.date}</td>
                            <td className="px-3 py-2">
                              <span className="font-medium">{tr.routeCode}</span> ({tr.direction})
                            </td>
                            <td className="px-3 py-2 text-slate-600">
                              {tr.employeeNames.slice(0, 3).join(', ')}
                              {tr.employeeNames.length > 3
                                ? ` +${tr.employeeNames.length - 3}`
                                : ''}
                            </td>
                            <td className="px-3 py-2 text-right font-mono">{tr.km.toFixed(1)}</td>
                            {!isVendorSide && (
                              <td className="px-3 py-2 text-right font-mono">
                                {formatInr(tr.baseAmount)}
                              </td>
                            )}
                            <td className="px-3 py-2 text-right font-mono">
                              {formatInr(tr.guardAmount)}
                            </td>
                            {!isVendorSide && (
                              <td className="px-3 py-2 text-right font-mono">
                                {formatInr(tr.extraCharges - tr.penaltyAmount)}
                              </td>
                            )}
                            <td className="px-3 py-2 text-right font-mono font-semibold">
                              {formatInr(tr.totalAmount)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))}
            </div>
          )}

          {tab === 'PAYMENTS' && (
            <div className="space-y-4">
              {isPlatform &&
                ['Approved', 'Sent', 'Partially Paid'].includes(invoice.status) && (
                  <form
                    onSubmit={(e) => void handleRecordPayment(e)}
                    className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3"
                  >
                    <p className="font-semibold text-slate-900">
                      Record Payment (Outstanding: {formatInr(invoice.outstandingAmount)})
                    </p>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-5">
                      <input
                        type="date"
                        required
                        value={payDate}
                        onChange={(e) => setPayDate(e.target.value)}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono"
                      />
                      <input
                        type="number"
                        required
                        step="0.01"
                        placeholder="Amount"
                        value={payAmt}
                        onChange={(e) => setPayAmt(e.target.value)}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono"
                      />
                      <select
                        value={payMode}
                        onChange={(e) => setPayMode(e.target.value as PaymentMode)}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5"
                      >
                        <option value="NEFT">NEFT</option>
                        <option value="RTGS">RTGS</option>
                        <option value="IMPS">IMPS</option>
                        <option value="UPI">UPI</option>
                        <option value="CHEQUE">Cheque</option>
                        <option value="TDS_CERT">TDS Certificate</option>
                        <option value="OTHER">Other</option>
                      </select>
                      <input
                        type="text"
                        required
                        placeholder="UTR / Ref No."
                        value={payRef}
                        onChange={(e) => setPayRef(e.target.value)}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono"
                      />
                      <button
                        type="submit"
                        disabled={busy}
                        className="rounded-lg bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                      >
                        Add Payment
                      </button>
                    </div>
                    <input
                      type="text"
                      placeholder="Optional payment notes / TDS challan detail"
                      value={payRemark}
                      onChange={(e) => setPayRemark(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5"
                    />
                  </form>
                )}

              <div className="rounded-xl border border-slate-200 overflow-hidden">
                <table className="min-w-full divide-y divide-slate-200">
                  <thead className="bg-slate-50 text-slate-500">
                    <tr>
                      <th className="px-4 py-2 text-left font-semibold">Date</th>
                      <th className="px-4 py-2 text-left font-semibold">Mode & Reference</th>
                      <th className="px-4 py-2 text-left font-semibold">Recorded By</th>
                      <th className="px-4 py-2 text-right font-semibold">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {invoice.payments.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-4 py-6 text-center text-slate-400">
                          No payments recorded yet.
                        </td>
                      </tr>
                    ) : (
                      invoice.payments.map((p) => (
                        <tr key={p.id}>
                          <td className="px-4 py-2.5 font-mono">{p.date}</td>
                          <td className="px-4 py-2.5">
                            <span className="font-semibold">{p.mode}</span> ·{' '}
                            <span className="font-mono">{p.reference}</span>
                            {p.remarks && <p className="text-[11px] text-slate-500">{p.remarks}</p>}
                          </td>
                          <td className="px-4 py-2.5 text-slate-600">{p.recordedByName}</td>
                          <td className="px-4 py-2.5 text-right font-mono font-bold text-emerald-700">
                            {formatInr(p.amount)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {tab === 'DISPUTES' && (
            <div className="space-y-4">
              <form
                onSubmit={(e) => void handleRaiseDispute(e)}
                className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3"
              >
                <div className="flex items-center gap-2 font-semibold text-slate-900">
                  <MessageSquareWarning className="h-4 w-4 text-amber-600" />
                  Raise Line / Cab Dispute
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <select
                    value={disputeLineId}
                    onChange={(e) => setDisputeLineId(e.target.value)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5"
                  >
                    <option value="">General / Choose Line Item...</option>
                    {invoice.groupedLines.map((ln) => (
                      <option key={ln.id} value={ln.id}>
                        {ln.description} ({formatInr(ln.amount)})
                      </option>
                    ))}
                  </select>
                  <select
                    value={disputeCabReg}
                    onChange={(e) => setDisputeCabReg(e.target.value)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5"
                  >
                    <option value="">Optional Cab Reg No...</option>
                    {invoice.cabAnnexure.map((c) => (
                      <option key={c.vehicleRegNo} value={c.vehicleRegNo}>
                        {c.vehicleRegNo}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    step="0.01"
                    placeholder="Disputed Amount (Optional)"
                    value={disputeAmt}
                    onChange={(e) => setDisputeAmt(e.target.value)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono"
                  />
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    required
                    placeholder="Describe discrepancy (rate mismatch, extra trips, deduction query...)"
                    value={disputeReason}
                    onChange={(e) => setDisputeReason(e.target.value)}
                    className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="rounded-lg bg-amber-700 px-4 py-1.5 font-semibold text-white hover:bg-amber-800 disabled:opacity-50"
                  >
                    Submit Dispute
                  </button>
                </div>
              </form>

              <div className="space-y-2.5">
                {invoice.disputes.length === 0 ? (
                  <p className="py-6 text-center text-slate-400">No disputes raised on this document.</p>
                ) : (
                  invoice.disputes.map((d) => (
                    <div
                      key={d.id}
                      className="rounded-xl border border-slate-200 bg-white p-4 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-semibold text-slate-900">
                            {d.lineDescription || 'Invoice Dispute'}
                            {d.vehicleRegNo ? ` · Cab ${d.vehicleRegNo}` : ''}
                            {d.disputedAmount ? ` · ${formatInr(d.disputedAmount)}` : ''}
                          </p>
                          <p className="text-slate-700 mt-0.5">{d.reason}</p>
                          <p className="text-[11px] text-slate-500 mt-1">
                            Raised by {d.raisedByName} ({d.raisedByOrgType}) on{' '}
                            {d.raisedAt.slice(0, 10)}
                          </p>
                        </div>
                        <span
                          className={`font-semibold ${
                            d.status === 'Accepted'
                              ? 'text-emerald-700'
                              : d.status === 'Rejected'
                              ? 'text-rose-700'
                              : 'text-amber-700'
                          }`}
                        >
                          {d.status}
                        </span>
                      </div>

                      {d.resolutionRemark && (
                        <p className="rounded bg-slate-50 p-2 text-[11px] text-slate-700">
                          Resolution ({d.resolvedByName}): {d.resolutionRemark}
                        </p>
                      )}

                      {isPlatform &&
                        (d.status === 'Open' || d.status === 'Under Review') &&
                        canApproveBilling && (
                          <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-100">
                            <input
                              type="text"
                              placeholder="Resolution remark (e.g. Credit note to be issued)"
                              value={resolveRemarkMap[d.id] ?? ''}
                              onChange={(e) =>
                                setResolveRemarkMap((m) => ({ ...m, [d.id]: e.target.value }))
                              }
                              className="flex-1 rounded-lg border border-slate-300 px-3 py-1"
                            />
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleResolveDispute(d.id, 'Accepted')}
                              className="rounded-lg bg-emerald-700 px-3 py-1 font-semibold text-white hover:bg-emerald-800"
                            >
                              Accept
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleResolveDispute(d.id, 'Rejected')}
                              className="rounded-lg border border-rose-300 px-3 py-1 font-semibold text-rose-700 hover:bg-rose-50"
                            >
                              Reject
                            </button>
                          </div>
                        )}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {tab === 'NOTES' && (
            <div className="space-y-4">
              {isPlatform && canApproveBilling && isLocked && (
                <form
                  onSubmit={(e) => void handleIssueNote(e)}
                  className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3"
                >
                  <p className="font-semibold text-slate-900">
                    Issue Post-Approval Credit / Debit Note (GST Auto-Applied at {invoice.gstPct}%)
                  </p>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                    <select
                      value={noteKind}
                      onChange={(e) => setNoteKind(e.target.value as CreditDebitNoteKind)}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5"
                    >
                      <option value="CREDIT_NOTE">Credit Note (Reduce Payable)</option>
                      <option value="DEBIT_NOTE">Debit Note (Add Charge)</option>
                    </select>
                    <input
                      type="number"
                      required
                      step="0.01"
                      placeholder="Base Amount (Excl. GST)"
                      value={noteBaseAmt}
                      onChange={(e) => setNoteBaseAmt(e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono"
                    />
                    <input
                      type="text"
                      required
                      placeholder="Reason / Reference"
                      value={noteReason}
                      onChange={(e) => setNoteReason(e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 sm:col-span-2"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3.5 py-1.5 font-semibold text-white hover:bg-slate-800"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Issue & Apply Note
                  </button>
                </form>
              )}

              <div className="rounded-xl border border-slate-200 overflow-hidden">
                <table className="min-w-full divide-y divide-slate-200">
                  <thead className="bg-slate-50 text-slate-500">
                    <tr>
                      <th className="px-4 py-2 text-left font-semibold">Note No</th>
                      <th className="px-4 py-2 text-left font-semibold">Type & Reason</th>
                      <th className="px-4 py-2 text-right font-semibold">Base + GST</th>
                      <th className="px-4 py-2 text-right font-semibold">Total Impact</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {invNotes.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-4 py-6 text-center text-slate-400">
                          No Credit / Debit Notes issued against this document.
                        </td>
                      </tr>
                    ) : (
                      invNotes.map((n) => (
                        <tr key={n.id}>
                          <td className="px-4 py-2.5 font-mono font-semibold">{n.noteNumber}</td>
                          <td className="px-4 py-2.5">
                            <span className="font-semibold">
                              {n.kind === 'CREDIT_NOTE' ? 'Credit Note' : 'Debit Note'}
                            </span>{' '}
                            · {n.reason}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono">
                            {formatInr(n.baseAmount)} +{' '}
                            {formatInr(n.cgstAmount + n.sgstAmount + n.igstAmount)}
                          </td>
                          <td
                            className={`px-4 py-2.5 text-right font-mono font-bold ${
                              n.kind === 'CREDIT_NOTE' ? 'text-rose-700' : 'text-emerald-700'
                            }`}
                          >
                            {n.kind === 'CREDIT_NOTE' ? '-' : '+'}
                            {formatInr(n.totalAmount)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
