import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { ReportColumnDef, ReportFilterState } from '../types/reports';

function formatCellValue(
  raw: string | number | null | undefined,
  col: ReportColumnDef
): string {
  if (raw == null || raw === '') return '—';
  if (typeof raw === 'number') {
    if (col.format === 'currency') {
      return `₹${raw.toLocaleString('en-IN', {
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
      })}`;
    }
    if (col.format === 'percent') {
      return `${raw.toFixed(1)}%`;
    }
    if (col.format === 'km') {
      return `${raw.toFixed(1)} km`;
    }
    if (col.format === 'minutes') {
      return `${Math.round(raw)} min`;
    }
    return raw.toLocaleString('en-IN', {
      maximumFractionDigits: 2,
    });
  }
  return String(raw);
}

function formatRawForSheet(
  raw: string | number | null | undefined,
  col: ReportColumnDef
): string | number {
  if (raw == null) return '';
  if (typeof raw === 'number') {
    if (col.format === 'currency' || col.format === 'km' || col.format === 'percent') {
      return Number(raw.toFixed(2));
    }
    return raw;
  }
  return String(raw);
}

function sanitizeFileSlug(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
}

export async function exportReportToExcel(params: {
  title: string;
  columns: ReportColumnDef[];
  rows: Array<Record<string, string | number | null>>;
  secondaryPanel?: {
    title: string;
    columns: ReportColumnDef[];
    rows: Array<Record<string, string | number | null>>;
  } | null;
  todayIso: string;
}): Promise<void> {
  const XLSX = await import('xlsx');
  const { title, columns, rows, secondaryPanel, todayIso } = params;
  const sheetRows = rows.map((row) => {
    const out: Record<string, string | number> = {};
    for (const col of columns) {
      out[col.label] = formatRawForSheet(row[col.key], col);
    }
    return out;
  });

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(
    sheetRows.length > 0 ? sheetRows : [{ Notice: 'No rows matched selected filters' }]
  );
  XLSX.utils.book_append_sheet(wb, ws, title.slice(0, 31));

  if (secondaryPanel && secondaryPanel.rows.length > 0) {
    const secRows = secondaryPanel.rows.map((row) => {
      const out: Record<string, string | number> = {};
      for (const col of secondaryPanel.columns) {
        out[col.label] = formatRawForSheet(row[col.key], col);
      }
      return out;
    });
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(secRows),
      secondaryPanel.title.slice(0, 31)
    );
  }

  XLSX.writeFile(wb, `${sanitizeFileSlug(title)}_${todayIso}.xlsx`);
}

export async function exportReportToCsv(params: {
  title: string;
  columns: ReportColumnDef[];
  rows: Array<Record<string, string | number | null>>;
  todayIso: string;
}): Promise<void> {
  const XLSX = await import('xlsx');
  const { title, columns, rows, todayIso } = params;
  const sheetRows = rows.map((row) => {
    const out: Record<string, string | number> = {};
    for (const col of columns) {
      out[col.label] = formatRawForSheet(row[col.key], col);
    }
    return out;
  });

  const ws = XLSX.utils.json_to_sheet(
    sheetRows.length > 0 ? sheetRows : [{ Notice: 'No rows matched selected filters' }]
  );
  const csvContent = XLSX.utils.sheet_to_csv(ws);
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${sanitizeFileSlug(title)}_${todayIso}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function exportReportToPdf(params: {
  title: string;
  subtitle: string;
  columns: ReportColumnDef[];
  rows: Array<Record<string, string | number | null>>;
  filters: ReportFilterState;
  todayIso: string;
}): void {
  const { title, subtitle, columns, rows, filters, todayIso } = params;
  const doc = new jsPDF({
    orientation: columns.length > 6 ? 'landscape' : 'portrait',
    unit: 'pt',
    format: 'a4',
  });

  doc.setFontSize(14);
  doc.setTextColor(15, 23, 42);
  doc.text(title, 36, 38);

  doc.setFontSize(9);
  doc.setTextColor(100, 116, 139);
  doc.text(subtitle.slice(0, 130), 36, 54);
  doc.text(
    `Date Range: ${filters.fromDate || 'All'} to ${filters.toDate || 'All'}  ·  Generated: ${todayIso}  ·  Rows: ${rows.length}`,
    36,
    68
  );

  // Limit PDF columns cleanly if very wide so readable on A4
  const visibleCols = columns.slice(0, 12);
  const head = [visibleCols.map((c) => c.label)];
  const body = rows.slice(0, 1500).map((r) =>
    visibleCols.map((col) => formatCellValue(r[col.key], col).replace(/₹/g, 'INR '))
  );

  autoTable(doc, {
    startY: 80,
    head,
    body,
    styles: {
      fontSize: 7.5,
      cellPadding: 4,
      textColor: [30, 41, 59],
    },
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    margin: { left: 36, right: 36 },
  });

  doc.save(`${sanitizeFileSlug(title)}_${todayIso}.pdf`);
}

export { formatCellValue };
