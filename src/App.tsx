import { useEffect, useState } from 'react';
import { APIProvider } from '@vis.gl/react-google-maps';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ProtectedRoute } from './components/auth/Can';
import { AppShell } from './components/layout/AppShell';
import { ErrorBoundary } from './components/layout/ErrorBoundary';
import { NAV_ITEMS } from './config/navigation';
import { AuthProvider } from './context/AuthContext';
import { ToastProvider } from './context/ToastContext';
import { LoginPage } from './pages/auth/LoginPage';
import { AuditLogsPage } from './pages/auditLogs/AuditLogsPage';
import { BillingPage } from './pages/billing/BillingPage';
import { CabStatementsPage } from './pages/billing/CabStatementsPage';
import { CompliancePage } from './pages/compliance/CompliancePage';
import { ControlDeskPage } from './pages/controlDesk/ControlDeskPage';
import { DashboardPage } from './pages/dashboard/DashboardPage';
import { DriverAppPage } from './pages/driver/DriverAppPage';
import { EmployeesPage } from './pages/employees/EmployeesPage';
import { ForbiddenPage } from './pages/errors/ForbiddenPage';
import { NotFoundPage } from './pages/errors/NotFoundPage';
import { DriversPage } from './pages/fleet/DriversPage';
import { VehiclesPage } from './pages/fleet/VehiclesPage';
import { GuardsPage } from './pages/guards/GuardsPage';
import { ClientsPage } from './pages/masters/ClientsPage';
import { SitesZonesPage } from './pages/masters/SitesZonesPage';
import { MessagingPage } from './pages/messaging/MessagingPage';
import { PlaceholderModulePage } from './pages/PlaceholderModulePage';
import { RateCardsPage } from './pages/rateCards/RateCardsPage';
import { ReportsPage } from './pages/reports/ReportsPage';
import { RosterPage } from './pages/roster/RosterPage';
import { SettingsPage } from './pages/settings/SettingsPage';
import { TaxiDeductionsPage } from './pages/taxi/TaxiDeductionsPage';
import { LiveTrackingPage } from './pages/tracking/LiveTrackingPage';
import { PublicTrackCabPage } from './pages/tracking/PublicTrackCabPage';
import { TripsPage } from './pages/trips/TripsPage';
import { UsersPage } from './pages/users/UsersPage';
import { VendorsPage } from './pages/vendors/VendorsPage';
import { resolveRuntimeMapsApiKey } from './services/mapsConfig.service';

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

  const placeholderRoutes = NAV_ITEMS.filter(
    (item) =>
      item.module !== 'dashboard' &&
      item.module !== 'users' &&
      item.module !== 'clients' &&
      item.module !== 'sitesZones' &&
      item.module !== 'vendors' &&
      item.module !== 'subVendors' &&
      item.module !== 'rateCards' &&
      item.module !== 'vehicles' &&
      item.module !== 'drivers' &&
      item.module !== 'guards' &&
      item.module !== 'compliance' &&
      item.module !== 'employees' &&
      item.module !== 'roster' &&
      item.module !== 'trips' &&
      item.module !== 'taxi' &&
      item.module !== 'messaging' &&
      item.module !== 'billing' &&
      item.module !== 'controlDesk' &&
      item.module !== 'reports' &&
      item.module !== 'settings'
  );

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
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/driver" element={<DriverAppPage />} />
        <Route path="/track/:token" element={<PublicTrackCabPage />} />
        <Route path="/403" element={<ForbiddenPage />} />

        <Route
          element={
            <ProtectedRoute>
              <AppShell />
            </ProtectedRoute>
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
              <ProtectedRoute module="settings" action="view">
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

          {placeholderRoutes.map((item) => (
            <Route
              key={item.module}
              path={item.path}
              element={
                <ProtectedRoute module={item.module} action="view">
                  <PlaceholderModulePage module={item.module} />
                </ProtectedRoute>
              }
            />
          ))}

          <Route path="/404" element={<NotFoundPage />} />
          <Route path="*" element={<Navigate to="/404" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );

  return (
    <ErrorBoundary>
      <ToastProvider>
        <AuthProvider>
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
        </AuthProvider>
      </ToastProvider>
    </ErrorBoundary>
  );
}

