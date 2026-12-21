import { useMemo, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Download,
  FilePlus2,
  ImagePlus,
  Italic,
  Trash2,
  Underline,
  X
} from 'lucide-react';
import {
  buildCleanPdfBaseAndEdits,
  buildCleanPdfDownloadBytes,
  CLEAN_PAGE_PRESETS,
  FONT_STYLE_PRESETS,
  resolveCleanPageDimensions,
  type CleanLogoPosition,
  type CleanOrientation,
  type CleanPageBorder,
  type CleanPagePresetKey,
  type CleanPdfConfig,
  type CleanPdfLogoInput,
  type CleanPdfTemplate,
  type CleanSizeUnit,
  type FontStylePresetKey
} from '../lib/cleanPdfBuilder';
import { getCssFontStyle } from '../lib/fontMatcher';
import { normalizeBrowserImageFile } from '../lib/imageToPdf';
import { bytesToDataUrl, createMinimalSampleLogoPng } from '../lib/samplePdf';
import type { DocumentEdit, StandardFontFamily, TextAlign } from '../lib/types';

export interface CleanPdfOpenPayload {
  basePdfBytes: Uint8Array;
  fileName: string;
  createEditsForPage: (firstPagePlanId: string) => DocumentEdit[];
  textDefaults: {
    fontFamily: StandardFontFamily;
    bold: boolean;
    italic: boolean;
    fontSizePt: number;
    inkHex: string;
    backgroundHex: string;
    paddingPt: number;
  };
}

interface CleanPdfModalProps {
  isOpen: boolean;
  hasOpenDocument: boolean;
  onClose: () => void;
  onOpenCleanPdf: (payload: CleanPdfOpenPayload) => Promise<void>;
  onAppendCleanPdf: (bytes: Uint8Array, fileName: string) => Promise<void>;
  onNotify: (message: string) => void;
}

const PAPER_SWATCHES = [
  { hex: '#ffffff', label: 'Pure White' },
  { hex: '#fcfaf5', label: 'Warm Cream' },
  { hex: '#f8fafc', label: 'Soft Cool' },
  { hex: '#fffbeb', label: 'Classic Ivory' },
  { hex: '#111827', label: 'Dark Slate' }
];

const TEMPLATE_DEFAULTS: Record<
  CleanPdfTemplate,
  {
    label: string;
    borderStyle: CleanPageBorder;
    titleAlign: TextAlign;
    logoPosition: CleanLogoPosition;
    titleText: string;
    subtitleText: string;
    bodyText: string;
    footerText: string;
  }
> = {
  blank: {
    label: 'Blank Clean',
    borderStyle: 'none',
    titleAlign: 'left',
    logoPosition: 'left',
    titleText: '',
    subtitleText: '',
    bodyText: '',
    footerText: ''
  },
  letterhead: {
    label: 'Letterhead',
    borderStyle: 'top-bar',
    titleAlign: 'left',
    logoPosition: 'left',
    titleText: 'Your Organization Name',
    subtitleText: 'Official Document · Contact · Website',
    bodyText: 'Date: December 21, 2026\n\nWrite or edit your clean document content here.',
    footerText: 'Generated locally with localpdf · 100% crisp vector PDF'
  },
  certificate: {
    label: 'Certificate',
    borderStyle: 'double',
    titleAlign: 'center',
    logoPosition: 'center',
    titleText: 'CERTIFICATE OF ACHIEVEMENT',
    subtitleText: 'Presented proudly to',
    bodyText: 'Recipient Name\n\nFor outstanding excellence and dedication.',
    footerText: 'Authorized Signature · Date'
  },
  memo: {
    label: 'Clean Notice',
    borderStyle: 'thin',
    titleAlign: 'left',
    logoPosition: 'right',
    titleText: 'IMPORTANT NOTICE',
    subtitleText: 'Ref #DOC-2026-01',
    bodyText: 'Enter clear details, terms, or schedule items here.',
    footerText: 'Confidential · Internal Reference'
  }
};

export function CleanPdfModal({
  isOpen,
  hasOpenDocument,
  onClose,
  onOpenCleanPdf,
  onAppendCleanPdf,
  onNotify
}: CleanPdfModalProps) {
  const [template, setTemplate] = useState<CleanPdfTemplate>('letterhead');
  const [pagePreset, setPagePreset] = useState<CleanPagePresetKey>('a4');
  const [customWidth, setCustomWidth] = useState<number>(210);
  const [customHeight, setCustomHeight] = useState<number>(297);
  const [customUnit, setCustomUnit] = useState<CleanSizeUnit>('mm');
  const [orientation, setOrientation] = useState<CleanOrientation>('portrait');
  const [pageCount, setPageCount] = useState<number>(1);
  const [marginPt, setMarginPt] = useState<number>(42);
  const [backgroundHex, setBackgroundHex] = useState<string>('#ffffff');
  const [borderStyle, setBorderStyle] = useState<CleanPageBorder>('top-bar');
  const [accentHex, setAccentHex] = useState<string>('#1e3a8a');

  const [fontPreset, setFontPreset] = useState<FontStylePresetKey>('classic-serif');
  const [fontFamily, setFontFamily] = useState<StandardFontFamily>('times');
  const [titleBold, setTitleBold] = useState<boolean>(true);
  const [titleItalic, setTitleItalic] = useState<boolean>(false);
  const [titleUnderline, setTitleUnderline] = useState<boolean>(false);
  const [titleUppercase, setTitleUppercase] = useState<boolean>(false);
  const [letterSpacingPt, setLetterSpacingPt] = useState<number>(0);
  const [titleSizePt, setTitleSizePt] = useState<number>(22);
  const [bodySizePt, setBodySizePt] = useState<number>(11);
  const [inkHex, setInkHex] = useState<string>('#000000');
  const [titleAlign, setTitleAlign] = useState<TextAlign>('left');

  const [titleText, setTitleText] = useState<string>(TEMPLATE_DEFAULTS.letterhead.titleText);
  const [subtitleText, setSubtitleText] = useState<string>(TEMPLATE_DEFAULTS.letterhead.subtitleText);
  const [bodyText, setBodyText] = useState<string>(TEMPLATE_DEFAULTS.letterhead.bodyText);
  const [footerText, setFooterText] = useState<string>(TEMPLATE_DEFAULTS.letterhead.footerText);
  const [outputName, setOutputName] = useState<string>('clean-document.pdf');

  const [logo, setLogo] = useState<CleanPdfLogoInput | null>(null);
  const [logoPosition, setLogoPosition] = useState<CleanLogoPosition>('left');
  const [logoWidthPt, setLogoWidthPt] = useState<number>(56);

  const [isBuilding, setIsBuilding] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const logoInputRef = useRef<HTMLInputElement | null>(null);

  const dims = useMemo(
    () =>
      resolveCleanPageDimensions({
        pagePreset,
        customWidth,
        customHeight,
        customUnit,
        orientation
      }),
    [pagePreset, customWidth, customHeight, customUnit, orientation]
  );

  if (!isOpen) return null;

  function applyTemplate(next: CleanPdfTemplate) {
    setTemplate(next);
    const t = TEMPLATE_DEFAULTS[next];
    setBorderStyle(t.borderStyle);
    setTitleAlign(t.titleAlign);
    setLogoPosition(t.logoPosition);
    setTitleText(t.titleText);
    setSubtitleText(t.subtitleText);
    setBodyText(t.bodyText);
    setFooterText(t.footerText);
    if (next === 'certificate') {
      setOrientation('landscape');
      setTitleUppercase(true);
      setLetterSpacingPt(1.4);
      setTitleSizePt(26);
    } else if (next === 'blank') {
      setOrientation('portrait');
      setTitleUppercase(false);
      setLetterSpacingPt(0);
    }
  }

  function applyFontPreset(key: FontStylePresetKey) {
    setFontPreset(key);
    const p = FONT_STYLE_PRESETS[key];
    setFontFamily(p.family);
    setTitleBold(p.bold);
    setTitleItalic(p.italic);
    setTitleUnderline(p.underline);
    setTitleUppercase(p.uppercase);
    setLetterSpacingPt(p.letterSpacingPt);
    setInkHex(p.inkHex);
    setAccentHex(p.accentHex);
  }

  async function handleLogoUpload(file: File) {
    setErrorMsg(null);
    try {
      const norm = await normalizeBrowserImageFile(file);
      setLogo({
        name: file.name,
        bytes: norm.bytes,
        mimeType: norm.mimeType,
        previewDataUrl: norm.previewDataUrl,
        aspectRatio: norm.widthPx / Math.max(1, norm.heightPx)
      });
      if (logoPosition === 'none') {
        setLogoPosition('left');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not load logo image.');
    }
  }

  function handleUseDemoLogo() {
    const bytes = createMinimalSampleLogoPng();
    setLogo({
      name: 'brand-mark.png',
      bytes,
      mimeType: 'image/png',
      previewDataUrl: bytesToDataUrl(bytes, 'image/png'),
      aspectRatio: 1
    });
    if (logoPosition === 'none') {
      setLogoPosition('left');
    }
  }

  function buildConfig(): CleanPdfConfig {
    return {
      pagePreset,
      customWidth,
      customHeight,
      customUnit,
      orientation,
      pageCount,
      marginPt,
      backgroundHex,
      borderStyle,
      accentHex,
      template,
      fontFamily,
      titleBold,
      titleItalic,
      titleUnderline,
      titleUppercase,
      letterSpacingPt,
      titleSizePt,
      bodySizePt,
      inkHex,
      titleAlign,
      titleText,
      subtitleText,
      bodyText,
      footerText,
      logo,
      logoPosition,
      logoWidthPt
    };
  }

  function normalizedFilename(): string {
    const cleaned = (outputName || 'clean-document').trim().replace(/[\\/:*?"<>|]/g, '-');
    return cleaned.toLowerCase().endsWith('.pdf') ? cleaned : `${cleaned}.pdf`;
  }

  async function handleAction(action: 'open' | 'download' | 'append') {
    setErrorMsg(null);
    setIsBuilding(true);
    try {
      const cfg = buildConfig();
      const fileName = normalizedFilename();

      if (action === 'download') {
        const finalBytes = await buildCleanPdfDownloadBytes(cfg);
        const copy = new Uint8Array(finalBytes.byteLength);
        copy.set(finalBytes);
        const blob = new Blob([copy.buffer], { type: 'application/pdf' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        onNotify(
          `Downloaded clean PDF "${fileName}" (${Math.round(dims.widthPt)}×${Math.round(dims.heightPt)} pt) — 0 bytes uploaded`
        );
        onClose();
        return;
      }

      if (action === 'append') {
        const finalBytes = await buildCleanPdfDownloadBytes(cfg);
        await onAppendCleanPdf(finalBytes, fileName);
        onClose();
        return;
      }

      const built = await buildCleanPdfBaseAndEdits(cfg);
      await onOpenCleanPdf({
        basePdfBytes: built.basePdfBytes,
        fileName,
        createEditsForPage: built.createEditsForPage,
        textDefaults: {
          fontFamily,
          bold: false,
          italic: false,
          fontSizePt: bodySizePt,
          inkHex,
          backgroundHex,
          paddingPt: 1
        }
      });
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to create clean PDF.');
    } finally {
      setIsBuilding(false);
    }
  }

  // Live proportional preview math
  const aspect = dims.widthPt / Math.max(1, dims.heightPt);
  const previewMaxW = 240;
  const previewMaxH = 310;
  const previewW = aspect >= previewMaxW / previewMaxH ? previewMaxW : Math.round(previewMaxH * aspect);
  const previewH = Math.round(previewW / aspect);
  const previewScale = previewW / Math.max(1, dims.widthPt);
  const cssFont = getCssFontStyle(fontFamily, titleBold, titleItalic);
  const cssBodyFont = getCssFontStyle(fontFamily, false, false);

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Create Clean PDF"
    >
      <div className="modal-card modal-card-cleanpdf">
        <div className="modal-header">
          <div>
            <h2 className="modal-title">Create Clean PDF</h2>
            <p className="modal-subtitle">
              Build a crisp vector PDF from scratch with custom size, brand logo, frames, and custom font styles.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={onClose}
            aria-label="Close Clean PDF dialog"
          >
            <X size={15} />
          </button>
        </div>

        <div className="cleanpdf-body">
          {/* Left Configuration Column */}
          <div className="cleanpdf-controls">
            {errorMsg && <div className="modal-error-banner">{errorMsg}</div>}

            {/* 1. Layout Template */}
            <div className="field-group">
              <span className="field-label">Starter Layout</span>
              <div className="clean-chip-grid-4">
                {(['blank', 'letterhead', 'certificate', 'memo'] as CleanPdfTemplate[]).map((key) => (
                  <button
                    key={key}
                    type="button"
                    className={`enhance-chip ${template === key ? 'active' : ''}`}
                    onClick={() => applyTemplate(key)}
                  >
                    {TEMPLATE_DEFAULTS[key].label}
                  </button>
                ))}
              </div>
            </div>

            {/* 2. Page Size, Custom Dimensions & Orientation */}
            <div className="clean-section-box">
              <div className="field-row">
                <div className="field-group">
                  <label className="field-label" htmlFor="clean-page-preset">
                    Page Size
                  </label>
                  <select
                    id="clean-page-preset"
                    className="select"
                    value={pagePreset}
                    onChange={(e) => setPagePreset(e.target.value as CleanPagePresetKey)}
                  >
                    <option value="a4">A4 ({CLEAN_PAGE_PRESETS.a4.badge})</option>
                    <option value="letter">US Letter ({CLEAN_PAGE_PRESETS.letter.badge})</option>
                    <option value="legal">US Legal ({CLEAN_PAGE_PRESETS.legal.badge})</option>
                    <option value="a5">A5 ({CLEAN_PAGE_PRESETS.a5.badge})</option>
                    <option value="square">Square Card ({CLEAN_PAGE_PRESETS.square.badge})</option>
                    <option value="business-card">Business Card ({CLEAN_PAGE_PRESETS['business-card'].badge})</option>
                    <option value="custom">Custom Width × Height...</option>
                  </select>
                </div>

                <div className="field-group">
                  <span className="field-label">Orientation &amp; Pages</span>
                  <div style={{ display: 'flex', gap: 5 }}>
                    <button
                      type="button"
                      className={`enhance-chip ${orientation === 'portrait' ? 'active' : ''}`}
                      style={{ flex: 1 }}
                      onClick={() => setOrientation('portrait')}
                    >
                      Portrait
                    </button>
                    <button
                      type="button"
                      className={`enhance-chip ${orientation === 'landscape' ? 'active' : ''}`}
                      style={{ flex: 1 }}
                      onClick={() => setOrientation('landscape')}
                    >
                      Landscape
                    </button>
                    <input
                      type="number"
                      className="input"
                      style={{ width: 52, textAlign: 'center' }}
                      min={1}
                      max={25}
                      value={pageCount}
                      title="Number of pages"
                      aria-label="Number of pages"
                      onChange={(e) => setPageCount(Math.max(1, Math.min(25, Number(e.target.value) || 1)))}
                    />
                  </div>
                </div>
              </div>

              {pagePreset === 'custom' && (
                <div className="clean-custom-dims">
                  <div className="field-group">
                    <label className="field-label" htmlFor="clean-custom-w">
                      Width
                    </label>
                    <input
                      id="clean-custom-w"
                      type="number"
                      className="input"
                      min={1}
                      step={1}
                      value={customWidth}
                      onChange={(e) => setCustomWidth(Math.max(1, Number(e.target.value) || 100))}
                    />
                  </div>
                  <div className="field-group">
                    <label className="field-label" htmlFor="clean-custom-h">
                      Height
                    </label>
                    <input
                      id="clean-custom-h"
                      type="number"
                      className="input"
                      min={1}
                      step={1}
                      value={customHeight}
                      onChange={(e) => setCustomHeight(Math.max(1, Number(e.target.value) || 100))}
                    />
                  </div>
                  <div className="field-group">
                    <label className="field-label" htmlFor="clean-custom-unit">
                      Unit
                    </label>
                    <select
                      id="clean-custom-unit"
                      className="select"
                      value={customUnit}
                      onChange={(e) => setCustomUnit(e.target.value as CleanSizeUnit)}
                    >
                      <option value="mm">mm</option>
                      <option value="in">inches</option>
                      <option value="px">px (96 DPI)</option>
                      <option value="pt">pt (PDF)</option>
                    </select>
                  </div>
                </div>
              )}

              <div className="field-row">
                <div className="field-group">
                  <span className="field-label">Paper Background</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <input
                      type="color"
                      className="color-swatch"
                      value={backgroundHex}
                      onChange={(e) => setBackgroundHex(e.target.value)}
                    />
                    <div className="ink-swatch-row" style={{ paddingTop: 0 }}>
                      {PAPER_SWATCHES.map((sw) => (
                        <button
                          key={sw.hex}
                          type="button"
                          className={`ink-dot ${backgroundHex.toLowerCase() === sw.hex ? 'active' : ''}`}
                          style={{ background: sw.hex }}
                          title={sw.label}
                          onClick={() => {
                            setBackgroundHex(sw.hex);
                            if (sw.hex === '#111827' && inkHex === '#000000') {
                              setInkHex('#ffffff');
                            } else if (sw.hex !== '#111827' && inkHex === '#ffffff') {
                              setInkHex('#000000');
                            }
                          }}
                        />
                      ))}
                    </div>
                  </div>
                </div>

                <div className="field-group">
                  <label className="field-label" htmlFor="clean-border">
                    Page Frame &amp; Margin
                  </label>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <select
                      id="clean-border"
                      className="select"
                      value={borderStyle}
                      onChange={(e) => setBorderStyle(e.target.value as CleanPageBorder)}
                    >
                      <option value="none">No Frame</option>
                      <option value="top-bar">Accent Top Bar</option>
                      <option value="thin">Clean Border</option>
                      <option value="double">Double Official Frame</option>
                    </select>
                    <input
                      type="number"
                      className="input"
                      style={{ width: 62 }}
                      min={12}
                      max={96}
                      value={marginPt}
                      title="Margin (pt)"
                      onChange={(e) => setMarginPt(Math.max(12, Math.min(96, Number(e.target.value) || 36)))}
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* 3. Brand Logo */}
            <div className="clean-section-box">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span className="field-label">Brand Logo (Draggable in Editor)</span>
                <div style={{ display: 'flex', gap: 5 }}>
                  <button
                    type="button"
                    className="btn"
                    style={{ height: 25, fontSize: 11.5 }}
                    onClick={() => logoInputRef.current?.click()}
                  >
                    <ImagePlus size={12} />
                    <span>{logo ? 'Change Logo' : 'Upload Logo'}</span>
                  </button>
                  <button
                    type="button"
                    className="btn"
                    style={{ height: 25, fontSize: 11.5 }}
                    onClick={handleUseDemoLogo}
                  >
                    <span>Demo Mark</span>
                  </button>
                  {logo && (
                    <button
                      type="button"
                      className="btn btn-danger btn-icon"
                      style={{ height: 25, width: 25 }}
                      onClick={() => setLogo(null)}
                      title="Remove logo"
                    >
                      <Trash2 size={12} />
                    </button>
                  )}
                </div>
              </div>

              {logo && (
                <div className="field-row">
                  <div className="field-group">
                    <span className="field-label">Logo Position</span>
                    <div style={{ display: 'flex', gap: 4 }}>
                      {(['left', 'center', 'right'] as CleanLogoPosition[]).map((pos) => (
                        <button
                          key={pos}
                          type="button"
                          className={`enhance-chip ${logoPosition === pos ? 'active' : ''}`}
                          style={{ flex: 1, textTransform: 'capitalize' }}
                          onClick={() => setLogoPosition(pos)}
                        >
                          {pos}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="field-group">
                    <label className="field-label" htmlFor="clean-logo-size">
                      <span>Logo Size</span>
                      <span style={{ fontFamily: 'var(--font-mono)' }}>{logoWidthPt} pt</span>
                    </label>
                    <input
                      id="clean-logo-size"
                      type="range"
                      min={24}
                      max={140}
                      value={logoWidthPt}
                      onChange={(e) => setLogoWidthPt(Number(e.target.value))}
                    />
                  </div>
                </div>
              )}
            </div>

            {/* 4. Font Style & Typography */}
            <div className="clean-section-box">
              <div className="field-group">
                <span className="field-label">Font Style Preset</span>
                <div className="stamp-preset-chips">
                  {(Object.keys(FONT_STYLE_PRESETS) as FontStylePresetKey[]).map((key) => (
                    <button
                      key={key}
                      type="button"
                      className={`enhance-chip ${fontPreset === key ? 'active' : ''}`}
                      onClick={() => applyFontPreset(key)}
                    >
                      {FONT_STYLE_PRESETS[key].label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="field-row">
                <div className="field-group">
                  <label className="field-label" htmlFor="clean-font-family">
                    Font Family
                  </label>
                  <select
                    id="clean-font-family"
                    className="select"
                    value={fontFamily}
                    onChange={(e) => setFontFamily(e.target.value as StandardFontFamily)}
                  >
                    <option value="helvetica">Helvetica (Modern Sans)</option>
                    <option value="times">Times (Classic Serif)</option>
                    <option value="courier">Courier (Monospace)</option>
                  </select>
                </div>

                <div className="field-group">
                  <span className="field-label">Heading Style &amp; Align</span>
                  <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className={`btn btn-icon ${titleBold ? 'btn-primary' : ''}`}
                      style={{ width: 26, height: 26 }}
                      onClick={() => setTitleBold((v) => !v)}
                      title="Bold"
                    >
                      <Bold size={12} />
                    </button>
                    <button
                      type="button"
                      className={`btn btn-icon ${titleItalic ? 'btn-primary' : ''}`}
                      style={{ width: 26, height: 26 }}
                      onClick={() => setTitleItalic((v) => !v)}
                      title="Italic"
                    >
                      <Italic size={12} />
                    </button>
                    <button
                      type="button"
                      className={`btn btn-icon ${titleUnderline ? 'btn-primary' : ''}`}
                      style={{ width: 26, height: 26 }}
                      onClick={() => setTitleUnderline((v) => !v)}
                      title="Underline"
                    >
                      <Underline size={12} />
                    </button>
                    <button
                      type="button"
                      className={`btn ${titleUppercase ? 'btn-primary' : ''}`}
                      style={{ height: 26, padding: '0 6px', fontSize: 10.5, fontWeight: 700 }}
                      onClick={() => setTitleUppercase((v) => !v)}
                      title="ALL CAPS"
                    >
                      AA
                    </button>
                    <button
                      type="button"
                      className={`btn btn-icon ${titleAlign === 'left' ? 'btn-primary' : ''}`}
                      style={{ width: 26, height: 26 }}
                      onClick={() => setTitleAlign('left')}
                      title="Align Left"
                    >
                      <AlignLeft size={12} />
                    </button>
                    <button
                      type="button"
                      className={`btn btn-icon ${titleAlign === 'center' ? 'btn-primary' : ''}`}
                      style={{ width: 26, height: 26 }}
                      onClick={() => setTitleAlign('center')}
                      title="Align Center"
                    >
                      <AlignCenter size={12} />
                    </button>
                    <button
                      type="button"
                      className={`btn btn-icon ${titleAlign === 'right' ? 'btn-primary' : ''}`}
                      style={{ width: 26, height: 26 }}
                      onClick={() => setTitleAlign('right')}
                      title="Align Right"
                    >
                      <AlignRight size={12} />
                    </button>
                  </div>
                </div>
              </div>

              <div className="clean-custom-dims">
                <div className="field-group">
                  <label className="field-label" htmlFor="clean-title-size">
                    Title (pt)
                  </label>
                  <input
                    id="clean-title-size"
                    type="number"
                    className="input"
                    min={9}
                    max={64}
                    value={titleSizePt}
                    onChange={(e) => setTitleSizePt(Math.max(9, Math.min(64, Number(e.target.value) || 20)))}
                  />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="clean-body-size">
                    Body (pt)
                  </label>
                  <input
                    id="clean-body-size"
                    type="number"
                    className="input"
                    min={7}
                    max={36}
                    value={bodySizePt}
                    onChange={(e) => setBodySizePt(Math.max(7, Math.min(36, Number(e.target.value) || 11)))}
                  />
                </div>
                <div className="field-group">
                  <span className="field-label">Ink &amp; Accent</span>
                  <div style={{ display: 'flex', gap: 5 }}>
                    <input
                      type="color"
                      className="color-swatch"
                      value={inkHex}
                      title="Text Ink Color"
                      onChange={(e) => setInkHex(e.target.value)}
                    />
                    <input
                      type="color"
                      className="color-swatch"
                      value={accentHex}
                      title="Accent & Frame Color"
                      onChange={(e) => setAccentHex(e.target.value)}
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* 5. Optional Starter Content */}
            <div className="clean-section-box">
              <div className="field-row">
                <div className="field-group">
                  <label className="field-label" htmlFor="clean-title-input">
                    Header Title (optional)
                  </label>
                  <input
                    id="clean-title-input"
                    className="input"
                    value={titleText}
                    placeholder="Leave blank for pure empty sheet"
                    onChange={(e) => setTitleText(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="clean-subtitle-input">
                    Subtitle (optional)
                  </label>
                  <input
                    id="clean-subtitle-input"
                    className="input"
                    value={subtitleText}
                    placeholder="Tagline or reference"
                    onChange={(e) => setSubtitleText(e.target.value)}
                  />
                </div>
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="clean-body-input">
                  Body Text (optional — editable on canvas)
                </label>
                <textarea
                  id="clean-body-input"
                  className="textarea"
                  style={{ minHeight: 54 }}
                  value={bodyText}
                  placeholder="Optional starting body text..."
                  onChange={(e) => setBodyText(e.target.value)}
                />
              </div>

              <div className="field-row">
                <div className="field-group">
                  <label className="field-label" htmlFor="clean-footer-input">
                    Footer (optional)
                  </label>
                  <input
                    id="clean-footer-input"
                    className="input"
                    value={footerText}
                    placeholder="Footer text"
                    onChange={(e) => setFooterText(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="clean-filename-input">
                    Filename
                  </label>
                  <input
                    id="clean-filename-input"
                    className="input"
                    value={outputName}
                    onChange={(e) => setOutputName(e.target.value)}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Right Live Paper Preview Column */}
          <div className="cleanpdf-preview-pane">
            <div className="cleanpdf-preview-stage">
              <div
                className="cleanpdf-paper-mock"
                style={{
                  width: previewW,
                  height: previewH,
                  background: backgroundHex,
                  padding: Math.max(8, Math.round(marginPt * previewScale)),
                  position: 'relative',
                  border:
                    borderStyle === 'thin'
                      ? `1.5px solid ${accentHex}`
                      : borderStyle === 'double'
                        ? `3px double ${accentHex}`
                        : '1px solid rgba(0,0,0,0.12)'
                }}
              >
                {borderStyle === 'top-bar' && (
                  <div
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      right: 0,
                      height: Math.max(5, Math.round(12 * previewScale)),
                      background: accentHex
                    }}
                  />
                )}

                <div
                  style={{
                    display: 'flex',
                    flexDirection: logoPosition === 'center' ? 'column' : 'row',
                    alignItems: logoPosition === 'center' ? 'center' : 'flex-start',
                    justifyContent:
                      logoPosition === 'right'
                        ? 'space-between'
                        : logoPosition === 'center'
                          ? 'center'
                          : 'flex-start',
                    gap: 6,
                    marginTop: borderStyle === 'top-bar' ? 6 : 0
                  }}
                >
                  {logo && logoPosition !== 'none' && logoPosition !== 'right' && (
                    <img
                      src={logo.previewDataUrl}
                      alt={logo.name}
                      style={{
                        width: Math.max(14, Math.round(logoWidthPt * previewScale)),
                        height: 'auto',
                        objectFit: 'contain',
                        flexShrink: 0
                      }}
                    />
                  )}

                  <div style={{ flex: 1, textAlign: titleAlign, minWidth: 0 }}>
                    {titleText.trim() && (
                      <div
                        style={{
                          fontFamily: cssFont.fontFamily,
                          fontWeight: cssFont.fontWeight,
                          fontStyle: cssFont.fontStyle,
                          textDecoration: titleUnderline ? 'underline' : 'none',
                          textTransform: titleUppercase ? 'uppercase' : 'none',
                          letterSpacing: letterSpacingPt * previewScale,
                          fontSize: Math.max(7, titleSizePt * previewScale),
                          color: inkHex,
                          lineHeight: 1.18,
                          wordBreak: 'break-word'
                        }}
                      >
                        {titleText}
                      </div>
                    )}
                    {subtitleText.trim() && (
                      <div
                        style={{
                          fontFamily: cssBodyFont.fontFamily,
                          fontStyle: template === 'certificate' || titleItalic ? 'italic' : 'normal',
                          fontSize: Math.max(5.5, bodySizePt * 1.05 * previewScale),
                          color: accentHex,
                          marginTop: 2
                        }}
                      >
                        {subtitleText}
                      </div>
                    )}
                  </div>

                  {logo && logoPosition === 'right' && (
                    <img
                      src={logo.previewDataUrl}
                      alt={logo.name}
                      style={{
                        width: Math.max(14, Math.round(logoWidthPt * previewScale)),
                        height: 'auto',
                        objectFit: 'contain',
                        flexShrink: 0
                      }}
                    />
                  )}
                </div>

                {(template === 'letterhead' || template === 'memo') && (
                  <div
                    style={{
                      height: 1,
                      background: accentHex,
                      opacity: 0.45,
                      margin: '8px 0'
                    }}
                  />
                )}

                {bodyText.trim() && (
                  <div
                    style={{
                      fontFamily: cssBodyFont.fontFamily,
                      fontSize: Math.max(5.5, bodySizePt * previewScale),
                      color: inkHex,
                      lineHeight: 1.45,
                      whiteSpace: 'pre-wrap',
                      textAlign: template === 'certificate' ? 'center' : 'left',
                      marginTop: 6,
                      wordBreak: 'break-word'
                    }}
                  >
                    {bodyText}
                  </div>
                )}

                {footerText.trim() && (
                  <div
                    style={{
                      position: 'absolute',
                      left: 10,
                      right: 10,
                      bottom: Math.max(6, Math.round(marginPt * 0.4 * previewScale)),
                      textAlign: 'center',
                      fontFamily: cssBodyFont.fontFamily,
                      fontSize: Math.max(5, bodySizePt * 0.8 * previewScale),
                      color: inkHex,
                      opacity: 0.72
                    }}
                  >
                    {footerText}
                  </div>
                )}
              </div>
            </div>

            <div className="cleanpdf-preview-meta">
              <div>
                <strong>
                  {Math.round(dims.widthPt)} × {Math.round(dims.heightPt)} pt
                </strong>{' '}
                ({Math.round((dims.widthPt / 72) * 25.4)} × {Math.round((dims.heightPt / 72) * 25.4)} mm)
              </div>
              <div>
                {pageCount} page{pageCount === 1 ? '' : 's'} · {orientation} · 100% Vector PDF
              </div>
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
                title="Append this clean PDF to the end of your open document"
              >
                <FilePlus2 size={13} />
                <span>Append Pages</span>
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
              title="Open in localpdf editor to drag logo, edit text styles, or add stamps & signatures"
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
            if (file) await handleLogoUpload(file);
          }}
        />
      </div>
    </div>
  );
}
