import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  MapPin,
  Navigation,
  Upload,
  X,
} from 'lucide-react';
import { useAddressGeocode } from '../../hooks/useAddressGeocode';
import { downloadExcelTemplate, exportToExcel, parseExcelFile } from '../../lib/excel';
import { checkOutsideDelhiNcr, getDefaultLocation } from '../../lib/locationDefaults';
import {
  autoMapZoneForEmployee,
  bulkUpsertEmployees,
  computeEscortRequired,
  extractPincodeFromAddress,
  normalizeIndianPhone,
} from '../../services/employees.service';
import type { ClientRecord } from '../../types/auth';
import type {
  EmployeeBulkRowValidation,
  EmployeeGender,
  EmployeeInput,
  EmployeeRecord,
  EmployeeStatus,
} from '../../types/employee';
import type { ShiftRecord, SiteRecord, ZoneRecord } from '../../types/masters';
import { EmployeeMapPinPicker } from './EmployeeMapPinPicker';

interface EmployeeBulkImportModalProps {
  isOpen: boolean;
  actorUid: string;
  clients: ClientRecord[];
  sites: SiteRecord[];
  zones: ZoneRecord[];
  shifts: ShiftRecord[];
  existingEmployees: EmployeeRecord[];
  lockedClientId?: string;
  onImported: (summary: { created: number; updated: number }) => Promise<void>;
  onClose: () => void;
}

type FieldKey =
  | 'employeeId'
  | 'name'
  | 'gender'
  | 'phone'
  | 'email'
  | 'clientCode'
  | 'department'
  | 'siteName'
  | 'homeAddress'
  | 'pincode'
  | 'lat'
  | 'lng'
  | 'zoneCode'
  | 'defaultShift'
  | 'pickupPoint'
  | 'preferredDropPoint'
  | 'specialNeeds'
  | 'escortRequired'
  | 'status';

interface FieldDef {
  key: FieldKey;
  label: string;
  required?: boolean;
  aliases: string[];
}

const TEMPLATE_FIELDS: FieldDef[] = [
  { key: 'employeeId', label: 'Employee ID', required: true, aliases: ['employee id', 'emp id', 'empid', 'id'] },
  { key: 'name', label: 'Name', required: true, aliases: ['name', 'full name', 'employee name'] },
  { key: 'gender', label: 'Gender', required: true, aliases: ['gender', 'sex'] },
  { key: 'phone', label: 'Phone', required: true, aliases: ['phone', 'mobile', 'phone number', 'contact'] },
  { key: 'email', label: 'Email', aliases: ['email', 'work email', 'mail'] },
  { key: 'clientCode', label: 'Client Code', aliases: ['client code', 'client', 'company code'] },
  { key: 'department', label: 'Department', aliases: ['department', 'dept', 'team'] },
  { key: 'siteName', label: 'Site Name', required: true, aliases: ['site name', 'site', 'office', 'office site'] },
  { key: 'homeAddress', label: 'Home Address', required: true, aliases: ['home address', 'address', 'residential address'] },
  { key: 'pincode', label: 'Pincode', aliases: ['pincode', 'pin code', 'postal code', 'zip'] },
  { key: 'lat', label: 'Latitude', aliases: ['latitude', 'lat'] },
  { key: 'lng', label: 'Longitude', aliases: ['longitude', 'lng', 'lon', 'long'] },
  { key: 'zoneCode', label: 'Zone Code', aliases: ['zone code', 'zone', 'zone name'] },
  { key: 'defaultShift', label: 'Default Shift', required: true, aliases: ['default shift', 'shift', 'shift name'] },
  { key: 'pickupPoint', label: 'Pickup Point', aliases: ['pickup point', 'landmark', 'pickup landmark'] },
  { key: 'preferredDropPoint', label: 'Preferred Drop Point', aliases: ['preferred drop point', 'drop point'] },
  { key: 'specialNeeds', label: 'Special Needs', aliases: ['special needs', 'special need'] },
  { key: 'escortRequired', label: 'Guard Required', aliases: ['guard required', 'guard', 'escort required', 'escort'] },
  { key: 'status', label: 'Status', aliases: ['status', 'active'] },
];

const TEMPLATE_HEADERS = TEMPLATE_FIELDS.map((f) => f.label);

function parseBoolFlag(val: string): boolean {
  const clean = val.trim().toLowerCase();
  return clean === 'true' || clean === 'yes' || clean === 'y' || clean === '1';
}

function parseGender(raw: string): EmployeeGender | null {
  const clean = raw.trim().toLowerCase();
  if (clean === 'f' || clean === 'female' || clean === 'woman') return 'Female';
  if (clean === 'm' || clean === 'male' || clean === 'man') return 'Male';
  if (clean === 'o' || clean === 'other' || clean === 'non-binary') return 'Other';
  return null;
}

export const EmployeeBulkImportModal: React.FC<EmployeeBulkImportModalProps> = ({
  isOpen,
  actorUid,
  clients,
  sites,
  zones,
  shifts,
  existingEmployees,
  lockedClientId,
  onImported,
  onClose,
}) => {
  const { isConfigured: mapsConfigured, ready: mapsReady, geocodeAddress } = useAddressGeocode();

  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [fileName, setFileName] = useState('');
  const [rawRows, setRawRows] = useState<Record<string, unknown>[]>([]);
  const [sourceHeaders, setSourceHeaders] = useState<string[]>([]);
  const [columnMap, setColumnMap] = useState<Record<FieldKey, string>>({} as Record<FieldKey, string>);
  const [defaultClientId, setDefaultClientId] = useState(
    lockedClientId || clients[0]?.id || ''
  );

  const [validatedRows, setValidatedRows] = useState<EmployeeBulkRowValidation[]>([]);
  const [parsing, setParsing] = useState(false);
  const [geocodingProgress, setGeocodingProgress] = useState<{ done: number; total: number } | null>(null);
  const [pinPickerRowIndex, setPinPickerRowIndex] = useState<number | null>(null);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const existingByKey = useMemo(() => {
    const dict: Record<string, EmployeeRecord> = {};
    for (const emp of existingEmployees) {
      dict[emp.id] = emp;
      dict[`${emp.clientId}::${emp.employeeId.trim().toLowerCase()}`] = emp;
    }
    return dict;
  }, [existingEmployees]);

  if (!isOpen) return null;

  const resetWizard = () => {
    setStep(1);
    setFileName('');
    setRawRows([]);
    setSourceHeaders([]);
    setValidatedRows([]);
    setError(null);
    setGeocodingProgress(null);
    setPinPickerRowIndex(null);
  };

  const handleClose = () => {
    resetWizard();
    onClose();
  };

  const handleDownloadTemplate = () => {
    const sampleClient = clients.find((c) => c.id === (lockedClientId || clients[0]?.id));
    const sampleSite = sites.find((s) => s.clientId === sampleClient?.id);
    const sampleZone = zones.find((z) => z.clientId === sampleClient?.id);
    const sampleShift = shifts.find((sh) => sh.clientId === sampleClient?.id);

    const loc = getDefaultLocation(sampleClient?.city);
    downloadExcelTemplate(
      TEMPLATE_HEADERS,
      [
        {
          'Employee ID': 'EMP1001',
          Name: 'Ananya Deshmukh',
          Gender: 'Female',
          Phone: '9811011223',
          Email: 'ananya.d@example.com',
          'Client Code': sampleClient?.code ?? 'TECH01',
          Department: 'Engineering',
          'Site Name': sampleSite?.name ?? `${loc.label} Tech Campus`,
          'Home Address': `${loc.sampleLocalities[0]}, ${loc.label}, ${loc.state} ${loc.samplePincodes[0]} (SAMPLE ONLY)`,
          Pincode: sampleZone?.pincodes?.[0] ?? loc.samplePincodes[0],
          Latitude: String(loc.center.lat),
          Longitude: String(loc.center.lng),
          'Zone Code': sampleZone?.code ?? '',
          'Default Shift': sampleShift?.name ?? 'Morning General (09:00–18:00)',
          'Pickup Point': `${loc.sampleLocalities[0]} Main Gate (SAMPLE ONLY)`,
          'Preferred Drop Point': `${loc.sampleLocalities[0]} Main Gate (SAMPLE ONLY)`,
          'Special Needs': 'No',
          'Guard Required': 'No',
          Status: 'Active',
        },
      ],
      'Employees_Template',
      'fleetops_employees_template'
    );
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setParsing(true);
    try {
      const parsed = await parseExcelFile(file);
      if (parsed.length === 0) {
        setError('No data rows found in the first worksheet.');
        return;
      }
      const headers = Object.keys(parsed[0]);
      const initialMap = {} as Record<FieldKey, string>;
      for (const def of TEMPLATE_FIELDS) {
        const match = headers.find((h) => {
          const norm = h.trim().toLowerCase().replace(/[_-]+/g, ' ');
          return norm === def.label.toLowerCase() || def.aliases.includes(norm);
        });
        initialMap[def.key] = match ?? '';
      }
      setRawRows(parsed);
      setSourceHeaders(headers);
      setColumnMap(initialMap);
      setFileName(file.name);
      setStep(2);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to read workbook.');
    } finally {
      setParsing(false);
    }
  };

  const runValidation = () => {
    setError(null);
    const seenKeys = new Set<string>();
    const results: EmployeeBulkRowValidation[] = rawRows.map((raw, idx) => {
      const getVal = (key: FieldKey): string => {
        const mappedCol = columnMap[key];
        if (!mappedCol) return '';
        return String(raw[mappedCol] ?? '').trim();
      };

      const errors: string[] = [];
      const warnings: string[] = [];

      const employeeId = getVal('employeeId');
      const name = getVal('name');
      const genderRaw = getVal('gender');
      const phoneRaw = getVal('phone');
      const email = getVal('email');
      const clientCodeRaw = getVal('clientCode').toUpperCase();
      const department = getVal('department');
      const siteRaw = getVal('siteName');
      const homeAddress = getVal('homeAddress');
      const pincodeRaw = getVal('pincode');
      const latRaw = getVal('lat');
      const lngRaw = getVal('lng');
      const zoneRaw = getVal('zoneCode');
      const shiftRaw = getVal('defaultShift');
      const pickupPoint = getVal('pickupPoint');
      const preferredDropPoint = getVal('preferredDropPoint');
      const specialNeeds = parseBoolFlag(getVal('specialNeeds'));
      const escortManual = parseBoolFlag(getVal('escortRequired'));
      const statusRaw = getVal('status').toLowerCase();
      const status: EmployeeStatus = statusRaw === 'inactive' ? 'Inactive' : 'Active';

      // Resolve Client
      let matchedClient: ClientRecord | undefined;
      if (lockedClientId) {
        matchedClient = clients.find((c) => c.id === lockedClientId);
      } else if (clientCodeRaw) {
        matchedClient = clients.find(
          (c) =>
            c.code.toUpperCase() === clientCodeRaw ||
            c.name.toUpperCase() === clientCodeRaw
        );
      } else if (defaultClientId) {
        matchedClient = clients.find((c) => c.id === defaultClientId);
      }

      if (!matchedClient) {
        errors.push(
          clientCodeRaw
            ? `Unknown Client "${clientCodeRaw}"`
            : 'Client could not be determined'
        );
      }

      if (!employeeId) errors.push('Missing Employee ID');
      if (name.length < 2) errors.push('Name must be at least 2 characters');

      const parsedGender = parseGender(genderRaw) ?? 'Female';
      if (genderRaw && !parseGender(genderRaw)) {
        errors.push(`Invalid gender "${genderRaw}" (use Male/Female/Other)`);
      }

      const phoneCheck = normalizeIndianPhone(phoneRaw);
      if (!phoneCheck.valid) {
        errors.push('Invalid phone number');
      }

      if (homeAddress.length < 2) {
        errors.push('Missing home address');
      }

      // Duplicate check inside file
      const clientId = matchedClient?.id ?? '';
      const dedupeKey = `${clientId}::${employeeId.toLowerCase()}`;
      if (employeeId && clientId) {
        if (seenKeys.has(dedupeKey)) {
          errors.push(`Duplicate Employee ID "${employeeId}" in file`);
        } else {
          seenKeys.add(dedupeKey);
        }
      }

      // Site match
      const matchedSite = matchedClient
        ? sites.find(
            (s) =>
              s.clientId === matchedClient!.id &&
              (s.name.toLowerCase() === siteRaw.toLowerCase() || s.id === siteRaw)
          )
        : undefined;
      if (!siteRaw) {
        errors.push('Missing Site / Office');
      } else if (matchedClient && !matchedSite) {
        errors.push(`Unknown Site "${siteRaw}"`);
      }

      // Shift match
      const matchedShift = matchedClient
        ? shifts.find(
            (sh) =>
              sh.clientId === matchedClient!.id &&
              (sh.name.toLowerCase() === shiftRaw.toLowerCase() || sh.id === shiftRaw)
          )
        : undefined;
      if (!shiftRaw) {
        errors.push('Missing Default Shift');
      } else if (matchedClient && !matchedShift) {
        errors.push(`Unknown Shift "${shiftRaw}"`);
      }

      // Zone resolution: explicit code/name OR auto-map by pincode/area
      const pincode = extractPincodeFromAddress(homeAddress, pincodeRaw);
      let matchedZone: ZoneRecord | null | undefined = null;
      if (matchedClient) {
        if (zoneRaw) {
          matchedZone =
            zones.find(
              (z) =>
                z.clientId === matchedClient!.id &&
                (z.code.toLowerCase() === zoneRaw.toLowerCase() ||
                  z.name.toLowerCase() === zoneRaw.toLowerCase() ||
                  z.id === zoneRaw)
            ) ?? null;
        }
        if (!matchedZone) {
          matchedZone = autoMapZoneForEmployee(
            zones,
            matchedClient.id,
            homeAddress,
            pincode,
            pickupPoint
          );
        }
      }
      const zoneMissing = !matchedZone;
      if (zoneMissing) {
        warnings.push('Zone missing');
      }

      // Lat / Lng parse
      const latNum = latRaw !== '' && !Number.isNaN(Number(latRaw)) ? Number(latRaw) : null;
      const lngNum = lngRaw !== '' && !Number.isNaN(Number(lngRaw)) ? Number(lngRaw) : null;
      if (latNum === null || lngNum === null) {
        warnings.push('Missing coordinates');
      }

      const ncrWarning = checkOutsideDelhiNcr({
        address: homeAddress,
        pincode: pincode || pincodeRaw,
        zone: zoneRaw || matchedZone?.name,
      });
      if (ncrWarning) {
        warnings.push(ncrWarning);
      }

      const escortRequired = computeEscortRequired(
        parsedGender,
        matchedShift,
        matchedSite,
        escortManual
      );

      const isUpdate = Boolean(clientId && employeeId && existingByKey[dedupeKey]);

      return {
        rowIndex: idx + 2, // 1-based header + 1
        rawRow: raw,
        employeeId,
        name,
        gender: parsedGender,
        phone: phoneCheck.formatted,
        email,
        clientId,
        clientCode: matchedClient?.code ?? clientCodeRaw,
        department,
        siteId: matchedSite?.id ?? '',
        siteName: matchedSite?.name ?? siteRaw,
        homeAddress,
        pincode,
        lat: latNum,
        lng: lngNum,
        zoneId: matchedZone?.id ?? '',
        zoneMissing,
        defaultShiftId: matchedShift?.id ?? '',
        shiftName: matchedShift?.name ?? shiftRaw,
        pickupPoint,
        preferredDropPoint,
        specialNeeds,
        escortRequired,
        status,
        isUpdate,
        errors,
        warnings,
      };
    });

    setValidatedRows(results);
    setStep(3);
  };

  const validRows = validatedRows.filter((r) => r.errors.length === 0);
  const failedRows = validatedRows.filter((r) => r.errors.length > 0);
  const zoneMissingRows = validRows.filter((r) => r.zoneMissing);
  const missingCoordRows = validRows.filter((r) => r.lat === null || r.lng === null);

  const handleInlineZoneChange = (rowIndex: number, nextZoneId: string) => {
    setValidatedRows((prev) =>
      prev.map((row) => {
        if (row.rowIndex !== rowIndex) return row;
        const zoneMissing = !nextZoneId;
        const nextWarnings = row.warnings.filter((w) => w !== 'Zone missing');
        if (zoneMissing) nextWarnings.push('Zone missing');
        return {
          ...row,
          zoneId: nextZoneId,
          zoneMissing,
          warnings: nextWarnings,
        };
      })
    );
  };

  const handleRowCoordsChange = (rowIndex: number, lat: number | null, lng: number | null) => {
    setValidatedRows((prev) =>
      prev.map((row) => {
        if (row.rowIndex !== rowIndex) return row;
        const nextWarnings = row.warnings.filter((w) => w !== 'Missing coordinates');
        if (lat === null || lng === null) nextWarnings.push('Missing coordinates');
        return {
          ...row,
          lat,
          lng,
          warnings: nextWarnings,
        };
      })
    );
  };

  const handleGeocodeMissing = async () => {
    if (!mapsConfigured || !mapsReady || missingCoordRows.length === 0) return;
    const targets = missingCoordRows.slice(0, 50); // guard batch size per click
    setGeocodingProgress({ done: 0, total: targets.length });
    for (let i = 0; i < targets.length; i++) {
      const target = targets[i];
      const q = [target.homeAddress, target.pincode, 'India'].filter(Boolean).join(', ');
      const res = await geocodeAddress(q);
      if (res) {
        handleRowCoordsChange(target.rowIndex, res.lat, res.lng);
      }
      setGeocodingProgress({ done: i + 1, total: targets.length });
      await new Promise((r) => setTimeout(r, 150));
    }
    setGeocodingProgress(null);
  };

  const handleDownloadErrorReport = () => {
    if (failedRows.length === 0) return;
    exportToExcel(
      failedRows.map((r) => ({
        'Row #': r.rowIndex,
        'Employee ID': r.employeeId,
        Name: r.name,
        Phone: r.phone,
        'Client Code': r.clientCode,
        Site: r.siteName,
        'Default Shift': r.shiftName,
        'Home Address': r.homeAddress,
        'Error Reasons': r.errors.join('; '),
      })),
      'Employee_Import_Errors',
      'fleetops_employee_import_errors'
    );
  };

  const handleConfirmImport = async () => {
    if (validRows.length === 0) return;
    setImporting(true);
    setError(null);
    try {
      const items: EmployeeInput[] = validRows.map((r) => ({
        employeeId: r.employeeId,
        name: r.name,
        gender: r.gender,
        phone: r.phone,
        email: r.email,
        clientId: r.clientId,
        department: r.department,
        siteId: r.siteId,
        homeAddress: r.homeAddress,
        pincode: r.pincode,
        lat: r.lat,
        lng: r.lng,
        zoneId: r.zoneId,
        defaultShiftId: r.defaultShiftId,
        pickupPoint: r.pickupPoint,
        preferredDropPoint: r.preferredDropPoint,
        specialNeeds: r.specialNeeds,
        escortRequired: r.escortRequired,
        status: r.status,
      }));
      const summary = await bulkUpsertEmployees(actorUid, items, existingByKey);
      await onImported(summary);
      handleClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk import failed.');
    } finally {
      setImporting(false);
    }
  };

  const pinPickerRow =
    pinPickerRowIndex !== null
      ? validatedRows.find((r) => r.rowIndex === pinPickerRowIndex) ?? null
      : null;
  const pinPickerSite = pinPickerRow
    ? sites.find((s) => s.id === pinPickerRow.siteId)
    : undefined;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col rounded-xl border border-slate-200 bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900">
              Bulk Employee Upload Wizard
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Step {step} of 4 ·{' '}
              {step === 1
                ? 'Choose Excel or CSV file'
                : step === 2
                ? 'Map Spreadsheet Columns'
                : step === 3
                ? 'Validate, Auto-Map Zones & Geocode'
                : 'Confirm Import'}
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Stepper Bar */}
        <div className="grid grid-cols-4 border-b border-slate-200 bg-slate-50 text-xs font-medium">
          {[
            { num: 1, label: '1. Choose File' },
            { num: 2, label: '2. Map Columns' },
            { num: 3, label: '3. Validate & Preview' },
            { num: 4, label: '4. Confirm Import' },
          ].map((item) => (
            <div
              key={item.num}
              className={`px-4 py-2.5 text-center border-r last:border-r-0 border-slate-200 ${
                step === item.num
                  ? 'bg-white font-semibold text-slate-900 border-b-2 border-b-slate-900'
                  : step > item.num
                  ? 'text-emerald-700 bg-emerald-50/40'
                  : 'text-slate-400'
              }`}
            >
              {item.label}
            </div>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700">
              {error}
            </div>
          )}

          {/* STEP 1 */}
          {step === 1 && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
                <div className="flex items-start gap-3">
                  <FileSpreadsheet className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-sm font-semibold text-slate-900">
                      Download Official Employee Import Template
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Includes all 19 columns (Employee ID, Gender, Site, Default Shift, Address,
                      Pincode, Coordinates, Guard Required &amp; Status). Existing Employee IDs update automatically.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleDownloadTemplate}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  <Download className="h-4 w-4" />
                  Download Excel Template
                </button>
              </div>

              <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-white px-6 py-10 text-center hover:border-slate-400 hover:bg-slate-50 transition-colors">
                <Upload className="h-8 w-8 text-slate-400" />
                <span className="mt-3 text-sm font-semibold text-slate-800">
                  {parsing ? 'Reading workbook…' : 'Click to choose .xlsx, .xls, or .csv file'}
                </span>
                <span className="mt-1 text-xs text-slate-500">
                  Up to 1,000 employee rows supported per upload
                </span>
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  onChange={handleFileChange}
                  className="hidden"
                />
              </label>
            </div>
          )}

          {/* STEP 2 */}
          {step === 2 && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
                <div className="text-xs text-slate-700">
                  Loaded <span className="font-semibold">{fileName}</span> ·{' '}
                  <span className="font-semibold">{rawRows.length}</span> rows detected
                </div>
                {!lockedClientId && (
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-slate-600">Fallback Client (if column omitted):</span>
                    <select
                      value={defaultClientId}
                      onChange={(e) => setDefaultClientId(e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-900"
                    >
                      <option value="">None</option>
                      {clients.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} ({c.code})
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {TEMPLATE_FIELDS.map((field) => (
                  <div
                    key={field.key}
                    className="rounded-lg border border-slate-200 bg-white p-3"
                  >
                    <label className="block text-xs font-semibold text-slate-800 mb-1.5">
                      {field.label}{' '}
                      {field.required && <span className="text-red-600">*</span>}
                    </label>
                    <select
                      value={columnMap[field.key] ?? ''}
                      onChange={(e) =>
                        setColumnMap((prev) => ({ ...prev, [field.key]: e.target.value }))
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                    >
                      <option value="">— Not mapped —</option>
                      {sourceHeaders.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* STEP 3 */}
          {step === 3 && (
            <div className="space-y-4">
              {/* Summary & Action Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5">
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700">
                    <CheckCircle2 className="h-4 w-4" />
                    {validRows.length} Valid
                  </span>
                  <span className="text-slate-300">|</span>
                  <span
                    className={`inline-flex items-center gap-1.5 font-semibold ${
                      failedRows.length > 0 ? 'text-red-700' : 'text-slate-500'
                    }`}
                  >
                    <AlertTriangle className="h-4 w-4" />
                    {failedRows.length} Errors
                  </span>
                  <span className="text-slate-300">|</span>
                  <span
                    className={`font-semibold ${
                      zoneMissingRows.length > 0 ? 'text-amber-700' : 'text-slate-500'
                    }`}
                  >
                    {zoneMissingRows.length} Zone missing
                  </span>
                  <span className="text-slate-300">|</span>
                  <span className="text-slate-600">
                    {missingCoordRows.length} Missing Lat/Lng
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {mapsConfigured && missingCoordRows.length > 0 && (
                    <button
                      type="button"
                      disabled={!mapsReady || Boolean(geocodingProgress)}
                      onClick={handleGeocodeMissing}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-teal-300 bg-teal-50 px-3 py-1.5 text-xs font-medium text-teal-800 hover:bg-teal-100 disabled:opacity-50"
                    >
                      {geocodingProgress ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Navigation className="h-3.5 w-3.5" />
                      )}
                      {geocodingProgress
                        ? `Geocoding ${geocodingProgress.done}/${geocodingProgress.total}…`
                        : `Geocode Missing (${Math.min(missingCoordRows.length, 50)})`}
                    </button>
                  )}

                  {failedRows.length > 0 && (
                    <button
                      type="button"
                      onClick={handleDownloadErrorReport}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-100"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download Error Report ({failedRows.length})
                    </button>
                  )}
                </div>
              </div>

              {/* Validation Table */}
              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Row</th>
                      <th className="px-3 py-2 font-semibold">Action</th>
                      <th className="px-3 py-2 font-semibold">Employee</th>
                      <th className="px-3 py-2 font-semibold">Phone</th>
                      <th className="px-3 py-2 font-semibold">Site / Shift</th>
                      <th className="px-3 py-2 font-semibold">Zone (Inline Fix)</th>
                      <th className="px-3 py-2 font-semibold">Coordinates</th>
                      <th className="px-3 py-2 font-semibold">Validation</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {validatedRows.map((r) => {
                      const rowZones = zones.filter(
                        (z) => z.clientId === r.clientId && z.status === 'active'
                      );
                      const hasErrors = r.errors.length > 0;
                      return (
                        <tr
                          key={r.rowIndex}
                          className={
                            hasErrors
                              ? 'bg-red-50/60'
                              : r.zoneMissing
                              ? 'bg-amber-50/40'
                              : 'bg-white'
                          }
                        >
                          <td className="px-3 py-2 font-mono text-slate-500">#{r.rowIndex}</td>
                          <td className="px-3 py-2">
                            {hasErrors ? (
                              <span className="font-semibold text-red-700">Skip</span>
                            ) : (
                              <span
                                className={`font-semibold ${
                                  r.isUpdate ? 'text-teal-700' : 'text-emerald-700'
                                }`}
                              >
                                {r.isUpdate ? 'Update' : 'Create'}
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2">
                            <p className="font-medium text-slate-900">
                              {r.name || '—'} ({r.employeeId || '—'})
                            </p>
                            <p className="text-[11px] text-slate-500 truncate max-w-[200px]">
                              {r.gender} · {r.homeAddress || 'No address'}
                            </p>
                          </td>
                          <td className="px-3 py-2 font-mono text-slate-700">
                            {r.phone || '—'}
                          </td>
                          <td className="px-3 py-2 text-slate-700">
                            <p>{r.siteName || '—'}</p>
                            <p className="text-[11px] text-slate-500">
                              {r.shiftName || '—'}
                              {r.escortRequired ? ' · Guard' : ''}
                            </p>
                          </td>
                          <td className="px-3 py-2">
                            {r.clientId ? (
                              <select
                                value={r.zoneId}
                                onChange={(e) =>
                                  handleInlineZoneChange(r.rowIndex, e.target.value)
                                }
                                className={`rounded border px-2 py-1 text-xs bg-white ${
                                  r.zoneMissing
                                    ? 'border-amber-400 text-amber-800 font-medium'
                                    : 'border-slate-300 text-slate-800'
                                }`}
                              >
                                <option value="">Zone missing</option>
                                {rowZones.map((z) => (
                                  <option key={z.id} value={z.id}>
                                    {z.name} ({z.code})
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="px-3 py-2">
                            <div className="flex items-center gap-1.5">
                              {r.lat !== null && r.lng !== null ? (
                                <span className="font-mono text-[11px] text-slate-700">
                                  {r.lat.toFixed(4)}, {r.lng.toFixed(4)}
                                </span>
                              ) : (
                                <span className="text-[11px] text-slate-400">Missing</span>
                              )}
                              {!hasErrors && (
                                <button
                                  type="button"
                                  onClick={() => setPinPickerRowIndex(r.rowIndex)}
                                  className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[11px] text-slate-700 hover:bg-slate-100"
                                >
                                  <MapPin className="h-3 w-3" />
                                  Pin
                                </button>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-2 max-w-[220px]">
                            {hasErrors ? (
                              <p className="text-[11px] font-medium text-red-700">
                                {r.errors.join(' · ')}
                              </p>
                            ) : r.warnings.length > 0 ? (
                              <p className="text-[11px] text-amber-700">
                                {r.warnings.join(' · ')}
                              </p>
                            ) : (
                              <span className="text-[11px] text-emerald-700 font-medium">
                                Ready
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* STEP 4 */}
          {step === 4 && (
            <div className="space-y-4">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-5 space-y-3">
                <h3 className="text-sm font-semibold text-slate-900">
                  Import Confirmation Summary
                </h3>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="rounded-lg border border-slate-200 bg-white p-3">
                    <p className="text-[11px] text-slate-500">New Employees</p>
                    <p className="mt-1 text-xl font-bold text-emerald-700">
                      {validRows.filter((r) => !r.isUpdate).length}
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-white p-3">
                    <p className="text-[11px] text-slate-500">Updates (Upsert)</p>
                    <p className="mt-1 text-xl font-bold text-teal-700">
                      {validRows.filter((r) => r.isUpdate).length}
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-white p-3">
                    <p className="text-[11px] text-slate-500">Zone Missing (Needs Review)</p>
                    <p className="mt-1 text-xl font-bold text-amber-700">
                      {zoneMissingRows.length}
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-white p-3">
                    <p className="text-[11px] text-slate-500">Failed Rows (Skipped)</p>
                    <p className="mt-1 text-xl font-bold text-red-700">
                      {failedRows.length}
                    </p>
                  </div>
                </div>
                {failedRows.length > 0 && (
                  <p className="text-xs text-slate-600">
                    {failedRows.length} row(s) failed validation and will be skipped. You can
                    download the Error Report now or go back to Step 3.
                  </p>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-6 py-4">
          <div className="flex items-center gap-2">
            {step > 1 && (
              <button
                type="button"
                onClick={() => setStep((s) => (s > 1 ? ((s - 1) as 1 | 2 | 3 | 4) : s))}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Back
              </button>
            )}
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handleClose}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>

            {step === 2 && (
              <button
                type="button"
                onClick={runValidation}
                className="rounded-lg bg-slate-900 px-5 py-2 text-sm font-medium text-white hover:bg-slate-800"
              >
                Validate Rows
              </button>
            )}

            {step === 3 && (
              <button
                type="button"
                disabled={validRows.length === 0}
                onClick={() => setStep(4)}
                className="rounded-lg bg-slate-900 px-5 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                Review & Confirm ({validRows.length})
              </button>
            )}

            {step === 4 && (
              <button
                type="button"
                disabled={validRows.length === 0 || importing}
                onClick={handleConfirmImport}
                className="rounded-lg bg-slate-900 px-5 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {importing
                  ? 'Importing Employees…'
                  : `Confirm Import (${validRows.length} Rows)`}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Inline Pin Picker Sub-Modal for Step 3 */}
      {pinPickerRow && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-2xl rounded-xl border border-slate-200 bg-white p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Pick Location Pin · {pinPickerRow.name} ({pinPickerRow.employeeId})
                </h3>
                <p className="text-xs text-slate-500">{pinPickerRow.homeAddress}</p>
              </div>
              <button
                type="button"
                onClick={() => setPinPickerRowIndex(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <EmployeeMapPinPicker
              lat={pinPickerRow.lat}
              lng={pinPickerRow.lng}
              addressText={pinPickerRow.homeAddress}
              pincodeText={pinPickerRow.pincode}
              siteLat={pinPickerSite?.lat}
              siteLng={pinPickerSite?.lng}
              siteName={pinPickerSite?.name}
              onChange={(nextLat, nextLng) =>
                handleRowCoordsChange(pinPickerRow.rowIndex, nextLat, nextLng)
              }
            />
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setPinPickerRowIndex(null)}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
