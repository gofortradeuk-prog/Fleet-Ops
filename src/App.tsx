import { lazy, Suspense, useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { APIProvider } from '@vis.gl/react-google-maps';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ProtectedRoute } from './components/auth/Can';
import { AppShell } from './components/layout/AppShell';
import { ErrorBoundary } from './components/layout/ErrorBoundary';
import { AuthProvider } from './context/AuthContext';
import { LocationProvider } from './context/LocationContext';
import { ToastProvider } from './context/ToastContext';
import { resolveRuntimeMapsApiKey } from './services/mapsConfig.service';

const LoginPage = lazy(() =>
  import('./pages/auth/LoginPage').then((m) => ({ default: m.LoginPage }))
);
const AuditLogsPage = lazy(() =>
  import('./pages/auditLogs/AuditLogsPage').then((m) => ({ default: m.AuditLogsPage }))
);
const BillingPage = lazy(() =>
  import('./pages/billing/BillingPage').then((m) => ({ default: m.BillingPage }))
);
const CabStatementsPage = lazy(() =>
  import('./pages/billing/CabStatementsPage').then((m) => ({ default: m.CabStatementsPage }))
);
const CompliancePage = lazy(() =>
  import('./pages/compliance/CompliancePage').then((m) => ({ default: m.CompliancePage }))
);
const ControlDeskPage = lazy(() =>
  import('./pages/controlDesk/ControlDeskPage').then((m) => ({ default: m.ControlDeskPage }))
);
const DutyTrackingHubPage = lazy(() =>
  import('./pages/tracking/DutyTrackingHubPage').then((m) => ({ default: m.DutyTrackingHubPage }))
);
const DashboardPage = lazy(() =>
  import('./pages/dashboard/DashboardPage').then((m) => ({ default: m.DashboardPage }))
);
const DriverAppPage = lazy(() =>
  import('./pages/driver/DriverAppPage').then((m) => ({ default: m.DriverAppPage }))
);
const EmployeesPage = lazy(() =>
  import('./pages/employees/EmployeesPage').then((m) => ({ default: m.EmployeesPage }))
);
const ForbiddenPage = lazy(() =>
  import('./pages/errors/ForbiddenPage').then((m) => ({ default: m.ForbiddenPage }))
);
const NotFoundPage = lazy(() =>
  import('./pages/errors/NotFoundPage').then((m) => ({ default: m.NotFoundPage }))
);
const DriversPage = lazy(() =>
  import('./pages/fleet/DriversPage').then((m) => ({ default: m.DriversPage }))
);
const VehiclesPage = lazy(() =>
  import('./pages/fleet/VehiclesPage').then((m) => ({ default: m.VehiclesPage }))
);
const AttachCabsPage = lazy(() =>
  import('./pages/fleet/AttachCabsPage').then((m) => ({ default: m.AttachCabsPage }))
);
const GuardsPage = lazy(() =>
  import('./pages/guards/GuardsPage').then((m) => ({ default: m.GuardsPage }))
);
const ClientsPage = lazy(() =>
  import('./pages/masters/ClientsPage').then((m) => ({ default: m.ClientsPage }))
);
const SitesZonesPage = lazy(() =>
  import('./pages/masters/SitesZonesPage').then((m) => ({ default: m.SitesZonesPage }))
);
const MessagingPage = lazy(() =>
  import('./pages/messaging/MessagingPage').then((m) => ({ default: m.MessagingPage }))
);
const RateCardsPage = lazy(() =>
  import('./pages/rateCards/RateCardsPage').then((m) => ({ default: m.RateCardsPage }))
);
const ReportsPage = lazy(() =>
  import('./pages/reports/ReportsPage').then((m) => ({ default: m.ReportsPage }))
);
const FleetAnalyticsPage = lazy(() =>
  import('./pages/analytics/FleetAnalyticsPage').then((m) => ({ default: m.FleetAnalyticsPage }))
);
const RosterPage = lazy(() =>
  import('./pages/roster/RosterPage').then((m) => ({ default: m.RosterPage }))
);
const MasterDataPage = lazy(() =>
  import('./pages/roster/MasterDataPage').then((m) => ({ default: m.MasterDataPage }))
);
const SettingsPage = lazy(() =>
  import('./pages/settings/SettingsPage').then((m) => ({ default: m.SettingsPage }))
);
const TaxiDeductionsPage = lazy(() =>
  import('./pages/taxi/TaxiDeductionsPage').then((m) => ({ default: m.TaxiDeductionsPage }))
);
const LiveTrackingPage = lazy(() =>
  import('./pages/tracking/LiveTrackingPage').then((m) => ({ default: m.LiveTrackingPage }))
);
const PublicTrackCabPage = lazy(() =>
  import('./pages/tracking/PublicTrackCabPage').then((m) => ({ default: m.PublicTrackCabPage }))
);
const TripsPage = lazy(() =>
  import('./pages/trips/TripsPage').then((m) => ({ default: m.TripsPage }))
);
const UsersPage = lazy(() =>
  import('./pages/users/UsersPage').then((m) => ({ default: m.UsersPage }))
);
const VendorsPage = lazy(() =>
  import('./pages/vendors/VendorsPage').then((m) => ({ default: m.VendorsPage }))
);

function RouteLoadingFallback() {
  return (
    <div className="min-h-[40vh] w-full flex items-center justify-center p-6">
      <div className="inline-flex items-center gap-2.5 text-sm font-medium text-slate-500">
        <span className="h-4 w-4 rounded-full border-2 border-slate-300 border-t-teal-600 animate-spin" />
        Loading…
      </div>
    </div>
  );
}

const ENV_MAPS_API_KEY =
  (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim() ?? '';

export default function App() {
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState(false);
  const [mapsApiKey, setMapsApiKey] = useState(ENV_MAPS_API_KEY);

  useEffect(() => {
    const handleQuotaExceeded = () => setMapsQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handleQuotaExceeded);
    if (!ENV_MAPS_API_KEY) {
      void resolveRuntimeMapsApiKey().then((k) => {
        if (k) setMapsApiKey(k);
      });
    }
    return () => window.removeEventListener('gmp-quota-exceeded', handleQuotaExceeded);
  }, []);

  const routerContent = (
    <BrowserRouter>
      {mapsQuotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}
      <Suspense fallback={<RouteLoadingFallback />}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/driver" element={<DriverAppPage />} />
          <Route path="/track/:token" element={<PublicTrackCabPage />} />
          <Route path="/403" element={<ForbiddenPage />} />

          <Route
            element={
              Capacitor.isNativePlatform() ? (
                <Navigate to="/driver" replace />
              ) : (
                <ProtectedRoute>
                  <AppShell />
                </ProtectedRoute>
              )
            }
          >
            <Route
              path="/"
              element={
                <ProtectedRoute module="dashboard" action="view">
                  <DashboardPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/employees"
              element={
                <ProtectedRoute module="employees" action="view">
                  <EmployeesPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/clients"
              element={
                <ProtectedRoute module="clients" action="view">
                  <ClientsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/sites-zones"
              element={
                <ProtectedRoute module="sitesZones" action="view">
                  <SitesZonesPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/vendors"
              element={
                <ProtectedRoute module="vendors" action="view">
                  <VendorsPage mode="vendors" />
                </ProtectedRoute>
              }
            />
            <Route
              path="/sub-vendors"
              element={
                <ProtectedRoute module="subVendors" action="view">
                  <VendorsPage mode="subvendors" />
                </ProtectedRoute>
              }
            />
            <Route
              path="/vehicles"
              element={
                <ProtectedRoute module="vehicles" action="view">
                  <VehiclesPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/attach-cabs"
              element={
                <ProtectedRoute module="vehicles" action="view">
                  <AttachCabsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/drivers"
              element={
                <ProtectedRoute module="drivers" action="view">
                  <DriversPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/guards"
              element={
                <ProtectedRoute module="guards" action="view">
                  <GuardsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/compliance"
              element={
                <ProtectedRoute module="compliance" action="view">
                  <CompliancePage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/rate-cards"
              element={
                <ProtectedRoute module="rateCards" action="view">
                  <RateCardsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/roster"
              element={
                <ProtectedRoute module="roster" action="view">
                  <RosterPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/roster/master-data"
              element={
                <ProtectedRoute module="roster" action="view" adminOnly>
                  <MasterDataPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/trips"
              element={
                <ProtectedRoute module="trips" action="view">
                  <TripsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/tracking"
              element={
                <ProtectedRoute module="trips" action="view">
                  <LiveTrackingPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/control-desk"
              element={
                <ProtectedRoute module="controlDesk" action="view">
                  <ControlDeskPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/duty-attendance"
              element={
                <ProtectedRoute module="controlDesk" action="view">
                  <DutyTrackingHubPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/taxi"
              element={
                <ProtectedRoute module="taxi" action="view">
                  <TaxiDeductionsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/messaging"
              element={
                <ProtectedRoute module="messaging" action="view">
                  <MessagingPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/billing"
              element={
                <ProtectedRoute module="billing" action="view">
                  <BillingPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/billing/cab-statements"
              element={
                <ProtectedRoute module="billing" action="view">
                  <CabStatementsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/reports"
              element={
                <ProtectedRoute module="reports" action="view">
                  <ReportsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/analytics"
              element={
                <ProtectedRoute module="reports" action="view">
                  <FleetAnalyticsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/settings"
              element={
                <ProtectedRoute module="settings" action="view">
                  <SettingsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/audit-logs"
              element={
                <ProtectedRoute module="settings" action="view" adminOnly>
                  <AuditLogsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/users"
              element={
                <ProtectedRoute module="users" action="view">
                  <UsersPage />
                </ProtectedRoute>
              }
            />

            <Route path="/404" element={<NotFoundPage />} />
            <Route path="*" element={<Navigate to="/404" replace />} />
          </Route>
        </Routes>
      </Suspense>
    </BrowserRouter>
  );

  return (
    <ErrorBoundary>
      <ToastProvider>
        <AuthProvider>
          <LocationProvider>
            {mapsApiKey ? (
              <APIProvider
                apiKey={mapsApiKey}
                libraries={['marker', 'places', 'routes', 'maps']}
                language="en"
                region="IN"
              >
                {routerContent}
              </APIProvider>
            ) : (
              routerContent
            )}
          </LocationProvider>
        </AuthProvider>
      </ToastProvider>
    </ErrorBoundary>
  );
}
