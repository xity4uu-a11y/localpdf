import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont } from 'pdf-lib';
import { hexToRgb01 } from './fontMatcher';
import { detectImageFormat, sanitizeForWinAnsi } from './pdfEditor';
import type { CleanPdfLogoInput } from './cleanPdfBuilder';

export type InvoiceDocType = 'invoice' | 'quotation' | 'proforma' | 'receipt';
export type InvoiceTemplateKey = 'swiss-minimal' | 'executive-editorial' | 'modern-agency' | 'retail-gst';
export type InvoiceTaxMode = 'none' | 'single' | 'split-gst' | 'per-item';
export type InvoiceDiscountMode = 'percent' | 'fixed';
export type InvoiceStatusStamp = 'none' | 'PAID' | 'DRAFT' | 'QUOTE' | 'OVERDUE';
export type InvoicePageFormat = 'a4' | 'letter';

export interface InvoiceCurrencySpec {
  code: string;
  symbol: string;
  pdfSymbol: string;
  label: string;
}

export const INVOICE_CURRENCIES: InvoiceCurrencySpec[] = [
  { code: 'PKR', symbol: 'Rs', pdfSymbol: 'Rs ', label: 'PKR (Rs)' },
  { code: 'USD', symbol: '$', pdfSymbol: '$', label: 'USD ($)' },
  { code: 'EUR', symbol: '€', pdfSymbol: '€', label: 'EUR (€)' },
  { code: 'GBP', symbol: '£', pdfSymbol: '£', label: 'GBP (£)' },
  { code: 'AED', symbol: 'AED', pdfSymbol: 'AED ', label: 'AED (Dirham)' },
  { code: 'SAR', symbol: 'SAR', pdfSymbol: 'SAR ', label: 'SAR (Riyal)' },
  { code: 'INR', symbol: '₹', pdfSymbol: 'INR ', label: 'INR (Rupee)' },
  { code: 'CAD', symbol: 'CA$', pdfSymbol: 'CA$', label: 'CAD ($)' },
  { code: 'AUD', symbol: 'A$', pdfSymbol: 'A$', label: 'AUD ($)' },
  { code: 'SGD', symbol: 'S$', pdfSymbol: 'S$', label: 'SGD ($)' }
];

export interface InvoiceLineItem {
  id: string;
  description: string;
  quantity: number;
  unitPrice: number;
  taxPct: number;
}

export interface InvoiceDraft {
  docType: InvoiceDocType;
  template: InvoiceTemplateKey;
  pageFormat: InvoicePageFormat;
  currencyCode: string;
  accentHex: string;
  invoiceNumber: string;
  issueDate: string;
  dueDate: string;
  businessName: string;
  businessTagline: string;
  businessTaxId: string;
  businessAddress: string;
  businessContact: string;
  clientName: string;
  clientCompany: string;
  clientTaxId: string;
  clientAddress: string;
  clientEmail: string;
  items: InvoiceLineItem[];
  taxMode: InvoiceTaxMode;
  taxLabel: string;
  taxRatePct: number;
  discountMode: InvoiceDiscountMode;
  discountValue: number;
  shippingFee: number;
  amountPaid: number;
  statusStamp: InvoiceStatusStamp;
  paymentDetails: string;
  notes: string;
  showAmountInWords: boolean;
  logo: CleanPdfLogoInput | null;
}

export interface InvoiceTotals {
  subtotal: number;
  discountAmount: number;
  taxableSubtotal: number;
  taxAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  shippingFee: number;
  grandTotal: number;
  amountPaid: number;
  balanceDue: number;
}

export const INVOICE_DOC_TITLES: Record<InvoiceDocType, string> = {
  invoice: 'INVOICE',
  quotation: 'QUOTATION',
  proforma: 'PROFORMA INVOICE',
  receipt: 'PAYMENT RECEIPT'
};

export const INVOICE_TEMPLATE_META: Record<
  InvoiceTemplateKey,
  { label: string; description: string; defaultAccent: string }
> = {
  'swiss-minimal': {
    label: 'Swiss Minimal',
    description: 'Clean sans typography, crisp hairlines, generous whitespace.',
    defaultAccent: '#0f172a'
  },
  'executive-editorial': {
    label: 'Executive Serif',
    description: 'Classic Times serif authority with formal double header rule.',
    defaultAccent: '#1e3a8a'
  },
  'modern-agency': {
    label: 'Modern Agency',
    description: 'Bold color header bar with crisp executive summary card.',
    defaultAccent: '#0066cc'
  },
  'retail-gst': {
    label: 'Retail / GST Bill',
    description: 'Structured boxed tax invoice with NTN/GSTIN & split tax summary.',
    defaultAccent: '#15803d'
  }
};

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

export function getCurrencySpec(code: string): InvoiceCurrencySpec {
  return INVOICE_CURRENCIES.find((c) => c.code === code) ?? INVOICE_CURRENCIES[1];
}

export function formatMoney(amount: number, currencyCode: string, forPdf = false): string {
  const spec = getCurrencySpec(currencyCode);
  const safe = round2(amount);
  const formatted = Math.abs(safe).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
  const sym = forPdf ? spec.pdfSymbol : spec.symbol.length > 1 ? `${spec.symbol} ` : spec.symbol;
  return `${safe < 0 ? '-' : ''}${sym}${formatted}`;
}

/**
 * Deterministic invoice math engine supporting No Tax, Single GST/VAT,
 * Split GST (CGST + SGST 50/50), Per-Item Tax %, percent/fixed discounts,
 * shipping, and deposit/balance due.
 */
export function calculateInvoiceTotals(draft: Pick<
  InvoiceDraft,
  'items' | 'taxMode' | 'taxRatePct' | 'discountMode' | 'discountValue' | 'shippingFee' | 'amountPaid'
>): InvoiceTotals {
  let subtotal = 0;
  let perItemTaxRaw = 0;

  for (const item of draft.items) {
    const qty = Math.max(0, Number(item.quantity) || 0);
    const price = Math.max(0, Number(item.unitPrice) || 0);
    const lineTotal = qty * price;
    subtotal += lineTotal;
    if (draft.taxMode === 'per-item') {
      const rate = Math.max(0, Number(item.taxPct) || 0);
      perItemTaxRaw += lineTotal * (rate / 100);
    }
  }

  subtotal = round2(subtotal);

  const rawDiscVal = Math.max(0, Number(draft.discountValue) || 0);
  const discountAmount = round2(
    draft.discountMode === 'percent'
      ? Math.min(subtotal, subtotal * (Math.min(100, rawDiscVal) / 100))
      : Math.min(subtotal, rawDiscVal)
  );

  const taxableSubtotal = round2(Math.max(0, subtotal - discountAmount));

  let taxAmount = 0;
  if (draft.taxMode === 'single' || draft.taxMode === 'split-gst') {
    const rate = Math.max(0, Number(draft.taxRatePct) || 0);
    taxAmount = round2(taxableSubtotal * (rate / 100));
  } else if (draft.taxMode === 'per-item') {
    const discountRatio = subtotal > 0 ? taxableSubtotal / subtotal : 1;
    taxAmount = round2(perItemTaxRaw * discountRatio);
  }

  const cgstAmount = draft.taxMode === 'split-gst' ? round2(taxAmount / 2) : 0;
  const sgstAmount = draft.taxMode === 'split-gst' ? round2(taxAmount - cgstAmount) : 0;
  const shippingFee = round2(Math.max(0, Number(draft.shippingFee) || 0));
  const grandTotal = round2(taxableSubtotal + taxAmount + shippingFee);
  const amountPaid = round2(Math.max(0, Number(draft.amountPaid) || 0));
  const balanceDue = round2(Math.max(0, grandTotal - amountPaid));

  return {
    subtotal,
    discountAmount,
    taxableSubtotal,
    taxAmount,
    cgstAmount,
    sgstAmount,
    shippingFee,
    grandTotal,
    amountPaid,
    balanceDue
  };
}

const ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen'
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function chunkToWords(n: number): string {
  let out = '';
  const hundreds = Math.floor(n / 100);
  const rem = n % 100;
  if (hundreds > 0) out += `${ONES[hundreds]} Hundred`;
  if (rem > 0) {
    if (out) out += ' ';
    if (rem < 20) {
      out += ONES[rem];
    } else {
      const t = Math.floor(rem / 10);
      const o = rem % 10;
      out += o > 0 ? `${TENS[t]} ${ONES[o]}` : TENS[t];
    }
  }
  return out;
}

export function amountToWords(amount: number, currencyCode: string): string {
  const safe = Math.max(0, round2(amount));
  const whole = Math.floor(safe);
  const cents = Math.round((safe - whole) * 100);

  if (whole === 0 && cents === 0) {
    return `${currencyCode} Zero Only`;
  }

  const scales = ['', 'Thousand', 'Million', 'Billion'];
  let n = whole;
  let idx = 0;
  const parts: string[] = [];

  while (n > 0 && idx < scales.length) {
    const chunk = n % 1000;
    if (chunk > 0) {
      const words = chunkToWords(chunk);
      parts.unshift(scales[idx] ? `${words} ${scales[idx]}` : words);
    }
    n = Math.floor(n / 1000);
    idx += 1;
  }

  const mainText = parts.join(' ') || 'Zero';
  if (cents > 0) {
    return `${currencyCode} ${mainText} and ${chunkToWords(cents)}/100 Only`;
  }
  return `${currencyCode} ${mainText} Only`;
}

function toRgb(hex: string) {
  const { r, g, b } = hexToRgb01(hex);
  return rgb(r, g, b);
}

function wrapTextToLines(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const safe = sanitizeForWinAnsi(text || '').trim();
  if (!safe) return [];
  const paragraphs = safe.split(/\r?\n/);
  const lines: string[] = [];

  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push('');
      continue;
    }
    let current = words[0];
    for (let i = 1; i < words.length; i += 1) {
      const candidate = `${current} ${words[i]}`;
      if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
        current = candidate;
      } else {
        lines.push(current);
        current = words[i];
      }
    }
    lines.push(current);
  }
  return lines;
}

/**
 * Generates a razor-sharp 100% native vector Invoice / Quotation / Proforma /
 * Receipt PDF using pdf-lib. Because every text block is real native PDF text,
 * opening it inside localpdf immediately allows click-to-edit on any field,
 * plus adding drawn signatures, stamps, or merging pages.
 */
export async function buildInvoicePdfBytes(draft: InvoiceDraft): Promise<Uint8Array> {
  const totals = calculateInvoiceTotals(draft);
  const pageW = draft.pageFormat === 'letter' ? 612 : 595.28;
  const pageH = draft.pageFormat === 'letter' ? 792 : 841.89;
  const margin = 42;
  const contentW = pageW - margin * 2;

  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.setCreator('localpdf');
  doc.setProducer('localpdf Invoice & Quotation Studio (100% browser-local)');
  doc.setTitle(`${INVOICE_DOC_TITLES[draft.docType]} ${draft.invoiceNumber}`);
  doc.setCreationDate(new Date());
  doc.setModificationDate(new Date());

  const useSerif = draft.template === 'executive-editorial';
  const fontReg = await doc.embedFont(useSerif ? StandardFonts.TimesRoman : StandardFonts.Helvetica);
  const fontBold = await doc.embedFont(useSerif ? StandardFonts.TimesRomanBold : StandardFonts.HelveticaBold);
  const fontItalic = await doc.embedFont(
    useSerif ? StandardFonts.TimesRomanItalic : StandardFonts.HelveticaOblique
  );

  let page = doc.addPage([pageW, pageH]);
  const accent = toRgb(draft.accentHex || '#0f172a');
  const inkDark = rgb(0.06, 0.07, 0.09);
  const inkMuted = rgb(0.36, 0.39, 0.44);
  const ruleLight = rgb(0.86, 0.88, 0.91);
  const tintBg = rgb(0.965, 0.972, 0.982);
  const white = rgb(1, 1, 1);

  // Pure white sheet background
  page.drawRectangle({ x: 0, y: 0, width: pageW, height: pageH, color: white });

  // Template-specific header chrome
  const isModernAgency = draft.template === 'modern-agency';
  const isRetailGst = draft.template === 'retail-gst';
  let topCursor = pageH - margin;

  if (isModernAgency) {
    const headerH = 92;
    page.drawRectangle({ x: 0, y: pageH - headerH, width: pageW, height: headerH, color: accent });
    topCursor = pageH - 26;
  } else if (isRetailGst) {
    page.drawRectangle({
      x: margin - 10,
      y: margin - 10,
      width: contentW + 20,
      height: pageH - (margin - 10) * 2,
      borderColor: accent,
      borderWidth: 1.2
    });
  } else {
    // Crisp top stripe for Swiss Minimal & Executive Editorial
    page.drawRectangle({ x: 0, y: pageH - 8, width: pageW, height: 8, color: accent });
  }

  // Logo + Business Identity (Left side of header)
  let bizTextX = margin;
  let headerLowestY = topCursor - 58;

  if (draft.logo && draft.logo.bytes.length > 0) {
    const fmt = detectImageFormat(draft.logo.bytes, draft.logo.mimeType);
    const embeddedLogo =
      fmt === 'png' ? await doc.embedPng(draft.logo.bytes) : await doc.embedJpg(draft.logo.bytes);
    const maxLogoH = 44;
    const aspect = Math.max(0.25, draft.logo.aspectRatio || embeddedLogo.width / Math.max(1, embeddedLogo.height));
    const logoH = maxLogoH;
    const logoW = Math.min(110, logoH * aspect);
    const adjH = logoW / aspect;
    const logoY = topCursor - adjH;
    if (isModernAgency) {
      page.drawRectangle({
        x: margin - 3,
        y: logoY - 3,
        width: logoW + 6,
        height: adjH + 6,
        color: white
      });
    }
    page.drawImage(embeddedLogo, { x: margin, y: logoY, width: logoW, height: adjH });
    bizTextX = margin + logoW + 14;
    headerLowestY = Math.min(headerLowestY, logoY - 6);
  }

  const headerPrimaryColor = isModernAgency ? white : inkDark;
  const headerSubColor = isModernAgency ? rgb(0.88, 0.92, 0.98) : inkMuted;

  const safeBizName = sanitizeForWinAnsi(draft.businessName.trim() || 'Your Business Name');
  page.drawText(safeBizName, {
    x: bizTextX,
    y: topCursor - 14,
    size: 16,
    font: fontBold,
    color: headerPrimaryColor
  });

  let bizY = topCursor - 29;
  if (draft.businessTagline.trim()) {
    page.drawText(sanitizeForWinAnsi(draft.businessTagline.trim()), {
      x: bizTextX,
      y: bizY,
      size: 9,
      font: fontItalic,
      color: headerSubColor
    });
    bizY -= 12;
  }
  if (draft.businessTaxId.trim()) {
    page.drawText(sanitizeForWinAnsi(draft.businessTaxId.trim()), {
      x: bizTextX,
      y: bizY,
      size: 8.5,
      font: fontBold,
      color: headerSubColor
    });
    bizY -= 11;
  }

  // Right side of header: Document Type Title & Meta
  const docTitle = INVOICE_DOC_TITLES[draft.docType];
  const titleSize = docTitle.length > 10 ? 18 : 22;
  const titleW = fontBold.widthOfTextAtSize(docTitle, titleSize);
  page.drawText(docTitle, {
    x: pageW - margin - titleW,
    y: topCursor - 16,
    size: titleSize,
    font: fontBold,
    color: isModernAgency ? white : accent
  });

  const metaLines = [
    `No: ${sanitizeForWinAnsi(draft.invoiceNumber || 'INV-001')}`,
    `Date: ${sanitizeForWinAnsi(draft.issueDate || '')}`,
    draft.dueDate.trim()
      ? `${draft.docType === 'quotation' ? 'Valid Until' : 'Due Date'}: ${sanitizeForWinAnsi(draft.dueDate.trim())}`
      : ''
  ].filter(Boolean);

  let metaY = topCursor - 34;
  for (const ml of metaLines) {
    const mw = fontReg.widthOfTextAtSize(ml, 9);
    page.drawText(ml, {
      x: pageW - margin - mw,
      y: metaY,
      size: 9,
      font: fontReg,
      color: headerSubColor
    });
    metaY -= 12;
  }

  let cursorY = isModernAgency ? pageH - 112 : Math.min(headerLowestY, bizY, metaY) - 10;

  if (!isModernAgency) {
    page.drawLine({
      start: { x: margin, y: cursorY },
      end: { x: pageW - margin, y: cursorY },
      thickness: draft.template === 'executive-editorial' ? 1.5 : 0.8,
      color: accent
    });
    if (draft.template === 'executive-editorial') {
      page.drawLine({
        start: { x: margin, y: cursorY - 3 },
        end: { x: pageW - margin, y: cursorY - 3 },
        thickness: 0.5,
        color: accent
      });
    }
    cursorY -= 20;
  }

  // Two-column From / Bill To section
  const colMid = margin + contentW * 0.52;
  const sectionStartY = cursorY;

  page.drawText('FROM', { x: margin, y: sectionStartY, size: 8, font: fontBold, color: accent });
  let fromY = sectionStartY - 13;
  const fromLines = [
    ...wrapTextToLines(draft.businessAddress, fontReg, 9, contentW * 0.46),
    ...wrapTextToLines(draft.businessContact, fontReg, 9, contentW * 0.46)
  ];
  for (const line of fromLines.slice(0, 5)) {
    page.drawText(line, { x: margin, y: fromY, size: 9, font: fontReg, color: inkMuted });
    fromY -= 12;
  }

  page.drawText(draft.docType === 'receipt' ? 'RECEIVED FROM' : 'BILL TO', {
    x: colMid,
    y: sectionStartY,
    size: 8,
    font: fontBold,
    color: accent
  });
  let toY = sectionStartY - 13;
  if (draft.clientName.trim()) {
    page.drawText(sanitizeForWinAnsi(draft.clientName.trim()), {
      x: colMid,
      y: toY,
      size: 10.5,
      font: fontBold,
      color: inkDark
    });
    toY -= 13;
  }
  const clientExtra = [
    draft.clientCompany.trim(),
    draft.clientTaxId.trim(),
    ...wrapTextToLines(draft.clientAddress, fontReg, 9, contentW * 0.46),
    draft.clientEmail.trim()
  ].filter(Boolean);
  for (const line of clientExtra.slice(0, 5)) {
    page.drawText(sanitizeForWinAnsi(line), {
      x: colMid,
      y: toY,
      size: 9,
      font: fontReg,
      color: inkMuted
    });
    toY -= 12;
  }

  cursorY = Math.min(fromY, toY) - 16;

  // Line Items Table
  const showTaxCol = draft.taxMode === 'per-item';
  const descColW = showTaxCol ? contentW * 0.44 : contentW * 0.52;
  const qtyColX = margin + descColW;
  const qtyColW = contentW * 0.1;
  const rateColX = qtyColX + qtyColW;
  const rateColW = contentW * 0.18;
  const taxColX = rateColX + rateColW;
  const taxColW = showTaxCol ? contentW * 0.08 : 0;
  const amtColX = taxColX + taxColW;
  const amtColW = pageW - margin - amtColX;

  const drawRight = (txt: string, rightX: number, y: number, size: number, font: PDFFont, color = inkDark) => {
    const safe = sanitizeForWinAnsi(txt);
    const w = font.widthOfTextAtSize(safe, size);
    page.drawText(safe, { x: rightX - w, y, size, font, color });
  };

  // Table header drawer (reused automatically if invoice overflows to Page 2+)
  const thHeight = 24;
  const drawTableHeader = (yTop: number) => {
    page.drawRectangle({
      x: margin,
      y: yTop - thHeight,
      width: contentW,
      height: thHeight,
      color: isRetailGst || isModernAgency ? accent : tintBg,
      borderColor: ruleLight,
      borderWidth: isRetailGst ? 0.8 : 0
    });
    const thTextColor = isRetailGst || isModernAgency ? white : inkDark;
    const thTextY = yTop - 15.5;
    page.drawText('DESCRIPTION', { x: margin + 8, y: thTextY, size: 8.5, font: fontBold, color: thTextColor });
    drawRight('QTY', qtyColX + qtyColW - 6, thTextY, 8.5, fontBold, thTextColor);
    drawRight('RATE', rateColX + rateColW - 6, thTextY, 8.5, fontBold, thTextColor);
    if (showTaxCol) {
      drawRight('TAX', taxColX + taxColW - 4, thTextY, 8.5, fontBold, thTextColor);
    }
    drawRight('AMOUNT', amtColX + amtColW - 8, thTextY, 8.5, fontBold, thTextColor);
    return yTop - thHeight;
  };

  const addContinuationPage = () => {
    page = doc.addPage([pageW, pageH]);
    page.drawRectangle({ x: 0, y: 0, width: pageW, height: pageH, color: white });
    page.drawRectangle({ x: 0, y: pageH - 6, width: pageW, height: 6, color: accent });
    if (isRetailGst) {
      page.drawRectangle({
        x: margin - 10,
        y: margin - 10,
        width: contentW + 20,
        height: pageH - (margin - 10) * 2,
        borderColor: accent,
        borderWidth: 1.2
      });
    }
    page.drawText(
      sanitizeForWinAnsi(`${INVOICE_DOC_TITLES[draft.docType]} ${draft.invoiceNumber} (Continued)`),
      { x: margin, y: pageH - margin + 6, size: 9, font: fontBold, color: inkMuted }
    );
    return drawTableHeader(pageH - margin - 10);
  };

  cursorY = drawTableHeader(cursorY);

  const validItems = draft.items.length > 0 ? draft.items : [{ id: 'empty', description: 'Service / Item', quantity: 1, unitPrice: 0, taxPct: 0 }];

  validItems.forEach((item, idx) => {
    const descLines = wrapTextToLines(item.description || 'Line item', fontReg, 9.5, descColW - 14);
    const rowLines = Math.max(1, Math.min(3, descLines.length));
    const rowH = Math.max(24, rowLines * 12.5 + 10);

    if (cursorY - rowH < 72) {
      cursorY = addContinuationPage();
    }

    if (idx % 2 === 1 && !isRetailGst) {
      page.drawRectangle({
        x: margin,
        y: cursorY - rowH,
        width: contentW,
        height: rowH,
        color: rgb(0.985, 0.987, 0.992)
      });
    }

    if (isRetailGst) {
      page.drawRectangle({
        x: margin,
        y: cursorY - rowH,
        width: contentW,
        height: rowH,
        borderColor: ruleLight,
        borderWidth: 0.6
      });
    } else {
      page.drawLine({
        start: { x: margin, y: cursorY - rowH },
        end: { x: pageW - margin, y: cursorY - rowH },
        thickness: 0.5,
        color: ruleLight
      });
    }

    const baseTextY = cursorY - 15;
    descLines.slice(0, 3).forEach((dl, lIdx) => {
      page.drawText(dl, {
        x: margin + 8,
        y: baseTextY - lIdx * 12,
        size: 9.5,
        font: lIdx === 0 ? fontBold : fontReg,
        color: inkDark
      });
    });

    const lineAmt = round2((Number(item.quantity) || 0) * (Number(item.unitPrice) || 0));
    drawRight(String(item.quantity || 0), qtyColX + qtyColW - 6, baseTextY, 9.5, fontReg, inkDark);
    drawRight(formatMoney(item.unitPrice, draft.currencyCode, true), rateColX + rateColW - 6, baseTextY, 9.5, fontReg, inkDark);
    if (showTaxCol) {
      drawRight(`${item.taxPct || 0}%`, taxColX + taxColW - 4, baseTextY, 9, fontReg, inkMuted);
    }
    drawRight(formatMoney(lineAmt, draft.currencyCode, true), amtColX + amtColW - 8, baseTextY, 9.5, fontBold, inkDark);

    cursorY -= rowH;
  });

  if (cursorY < 185) {
    page = doc.addPage([pageW, pageH]);
    page.drawRectangle({ x: 0, y: 0, width: pageW, height: pageH, color: white });
    page.drawRectangle({ x: 0, y: pageH - 6, width: pageW, height: 6, color: accent });
    cursorY = pageH - margin - 12;
  } else {
    cursorY -= 16;
  }

  // Totals Block (Right aligned) + Payment / Amount in Words (Left side)
  const summaryW = 220;
  const summaryX = pageW - margin - summaryW;
  let sumY = cursorY;

  const drawSummaryRow = (label: string, val: string, bold = false, highlight = false) => {
    if (highlight) {
      page.drawRectangle({
        x: summaryX - 6,
        y: sumY - 6,
        width: summaryW + 6,
        height: 22,
        color: accent
      });
      page.drawText(sanitizeForWinAnsi(label), {
        x: summaryX,
        y: sumY + 1,
        size: 10.5,
        font: fontBold,
        color: white
      });
      drawRight(val, pageW - margin - 4, sumY + 1, 10.5, fontBold, white);
      sumY -= 26;
      return;
    }
    page.drawText(sanitizeForWinAnsi(label), {
      x: summaryX,
      y: sumY,
      size: bold ? 10 : 9.2,
      font: bold ? fontBold : fontReg,
      color: bold ? inkDark : inkMuted
    });
    drawRight(val, pageW - margin - 4, sumY, bold ? 10 : 9.2, bold ? fontBold : fontReg, inkDark);
    sumY -= 16;
  };

  drawSummaryRow('Subtotal', formatMoney(totals.subtotal, draft.currencyCode, true));
  if (totals.discountAmount > 0) {
    const discLbl =
      draft.discountMode === 'percent' ? `Discount (${draft.discountValue}%)` : 'Discount';
    drawSummaryRow(discLbl, `-${formatMoney(totals.discountAmount, draft.currencyCode, true)}`);
  }
  if (draft.taxMode === 'single' && totals.taxAmount > 0) {
    drawSummaryRow(
      `${draft.taxLabel || 'GST / Tax'} (${draft.taxRatePct}%)`,
      formatMoney(totals.taxAmount, draft.currencyCode, true)
    );
  } else if (draft.taxMode === 'split-gst' && totals.taxAmount > 0) {
    const half = round2(draft.taxRatePct / 2);
    drawSummaryRow(`CGST (${half}%)`, formatMoney(totals.cgstAmount, draft.currencyCode, true));
    drawSummaryRow(`SGST (${half}%)`, formatMoney(totals.sgstAmount, draft.currencyCode, true));
  } else if (draft.taxMode === 'per-item' && totals.taxAmount > 0) {
    drawSummaryRow(`${draft.taxLabel || 'Item Tax'}`, formatMoney(totals.taxAmount, draft.currencyCode, true));
  }
  if (totals.shippingFee > 0) {
    drawSummaryRow('Shipping / Handling', formatMoney(totals.shippingFee, draft.currencyCode, true));
  }

  sumY -= 2;
  drawSummaryRow('TOTAL', formatMoney(totals.grandTotal, draft.currencyCode, true), true, true);

  if (totals.amountPaid > 0) {
    drawSummaryRow('Amount Paid / Deposit', `-${formatMoney(totals.amountPaid, draft.currencyCode, true)}`);
    drawSummaryRow('BALANCE DUE', formatMoney(totals.balanceDue, draft.currencyCode, true), true);
  }

  // Left block alongside totals: Amount in Words + Payment Details + Notes
  let leftY = cursorY;
  const leftMaxW = contentW - summaryW - 24;

  if (draft.showAmountInWords) {
    page.drawText('AMOUNT IN WORDS', { x: margin, y: leftY, size: 7.5, font: fontBold, color: accent });
    leftY -= 12;
    const wordLines = wrapTextToLines(amountToWords(totals.grandTotal, draft.currencyCode), fontItalic, 8.8, leftMaxW);
    for (const wl of wordLines.slice(0, 3)) {
      page.drawText(wl, { x: margin, y: leftY, size: 8.8, font: fontItalic, color: inkDark });
      leftY -= 11;
    }
    leftY -= 8;
  }

  if (draft.paymentDetails.trim()) {
    page.drawText('PAYMENT DETAILS', { x: margin, y: leftY, size: 7.5, font: fontBold, color: accent });
    leftY -= 12;
    const payLines = wrapTextToLines(draft.paymentDetails, fontReg, 8.6, leftMaxW);
    for (const pl of payLines.slice(0, 5)) {
      page.drawText(pl, { x: margin, y: leftY, size: 8.6, font: fontReg, color: inkMuted });
      leftY -= 11.5;
    }
    leftY -= 6;
  }

  if (draft.notes.trim()) {
    page.drawText('NOTES & TERMS', { x: margin, y: leftY, size: 7.5, font: fontBold, color: accent });
    leftY -= 12;
    const noteLines = wrapTextToLines(draft.notes, fontReg, 8.5, leftMaxW);
    for (const nl of noteLines.slice(0, 4)) {
      page.drawText(nl, { x: margin, y: leftY, size: 8.5, font: fontReg, color: inkMuted });
      leftY -= 11;
    }
  }

  // Optional Crisp Vector Status Stamp (PAID / DRAFT / QUOTE / OVERDUE)
  if (draft.statusStamp !== 'none') {
    const stampColor =
      draft.statusStamp === 'PAID'
        ? rgb(0.08, 0.5, 0.24)
        : draft.statusStamp === 'OVERDUE'
          ? rgb(0.73, 0.11, 0.11)
          : draft.statusStamp === 'QUOTE'
            ? rgb(0.11, 0.31, 0.85)
            : rgb(0.42, 0.45, 0.5);

    const sw = 124;
    const sh = 38;
    const sx = margin + 12;
    const sy = Math.max(76, Math.min(leftY - 46, sumY + 4));
    const angle = 10;
    page.drawRectangle({
      x: sx,
      y: sy,
      width: sw,
      height: sh,
      borderColor: stampColor,
      borderWidth: 2.2,
      rotate: degrees(angle),
      borderOpacity: 0.82
    });
    const stText = draft.statusStamp;
    const stW = fontBold.widthOfTextAtSize(stText, 16);
    page.drawText(stText, {
      x: sx + (sw - stW) / 2 + 2,
      y: sy + 13,
      size: 16,
      font: fontBold,
      color: stampColor,
      rotate: degrees(angle),
      opacity: 0.85
    });
  }

  // Clean bottom footer line
  page.drawLine({
    start: { x: margin, y: 46 },
    end: { x: pageW - margin, y: 46 },
    thickness: 0.5,
    color: ruleLight
  });
  const footerNote = `${safeBizName} · Generated locally with localpdf (0 bytes uploaded)`;
  const fw = fontReg.widthOfTextAtSize(footerNote, 8);
  page.drawText(footerNote, {
    x: (pageW - fw) / 2,
    y: 32,
    size: 8,
    font: fontReg,
    color: inkMuted
  });

  return doc.save();
}
