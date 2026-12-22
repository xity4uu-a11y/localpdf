import { useMemo, useRef, useState } from 'react';
import {
  ArrowRightLeft,
  Download,
  FilePlus2,
  ImagePlus,
  Plus,
  Receipt,
  Save,
  Trash2,
  X
} from 'lucide-react';
import { normalizeBrowserImageFile } from '../lib/imageToPdf';
import {
  amountToWords,
  buildInvoicePdfBytes,
  calculateInvoiceTotals,
  formatMoney,
  INVOICE_CURRENCIES,
  INVOICE_DOC_TITLES,
  INVOICE_TEMPLATE_META,
  type InvoiceDiscountMode,
  type InvoiceDocType,
  type InvoiceDraft,
  type InvoiceLineItem,
  type InvoicePageFormat,
  type InvoiceStatusStamp,
  type InvoiceTaxMode,
  type InvoiceTemplateKey
} from '../lib/invoicePdfBuilder';
import { bytesToDataUrl, createMinimalSampleLogoPng } from '../lib/samplePdf';

interface InvoiceModalProps {
  isOpen: boolean;
  hasOpenDocument: boolean;
  onClose: () => void;
  onOpenGeneratedPdf: (bytes: Uint8Array, fileName: string) => Promise<void>;
  onAppendGeneratedPdf: (bytes: Uint8Array, fileName: string) => Promise<void>;
  onNotify: (message: string) => void;
}

const BUSINESS_PROFILE_KEY = 'localpdf_invoice_business_v1';

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function plusDaysIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function makeItemId(): string {
  return `li-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function loadSavedBusiness(): Partial<InvoiceDraft> {
  try {
    const raw = localStorage.getItem(BUSINESS_PROFILE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Partial<InvoiceDraft>;
  } catch {
    return {};
  }
}

function createInitialDraft(): InvoiceDraft {
  const saved = loadSavedBusiness();
  return {
    docType: 'invoice',
    template: 'swiss-minimal',
    pageFormat: 'a4',
    currencyCode: saved.currencyCode || 'USD',
    accentHex: saved.accentHex || '#0f172a',
    invoiceNumber: 'INV-2026-001',
    issueDate: todayIso(),
    dueDate: plusDaysIso(14),
    businessName: saved.businessName || 'Northwind Studio LLC',
    businessTagline: saved.businessTagline || 'Product Engineering & Design Services',
    businessTaxId: saved.businessTaxId || 'NTN / Tax ID: 42100-982144-1',
    businessAddress: saved.businessAddress || 'Suite 402, Tech Park Plaza',
    businessContact: saved.businessContact || 'billing@northwind.example · +1 (555) 210-8840',
    clientName: 'Alex Mercer',
    clientCompany: 'Vertex Global Inc.',
    clientTaxId: '',
    clientAddress: '740 Market Street, Floor 9',
    clientEmail: 'accounts@vertex.example',
    items: [
      { id: makeItemId(), description: 'Full-Stack Web Platform Architecture', quantity: 1, unitPrice: 1200, taxPct: 10 },
      { id: makeItemId(), description: 'UI/UX Design System & Responsive Components', quantity: 2, unitPrice: 450, taxPct: 10 },
      { id: makeItemId(), description: 'Deployment & Performance Optimization', quantity: 1, unitPrice: 350, taxPct: 0 }
    ],
    taxMode: 'single',
    taxLabel: 'GST / VAT',
    taxRatePct: 10,
    discountMode: 'percent',
    discountValue: 0,
    shippingFee: 0,
    amountPaid: 0,
    statusStamp: 'none',
    paymentDetails: saved.paymentDetails || 'Bank Transfer · IBAN / Account #: 0024-8841092-01',
    notes: saved.notes || 'Thank you for your business. Please reference the invoice number with payment.',
    showAmountInWords: true,
    logo: null
  };
}

export function InvoiceModal({
  isOpen,
  hasOpenDocument,
  onClose,
  onOpenGeneratedPdf,
  onAppendGeneratedPdf,
  onNotify
}: InvoiceModalProps) {
  const [draft, setDraft] = useState<InvoiceDraft>(createInitialDraft);
  const [isBuilding, setIsBuilding] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  const totals = useMemo(() => calculateInvoiceTotals(draft), [draft]);

  if (!isOpen) return null;

  function patch<K extends keyof InvoiceDraft>(key: K, value: InvoiceDraft[K]) {
    setDraft((prev) => ({ ...prev, [key]: value }));
  }

  function handleSwitchDocType(nextType: InvoiceDocType) {
    setDraft((prev) => {
      const prefixMap: Record<InvoiceDocType, string> = {
        invoice: 'INV',
        quotation: 'QTN',
        proforma: 'PRO',
        receipt: 'RCP'
      };
      const updatedNum = prev.invoiceNumber.replace(/^(INV|QTN|PRO|RCP)/i, prefixMap[nextType]);
      return {
        ...prev,
        docType: nextType,
        invoiceNumber: updatedNum,
        statusStamp: nextType === 'receipt' ? 'PAID' : nextType === 'quotation' ? 'QUOTE' : prev.statusStamp
      };
    });
  }

  function handleSaveBusinessDefaults() {
    try {
      localStorage.setItem(
        BUSINESS_PROFILE_KEY,
        JSON.stringify({
          currencyCode: draft.currencyCode,
          accentHex: draft.accentHex,
          businessName: draft.businessName,
          businessTagline: draft.businessTagline,
          businessTaxId: draft.businessTaxId,
          businessAddress: draft.businessAddress,
          businessContact: draft.businessContact,
          paymentDetails: draft.paymentDetails,
          notes: draft.notes
        })
      );
      onNotify('Saved business profile & bank details locally in browser');
    } catch {
      onNotify('Could not save profile to browser storage');
    }
  }

  function updateItem(id: string, updater: (item: InvoiceLineItem) => InvoiceLineItem) {
    setDraft((prev) => ({
      ...prev,
      items: prev.items.map((it) => (it.id === id ? updater(it) : it))
    }));
  }

  function addItem() {
    setDraft((prev) => ({
      ...prev,
      items: [
        ...prev.items,
        { id: makeItemId(), description: '', quantity: 1, unitPrice: 0, taxPct: prev.taxRatePct }
      ]
    }));
  }

  function removeItem(id: string) {
    setDraft((prev) => ({
      ...prev,
      items: prev.items.length > 1 ? prev.items.filter((it) => it.id !== id) : prev.items
    }));
  }

  async function handleLogoFile(file: File) {
    setErrorMsg(null);
    try {
      const norm = await normalizeBrowserImageFile(file);
      patch('logo', {
        name: file.name,
        bytes: norm.bytes,
        mimeType: norm.mimeType,
        previewDataUrl: norm.previewDataUrl,
        aspectRatio: norm.widthPx / Math.max(1, norm.heightPx)
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not load logo image.');
    }
  }

  function handleDemoLogo() {
    const bytes = createMinimalSampleLogoPng();
    patch('logo', {
      name: 'company-emblem.png',
      bytes,
      mimeType: 'image/png',
      previewDataUrl: bytesToDataUrl(bytes, 'image/png'),
      aspectRatio: 1
    });
  }

  async function handleAction(action: 'open' | 'download' | 'append') {
    setErrorMsg(null);
    setIsBuilding(true);
    try {
      const pdfBytes = await buildInvoicePdfBytes(draft);
      const safeNum = (draft.invoiceNumber || draft.docType).replace(/[^A-Za-z0-9_-]/g, '-');
      const fileName = `${safeNum.toLowerCase()}.pdf`;

      if (action === 'download') {
        const copy = new Uint8Array(pdfBytes.byteLength);
        copy.set(pdfBytes);
        const blob = new Blob([copy.buffer], { type: 'application/pdf' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        onNotify(`Downloaded crisp vector "${fileName}" — 0 bytes uploaded`);
        onClose();
        return;
      }

      if (action === 'append') {
        await onAppendGeneratedPdf(pdfBytes, fileName);
        onClose();
        return;
      }

      await onOpenGeneratedPdf(pdfBytes, fileName);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to build invoice PDF.');
    } finally {
      setIsBuilding(false);
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Invoice and Quotation Studio">
      <div className="modal-card modal-card-invoice">
        <div className="modal-header">
          <div>
            <h2 className="modal-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
              <Receipt size={15} />
              <span>Invoice &amp; Quotation Studio</span>
            </h2>
            <p className="modal-subtitle">
              Create GST/VAT invoices, quotations, proformas, and receipts locally — download crisp vector PDF or open in editor to sign &amp; stamp.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={onClose}
            aria-label="Close Invoice Studio"
          >
            <X size={15} />
          </button>
        </div>

        <div className="invoice-studio-body">
          {/* Left Form Column */}
          <div className="invoice-controls">
            {errorMsg && <div className="modal-error-banner">{errorMsg}</div>}

            {/* Document Mode & Template */}
            <div className="clean-section-box">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span className="field-label">Document Type</span>
                {draft.docType === 'quotation' && (
                  <button
                    type="button"
                    className="mini-text-btn"
                    onClick={() => handleSwitchDocType('invoice')}
                    title="Convert this Quotation into a formal Invoice in one click"
                  >
                    <ArrowRightLeft size={10} />
                    <span>Convert to Invoice</span>
                  </button>
                )}
              </div>
              <div className="clean-chip-grid-4">
                {(['invoice', 'quotation', 'proforma', 'receipt'] as InvoiceDocType[]).map((dt) => (
                  <button
                    key={dt}
                    type="button"
                    className={`enhance-chip ${draft.docType === dt ? 'active' : ''}`}
                    style={{ textTransform: 'capitalize' }}
                    onClick={() => handleSwitchDocType(dt)}
                  >
                    {dt}
                  </button>
                ))}
              </div>

              <span className="field-label" style={{ marginTop: 4 }}>Visual Template</span>
              <div className="clean-chip-grid-4">
                {(Object.keys(INVOICE_TEMPLATE_META) as InvoiceTemplateKey[]).map((tk) => (
                  <button
                    key={tk}
                    type="button"
                    className={`enhance-chip ${draft.template === tk ? 'active' : ''}`}
                    onClick={() => {
                      patch('template', tk);
                      patch('accentHex', INVOICE_TEMPLATE_META[tk].defaultAccent);
                    }}
                    title={INVOICE_TEMPLATE_META[tk].description}
                  >
                    {INVOICE_TEMPLATE_META[tk].label}
                  </button>
                ))}
              </div>

              <div className="clean-custom-dims">
                <div className="field-group">
                  <label className="field-label" htmlFor="inv-currency">Currency</label>
                  <select
                    id="inv-currency"
                    className="select"
                    value={draft.currencyCode}
                    onChange={(e) => patch('currencyCode', e.target.value)}
                  >
                    {INVOICE_CURRENCIES.map((c) => (
                      <option key={c.code} value={c.code}>{c.label}</option>
                    ))}
                  </select>
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="inv-format">Paper</label>
                  <select
                    id="inv-format"
                    className="select"
                    value={draft.pageFormat}
                    onChange={(e) => patch('pageFormat', e.target.value as InvoicePageFormat)}
                  >
                    <option value="a4">A4</option>
                    <option value="letter">US Letter</option>
                  </select>
                </div>
                <div className="field-group">
                  <span className="field-label">Accent &amp; Stamp</span>
                  <div style={{ display: 'flex', gap: 5 }}>
                    <input
                      type="color"
                      className="color-swatch"
                      value={draft.accentHex}
                      onChange={(e) => patch('accentHex', e.target.value)}
                      title="Brand accent color"
                    />
                    <select
                      className="select"
                      value={draft.statusStamp}
                      onChange={(e) => patch('statusStamp', e.target.value as InvoiceStatusStamp)}
                      aria-label="Status Stamp"
                    >
                      <option value="none">No Stamp</option>
                      <option value="PAID">PAID</option>
                      <option value="DRAFT">DRAFT</option>
                      <option value="QUOTE">QUOTE</option>
                      <option value="OVERDUE">OVERDUE</option>
                    </select>
                  </div>
                </div>
              </div>
            </div>

            {/* Invoice Number & Dates */}
            <div className="clean-section-box">
              <div className="clean-custom-dims">
                <div className="field-group">
                  <label className="field-label" htmlFor="inv-num">Number</label>
                  <input
                    id="inv-num"
                    className="input"
                    value={draft.invoiceNumber}
                    onChange={(e) => patch('invoiceNumber', e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="inv-date">Issue Date</label>
                  <input
                    id="inv-date"
                    type="date"
                    className="input"
                    value={draft.issueDate}
                    onChange={(e) => patch('issueDate', e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="inv-due">
                    {draft.docType === 'quotation' ? 'Valid Until' : 'Due Date'}
                  </label>
                  <input
                    id="inv-due"
                    type="date"
                    className="input"
                    value={draft.dueDate}
                    onChange={(e) => patch('dueDate', e.target.value)}
                  />
                </div>
              </div>
            </div>

            {/* Business Details & Logo */}
            <div className="clean-section-box">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
                <span className="field-label">From (Your Business &amp; Logo)</span>
                <div style={{ display: 'flex', gap: 5 }}>
                  <button
                    type="button"
                    className="btn"
                    style={{ height: 24, fontSize: 11 }}
                    onClick={() => logoInputRef.current?.click()}
                  >
                    <ImagePlus size={11} />
                    <span>{draft.logo ? 'Swap Logo' : 'Upload Logo'}</span>
                  </button>
                  <button
                    type="button"
                    className="btn"
                    style={{ height: 24, fontSize: 11 }}
                    onClick={handleDemoLogo}
                  >
                    <span>Demo</span>
                  </button>
                  {draft.logo && (
                    <button
                      type="button"
                      className="btn btn-danger btn-icon"
                      style={{ height: 24, width: 24 }}
                      onClick={() => patch('logo', null)}
                      title="Remove logo"
                    >
                      <Trash2 size={11} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn"
                    style={{ height: 24, fontSize: 11 }}
                    onClick={handleSaveBusinessDefaults}
                    title="Save your business info locally for future invoices"
                  >
                    <Save size={11} />
                    <span>Save Defaults</span>
                  </button>
                </div>
              </div>
              <div className="field-row">
                <input
                  className="input"
                  placeholder="Business / Studio Name"
                  value={draft.businessName}
                  onChange={(e) => patch('businessName', e.target.value)}
                />
                <input
                  className="input"
                  placeholder="NTN / GSTIN / VAT ID"
                  value={draft.businessTaxId}
                  onChange={(e) => patch('businessTaxId', e.target.value)}
                />
              </div>
              <div className="field-row">
                <input
                  className="input"
                  placeholder="Business Address"
                  value={draft.businessAddress}
                  onChange={(e) => patch('businessAddress', e.target.value)}
                />
                <input
                  className="input"
                  placeholder="Email / Phone / Website"
                  value={draft.businessContact}
                  onChange={(e) => patch('businessContact', e.target.value)}
                />
              </div>
            </div>

            {/* Bill To Client */}
            <div className="clean-section-box">
              <span className="field-label">Bill To (Client)</span>
              <div className="field-row">
                <input
                  className="input"
                  placeholder="Client Name"
                  value={draft.clientName}
                  onChange={(e) => patch('clientName', e.target.value)}
                />
                <input
                  className="input"
                  placeholder="Client Company"
                  value={draft.clientCompany}
                  onChange={(e) => patch('clientCompany', e.target.value)}
                />
              </div>
              <div className="field-row">
                <input
                  className="input"
                  placeholder="Client Address"
                  value={draft.clientAddress}
                  onChange={(e) => patch('clientAddress', e.target.value)}
                />
                <input
                  className="input"
                  placeholder="Client Email / Tax ID"
                  value={draft.clientEmail}
                  onChange={(e) => patch('clientEmail', e.target.value)}
                />
              </div>
            </div>

            {/* Line Items */}
            <div className="clean-section-box">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span className="field-label">Line Items ({draft.items.length})</span>
                <button type="button" className="btn" style={{ height: 24, fontSize: 11 }} onClick={addItem}>
                  <Plus size={11} />
                  <span>Add Row</span>
                </button>
              </div>
              <div className="invoice-items-list">
                <div className={`invoice-item-head ${draft.taxMode === 'per-item' ? 'with-tax' : ''}`}>
                  <span>Description</span>
                  <span>Qty</span>
                  <span>Rate</span>
                  {draft.taxMode === 'per-item' && <span>Tax %</span>}
                  <span />
                </div>
                {draft.items.map((item) => (
                  <div
                    key={item.id}
                    className={`invoice-item-row ${draft.taxMode === 'per-item' ? 'with-tax' : ''}`}
                  >
                    <input
                      className="input"
                      placeholder="Item or service description"
                      value={item.description}
                      onChange={(e) => updateItem(item.id, (prev) => ({ ...prev, description: e.target.value }))}
                    />
                    <input
                      type="number"
                      className="input"
                      min={0}
                      step={1}
                      title="Quantity"
                      value={item.quantity}
                      onChange={(e) =>
                        updateItem(item.id, (prev) => ({ ...prev, quantity: Math.max(0, Number(e.target.value) || 0) }))
                      }
                    />
                    <input
                      type="number"
                      className="input"
                      min={0}
                      step={0.01}
                      title="Unit Price"
                      value={item.unitPrice}
                      onChange={(e) =>
                        updateItem(item.id, (prev) => ({ ...prev, unitPrice: Math.max(0, Number(e.target.value) || 0) }))
                      }
                    />
                    {draft.taxMode === 'per-item' && (
                      <input
                        type="number"
                        className="input"
                        min={0}
                        max={100}
                        step={0.5}
                        title="Item Tax %"
                        value={item.taxPct}
                        onChange={(e) =>
                          updateItem(item.id, (prev) => ({ ...prev, taxPct: Math.max(0, Number(e.target.value) || 0) }))
                        }
                      />
                    )}
                    <button
                      type="button"
                      className="mini-btn danger"
                      disabled={draft.items.length <= 1}
                      onClick={() => removeItem(item.id)}
                      title="Remove item"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {/* GST / VAT Tax, Discount, Shipping & Deposit */}
            <div className="clean-section-box">
              <div className="clean-custom-dims">
                <div className="field-group">
                  <label className="field-label" htmlFor="inv-tax-mode">Tax Mode</label>
                  <select
                    id="inv-tax-mode"
                    className="select"
                    value={draft.taxMode}
                    onChange={(e) => patch('taxMode', e.target.value as InvoiceTaxMode)}
                  >
                    <option value="none">No Tax</option>
                    <option value="single">Single GST / VAT</option>
                    <option value="split-gst">Split CGST + SGST</option>
                    <option value="per-item">Per-Item Tax %</option>
                  </select>
                </div>
                {(draft.taxMode === 'single' || draft.taxMode === 'split-gst') && (
                  <>
                    <div className="field-group">
                      <label className="field-label" htmlFor="inv-tax-label">Tax Label</label>
                      <input
                        id="inv-tax-label"
                        className="input"
                        value={draft.taxLabel}
                        onChange={(e) => patch('taxLabel', e.target.value)}
                      />
                    </div>
                    <div className="field-group">
                      <label className="field-label" htmlFor="inv-tax-rate">Tax %</label>
                      <input
                        id="inv-tax-rate"
                        type="number"
                        className="input"
                        min={0}
                        max={100}
                        step={0.5}
                        value={draft.taxRatePct}
                        onChange={(e) => patch('taxRatePct', Math.max(0, Number(e.target.value) || 0))}
                      />
                    </div>
                  </>
                )}
              </div>

              <div className="clean-custom-dims">
                <div className="field-group">
                  <label className="field-label" htmlFor="inv-disc">Discount</label>
                  <div style={{ display: 'flex', gap: 4 }}>
                    <input
                      id="inv-disc"
                      type="number"
                      className="input"
                      min={0}
                      value={draft.discountValue}
                      onChange={(e) => patch('discountValue', Math.max(0, Number(e.target.value) || 0))}
                    />
                    <select
                      className="select"
                      style={{ width: 58 }}
                      value={draft.discountMode}
                      onChange={(e) => patch('discountMode', e.target.value as InvoiceDiscountMode)}
                    >
                      <option value="percent">%</option>
                      <option value="fixed">Flat</option>
                    </select>
                  </div>
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="inv-ship">Shipping</label>
                  <input
                    id="inv-ship"
                    type="number"
                    className="input"
                    min={0}
                    value={draft.shippingFee}
                    onChange={(e) => patch('shippingFee', Math.max(0, Number(e.target.value) || 0))}
                  />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="inv-paid">Paid / Deposit</label>
                  <input
                    id="inv-paid"
                    type="number"
                    className="input"
                    min={0}
                    value={draft.amountPaid}
                    onChange={(e) => patch('amountPaid', Math.max(0, Number(e.target.value) || 0))}
                  />
                </div>
              </div>

              <div className="field-row">
                <div className="field-group">
                  <label className="field-label" htmlFor="inv-pay">Bank / Payment Info</label>
                  <input
                    id="inv-pay"
                    className="input"
                    value={draft.paymentDetails}
                    onChange={(e) => patch('paymentDetails', e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="inv-notes">Terms / Notes</label>
                  <input
                    id="inv-notes"
                    className="input"
                    value={draft.notes}
                    onChange={(e) => patch('notes', e.target.value)}
                  />
                </div>
              </div>

              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={draft.showAmountInWords}
                  onChange={(e) => patch('showAmountInWords', e.target.checked)}
                />
                <span>Include automatic Amount in Words on PDF</span>
              </label>
            </div>
          </div>

          {/* Right Live Preview Column */}
          <div className="invoice-preview-pane">
            <div
              className="invoice-paper-preview"
              style={{
                fontFamily:
                  draft.template === 'executive-editorial'
                    ? '"Times New Roman", Georgia, serif'
                    : 'Helvetica, Arial, sans-serif',
                border: draft.template === 'retail-gst' ? `1.5px solid ${draft.accentHex}` : '1px solid rgba(0,0,0,0.1)'
              }}
            >
              <div
                className="invoice-preview-head"
                style={{
                  background: draft.template === 'modern-agency' ? draft.accentHex : 'transparent',
                  color: draft.template === 'modern-agency' ? '#ffffff' : '#0f172a',
                  borderTop: draft.template !== 'modern-agency' ? `4px solid ${draft.accentHex}` : 'none',
                  borderBottom: draft.template !== 'modern-agency' ? `1px solid ${draft.accentHex}` : 'none'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                  {draft.logo && (
                    <img
                      src={draft.logo.previewDataUrl}
                      alt={draft.logo.name}
                      style={{ height: 28, width: 'auto', background: '#ffffff', padding: 2, borderRadius: 2 }}
                    />
                  )}
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 12, lineHeight: 1.2 }}>
                      {draft.businessName || 'Your Business'}
                    </div>
                    {draft.businessTaxId && (
                      <div style={{ fontSize: 8.5, opacity: 0.8 }}>{draft.businessTaxId}</div>
                    )}
                  </div>
                </div>
                <div style={{ textAlign: 'right', flexShrink: 0 }}>
                  <div
                    style={{
                      fontWeight: 800,
                      fontSize: 13,
                      color: draft.template === 'modern-agency' ? '#ffffff' : draft.accentHex
                    }}
                  >
                    {INVOICE_DOC_TITLES[draft.docType]}
                  </div>
                  <div style={{ fontSize: 8.5, opacity: 0.85 }}>{draft.invoiceNumber}</div>
                  <div style={{ fontSize: 8, opacity: 0.78 }}>{draft.issueDate}</div>
                </div>
              </div>

              <div className="invoice-preview-parties">
                <div>
                  <div className="inv-prev-kicker" style={{ color: draft.accentHex }}>FROM</div>
                  <div>{draft.businessAddress}</div>
                  <div>{draft.businessContact}</div>
                </div>
                <div>
                  <div className="inv-prev-kicker" style={{ color: draft.accentHex }}>BILL TO</div>
                  <div style={{ fontWeight: 700 }}>{draft.clientName || 'Client Name'}</div>
                  <div>{draft.clientCompany}</div>
                  <div>{draft.clientEmail}</div>
                </div>
              </div>

              <table className="invoice-preview-table">
                <thead>
                  <tr
                    style={{
                      background:
                        draft.template === 'modern-agency' || draft.template === 'retail-gst'
                          ? draft.accentHex
                          : '#f1f5f9',
                      color:
                        draft.template === 'modern-agency' || draft.template === 'retail-gst'
                          ? '#ffffff'
                          : '#0f172a'
                    }}
                  >
                    <th style={{ textAlign: 'left' }}>Description</th>
                    <th style={{ textAlign: 'right' }}>Qty</th>
                    <th style={{ textAlign: 'right' }}>Total</th>
                  </tr>
                </thead>
                <tbody>
                  {draft.items.slice(0, 6).map((it) => (
                    <tr key={it.id}>
                      <td>{it.description || 'Item'}</td>
                      <td style={{ textAlign: 'right' }}>{it.quantity}</td>
                      <td style={{ textAlign: 'right', fontWeight: 600 }}>
                        {formatMoney(it.quantity * it.unitPrice, draft.currencyCode)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="invoice-preview-totals">
                <div>
                  <span>Subtotal</span>
                  <span>{formatMoney(totals.subtotal, draft.currencyCode)}</span>
                </div>
                {totals.discountAmount > 0 && (
                  <div>
                    <span>Discount</span>
                    <span>-{formatMoney(totals.discountAmount, draft.currencyCode)}</span>
                  </div>
                )}
                {totals.taxAmount > 0 && (
                  <div>
                    <span>
                      {draft.taxMode === 'split-gst'
                        ? `CGST+SGST (${draft.taxRatePct}%)`
                        : `${draft.taxLabel || 'Tax'}${draft.taxMode === 'single' ? ` (${draft.taxRatePct}%)` : ''}`}
                    </span>
                    <span>{formatMoney(totals.taxAmount, draft.currencyCode)}</span>
                  </div>
                )}
                {totals.shippingFee > 0 && (
                  <div>
                    <span>Shipping</span>
                    <span>{formatMoney(totals.shippingFee, draft.currencyCode)}</span>
                  </div>
                )}
                <div className="inv-prev-grand" style={{ background: draft.accentHex, color: '#ffffff' }}>
                  <span>TOTAL</span>
                  <span>{formatMoney(totals.grandTotal, draft.currencyCode)}</span>
                </div>
                {totals.amountPaid > 0 && (
                  <div style={{ fontWeight: 700 }}>
                    <span>Balance Due</span>
                    <span>{formatMoney(totals.balanceDue, draft.currencyCode)}</span>
                  </div>
                )}
              </div>

              {draft.showAmountInWords && (
                <div className="inv-prev-words">
                  {amountToWords(totals.grandTotal, draft.currencyCode)}
                </div>
              )}

              {draft.statusStamp !== 'none' && (
                <div className={`inv-prev-stamp stamp-${draft.statusStamp.toLowerCase()}`}>
                  {draft.statusStamp}
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="modal-footer modal-footer-wrap">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {hasOpenDocument && (
              <button
                type="button"
                className="btn"
                disabled={isBuilding}
                onClick={() => void handleAction('append')}
              >
                <FilePlus2 size={13} />
                <span>Append Page</span>
              </button>
            )}
            <button
              type="button"
              className="btn"
              disabled={isBuilding}
              onClick={() => void handleAction('download')}
            >
              <Download size={13} />
              <span>{isBuilding ? 'Building...' : 'Download PDF'}</span>
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={isBuilding}
              onClick={() => void handleAction('open')}
              title="Open generated invoice in localpdf to sign, stamp, or edit text inline"
            >
              <span>Open in Editor</span>
            </button>
          </div>
        </div>

        <input
          ref={logoInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/svg+xml,.png,.jpg,.jpeg,.webp,.svg"
          style={{ display: 'none' }}
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) await handleLogoFile(file);
          }}
        />
      </div>
    </div>
  );
}
