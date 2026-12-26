import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { CreditDebitNoteRecord, InvoiceRecord } from '../types/billing';

function fmtPdfInr(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const formatted = new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Math.abs(safe));
  return `${safe < 0 ? '-' : ''}Rs. ${formatted}`;
}

async function tryLoadLogoDataUrl(url?: string | null): Promise<string | null> {
  if (!url || !url.trim()) return null;
  if (url.startsWith('data:image/')) return url;
  try {
    const resp = await fetch(url, { mode: 'cors' });
    if (!resp.ok) return null;
    const blob = await resp.blob();
    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

export async function downloadInvoicePdf(
  invoice: InvoiceRecord,
  notes: CreditDebitNoteRecord[] = [],
  options?: { includeRateInfo?: boolean }
): Promise<void> {
  const includeRateInfo = options?.includeRateInfo !== false;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const comp = invoice.companySnapshot;
  const party = invoice.partySnapshot;

  const isClientInv = invoice.invoiceType === 'CLIENT_INVOICE';
  const docTitle = isClientInv
    ? 'TAX INVOICE'
    : invoice.invoiceType === 'VENDOR_STATEMENT'
    ? 'VENDOR PAYABLE STATEMENT'
    : 'SUB-VENDOR PAYABLE STATEMENT';

  // Top accent bar
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageWidth, 2.5, 'F');

  let leftTextX = 14;
  const logoData = await tryLoadLogoDataUrl(comp.logoUrl);
  if (logoData) {
    try {
      const fmt = logoData.includes('image/png') ? 'PNG' : 'JPEG';
      doc.addImage(logoData, fmt, 14, 10, 16, 16);
      leftTextX = 34;
    } catch {
      leftTextX = 14;
    }
  } else {
    doc.setFillColor(15, 23, 42);
    doc.roundedRect(14, 10, 13, 13, 1.5, 1.5, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    const initials = (comp.legalName || 'FO')
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() || '')
      .join('');
    doc.text(initials || 'FO', 20.5, 18.2, { align: 'center' });
    leftTextX = 31;
  }

  // Company Header
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(comp.legalName || 'FleetOps Mobility Services', leftTextX, 14.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(71, 85, 105);
  const compAddrLines = doc.splitTextToSize(comp.address || '', 92);
  doc.text(compAddrLines, leftTextX, 19);
  const afterAddrY = 19 + compAddrLines.length * 3.6;
  doc.text(
    `GSTIN: ${comp.gstin || '-'} | PAN: ${comp.pan || '-'} | State: ${comp.stateName || '-'} (${comp.stateCode || '-'})`,
    leftTextX,
    afterAddrY
  );
  doc.text(`Email: ${comp.email || '-'} | Ph: ${comp.phone || '-'}`, leftTextX, afterAddrY + 3.8);

  // Right Document Meta Block
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  doc.text(docTitle, pageWidth - 14, 14.5, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(51, 65, 85);
  const metaRows = [
    [`Doc No:`, invoice.invoiceNumber],
    [`Billing Month:`, invoice.billingMonth],
    [`Date:`, invoice.invoiceDate],
    [`Due Date:`, invoice.dueDate],
    [`Status:`, invoice.status],
    [`FY:`, invoice.financialYear],
  ];
  let metaY = 20;
  for (const [k, v] of metaRows) {
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(100, 116, 139);
    doc.text(k, pageWidth - 52, metaY);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text(String(v), pageWidth - 14, metaY, { align: 'right' });
    metaY += 4.2;
  }

  // Party & Supply Details Box
  const partyTopY = Math.max(afterAddrY + 9, metaY + 3);
  doc.setDrawColor(226, 232, 240);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(14, partyTopY, pageWidth - 28, 26, 1.5, 1.5, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(isClientInv ? 'BILL TO (CLIENT)' : 'PAYABLE PARTY (OPERATOR)', 18, partyTopY + 5.5);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text(party.partyName || invoice.partyName, 18, partyTopY + 10.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  const pAddr = doc.splitTextToSize(party.address || 'Address on record', 105);
  doc.text(pAddr.slice(0, 2), 18, partyTopY + 15);
  doc.text(
    `GSTIN: ${party.gstin || 'Unregistered / NA'} | PAN: ${party.pan || '-'} | Terms: ${
      party.paymentTerms || `${party.paymentTermsDays} Days`
    }`,
    18,
    partyTopY + 23
  );

  // Right side of party box: Supply type & metrics
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text('SUPPLY & SUMMARY', pageWidth - 18, partyTopY + 5.5, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(15, 23, 42);
  const supplierSt = comp.stateCode || '-';
  const posSt = party.stateCode || comp.stateCode || '-';
  const supplyLabel =
    invoice.supplyType === 'INTRA_STATE'
      ? `Intra-State (${supplierSt} = ${posSt}) · CGST + SGST`
      : invoice.supplyType === 'INTER_STATE'
      ? `Inter-State (${supplierSt} -> ${posSt}) · IGST`
      : 'Exempt / Zero Tax';
  doc.text(supplyLabel, pageWidth - 18, partyTopY + 10.5, { align: 'right' });
  doc.text(
    `${invoice.tripCount} Trips | ${invoice.totalKm.toFixed(1)} Km | ${invoice.cabAnnexure.length} Cabs`,
    pageWidth - 18,
    partyTopY + 15.5,
    { align: 'right' }
  );
  if (invoice.tdsApplicable) {
    doc.text(`TDS Applicable: ${invoice.tdsPct}%`, pageWidth - 18, partyTopY + 20.5, {
      align: 'right',
    });
  }

  // Grouped Line Items Table
  const lineRows = invoice.groupedLines.map((ln, idx) =>
    includeRateInfo
      ? [
          String(idx + 1),
          ln.description + (ln.remarks ? `\n${ln.remarks}` : ''),
          ln.sacCode || '996412',
          String(ln.tripCount),
          fmtPdfInr(ln.unitRate),
          fmtPdfInr(ln.amount),
        ]
      : [
          String(idx + 1),
          ln.description + (ln.lineKind === 'DEDUCTION' && ln.remarks ? `\n${ln.remarks}` : ''),
          ln.sacCode || '996412',
          String(ln.tripCount),
          fmtPdfInr(ln.amount),
        ]
  );

  autoTable(doc, {
    startY: partyTopY + 30,
    head: [
      includeRateInfo
        ? ['#', 'Service Description / Zone / Guard / Deduction', 'SAC', 'Qty/Trips', 'Rate', 'Amount']
        : ['#', 'Service Description / Zone / Guard / Deduction', 'SAC', 'Qty/Trips', 'Amount'],
    ],
    body: lineRows,
    theme: 'grid',
    styles: {
      fontSize: 8,
      cellPadding: 2.3,
      textColor: [30, 41, 59],
      lineColor: [226, 232, 240],
      lineWidth: 0.2,
    },
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 8,
    },
    columnStyles: includeRateInfo
      ? {
          0: { cellWidth: 9, halign: 'center' },
          1: { cellWidth: 'auto' },
          2: { cellWidth: 16, halign: 'center' },
          3: { cellWidth: 17, halign: 'right' },
          4: { cellWidth: 26, halign: 'right' },
          5: { cellWidth: 28, halign: 'right', fontStyle: 'bold' },
        }
      : {
          0: { cellWidth: 9, halign: 'center' },
          1: { cellWidth: 'auto' },
          2: { cellWidth: 16, halign: 'center' },
          3: { cellWidth: 18, halign: 'right' },
          4: { cellWidth: 30, halign: 'right', fontStyle: 'bold' },
        },
    margin: { left: 14, right: 14 },
  });

  // Tax Breakup & Totals Block
  const lastTableY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 150;
  let curY = lastTableY + 5;
  if (curY > 230) {
    doc.addPage();
    curY = 16;
  }

  // Left: Amount in words & Bank details
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text('AMOUNT IN WORDS', 14, curY + 4);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  const wordsLines = doc.splitTextToSize(invoice.amountInWords, 96);
  doc.text(wordsLines, 14, curY + 8.5);

  const bankY = curY + 12 + wordsLines.length * 4;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(isClientInv ? 'REMITTANCE BANK DETAILS' : 'BENEFICIARY BANK DETAILS', 14, bankY);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(51, 65, 85);
  const bHolder = isClientInv ? comp.accountHolder : party.accountHolder || party.partyName;
  const bBank = isClientInv ? comp.bankName : party.bankName || '-';
  const bAcc = isClientInv ? comp.accountNumber : party.accountNumber || '-';
  const bIfsc = isClientInv ? comp.ifsc : party.ifsc || '-';
  doc.text(`A/C Name: ${bHolder}`, 14, bankY + 4.2);
  doc.text(`Bank: ${bBank} | A/C: ${bAcc} | IFSC: ${bIfsc}`, 14, bankY + 8.4);

  // Right: Tax & Totals Table
  const summaryRows: Array<[string, string]> = [
    ['Trips Subtotal', fmtPdfInr(invoice.tripsSubtotal)],
    ['Guard Route Charges (Separate)', fmtPdfInr(invoice.guardChargesSubtotal)],
    ...(invoice.adjustmentsTotal !== 0
      ? [['Adjustments / Advances', fmtPdfInr(invoice.adjustmentsTotal)] as [string, string]]
      : []),
    ...(invoice.deductionsTotal > 0
      ? [['Approved Cab Deductions', fmtPdfInr(-invoice.deductionsTotal)] as [string, string]]
      : []),
    ['Taxable Value', fmtPdfInr(invoice.taxableSubtotal)],
  ];
  if (invoice.supplyType === 'INTRA_STATE' && invoice.gstPct > 0) {
    summaryRows.push([`CGST (${invoice.cgstPct}%)`, fmtPdfInr(invoice.cgstAmount)]);
    summaryRows.push([`SGST (${invoice.sgstPct}%)`, fmtPdfInr(invoice.sgstAmount)]);
  } else if (invoice.supplyType === 'INTER_STATE' && invoice.gstPct > 0) {
    summaryRows.push([`IGST (${invoice.igstPct}%)`, fmtPdfInr(invoice.igstAmount)]);
  }
  if (invoice.tdsApplicable && invoice.tdsAmount > 0) {
    summaryRows.push([`Less: TDS (${invoice.tdsPct}%)`, fmtPdfInr(-invoice.tdsAmount)]);
  }
  if (invoice.roundOff !== 0) {
    summaryRows.push(['Round-Off', fmtPdfInr(invoice.roundOff)]);
  }
  summaryRows.push(['GRAND TOTAL', fmtPdfInr(invoice.grandTotal)]);
  if (invoice.creditDebitAdjustmentTotal !== 0) {
    summaryRows.push(['Credit / Debit Notes', fmtPdfInr(invoice.creditDebitAdjustmentTotal)]);
    summaryRows.push(['NET PAYABLE', fmtPdfInr(invoice.netPayableAmount)]);
  }
  if (invoice.paidAmount > 0) {
    summaryRows.push(['Paid Amount', fmtPdfInr(invoice.paidAmount)]);
    summaryRows.push(['Balance Outstanding', fmtPdfInr(invoice.outstandingAmount)]);
  }

  autoTable(doc, {
    startY: curY,
    body: summaryRows,
    theme: 'plain',
    styles: {
      fontSize: 8.2,
      cellPadding: 1.4,
      textColor: [30, 41, 59],
    },
    columnStyles: {
      0: { cellWidth: 46, halign: 'left' },
      1: { cellWidth: 34, halign: 'right', fontStyle: 'bold' },
    },
    didParseCell: (data) => {
      const rawRow = Array.isArray(data.row.raw) ? (data.row.raw as unknown[]) : [];
      const label = String(rawRow[0] ?? '');
      if (label === 'GRAND TOTAL' || label === 'NET PAYABLE') {
        data.cell.styles.fillColor = [241, 245, 249];
        data.cell.styles.fontStyle = 'bold';
        data.cell.styles.fontSize = 9;
      }
    },
    margin: { left: pageWidth - 94, right: 14 },
  });

  const postSummaryY = Math.max(
    bankY + 14,
    ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? curY + 40) + 6
  );

  // Linked Credit / Debit Notes if any
  const invNotes = notes.filter((n) => n.invoiceId === invoice.id && n.status === 'Applied');
  if (invNotes.length > 0 && postSummaryY < 260) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text('APPLIED CREDIT / DEBIT NOTES', 14, postSummaryY);
    autoTable(doc, {
      startY: postSummaryY + 2,
      head: [['Note No', 'Type', 'Reason', 'Base', 'GST', 'Total Impact']],
      body: invNotes.map((n) => [
        n.noteNumber,
        n.kind === 'CREDIT_NOTE' ? 'Credit Note' : 'Debit Note',
        n.reason,
        fmtPdfInr(n.baseAmount),
        fmtPdfInr(n.cgstAmount + n.sgstAmount + n.igstAmount),
        fmtPdfInr(n.kind === 'CREDIT_NOTE' ? -n.totalAmount : n.totalAmount),
      ]),
      theme: 'grid',
      styles: { fontSize: 7.5, cellPadding: 1.8 },
      headStyles: { fillColor: [51, 65, 85], textColor: [255, 255, 255] },
      margin: { left: 14, right: 14 },
    });
  }

  // Terms & Signature
  const termsY = Math.min(
    265,
    ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? postSummaryY) + 8
  );
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text('TERMS & CONDITIONS', 14, termsY);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  const termsLines = doc.splitTextToSize(comp.termsAndConditions || '', 120);
  doc.text(termsLines.slice(0, 4), 14, termsY + 3.8);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(15, 23, 42);
  doc.text(`For ${comp.legalName}`, pageWidth - 14, termsY + 4, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text('Authorised Signatory (System Verified)', pageWidth - 14, termsY + 13, {
    align: 'right',
  });

  // Page 2+: Cab-Grouped Trip Annexure
  if (invoice.cabAnnexure.length > 0) {
    doc.addPage('a4', 'landscape');
    const landW = doc.internal.pageSize.getWidth();
    doc.setFillColor(15, 23, 42);
    doc.rect(0, 0, landW, 2.5, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(15, 23, 42);
    doc.text(
      `TRIP ANNEXURE (GROUPED BY CAB) — ${invoice.invoiceNumber}`,
      14,
      12
    );
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text(
      `Party: ${invoice.partyName} | Month: ${invoice.billingMonth} | ${invoice.tripCount} Trips | ${invoice.totalKm.toFixed(1)} Km`,
      14,
      17
    );

    const annexRows: Array<Array<string | { content: string; colSpan?: number; styles?: Record<string, unknown> }>> = [];
    for (const cab of invoice.cabAnnexure) {
      annexRows.push([
        {
          content: `CAB: ${cab.vehicleRegNo} (${cab.vehicleTypeName}) — ${cab.tripCount} trips | ${cab.totalKm.toFixed(1)} km | Gross: ${fmtPdfInr(cab.grossTotal)} | Deductions: ${fmtPdfInr(cab.deductionsTotal)} | Net Payable: ${fmtPdfInr(cab.netPayable)}`,
          colSpan: 9,
          styles: {
            fillColor: [241, 245, 249],
            fontStyle: 'bold',
            textColor: [15, 23, 42],
          },
        },
      ]);
      for (const tr of cab.trips) {
        const empPreview =
          tr.employeeNames.slice(0, 3).join(', ') +
          (tr.employeeNames.length > 3 ? ` +${tr.employeeNames.length - 3}` : '');
        annexRows.push([
          tr.date,
          `${tr.routeCode} (${tr.direction})`,
          tr.zoneName,
          empPreview || `${tr.employeeCount} emp`,
          tr.vehicleRegNo,
          `${tr.km.toFixed(1)}`,
          fmtPdfInr(tr.baseAmount),
          fmtPdfInr(tr.guardAmount + tr.extraCharges - tr.penaltyAmount),
          fmtPdfInr(tr.totalAmount),
        ]);
      }
    }

    autoTable(doc, {
      startY: 22,
      head: [['Date', 'Route', 'Zone', 'Employees', 'Cab Reg No', 'Km', 'Base', 'Guard/Extras/Pen', 'Trip Total']],
      body: annexRows,
      theme: 'grid',
      styles: { fontSize: 7.4, cellPadding: 1.8, textColor: [30, 41, 59] },
      headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontSize: 7.6 },
      columnStyles: {
        0: { cellWidth: 21 },
        1: { cellWidth: 32 },
        2: { cellWidth: 34 },
        3: { cellWidth: 'auto' },
        4: { cellWidth: 26 },
        5: { cellWidth: 15, halign: 'right' },
        6: { cellWidth: 23, halign: 'right' },
        7: { cellWidth: 28, halign: 'right' },
        8: { cellWidth: 25, halign: 'right', fontStyle: 'bold' },
      },
      margin: { left: 14, right: 14 },
    });
  }

  const safeFilename = invoice.invoiceNumber.replace(/[^A-Za-z0-9_-]+/g, '_');
  doc.save(`${safeFilename}.pdf`);
}

export async function exportInvoiceToExcel(
  invoice: InvoiceRecord,
  notes: CreditDebitNoteRecord[] = [],
  options?: { includeRateInfo?: boolean }
): Promise<void> {
  const XLSX = await import('xlsx');
  const includeRateInfo = options?.includeRateInfo !== false;
  const wb = XLSX.utils.book_new();

  // Sheet 1: Summary & Lines
  const summaryRows = [
    { Field: 'Document Number', Value: invoice.invoiceNumber },
    { Field: 'Type', Value: invoice.invoiceType },
    { Field: 'Billing Month', Value: invoice.billingMonth },
    { Field: 'Party Name', Value: invoice.partyName },
    { Field: 'Party GSTIN', Value: invoice.partySnapshot.gstin || '-' },
    { Field: 'Invoice Date', Value: invoice.invoiceDate },
    { Field: 'Due Date', Value: invoice.dueDate },
    { Field: 'Status', Value: invoice.status },
    { Field: 'Trips Subtotal', Value: invoice.tripsSubtotal },
    { Field: 'Guard Route Charges', Value: invoice.guardChargesSubtotal },
    { Field: 'Approved Deductions', Value: -invoice.deductionsTotal },
    { Field: 'Adjustments', Value: invoice.adjustmentsTotal },
    { Field: 'Taxable Subtotal', Value: invoice.taxableSubtotal },
    { Field: 'CGST', Value: invoice.cgstAmount },
    { Field: 'SGST', Value: invoice.sgstAmount },
    { Field: 'IGST', Value: invoice.igstAmount },
    { Field: 'TDS', Value: invoice.tdsAmount },
    { Field: 'Round-Off', Value: invoice.roundOff },
    { Field: 'Grand Total', Value: invoice.grandTotal },
    { Field: 'C/D Notes Impact', Value: invoice.creditDebitAdjustmentTotal },
    { Field: 'Net Payable', Value: invoice.netPayableAmount },
    { Field: 'Paid Amount', Value: invoice.paidAmount },
    { Field: 'Outstanding', Value: invoice.outstandingAmount },
    { Field: 'Amount in Words', Value: invoice.amountInWords },
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), 'Invoice Summary');

  const linesRows = invoice.groupedLines.map((ln, idx) => {
    const base: Record<string, unknown> = {
      '#': idx + 1,
      Kind: ln.lineKind,
      Description: ln.description,
      SAC: ln.sacCode || '',
      Zone: ln.zoneName || '',
      VehicleType: ln.vehicleTypeName || '',
      TripType: ln.tripType || '',
      Trips: ln.tripCount,
    };
    if (includeRateInfo) {
      base.UnitRate = ln.unitRate;
    }
    base.Amount = ln.amount;
    base.Remarks = includeRateInfo || ln.lineKind === 'DEDUCTION' ? ln.remarks || '' : '';
    return base;
  });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(linesRows), 'Grouped Lines');

  // Sheet 3: Cab-Wise Annexure
  const annexRows: Record<string, unknown>[] = [];
  for (const cab of invoice.cabAnnexure) {
    for (const tr of cab.trips) {
      const row: Record<string, unknown> = {
        CabRegNo: cab.vehicleRegNo,
        VehicleType: cab.vehicleTypeName,
        Date: tr.date,
        Route: tr.routeCode,
        Direction: tr.direction,
        Zone: tr.zoneName,
        Driver: tr.driverName || '-',
        Employees: tr.employeeNames.join(', '),
        EmployeeCount: tr.employeeCount,
        Km: tr.km,
      };
      if (includeRateInfo) {
        row.BaseAmount = tr.baseAmount;
      }
      row.GuardAmount = tr.guardAmount;
      if (includeRateInfo) {
        row.ExtraCharges = tr.extraCharges;
        row.Penalty = tr.penaltyAmount;
      }
      row.TripTotal = tr.totalAmount;
      row.Note = tr.note || (tr.servedByTaxi ? 'Served by taxi' : '');
      annexRows.push(row);
    }
    const subtotalRow: Record<string, unknown> = {
      CabRegNo: cab.vehicleRegNo,
      VehicleType: `CAB SUBTOTAL (${cab.tripCount} trips)`,
      Date: '',
      Route: '',
      Direction: '',
      Zone: '',
      Driver: '',
      Employees: '',
      EmployeeCount: '',
      Km: cab.totalKm,
    };
    if (includeRateInfo) {
      subtotalRow.BaseAmount = cab.baseTotal;
    }
    subtotalRow.GuardAmount = cab.guardTotal;
    if (includeRateInfo) {
      subtotalRow.ExtraCharges = cab.extrasTotal;
      subtotalRow.Penalty = cab.penaltyTotal;
    }
    subtotalRow.TripTotal = cab.grossTotal;
    subtotalRow.Note = `Deductions: -${cab.deductionsTotal} | Net Payable: ${cab.netPayable}`;
    annexRows.push(subtotalRow);
  }
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(annexRows), 'Cab-Wise Annexure');

  // Sheet 4: Payments & C/D Notes
  const payRows = invoice.payments.map((p) => ({
    Date: p.date,
    Amount: p.amount,
    Mode: p.mode,
    Reference: p.reference,
    RecordedBy: p.recordedByName,
    Remarks: p.remarks || '',
  }));
  const noteRows = notes
    .filter((n) => n.invoiceId === invoice.id)
    .map((n) => ({
      NoteNumber: n.noteNumber,
      Kind: n.kind,
      Reason: n.reason,
      BaseAmount: n.baseAmount,
      Tax: n.cgstAmount + n.sgstAmount + n.igstAmount,
      TotalAmount: n.totalAmount,
      Status: n.status,
    }));
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(payRows.length ? payRows : [{ Info: 'No payments recorded yet' }]),
    'Payments'
  );
  if (noteRows.length > 0) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(noteRows), 'Credit Debit Notes');
  }

  const safeFilename = invoice.invoiceNumber.replace(/[^A-Za-z0-9_-]+/g, '_');
  XLSX.writeFile(wb, `${safeFilename}.xlsx`);
}

export function buildInvoiceEmailMailtoHref(invoice: InvoiceRecord): string {
  const to = invoice.partySnapshot.email || '';
  const subject = `${invoice.invoiceType === 'CLIENT_INVOICE' ? 'Tax Invoice' : 'Payable Statement'} ${invoice.invoiceNumber} — ${invoice.billingMonth} (${invoice.partyName})`;
  const bodyLines = [
    `Dear ${invoice.partyName} Team,`,
    '',
    `Please find attached/below the summary for ${invoice.invoiceNumber} (${invoice.billingMonth}).`,
    '',
    `Invoice Date: ${invoice.invoiceDate}`,
    `Due Date: ${invoice.dueDate}`,
    `Trips: ${invoice.tripCount} | Total Km: ${invoice.totalKm.toFixed(1)} km`,
    `Taxable Value: INR ${invoice.taxableSubtotal.toFixed(2)}`,
    `Total GST: INR ${invoice.totalTaxAmount.toFixed(2)}`,
    invoice.tdsApplicable ? `TDS (${invoice.tdsPct}%): INR ${invoice.tdsAmount.toFixed(2)}` : null,
    `Net Payable: INR ${invoice.netPayableAmount.toFixed(2)} (${invoice.amountInWords})`,
    '',
    `Bank Details: ${invoice.companySnapshot.bankName} | A/C ${invoice.companySnapshot.accountNumber} | IFSC ${invoice.companySnapshot.ifsc}`,
    '',
    `(Kindly attach the downloaded PDF: ${invoice.invoiceNumber.replace(/[^A-Za-z0-9_-]+/g, '_')}.pdf)`,
    '',
    `Regards,`,
    `${invoice.companySnapshot.legalName}`,
  ].filter(Boolean);

  return `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(
    bodyLines.join('\n')
  )}`;
}
