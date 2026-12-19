import React, { useMemo, useState } from 'react';
import { Download, Eye, FileSpreadsheet, Lock, Mail } from 'lucide-react';
import { computeAgeingBucket, formatInr } from '../../lib/billingMath';
import {
  buildInvoiceEmailMailtoHref,
  downloadInvoicePdf,
  exportInvoiceToExcel,
} from '../../lib/billingExport';
import type { UserRecord } from '../../types/auth';
import type {
  CreditDebitNoteRecord,
  InvoiceRecord,
  InvoiceStatus,
  InvoiceType,
} from '../../types/billing';

interface InvoicesListTabProps {
  currentUser: UserRecord;
  billingMonth: string;
  invoices: InvoiceRecord[];
  notes: CreditDebitNoteRecord[];
  onOpenInvoice: (inv: InvoiceRecord) => void;
}

export const InvoicesListTab: React.FC<InvoicesListTabProps> = ({
  currentUser,
  billingMonth,
  invoices,
  notes,
  onOpenInvoice,
}) => {
  const isPlatform = currentUser.orgType === 'platform';
  const isVendorSide =
    currentUser.orgType === 'vendor' || currentUser.orgType === 'subvendor';
  const [typeFilter, setTypeFilter] = useState<'ALL' | InvoiceType>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | InvoiceStatus | 'DISPUTED'>('ALL');
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return invoices.filter((inv) => {
      if (billingMonth !== 'ALL' && inv.billingMonth !== billingMonth) return false;
      if (typeFilter !== 'ALL' && inv.invoiceType !== typeFilter) return false;
      if (statusFilter === 'DISPUTED') {
        if (!inv.hasOpenDispute) return false;
      } else if (statusFilter !== 'ALL' && inv.status !== statusFilter) {
        return false;
      }
      if (
        q &&
        !inv.invoiceNumber.toLowerCase().includes(q) &&
        !inv.partyName.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [invoices, billingMonth, typeFilter, statusFilter, search]);

  return (
    <div className="space-y-4">
      {/* Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center gap-2">
          {isPlatform && (
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as 'ALL' | InvoiceType)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
            >
              <option value="ALL">All Document Types</option>
              <option value="CLIENT_INVOICE">Client Invoices</option>
              <option value="VENDOR_STATEMENT">Vendor Statements</option>
              <option value="SUB_VENDOR_STATEMENT">Sub-Vendor Statements</option>
            </select>
          )}
          <select
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value as 'ALL' | InvoiceStatus | 'DISPUTED')
            }
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
          >
            <option value="ALL">All Statuses</option>
            <option value="Draft">Draft</option>
            <option value="Under Review">Under Review</option>
            <option value="Approved">Approved (Locked)</option>
            <option value="Sent">Sent</option>
            <option value="Partially Paid">Partially Paid</option>
            <option value="Paid">Paid</option>
            <option value="DISPUTED">Open Disputes</option>
            <option value="Cancelled">Cancelled</option>
          </select>
        </div>

        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search invoice no or party..."
          className="w-full sm:w-64 rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
        />
      </div>

      {/* Invoices Table */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-slate-50 text-slate-500">
              <tr>
                <th className="px-4 py-2.5 text-left font-semibold">
                  {isVendorSide ? 'Statement No' : 'Invoice / Statement'}
                </th>
                <th className="px-4 py-2.5 text-left font-semibold">Party</th>
                <th className="px-4 py-2.5 text-right font-semibold">Trips / Km</th>
                <th className="px-4 py-2.5 text-right font-semibold">Taxable + GST</th>
                <th className="px-4 py-2.5 text-right font-semibold">Net Payable</th>
                <th className="px-4 py-2.5 text-right font-semibold">Paid / Balance</th>
                <th className="px-4 py-2.5 text-left font-semibold">Lifecycle & Ageing</th>
                <th className="px-4 py-2.5 text-right font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-slate-400">
                    No invoices or payable statements match your filters.
                  </td>
                </tr>
              ) : (
                filtered.map((inv) => {
                  const age = computeAgeingBucket(inv.dueDate, inv.status);
                  return (
                    <tr key={inv.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3">
                        <p className="font-mono font-bold text-slate-900 inline-flex items-center gap-1.5">
                          {inv.invoiceNumber}
                          {['Approved', 'Sent', 'Partially Paid', 'Paid'].includes(inv.status) && (
                            <span title="Approved & Read-Only (Corrections via Credit/Debit Notes)">
                              <Lock className="h-3 w-3 text-emerald-700" />
                            </span>
                          )}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {inv.invoiceType === 'CLIENT_INVOICE'
                            ? 'Client Invoice'
                            : inv.invoiceType === 'VENDOR_STATEMENT'
                            ? 'Vendor Payable'
                            : 'Sub-Vendor Payable'}{' '}
                          · {inv.billingMonth}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-medium text-slate-900">{inv.partyName}</p>
                        <p className="text-[11px] text-slate-500">
                          Due {inv.dueDate}
                          {inv.partySnapshot.gstin ? ` · ${inv.partySnapshot.gstin}` : ''}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700">
                        <p>{inv.tripCount} trips</p>
                        <p className="text-[11px] text-slate-500">{inv.totalKm.toFixed(0)} km</p>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700">
                        <p>{formatInr(inv.taxableSubtotal, false)}</p>
                        <p className="text-[11px] text-slate-500">
                          GST: {formatInr(inv.totalTaxAmount, false)}
                          {inv.tdsApplicable ? ` · TDS -${formatInr(inv.tdsAmount, false)}` : ''}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-bold tabular-nums text-slate-900">
                        {formatInr(inv.netPayableAmount)}
                        {inv.creditDebitAdjustmentTotal !== 0 && (
                          <p className="text-[11px] font-normal text-teal-700">
                            C/D: {formatInr(inv.creditDebitAdjustmentTotal)}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        <p className="text-emerald-700">{formatInr(inv.paidAmount, false)}</p>
                        <p className="text-[11px] text-amber-700">
                          Bal: {formatInr(inv.outstandingAmount, false)}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-slate-700">
                        <p className="font-semibold">{inv.status}</p>
                        <p className="text-[11px] text-slate-500">
                          {age.overdueDays > 0 ? (
                            <span className="text-rose-700 font-medium">
                              {age.overdueDays}d overdue ({age.bucket})
                            </span>
                          ) : (
                            `Ageing: ${age.bucket}`
                          )}
                          {inv.hasOpenDispute && (
                            <span className="text-amber-700 font-semibold"> · Dispute Open</span>
                          )}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            title="Inspect Details"
                            onClick={() => onOpenInvoice(inv)}
                            className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            title="Download PDF"
                            onClick={() =>
                              void downloadInvoicePdf(inv, notes, {
                                includeRateInfo: !isVendorSide,
                              })
                            }
                            className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                          >
                            <Download className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            title="Export Excel"
                            onClick={() =>
                              exportInvoiceToExcel(inv, notes, {
                                includeRateInfo: !isVendorSide,
                              })
                            }
                            className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                          >
                            <FileSpreadsheet className="h-3.5 w-3.5" />
                          </button>
                          <a
                            href={buildInvoiceEmailMailtoHref(inv)}
                            title="Draft Email"
                            className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                          >
                            <Mail className="h-3.5 w-3.5" />
                          </a>
                        </div>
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
