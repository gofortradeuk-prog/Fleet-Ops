import type { AuditFields } from './auth';

export type ReportCategoryId =
  | 'OPS_TRIPS'
  | 'FLEET_COMPLIANCE'
  | 'TRACKING_SLA'
  | 'SECURITY_COMMS'
  | 'CAB_BILLING'
  | 'FINANCIAL_BILLING';

export type ReportKey =
  | 'TRIP_REPORT'
  | 'ROSTER_REPORT'
  | 'EMPLOYEE_TRIP_REPORT'
  | 'NO_SHOW_CANCEL_REPORT'
  | 'DELAY_OTP_REPORT'
  | 'FLEET_UTILISATION_REPORT'
  | 'VENDOR_PERFORMANCE_REPORT'
  | 'SUBVENDOR_PERFORMANCE_REPORT'
  | 'COMPLIANCE_REPORT'
  | 'GPS_TRACKING_REPORT'
  | 'DRIVER_ACCEPTANCE_DUTY_REPORT'
  | 'CAB_IDLE_DEADKM_SLA_REPORT'
  | 'GUARD_ROUTE_REPORT'
  | 'TAXI_REPLACEMENT_REPORT'
  | 'MESSAGING_REPORT'
  | 'CLUBBING_REPORT'
  | 'CAB_STATEMENT_REPORT'
  | 'CAB_PROFITABILITY_REPORT'
  | 'CAB_ALLOC_VS_OPERATED_REPORT'
  | 'CLIENT_BILLING_REPORT'
  | 'VENDOR_PAYABLE_REPORT'
  | 'SUBVENDOR_PAYABLE_REPORT'
  | 'ZONE_REVENUE_REPORT'
  | 'MARGIN_REPORT'
  | 'OUTSTANDING_AGEING_REPORT'
  | 'GST_REPORT'
  | 'TDS_REPORT'
  | 'RATE_MISSING_REPORT';

export interface ReportFilterState {
  fromDate: string;
  toDate: string;
  clientId: string;
  siteId: string;
  vendorId: string;
  subVendorId: string;
  zoneId: string;
  shiftId: string;
  vehicleTypeId: string;
  searchQuery: string;
}

export interface ReportColumnDef {
  key: string;
  label: string;
  align?: 'left' | 'right';
  format?: 'text' | 'number' | 'currency' | 'percent' | 'km' | 'minutes' | 'date';
}

export interface ReportKpiItem {
  label: string;
  value: string;
  sublabel?: string;
  tone?: 'neutral' | 'emerald' | 'amber' | 'rose' | 'indigo';
}

export interface ReportChartConfig {
  title: string;
  subtitle?: string;
  kind: 'bar' | 'area' | 'stackedBar';
  data: Array<Record<string, string | number>>;
  xKey: string;
  series: Array<{
    key: string;
    label: string;
    color: string;
  }>;
  valueFormat?: 'currency' | 'number' | 'percent' | 'km' | 'minutes';
}

export interface BuiltReportDataset {
  key: ReportKey;
  title: string;
  subtitle: string;
  columns: ReportColumnDef[];
  rows: Array<Record<string, string | number | null>>;
  kpis: ReportKpiItem[];
  chart?: ReportChartConfig | null;
  secondaryPanel?: {
    title: string;
    subtitle?: string;
    columns: ReportColumnDef[];
    rows: Array<Record<string, string | number | null>>;
  } | null;
  actionNotice?: {
    label: string;
    linkTo: string;
  } | null;
}

export type ScheduleFrequency = 'DAILY' | 'WEEKLY' | 'MONTHLY';
export type ScheduleFormat = 'EXCEL' | 'CSV' | 'PDF';

export interface ReportScheduleRecord extends AuditFields {
  id: string;
  orgType: 'platform' | 'client' | 'vendor' | 'subvendor';
  orgId: string;
  reportKey: ReportKey;
  reportTitle: string;
  frequency: ScheduleFrequency;
  runTime: string; // HH:mm
  dayOfWeek?: string | null; // MON..SUN
  dayOfMonth?: number | null; // 1..28
  format: ScheduleFormat;
  recipients: string[];
  filters: ReportFilterState;
  status: 'active' | 'paused';
  lastRunAt?: string | null;
  nextRunAt: string;
  createdByName: string;
}

export interface AdminDashboardMetrics {
  todayTripsTotal: number;
  todayCompleted: number;
  todayActive: number;
  todayCancelledOrNoShow: number;
  unallocatedTripsCount: number;
  cabsRequiredToday: number;
  cabsAvailableCount: number;
  cabsOnDutyCount: number;
  onTimePct: number;
  ratedOnTimeTripsCount: number;
  complianceAlertCount: number;
  expiredDocsCount: number;
  expiringSoonDocsCount: number;
  openAlertsCount: number;
  revenueMtd: number;
  vendorCostMtd: number;
  marginMtd: number;
  marginPct: number;
  statusBreakdown: Array<{ status: string; count: number; color: string }>;
  sevenDayTrend: Array<{
    date: string;
    label: string;
    trips: number;
    onTimePct: number;
    revenue: number;
    margin: number;
  }>;
  topVendors: Array<{
    vendorId: string;
    vendorName: string;
    trips: number;
    completedPct: number;
    onTimePct: number;
    complianceStatus: string;
    revenue: number;
    marginPct: number;
  }>;
  recentAlerts: Array<{
    id: string;
    category: string;
    severity: string;
    message: string;
    status: string;
  }>;
}

export interface VendorDashboardMetrics {
  allocatedTripsToday: number;
  allocatedTripsMtd: number;
  pendingAcceptanceCount: number;
  pendingVehicleAssignCount: number;
  completedTripsMtd: number;
  onTimePct: number;
  ratedOnTimeTripsCount: number;
  totalVehicles: number;
  compliantVehicles: number;
  totalDrivers: number;
  compliantDrivers: number;
  expiringDocsCount: number;
  expiredDocsCount: number;
  payableMtd: number;
  approvedDeductionsMtd: number;
  openDisputesCount: number;
  outstandingInvoicesAmount: number;
  pendingActions: Array<{
    id: string;
    title: string;
    detail: string;
    linkTo: string;
    severity: 'high' | 'medium';
  }>;
  sevenDayTrend: Array<{
    date: string;
    label: string;
    allocated: number;
    completed: number;
    onTimePct: number;
  }>;
}

export interface ClientDashboardMetrics {
  employeesTransportedToday: number;
  employeesTransportedMtd: number;
  tripsToday: number;
  tripsMtd: number;
  onTimePct: number;
  ratedOnTimeTripsCount: number;
  costMtd: number;
  openComplaintsCount: number;
  resolvedComplaintsCount: number;
  noShowCountMtd: number;
  sevenDayTrend: Array<{
    date: string;
    label: string;
    employees: number;
    trips: number;
    onTimePct: number;
  }>;
  zoneSpendBreakdown: Array<{
    zoneName: string;
    trips: number;
    cost: number;
  }>;
  recentAlerts: Array<{
    id: string;
    category: string;
    severity: string;
    message: string;
    status: string;
  }>;
}
