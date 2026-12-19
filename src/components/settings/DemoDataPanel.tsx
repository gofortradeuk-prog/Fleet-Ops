import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CheckCircle2,
  Copy,
  Database,
  ExternalLink,
  FlaskConical,
  IndianRupee,
  Play,
  Smartphone,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { extractFriendlyErrorMessage } from '../../lib/firestoreError';
import {
  DEMO_DRIVER_LOGIN,
  DEMO_WORKED_EXAMPLE,
  loadFleetOpsDemoData,
  type DemoDataProgress,
  type DemoDataSummary,
} from '../../services/demoData.service';
import { ConfirmDialog } from '../common/ConfirmDialog';

const DATASET_ITEMS = [
  '1 Client (NexaTech Solutions)',
  '2 Sites (Bellandur, Whitefield)',
  '5 Zones & 3 Shifts (incl. Night)',
  '3 Vehicle Types (Hatch, Sedan, SUV)',
  '2 Vendors & 2 Sub-vendors',
  '30 Vehicles & 30 Drivers (4 expiring/expired docs)',
  '80 Employees & 10 Guards',
  '3 Rate Cards (Client, Vendor, Sub-vendor · all 5 zones)',
  'EN & HI Message Templates + Send Queue',
  'Night Roster with Guard Route & Cab Shortfall (for Clubbing)',
  'Taxi Deployment + ₹1,100 Approved Deduction',
  '3 Sample GPS Routes for Simulate GPS & Replay',
];

export const DemoDataPanel: React.FC = () => {
  const { userProfile } = useAuth();
  const { showToast } = useToast();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [testMode, setTestMode] = useState(false);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<DemoDataProgress | null>(null);
  const [summary, setSummary] = useState<DemoDataSummary | null>(null);

  const isSuperAdmin =
    userProfile?.orgType === 'platform' && userProfile?.role === 'SUPER_ADMIN';

  const handleLoad = async () => {
    if (!userProfile) return;
    setConfirmOpen(false);
    setRunning(true);
    setProgress({ step: 'Preparing demo dataset…', pct: 5 });
    try {
      const result = await loadFleetOpsDemoData(userProfile, setProgress);
      setSummary(result);
      showToast({
        variant: 'success',
        title: 'Demo data loaded',
        description:
          'All master records, 30 cabs, 30 drivers, 80 employees, rate cards, roster shortfall, taxi deduction, and GPS routes are ready.',
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Failed to load demo data',
        description: extractFriendlyErrorMessage(err),
      });
    } finally {
      setRunning(false);
    }
  };

  const copyText = async (label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      showToast({ variant: 'success', title: `${label} copied` });
    } catch {
      showToast({ variant: 'info', title: value });
    }
  };

  return (
    <div className="space-y-6">
      {/* Main Seeder Card */}
      <div className="rounded-xl border border-slate-200 bg-white p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <div className="flex items-center gap-2 text-teal-700">
              <Database className="h-5 w-5" />
              <h2 className="font-display text-lg font-semibold text-slate-900">
                One-Click Demo Data Loader
              </h2>
            </div>
            <p className="mt-1.5 text-sm text-slate-600">
              Populates an end-to-end sample dataset in Firestore using deterministic IDs (safe to re-run without creating duplicates).
            </p>
          </div>

          {isSuperAdmin && (
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                role="switch"
                aria-checked={testMode}
                onClick={() => setTestMode((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                  testMode
                    ? 'border-amber-400 bg-amber-50 text-amber-900'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <FlaskConical className="h-3.5 w-3.5" />
                {testMode ? 'Test mode ON' : 'Test mode OFF'}
              </button>

              {testMode && (
                <button
                  type="button"
                  disabled={running}
                  onClick={() => setConfirmOpen(true)}
                  className="inline-flex items-center gap-2 rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50 transition-colors shadow-sm whitespace-nowrap"
                >
                  <Play className="h-4 w-4" />
                  {running ? 'Loading demo data…' : summary ? 'Re-load demo data' : 'Load demo data'}
                </button>
              )}
            </div>
          )}
        </div>

        {!isSuperAdmin ? (
          <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-800">
            Only Platform Super Admin accounts can load demo data.
          </p>
        ) : !testMode ? (
          <p className="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-600">
            Turn on <span className="font-semibold text-slate-800">Test mode</span> above to unlock the demo data loader.
          </p>
        ) : null}

        {running && progress && (
          <div className="mt-5 rounded-lg border border-teal-200 bg-teal-50/70 p-4">
            <div className="flex items-center justify-between text-xs font-medium text-teal-900">
              <span>{progress.step}</span>
              <span className="font-mono tabular-nums">{progress.pct}%</span>
            </div>
            <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-teal-100">
              <div
                className="h-full rounded-full bg-teal-600 transition-all duration-300"
                style={{ width: `${progress.pct}%` }}
              />
            </div>
          </div>
        )}

        {summary && !running && (
          <div className="mt-5 rounded-lg border border-emerald-200 bg-emerald-50/70 p-4 text-xs text-emerald-900">
            <div className="flex items-center gap-2 font-semibold">
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              Demo dataset loaded successfully
            </div>
            <p className="mt-1 tabular-nums text-emerald-800">
              {summary.clients} client · {summary.sites} sites · {summary.zones} zones ·{' '}
              {summary.shifts} shifts · {summary.vendors} vendors · {summary.subVendors} sub-vendors ·{' '}
              {summary.vehicles} vehicles · {summary.drivers} drivers ({summary.expiringDocs} expiring/expired) ·{' '}
              {summary.employees} employees · {summary.guards} guards · {summary.rateCards} rate cards ·{' '}
              {summary.trips} trips · {summary.gpsRoutes} GPS routes
            </p>
          </div>
        )}

        <div className="mt-6 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 text-xs text-slate-700">
          {DATASET_ITEMS.map((label) => (
            <div
              key={label}
              className="flex items-start gap-2 rounded-lg border border-slate-100 bg-slate-50/80 px-3 py-2"
            >
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-teal-600" />
              <span>{label}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Test Driver Login Card */}
      <div className="rounded-xl border border-slate-200 bg-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Smartphone className="h-5 w-5 text-teal-700" />
            <h3 className="font-display text-base font-semibold text-slate-900">
              Driver Test Login (Mobile PWA)
            </h3>
          </div>
          <Link
            to="/driver"
            className="inline-flex items-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-100 transition-colors"
          >
            Open Driver App
            <ExternalLink className="h-3.5 w-3.5" />
          </Link>
        </div>
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <p className="text-slate-500">Driver Name / Cab</p>
            <p className="mt-1 font-semibold text-slate-900">
              {DEMO_DRIVER_LOGIN.name} · {DEMO_DRIVER_LOGIN.vehicleRegNo}
            </p>
          </div>
          <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 p-3">
            <div className="min-w-0">
              <p className="text-slate-500">Driver Email</p>
              <p className="mt-1 font-mono font-medium text-slate-900 truncate">
                {DEMO_DRIVER_LOGIN.email}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void copyText('Email', DEMO_DRIVER_LOGIN.email)}
              className="ml-2 rounded p-1 text-teal-700 hover:bg-teal-100"
              title="Copy email"
            >
              <Copy className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 p-3">
            <div className="min-w-0">
              <p className="text-slate-500">Driver Phone</p>
              <p className="mt-1 font-mono font-medium text-slate-900 truncate">
                {DEMO_DRIVER_LOGIN.phone}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void copyText('Phone', DEMO_DRIVER_LOGIN.phone)}
              className="ml-2 rounded p-1 text-teal-700 hover:bg-teal-100"
              title="Copy phone"
            >
              <Copy className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
        <p className="mt-3 text-xs text-slate-500">
          In a real browser test, add your Google account email or phone number to driver{' '}
          <span className="font-mono text-slate-700">{DEMO_DRIVER_LOGIN.driverId}</span> in{' '}
          <Link to="/drivers" className="font-medium text-teal-700 hover:underline">
            Drivers
          </Link>{' '}
          so Firebase Auth matches the driver session record automatically.
        </p>
      </div>

      {/* Worked Billing Verification Table */}
      <div className="rounded-xl border border-slate-200 bg-white p-6">
        <div className="flex items-center gap-2">
          <IndianRupee className="h-5 w-5 text-teal-700" />
          <h3 className="font-display text-base font-semibold text-slate-900">
            Worked Billing Example ({DEMO_WORKED_EXAMPLE.routeCode})
          </h3>
        </div>
        <p className="mt-1 text-xs text-slate-500">
          {DEMO_WORKED_EXAMPLE.zoneName} · {DEMO_WORKED_EXAMPLE.vehicleTypeName} ·{' '}
          {DEMO_WORKED_EXAMPLE.shiftLabel} · Guard Boarded · 30 min waiting (15 free = 1 block) · Toll ₹60 · Parking ₹40
        </p>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 pr-4 font-medium">Component</th>
                <th className="py-2 px-4 text-right font-medium">Client (₹)</th>
                <th className="py-2 px-4 text-right font-medium">Vendor (₹)</th>
                <th className="py-2 pl-4 text-right font-medium">Sub-vendor (₹)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums font-mono">
              <tr>
                <td className="py-2 pr-4 font-sans text-slate-700">Base Zone Rate</td>
                <td className="py-2 px-4 text-right">{DEMO_WORKED_EXAMPLE.client.base.toFixed(2)}</td>
                <td className="py-2 px-4 text-right">{DEMO_WORKED_EXAMPLE.vendor.base.toFixed(2)}</td>
                <td className="py-2 pl-4 text-right">{DEMO_WORKED_EXAMPLE.subVendor.base.toFixed(2)}</td>
              </tr>
              <tr>
                <td className="py-2 pr-4 font-sans text-slate-700">Guard Route Charge</td>
                <td className="py-2 px-4 text-right">{DEMO_WORKED_EXAMPLE.client.guard.toFixed(2)}</td>
                <td className="py-2 px-4 text-right">{DEMO_WORKED_EXAMPLE.vendor.guard.toFixed(2)}</td>
                <td className="py-2 pl-4 text-right">{DEMO_WORKED_EXAMPLE.subVendor.guard.toFixed(2)}</td>
              </tr>
              <tr>
                <td className="py-2 pr-4 font-sans text-slate-700">Night Shift Charge</td>
                <td className="py-2 px-4 text-right">{DEMO_WORKED_EXAMPLE.client.night.toFixed(2)}</td>
                <td className="py-2 px-4 text-right">{DEMO_WORKED_EXAMPLE.vendor.night.toFixed(2)}</td>
                <td className="py-2 pl-4 text-right">{DEMO_WORKED_EXAMPLE.subVendor.night.toFixed(2)}</td>
              </tr>
              <tr>
                <td className="py-2 pr-4 font-sans text-slate-700">Waiting Charge (1 × 15 min)</td>
                <td className="py-2 px-4 text-right">{DEMO_WORKED_EXAMPLE.client.waiting.toFixed(2)}</td>
                <td className="py-2 px-4 text-right">{DEMO_WORKED_EXAMPLE.vendor.waiting.toFixed(2)}</td>
                <td className="py-2 pl-4 text-right">{DEMO_WORKED_EXAMPLE.subVendor.waiting.toFixed(2)}</td>
              </tr>
              <tr>
                <td className="py-2 pr-4 font-sans text-slate-700">Toll + Parking (Pass-through)</td>
                <td className="py-2 px-4 text-right">
                  {(DEMO_WORKED_EXAMPLE.client.toll + DEMO_WORKED_EXAMPLE.client.parking).toFixed(2)}
                </td>
                <td className="py-2 px-4 text-right">
                  {(DEMO_WORKED_EXAMPLE.vendor.toll + DEMO_WORKED_EXAMPLE.vendor.parking).toFixed(2)}
                </td>
                <td className="py-2 pl-4 text-right">
                  {(DEMO_WORKED_EXAMPLE.subVendor.toll + DEMO_WORKED_EXAMPLE.subVendor.parking).toFixed(2)}
                </td>
              </tr>
              <tr className="bg-teal-50/70 font-semibold text-teal-950">
                <td className="py-2.5 pr-4 font-sans">Trip Total</td>
                <td className="py-2.5 px-4 text-right">₹{DEMO_WORKED_EXAMPLE.client.total.toFixed(2)}</td>
                <td className="py-2.5 px-4 text-right">₹{DEMO_WORKED_EXAMPLE.vendor.total.toFixed(2)}</td>
                <td className="py-2.5 pl-4 text-right">₹{DEMO_WORKED_EXAMPLE.subVendor.total.toFixed(2)}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div className="mt-4 flex flex-wrap gap-6 border-t border-slate-100 pt-3 text-xs tabular-nums">
          <div>
            <span className="text-slate-500">Platform Gross Margin (Client − Vendor): </span>
            <span className="font-mono font-semibold text-teal-700">
              ₹{DEMO_WORKED_EXAMPLE.platformGrossMargin.toFixed(2)} (20.8%)
            </span>
          </div>
          <div>
            <span className="text-slate-500">Vendor Margin (Vendor − Sub-vendor): </span>
            <span className="font-mono font-semibold text-teal-700">
              ₹{DEMO_WORKED_EXAMPLE.vendorSubMargin.toFixed(2)} (15.7%)
            </span>
          </div>
          <div>
            <span className="text-slate-500">Taxi Deduction (denied trip demo_trip_denied_01): </span>
            <span className="font-mono font-semibold text-rose-700">
              −₹{DEMO_WORKED_EXAMPLE.taxiDeductionExample.toFixed(2)}
            </span>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        title="Load FleetOps demo data?"
        description="This writes deterministic sample records (1 client, 2 sites, 5 zones, 3 shifts, 2 vendors, 2 sub-vendors, 30 vehicles, 30 drivers, 80 employees, 10 guards, 3 rate cards, roster shortfall, taxi deduction, messaging templates, and GPS routes) into Firestore. Safe to re-run."
        confirmLabel="Load demo data"
        variant="primary"
        busy={running}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => void handleLoad()}
      />
    </div>
  );
};
