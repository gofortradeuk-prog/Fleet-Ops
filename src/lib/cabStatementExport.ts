import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type {
  CabMonthlyStatementRecord,
  CabPartyRollupSummary,
  CompanyBillingSettings,
} from '../types/billing';

function fmtPdfInr(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const formatted = new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Math.abs(safe));
  return `${safe < 0 ? '-' : ''}Rs. ${formatted}`;
}

export function downloadCabStatementPdf(params: {
  billingMonth: string;
  statements: CabMonthlyStatementRecord[];
  companySettings: CompanyBillingSettings;
  titleOverride?: string;
  includeRateInfo?: boolean;
}): void {
  const {
    billingMonth,
    statements,
    companySettings,
    titleOverride,
    includeRateInfo = true,
  } = params;
  if (statements.length === 0) return;

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();

  statements.forEach((cab, cabIdx) => {
    if (cabIdx > 0) doc.addPage();

    doc.setFillColor(15, 23, 42);
    doc.rect(0, 0, pageWidth, 2.5, 'F');

    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.text(companySettings.legalName || 'FleetOps Mobility Services', 14, 13);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    doc.text(`GSTIN: ${companySettings.gstin || '-'} · ${companySettings.email || ''}`, 14, 18);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(15, 23, 42);
    doc.text(titleOverride || 'CAB-WISE MONTHLY STATEMENT', pageWidth - 14, 13, {
      align: 'right',
    });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.text(`Billing Month: ${billingMonth}`, pageWidth - 14, 18.5, { align: 'right' });

    // Cab Identity Box
    doc.setDrawColor(226, 232, 240);
    doc.setFillColor(248, 250, 252);
    doc.roundedRect(14, 24, pageWidth - 28, 24, 1.5, 1.5, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(15, 23, 42);
    doc.text(`${cab.vehicleRegNo} · ${cab.vehicleTypeName}`, 18, 31);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(51, 65, 85);
    doc.text(
      `Owner Party: ${cab.ownerPartyName} (${cab.ownerPartyLevel.toUpperCase()})`,
      18,
      37
    );
    doc.text(
      `Drivers: ${cab.drivers.length > 0 ? cab.drivers.join(', ') : 'Not Recorded'}`,
      18,
      42.5
    );

    doc.text(
      `Duty Days: ${cab.dutyDays} / ${cab.daysInMonth}  |  Trips: ${cab.totalTrips}  |  GPS Km: ${cab.totalGpsKm.toFixed(1)}`,
      pageWidth - 18,
      31,
      { align: 'right' }
    );
    doc.text(
      `Model: ${cab.billingModel === 'MONTHLY_FIXED_PACKAGE' ? 'Monthly Fixed Package' : 'Per-Trip Zone/Slab'}`,
      pageWidth - 18,
      37,
      { align: 'right' }
    );
    if (includeRateInfo) {
      doc.text(
        `Rate Card: ${cab.rateCardName || 'Standard'}`,
        pageWidth - 18,
        42.5,
        { align: 'right' }
      );
    }

    // Date-grouped trips table
    const tripRows = cab.tripLines.map((t) =>
      includeRateInfo
        ? [
            t.date,
            `${t.routeCode} (${t.shiftTime} ${t.direction})`,
            t.zoneName,
            String(t.employeesCarried),
            `${t.plannedKm.toFixed(1)} / ${t.gpsKm != null ? t.gpsKm.toFixed(1) : '-'}`,
            t.gpsVerification,
            fmtPdfInr(t.rateApplied),
            fmtPdfInr(t.guardRouteCharge),
            fmtPdfInr(
              t.nightCharge + t.waitingCharge + t.tollParkingCharge + t.otherAddOns - t.penaltyAmount
            ),
            fmtPdfInr(t.totalTripAmount),
          ]
        : [
            t.date,
            `${t.routeCode} (${t.shiftTime} ${t.direction})`,
            t.zoneName,
            String(t.employeesCarried),
            `${t.plannedKm.toFixed(1)} / ${t.gpsKm != null ? t.gpsKm.toFixed(1) : '-'}`,
            t.gpsVerification,
            fmtPdfInr(t.guardRouteCharge),
            fmtPdfInr(t.totalTripAmount),
          ]
    );

    autoTable(doc, {
      startY: 53,
      head: [
        includeRateInfo
          ? [
              'Date',
              'Route / Shift',
              'Zone',
              'Pax',
              'Plan / GPS Km',
              'GPS Status',
              'Base',
              'Guard',
              'Sur / Pen',
              'Trip Total',
            ]
          : [
              'Date',
              'Route / Shift',
              'Zone',
              'Pax',
              'Plan / GPS Km',
              'GPS Status',
              'Guard',
              'Trip Total',
            ],
      ],
      body:
        tripRows.length > 0
          ? tripRows
          : [
              includeRateInfo
                ? ['-', 'No billable trips in period', '-', '0', '-', '-', '-', '-', '-', 'Rs. 0.00']
                : ['-', 'No billable trips in period', '-', '0', '-', '-', '-', 'Rs. 0.00'],
            ],
      theme: 'grid',
      styles: { fontSize: 7.5, cellPadding: 2, textColor: [30, 41, 59] },
      headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontSize: 7.5 },
      columnStyles: includeRateInfo
        ? {
            3: { halign: 'right' },
            4: { halign: 'right' },
            6: { halign: 'right' },
            7: { halign: 'right' },
            8: { halign: 'right' },
            9: { halign: 'right', fontStyle: 'bold' },
          }
        : {
            3: { halign: 'right' },
            4: { halign: 'right' },
            6: { halign: 'right' },
            7: { halign: 'right', fontStyle: 'bold' },
          },
      margin: { left: 14, right: 14 },
    });

    let cursorY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 6;

    // Taxi Deductions table if present
    if (cab.deductionLines.length > 0) {
      if (cursorY > 230) {
        doc.addPage();
        cursorY = 16;
      }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      doc.setTextColor(185, 28, 28);
      doc.text('Approved Replacement Taxi Deductions (Phase 9D)', 14, cursorY);

      autoTable(doc, {
        startY: cursorY + 2,
        head: [['Date', 'Routes', 'Taxi Reg', 'Reason', 'Remarks', 'Deduction']],
        body: cab.deductionLines.map((d) => [
          d.date,
          d.routeCodes.join(', ') || '-',
          d.taxiRegNo,
          d.reason,
          d.remarks || '-',
          `-${fmtPdfInr(d.amount)}`,
        ]),
        theme: 'grid',
        styles: { fontSize: 7.5, cellPadding: 2, textColor: [30, 41, 59] },
        headStyles: { fillColor: [153, 27, 27], textColor: [255, 255, 255], fontSize: 7.5 },
        columnStyles: { 5: { halign: 'right', textColor: [185, 28, 28], fontStyle: 'bold' } },
        margin: { left: 14, right: 14 },
      });

      cursorY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 6;
    }

    if (cursorY > 225) {
      doc.addPage();
      cursorY = 16;
    }

    // Cab Formula Reconciliation Box
    const formulaRows: [string, string][] = [];
    if (cab.billingModel === 'MONTHLY_FIXED_PACKAGE') {
      formulaRows.push([
        `Monthly Fixed Package Base (${cab.minGuaranteedTrips} trips / ${cab.minGuaranteedKm} km)`,
        fmtPdfInr(cab.packageFee),
      ]);
      if (cab.extraKmCharge > 0) {
        formulaRows.push([`Extra Km Charge (${cab.extraKm.toFixed(1)} km)`, fmtPdfInr(cab.extraKmCharge)]);
      }
      if (cab.extraTripsCharge > 0) {
        formulaRows.push([`Extra Trips Charge (${cab.extraTrips} trips)`, fmtPdfInr(cab.extraTripsCharge)]);
      }
    } else {
      formulaRows.push([
        `Trip Amounts Ex-Guard (${cab.totalTrips} billable trips)`,
        fmtPdfInr(cab.tripAmountsExGuardTotal),
      ]);
    }

    formulaRows.push([
      `+ Guard Route Charges (${cab.guardRoutesCount} chargeable & boarded)`,
      fmtPdfInr(cab.guardChargesTotal),
    ]);
    formulaRows.push(['+ Other Add-ons (Cancellation / Manual)', fmtPdfInr(cab.otherAddOnsTotal)]);
    formulaRows.push(['- Penalties', `-${fmtPdfInr(cab.penaltiesTotal)}`]);
    if (cab.deductionLines.length === 0) {
      formulaRows.push(['- Approved Taxi Deductions', fmtPdfInr(0)]);
    } else {
      for (const d of cab.deductionLines) {
        formulaRows.push([
          `- Taxi Deduction: ${d.taxiRegNo} (${d.date} · ${d.reason})`,
          `-${fmtPdfInr(d.amount)}`,
        ]);
      }
    }
    formulaRows.push(['NET PAYABLE FOR CAB', fmtPdfInr(cab.netPayable)]);

    autoTable(doc, {
      startY: cursorY,
      head: [['Cab Settlement Formula Component', 'Amount']],
      body: formulaRows,
      theme: 'plain',
      styles: { fontSize: 8.5, cellPadding: 2.2, textColor: [15, 23, 42] },
      headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
      columnStyles: {
        1: { halign: 'right', fontStyle: 'bold' },
      },
      didParseCell: (hookData) => {
        if (hookData.row.index === formulaRows.length - 1) {
          hookData.cell.styles.fillColor = [15, 23, 42];
          hookData.cell.styles.textColor = [255, 255, 255];
          hookData.cell.styles.fontSize = 9.5;
          hookData.cell.styles.fontStyle = 'bold';
        }
      },
      margin: { left: 80, right: 14 },
    });
  });

  const fileName =
    statements.length === 1
      ? `CabStatement_${statements[0].vehicleRegNo}_${billingMonth}.pdf`
      : `CabStatements_${billingMonth}.pdf`;
  doc.save(fileName);
}

export async function exportCabStatementsToExcel(params: {
  billingMonth: string;
  statements: CabMonthlyStatementRecord[];
  vendorRollups: CabPartyRollupSummary[];
  subVendorRollups: CabPartyRollupSummary[];
  includeMarginColumns?: boolean;
  includeRateInfo?: boolean;
}): Promise<void> {
  const XLSX = await import('xlsx');
  const {
    billingMonth,
    statements,
    vendorRollups,
    subVendorRollups,
    includeMarginColumns = false,
    includeRateInfo = true,
  } = params;

  const summaryRows = statements.map((c) => {
    const base: Record<string, string | number> = {
      'Cab Reg No': c.vehicleRegNo,
      'Vehicle Type': c.vehicleTypeName,
      'Owner Party': c.ownerPartyName,
      'Owner Level': c.ownerPartyLevel,
      Drivers: c.drivers.join(', '),
      'Billing Model': c.billingModel === 'MONTHLY_FIXED_PACKAGE' ? 'Monthly Fixed Package' : 'Per-Trip Zone',
      'Duty Days': c.dutyDays,
      'Idle Days': c.idleDays,
      'Billable Trips': c.totalTrips,
      'GPS Km': c.totalGpsKm,
      'Trips Ex-Guard (INR)': c.tripAmountsExGuardTotal,
      'Guard Routes': c.guardRoutesCount,
      'Guard Charges (INR)': c.guardChargesTotal,
      'Add-ons (INR)': c.otherAddOnsTotal,
      'Penalties (INR)': c.penaltiesTotal,
      'Taxi Deductions (INR)': c.taxiDeductionsTotal,
      'Net Payable (INR)': c.netPayable,
      'Trips / Day': c.tripsPerDay,
      'Km / Day': c.kmPerDay,
      'Seat Utilisation %': c.seatUtilizationPct,
    };
    if (includeMarginColumns) {
      base['Client Revenue (INR)'] = c.clientRevenueTotal;
      base['Gross Margin (INR)'] = c.marginAmount;
      base['Margin %'] = c.marginPct;
    }
    return base;
  });

  const tripDetailRows = statements.flatMap((c) =>
    c.tripLines.map((t) => {
      const row: Record<string, string | number> = {
        'Cab Reg No': c.vehicleRegNo,
        'Owner Party': c.ownerPartyName,
        Date: t.date,
        'Route Code': t.routeCode,
        Shift: t.shiftTime,
        Direction: t.direction,
        Zone: t.zoneName,
        'Employees Carried': t.employeesCarried,
        'Planned Km': t.plannedKm,
        'GPS Km': t.gpsKm ?? '',
        'GPS Status': t.gpsVerification,
        'Special Case': t.specialCase,
      };
      if (includeRateInfo) {
        row['Base Rate (INR)'] = t.rateApplied;
        row['Night Charge (INR)'] = t.nightCharge;
        row['Waiting Charge (INR)'] = t.waitingCharge;
        row['Toll/Parking (INR)'] = t.tollParkingCharge;
      }
      row['Trip Ex-Guard (INR)'] = t.tripAmountExGuard;
      row['Guard Route Charge (INR)'] = t.guardRouteCharge;
      row['Add-ons (INR)'] = t.otherAddOns;
      row['Penalty (INR)'] = t.penaltyAmount;
      row['Total Trip (INR)'] = t.totalTripAmount;
      row.Note = t.note ?? '';
      return row;
    })
  );

  const deductionRows = statements.flatMap((c) =>
    c.deductionLines.map((d) => ({
      'Cab Reg No': c.vehicleRegNo,
      'Owner Party': c.ownerPartyName,
      Date: d.date,
      Routes: d.routeCodes.join(', '),
      'Replacement Taxi Reg': d.taxiRegNo,
      Reason: d.reason,
      Remarks: d.remarks,
      Status: d.status,
      'Deduction Amount (INR)': -d.amount,
    }))
  );

  const rollupRows = [...vendorRollups, ...subVendorRollups].map((r) => ({
    'Party Level': r.partyLevel === 'vendor' ? 'Vendor' : 'Sub-Vendor',
    'Party Name': r.partyName,
    Cabs: r.cabCount,
    'Duty Days': r.dutyDaysTotal,
    Trips: r.tripCount,
    'GPS Km': r.totalKm,
    'Trips Ex-Guard (INR)': r.tripsExGuardTotal,
    'Guard Routes': r.guardRoutesCount,
    'Guard Charges (INR)': r.guardChargesTotal,
    'Add-ons (INR)': r.otherAddOnsTotal,
    'Penalties (INR)': r.penaltiesTotal,
    'Taxi Deductions (INR)': r.taxiDeductionsTotal,
    'Net Payable (INR)': r.netPayable,
  }));

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(summaryRows.length ? summaryRows : [{ Notice: 'No cabs for selected filter' }]),
    'Cab Summary'
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(tripDetailRows.length ? tripDetailRows : [{ Notice: 'No trips' }]),
    'Trips By Date'
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(deductionRows.length ? deductionRows : [{ Notice: 'No deductions' }]),
    'Taxi Deductions'
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(rollupRows.length ? rollupRows : [{ Notice: 'No party rollups' }]),
    'Party Rollup'
  );

  XLSX.writeFile(wb, `CabWise_Statements_${billingMonth}.xlsx`);
}
