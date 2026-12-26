import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  Database,
  Download,
  FileSpreadsheet,
  Loader2,
  ShieldAlert,
  Upload,
} from 'lucide-react';
import { MasterDataManager } from '../../components/roster/MasterDataManager';
import { MasterSheetImportWizard } from '../../components/roster/MasterSheetImportWizard';
import { SafeDeleteModal } from '../../components/roster/SafeDeleteModal';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { listScopedEmployees, listScopedShiftsForEmployees } from '../../services/employees.service';
import { downloadMasterCleanTemplate, listMasterImports } from '../../services/masterData.service';
import {
  exportMasterEmployeesExcel,
  listEmployeeDuties,
} from '../../services/masterDataManager.service';
import { listClients, listSites, listZones } from '../../services/masters.service';
import type { ClientRecord } from '../../types/auth';
import type { EmployeeRecord } from '../../types/employee';
import type {
  EmployeeDutyRecord,
  MasterImportRecord,
  SafeDeleteScope,
} from '../../types/masterData';
import type { ShiftRecord, SiteRecord, ZoneRecord } from '../../types/masters';

export const MasterDataPage: React.FC = () => {
  const { userProfile } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get('tab');

  const isPlatformAdmin =
    userProfile?.orgType === 'platform' &&
    (userProfile.role === 'SUPER_ADMIN' || userProfile.role === 'ADMIN');

  const [loading, setLoading] = useState(true);
  const [loadingDuties, setLoadingDuties] = useState(false);
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [sites, setSites] = useState<SiteRecord[]>([]);
  const [zones, setZones] = useState<ZoneRecord[]>([]);
  const [shifts, setShifts] = useState<ShiftRecord[]>([]);
  const [employees, setEmployees] = useState<EmployeeRecord[]>([]);
  const [imports, setImports] = useState<MasterImportRecord[]>([]);
  const [duties, setDuties] = useState<EmployeeDutyRecord[]>([]);
  const [wizardSeed, setWizardSeed] = useState<{ clientId?: string; siteId?: string; key: number }>({
    key: 0,
  });

  // Safe delete modal state
  const [deleteState, setDeleteState] = useState<{
    open: boolean;
    scope: SafeDeleteScope | null;
    title: string;
    subtitle?: string;
    afterUpload?: { clientId?: string; siteId?: string };
  }>({
    open: false,
    scope: null,
    title: '',
  });

  const loadMasterContext = useCallback(async () => {
    if (!userProfile || !isPlatformAdmin) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [cliList, siteList, zoneList, shiftList, empList, importList] = await Promise.all([
        listClients(userProfile),
        listSites(userProfile),
        listZones(userProfile),
        listScopedShiftsForEmployees(userProfile),
        listScopedEmployees(userProfile),
        listMasterImports(),
      ]);
      setClients(cliList);
      setSites(siteList);
      setZones(zoneList);
      setShifts(shiftList);
      setEmployees(empList);
      setImports(importList.filter((m) => m.status === 'ACTIVE'));

      // Load duty schedule asynchronously so header & manager shell appear immediately
      setLoadingDuties(true);
      void listEmployeeDuties(undefined, 5000)
        .then((d) => setDuties(d))
        .catch(() => setDuties([]))
        .finally(() => setLoadingDuties(false));
    } finally {
      setLoading(false);
    }
  }, [userProfile, isPlatformAdmin]);

  useEffect(() => {
    void loadMasterContext();
  }, [loadMasterContext]);

  const activeTab: 'manager' | 'upload' = tabParam === 'upload' ? 'upload' : 'manager';

  const openUploadWizard = (clientId?: string, siteId?: string) => {
    setWizardSeed((prev) => ({ clientId, siteId, key: prev.key + 1 }));
    setSearchParams({ tab: 'upload' });
  };

  if (!isPlatformAdmin) {
    return (
      <div className="mx-auto max-w-xl rounded-xl border border-rose-200 bg-white p-8 text-center shadow-xs space-y-3">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-rose-50 text-rose-600">
          <ShieldAlert className="h-6 w-6" />
        </div>
        <h1 className="font-display text-lg font-bold text-slate-900">
          Admin Access Required
        </h1>
        <p className="text-sm text-slate-600">
          Only Super Admin and Admin users may import or manage Master Data.
        </p>
        <Link
          to="/roster"
          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Roster
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-5 py-4 shadow-xs">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Link
              to="/roster"
              className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-900"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Roster &amp; Clubbing
            </Link>
            <span className="text-slate-300">/</span>
            <span className="text-xs font-medium text-slate-500">Master Data</span>
          </div>
          <h1 className="font-display text-xl font-bold text-slate-900">
            Master Sheet &amp; Auto Roster — Master Data
          </h1>
          <p className="text-xs text-slate-500">
            Inspect imported batches, fix data quality inline, review zones, and safely delete or
            replace master data without affecting trip or billing history.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void downloadMasterCleanTemplate()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Download clean template
          </button>
          <button
            type="button"
            disabled={employees.length === 0}
            onClick={() =>
              void exportMasterEmployeesExcel(
                employees.filter((e) => !e.isDeleted),
                zones.filter((z) => !z.isDeleted),
                shifts,
                clients,
                sites
              )
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            Export master
          </button>
          <button
            type="button"
            onClick={() => openUploadWizard()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-800"
          >
            <Upload className="h-3.5 w-3.5" />
            Upload master
          </button>
        </div>
      </div>

      {/* View Switcher */}
      <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-1 w-fit">
        <button
          type="button"
          onClick={() => setSearchParams({ tab: 'manager' })}
          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
            activeTab === 'manager'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Database className="h-3.5 w-3.5" />
          Master Data Manager
        </button>
        <button
          type="button"
          onClick={() => setSearchParams({ tab: 'upload' })}
          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
            activeTab === 'upload'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Upload className="h-3.5 w-3.5" />
          Upload Wizard
        </button>
      </div>

      {loading ? (
        <div className="flex items-center justify-center rounded-xl border border-slate-200 bg-white py-16 text-sm text-slate-500 gap-2.5">
          <Loader2 className="h-5 w-5 animate-spin text-teal-600" />
          Loading master batches, employees, zones, and shifts…
        </div>
      ) : activeTab === 'manager' ? (
        <MasterDataManager
          actorUid={userProfile?.uid ?? ''}
          imports={imports}
          duties={duties}
          clients={clients}
          sites={sites}
          zones={zones}
          shifts={shifts}
          employees={employees}
          loadingDuties={loadingDuties}
          onRefresh={loadMasterContext}
          onOpenUpload={openUploadWizard}
          onRequestDelete={(scope, title, subtitle, afterUpload) =>
            setDeleteState({ open: true, scope, title, subtitle, afterUpload })
          }
        />
      ) : (
        <MasterSheetImportWizard
          key={wizardSeed.key}
          clients={clients}
          sites={sites}
          zones={zones}
          shifts={shifts}
          employees={employees}
          initialClientId={wizardSeed.clientId}
          initialSiteId={wizardSeed.siteId}
          onImportComplete={() => {
            void loadMasterContext();
          }}
          onOpenManager={() => setSearchParams({ tab: 'manager' })}
          onBackToRoster={() => navigate('/roster')}
        />
      )}

      <SafeDeleteModal
        open={deleteState.open}
        actorUid={userProfile?.uid ?? ''}
        scope={deleteState.scope}
        title={deleteState.title}
        subtitle={deleteState.subtitle}
        onClose={() => {
          const nextUpload = deleteState.afterUpload;
          setDeleteState({ open: false, scope: null, title: '' });
          if (nextUpload && imports.length === 0) {
            openUploadWizard(nextUpload.clientId, nextUpload.siteId);
          }
        }}
        onCompleted={(_res, _scope) => {
          const afterUpload = deleteState.afterUpload;
          showToast({
            variant: 'success',
            title: 'Master data safely deleted',
            description: 'Published rosters, trips, invoices, and referenced records were kept intact.',
          });
          void loadMasterContext().then(() => {
            if (afterUpload) {
              setDeleteState({ open: false, scope: null, title: '' });
              openUploadWizard(afterUpload.clientId, afterUpload.siteId);
            }
          });
        }}
      />
    </div>
  );
};
