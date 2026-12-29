import { useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Brain,
  Italic,
  Layers,
  PenTool,
  RefreshCw,
  RotateCcw,
  ScanText,
  Sparkles,
  Stamp,
  Trash2,
  Underline,
  Upload
} from 'lucide-react';
import { FONT_STYLE_PRESETS, type FontStylePresetKey } from '../lib/cleanPdfBuilder';
import { ENHANCE_PRESETS, isEnhancementActive } from '../lib/documentEnhancer';
import {
  EXTENDED_FONT_CATALOG,
  toStandardFontFallback
} from '../lib/fontStyleBrain';
import { BUNDLED_PLUGINS } from '../lib/presets';
import { STAMP_PRESETS } from './StampModal';
import type {
  BackgroundPatchMode,
  DocumentEdit,
  EnhancePreset,
  ExtendedFontFamily,
  PageEnhanceSettings,
  PluginManifest,
  PluginPresetAction,
  StampStyle,
  StandardFontFamily
} from '../lib/types';

const CRISP_INK_SWATCHES = [
  { hex: '#000000', label: 'Pure Print Black' },
  { hex: '#111827', label: 'Deep Ink Charcoal' },
  { hex: '#1e3a8a', label: 'Official Navy' },
  { hex: '#b91c1c', label: 'Crimson Red' },
  { hex: '#15803d', label: 'Forest Green' },
  { hex: '#ffffff', label: 'Crisp White' }
];

interface InspectorPanelProps {
  hasDocument: boolean;
  totalPages: number;
  pageEdits: DocumentEdit[];
  selectedEdit: DocumentEdit | null;
  activePageEnhance: PageEnhanceSettings;
  detectedTextCount: number;
  detectedTextSource: 'pdf' | 'ocr' | 'none';
  isOcrRunning: boolean;
  ocrStatus: string;
  ocrProgress: number;
  customFonts: string[];
  isRegionInspecting: boolean;
  onSelectEdit: (editId: string | null) => void;
  onUpdateEdit: (editId: string, updater: (edit: DocumentEdit) => DocumentEdit) => void;
  onDeleteEdit: (editId: string) => void;
  onReplaceImageFile: (editId: string) => void;
  onSwapWithDemoLogo: (editId: string) => void;
  onEditStamp: (editId: string) => void;
  onEditSignature: (editId: string) => void;
  onUpdatePageEnhance: (next: PageEnhanceSettings) => void;
  onApplyEnhanceToAllPages: () => void;
  onRunOcr: () => void;
  onReinspectEdit: (editId: string) => void;
  onUploadCustomFont: (file: File, targetEditId?: string) => void;
  onApplyPluginDefaults: (plugin: PluginManifest) => void;
  onTriggerPresetAction: (plugin: PluginManifest, action: PluginPresetAction) => void;
}

function summarizeEdit(edit: DocumentEdit): { label: string; kindTag: string } {
  switch (edit.kind) {
    case 'replace-text':
      return { label: edit.text || '(Empty replacement)', kindTag: 'TEXT' };
    case 'add-text':
      return { label: edit.text || '(New text)', kindTag: 'NEW' };
    case 'image':
      return { label: edit.name || 'Image', kindTag: 'LOGO' };
    case 'shape':
      return {
        label:
          edit.shapeType === 'whiteout'
            ? 'Whiteout Patch'
            : edit.shapeType === 'line'
              ? 'Divider Line'
              : 'Rectangle',
        kindTag: 'BOX'
      };
    case 'stamp':
      return {
        label: edit.mode === 'image' ? edit.imageName || 'Image Stamp' : edit.text || 'Stamp',
        kindTag: 'STAMP'
      };
    case 'signature':
      return {
        label:
          edit.mode === 'drawn'
            ? 'Drawn Signature'
            : edit.mode === 'image'
              ? edit.imageName || 'Image Signature'
              : edit.typedText || 'Signature',
        kindTag: 'SIGN'
      };
  }
}

export function InspectorPanel({
  hasDocument,
  totalPages,
  pageEdits,
  selectedEdit,
  activePageEnhance,
  detectedTextCount,
  detectedTextSource,
  isOcrRunning,
  ocrStatus,
  ocrProgress,
  customFonts,
  isRegionInspecting,
  onSelectEdit,
  onUpdateEdit,
  onDeleteEdit,
  onReplaceImageFile,
  onSwapWithDemoLogo,
  onEditStamp,
  onEditSignature,
  onUpdatePageEnhance,
  onApplyEnhanceToAllPages,
  onRunOcr,
  onReinspectEdit,
  onUploadCustomFont,
  onApplyPluginDefaults,
  onTriggerPresetAction
}: InspectorPanelProps) {
  const [tab, setTab] = useState<'inspector' | 'presets'>('inspector');
  const fontUploadInputRef = useRef<HTMLInputElement | null>(null);
  const enhancedActive = isEnhancementActive(activePageEnhance);

  return (
    <aside className="inspector" aria-label="Properties and presets">
      <div className="inspector-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'inspector'}
          className={`inspector-tab ${tab === 'inspector' ? 'active' : ''}`}
          onClick={() => setTab('inspector')}
        >
          Inspector
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'presets'}
          className={`inspector-tab ${tab === 'presets' ? 'active' : ''}`}
          onClick={() => setTab('presets')}
        >
          Presets ({BUNDLED_PLUGINS.length})
        </button>
      </div>

      {tab === 'inspector' ? (
        <div className="inspector-scroll">
          {!hasDocument ? (
            <div className="section-card">
              <p className="section-title">No Document Loaded</p>
              <p className="preset-desc">
                Open any local PDF or load the built-in Invoice &amp; Resume sample to inspect
                detected fonts, replace text, swap logos, and export cleanly.
              </p>
            </div>
          ) : selectedEdit ? (
            <div className="section-card">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <p className="section-title">
                  {selectedEdit.kind === 'replace-text'
                    ? 'Replace Existing Text'
                    : selectedEdit.kind === 'add-text'
                      ? 'Text Block'
                      : selectedEdit.kind === 'image'
                        ? 'Logo / Image'
                        : selectedEdit.kind === 'shape'
                          ? 'Whiteout / Shape'
                          : selectedEdit.kind === 'stamp'
                            ? 'Stamp'
                            : 'Signature'}
                </p>
                <button
                  type="button"
                  className="btn btn-danger btn-icon"
                  onClick={() => onDeleteEdit(selectedEdit.id)}
                  title="Delete selected edit"
                  aria-label="Delete selected edit"
                >
                  <Trash2 size={14} />
                </button>
              </div>

              {(selectedEdit.kind === 'replace-text' || selectedEdit.kind === 'add-text') && (
                <>
                  {selectedEdit.kind === 'replace-text' && (
                    selectedEdit.styleAnalysis ? (
                      <div className="brain-card">
                        <div className="brain-card-head">
                          <span className="brain-title">
                            <Brain size={12} />
                            <span>Font &amp; Style Brain</span>
                          </span>
                          <span className="brain-era-pill">
                            {selectedEdit.styleAnalysis.era} · {selectedEdit.styleAnalysis.confidencePct}%
                          </span>
                        </div>
                        <p className="brain-summary">{selectedEdit.styleAnalysis.summary}</p>
                        <div className="brain-metrics">
                          <span className="brain-metric-chip">
                            <span
                              className="brain-color-dot"
                              style={{ background: selectedEdit.styleAnalysis.exactInkHex }}
                            />
                            Ink {selectedEdit.styleAnalysis.exactInkHex}
                          </span>
                          <span className="brain-metric-chip">
                            <span
                              className="brain-color-dot"
                              style={{ background: selectedEdit.styleAnalysis.bgHex }}
                            />
                            BG {selectedEdit.styleAnalysis.bgPatchMode}
                          </span>
                          <span className="brain-metric-chip">
                            W{selectedEdit.styleAnalysis.fontWeight}
                            {selectedEdit.styleAnalysis.italic ? ' · Italic' : ''}
                          </span>
                        </div>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            className="mini-text-btn"
                            disabled={isRegionInspecting}
                            onClick={() => onReinspectEdit(selectedEdit.id)}
                            title="Re-analyze original pixels & run instant region OCR"
                          >
                            <RefreshCw size={10} />
                            <span>{isRegionInspecting ? 'Inspecting...' : 'Re-Inspect Region'}</span>
                          </button>
                          <button
                            type="button"
                            className="mini-text-btn"
                            onClick={() => {
                              const sa = selectedEdit.styleAnalysis;
                              if (!sa) return;
                              onUpdateEdit(selectedEdit.id, (prev) =>
                                prev.kind === 'replace-text'
                                  ? {
                                      ...prev,
                                      visualFontFamily: sa.recommendedFont,
                                      fontFamily: sa.standardFallback,
                                      customFontName: undefined,
                                      bold: sa.bold,
                                      fontWeight: sa.fontWeight,
                                      italic: sa.italic,
                                      colorHex: sa.exactInkHex,
                                      backgroundHex: sa.bgHex,
                                      bgTopHex: sa.bgTopHex,
                                      bgBottomHex: sa.bgBottomHex,
                                      bgPatchMode: sa.bgPatchMode,
                                      inkOpacity: sa.inkOpacity,
                                      naturalSoftnessPx: sa.naturalSoftnessPx,
                                      grainAmount: sa.grainAmount
                                    }
                                  : prev
                              );
                            }}
                            title="Reset back to exact pixel-matched font, ink & vintage blend"
                          >
                            <span>Apply Exact Match</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                        <div className="detected-badge" title="Matched from document descriptor">
                          Detected: {selectedEdit.detectedFontLabel}
                        </div>
                        <button
                          type="button"
                          className="mini-text-btn"
                          disabled={isRegionInspecting}
                          onClick={() => onReinspectEdit(selectedEdit.id)}
                        >
                          <Brain size={10} />
                          <span>{isRegionInspecting ? '...' : 'Inspect'}</span>
                        </button>
                      </div>
                    )
                  )}

                  <div className="field-group">
                    <label className="field-label" htmlFor="inspector-text-content">
                      Text Content
                    </label>
                    <textarea
                      id="inspector-text-content"
                      className="textarea"
                      value={selectedEdit.text}
                      onChange={(e) =>
                        onUpdateEdit(selectedEdit.id, (prev) =>
                          prev.kind === 'replace-text' || prev.kind === 'add-text'
                            ? { ...prev, text: e.target.value }
                            : prev
                        )
                      }
                    />
                  </div>

                  <div className="field-group">
                    <span className="field-label">Quick Font Style</span>
                    <div className="inspector-chip-wrap">
                      {(['modern-sans', 'classic-serif', 'executive-caps', 'editorial-italic', 'technical-mono'] as FontStylePresetKey[]).map(
                        (presetKey) => {
                          const p = FONT_STYLE_PRESETS[presetKey];
                          return (
                            <button
                              key={presetKey}
                              type="button"
                              className="preset-action-btn"
                              style={{ fontSize: 10.5 }}
                              onClick={() =>
                                onUpdateEdit(selectedEdit.id, (prev) =>
                                  prev.kind === 'replace-text' || prev.kind === 'add-text'
                                    ? {
                                        ...prev,
                                        fontFamily: p.family,
                                        bold: p.bold,
                                        italic: p.italic,
                                        underline: p.underline,
                                        uppercase: p.uppercase,
                                        letterSpacingPt: p.letterSpacingPt,
                                        colorHex: p.inkHex
                                      }
                                    : prev
                                )
                              }
                            >
                              {p.label}
                            </button>
                          );
                        }
                      )}
                    </div>
                  </div>

                  <div className="field-group">
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <label className="field-label" htmlFor="inspector-font-family">
                        Font Family (Old, Vintage &amp; Modern)
                      </label>
                      <button
                        type="button"
                        className="mini-text-btn"
                        onClick={() => fontUploadInputRef.current?.click()}
                        title="Upload any local .ttf, .otf, or .woff2 font file (0 bytes uploaded)"
                      >
                        <Upload size={10} />
                        <span>.TTF/.OTF</span>
                      </button>
                    </div>
                    <select
                      id="inspector-font-family"
                      className="select"
                      value={
                        selectedEdit.customFontName
                          ? `custom:${selectedEdit.customFontName}`
                          : selectedEdit.visualFontFamily ?? selectedEdit.fontFamily
                      }
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val.startsWith('custom:')) {
                          const name = val.slice('custom:'.length);
                          onUpdateEdit(selectedEdit.id, (prev) =>
                            prev.kind === 'replace-text' || prev.kind === 'add-text'
                              ? { ...prev, customFontName: name }
                              : prev
                          );
                          return;
                        }
                        const ext = val as ExtendedFontFamily;
                        const std = toStandardFontFallback(ext);
                        onUpdateEdit(selectedEdit.id, (prev) =>
                          prev.kind === 'replace-text' || prev.kind === 'add-text'
                            ? {
                                ...prev,
                                visualFontFamily: ext,
                                fontFamily: std,
                                customFontName: undefined
                              }
                            : prev
                        );
                      }}
                    >
                      {customFonts.length > 0 && (
                        <optgroup label="Uploaded Custom Fonts">
                          {customFonts.map((cf) => (
                            <option key={cf} value={`custom:${cf}`}>
                              {cf} (Custom)
                            </option>
                          ))}
                        </optgroup>
                      )}
                      <optgroup label="Classic & Old Serif">
                        {EXTENDED_FONT_CATALOG.filter((f) => f.category === 'Classic & Old Serif').map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.label}
                          </option>
                        ))}
                      </optgroup>
                      <optgroup label="Modern Sans-Serif">
                        {EXTENDED_FONT_CATALOG.filter((f) => f.category === 'Modern Sans').map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.label}
                          </option>
                        ))}
                      </optgroup>
                      <optgroup label="Vintage Typewriter & Mono">
                        {EXTENDED_FONT_CATALOG.filter((f) => f.category === 'Vintage & Mono').map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.label}
                          </option>
                        ))}
                      </optgroup>
                    </select>
                    <input
                      ref={fontUploadInputRef}
                      type="file"
                      accept=".ttf,.otf,.woff,.woff2"
                      style={{ display: 'none' }}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (file) onUploadCustomFont(file, selectedEdit.id);
                      }}
                    />
                  </div>

                  <div className="field-row">
                    <div className="field-group">
                      <label className="field-label" htmlFor="inspector-font-size">
                        Size (pt)
                      </label>
                      <input
                        id="inspector-font-size"
                        type="number"
                        className="input"
                        min={6}
                        max={96}
                        step={0.5}
                        value={selectedEdit.fontSizePt}
                        onChange={(e) =>
                          onUpdateEdit(selectedEdit.id, (prev) =>
                            prev.kind === 'replace-text' || prev.kind === 'add-text'
                              ? { ...prev, fontSizePt: Math.max(6, Number(e.target.value) || 10) }
                              : prev
                          )
                        }
                      />
                    </div>

                    <div className="field-group">
                      <span className="field-label">Style</span>
                      <div style={{ display: 'flex', gap: 4 }}>
                        <button
                          type="button"
                          className={`btn btn-icon ${selectedEdit.bold ? 'btn-primary' : ''}`}
                          onClick={() =>
                            onUpdateEdit(selectedEdit.id, (prev) =>
                              prev.kind === 'replace-text' || prev.kind === 'add-text'
                                ? { ...prev, bold: !prev.bold }
                                : prev
                            )
                          }
                          title="Bold"
                          aria-label="Toggle bold"
                        >
                          <Bold size={13} />
                        </button>
                        <button
                          type="button"
                          className={`btn btn-icon ${selectedEdit.italic ? 'btn-primary' : ''}`}
                          onClick={() =>
                            onUpdateEdit(selectedEdit.id, (prev) =>
                              prev.kind === 'replace-text' || prev.kind === 'add-text'
                                ? { ...prev, italic: !prev.italic }
                                : prev
                            )
                          }
                          title="Italic"
                          aria-label="Toggle italic"
                        >
                          <Italic size={13} />
                        </button>
                        <button
                          type="button"
                          className={`btn btn-icon ${selectedEdit.underline ? 'btn-primary' : ''}`}
                          onClick={() =>
                            onUpdateEdit(selectedEdit.id, (prev) =>
                              prev.kind === 'replace-text' || prev.kind === 'add-text'
                                ? { ...prev, underline: !prev.underline }
                                : prev
                            )
                          }
                          title="Underline"
                          aria-label="Toggle underline"
                        >
                          <Underline size={13} />
                        </button>
                        <button
                          type="button"
                          className={`btn ${selectedEdit.uppercase ? 'btn-primary' : ''}`}
                          style={{ height: 30, padding: '0 6px', fontSize: 10.5, fontWeight: 700 }}
                          onClick={() =>
                            onUpdateEdit(selectedEdit.id, (prev) =>
                              prev.kind === 'replace-text' || prev.kind === 'add-text'
                                ? { ...prev, uppercase: !prev.uppercase }
                                : prev
                            )
                          }
                          title="Uppercase (ALL CAPS)"
                          aria-label="Toggle uppercase"
                        >
                          AA
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="field-row">
                    <div className="field-group">
                      <span className="field-label">Alignment</span>
                      <div style={{ display: 'flex', gap: 4 }}>
                        <button
                          type="button"
                          className={`btn btn-icon ${(selectedEdit.align ?? 'left') === 'left' ? 'btn-primary' : ''}`}
                          onClick={() =>
                            onUpdateEdit(selectedEdit.id, (prev) =>
                              prev.kind === 'replace-text' || prev.kind === 'add-text'
                                ? { ...prev, align: 'left' }
                                : prev
                            )
                          }
                          title="Align Left"
                          aria-label="Align Left"
                        >
                          <AlignLeft size={13} />
                        </button>
                        <button
                          type="button"
                          className={`btn btn-icon ${selectedEdit.align === 'center' ? 'btn-primary' : ''}`}
                          onClick={() =>
                            onUpdateEdit(selectedEdit.id, (prev) =>
                              prev.kind === 'replace-text' || prev.kind === 'add-text'
                                ? { ...prev, align: 'center' }
                                : prev
                            )
                          }
                          title="Align Center"
                          aria-label="Align Center"
                        >
                          <AlignCenter size={13} />
                        </button>
                        <button
                          type="button"
                          className={`btn btn-icon ${selectedEdit.align === 'right' ? 'btn-primary' : ''}`}
                          onClick={() =>
                            onUpdateEdit(selectedEdit.id, (prev) =>
                              prev.kind === 'replace-text' || prev.kind === 'add-text'
                                ? { ...prev, align: 'right' }
                                : prev
                            )
                          }
                          title="Align Right"
                          aria-label="Align Right"
                        >
                          <AlignRight size={13} />
                        </button>
                      </div>
                    </div>

                    <div className="field-group">
                      <label className="field-label" htmlFor="inspector-tracking">
                        Tracking (pt)
                      </label>
                      <input
                        id="inspector-tracking"
                        type="number"
                        className="input"
                        min={0}
                        max={6}
                        step={0.2}
                        value={selectedEdit.letterSpacingPt ?? 0}
                        onChange={(e) =>
                          onUpdateEdit(selectedEdit.id, (prev) =>
                            prev.kind === 'replace-text' || prev.kind === 'add-text'
                              ? { ...prev, letterSpacingPt: Math.max(0, Math.min(6, Number(e.target.value) || 0)) }
                              : prev
                          )
                        }
                      />
                    </div>
                  </div>

                  <div className="field-group">
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                      <label className="field-label" htmlFor="inspector-ink-hex">
                        Ink Color
                      </label>
                      <div style={{ display: 'flex', gap: 4 }}>
                        {selectedEdit.kind === 'replace-text' && selectedEdit.exactDetectedInkHex && (
                          <button
                            type="button"
                            className="mini-text-btn"
                            onClick={() =>
                              onUpdateEdit(selectedEdit.id, (prev) =>
                                prev.kind === 'replace-text' && prev.exactDetectedInkHex
                                  ? { ...prev, colorHex: prev.exactDetectedInkHex }
                                  : prev
                              )
                            }
                            title={`Restore exact sampled ink (${selectedEdit.exactDetectedInkHex})`}
                          >
                            Exact Ink
                          </button>
                        )}
                        <button
                          type="button"
                          className="mini-text-btn"
                          onClick={() =>
                            onUpdateEdit(selectedEdit.id, (prev) =>
                              prev.kind === 'replace-text' || prev.kind === 'add-text'
                                ? { ...prev, colorHex: '#000000' }
                                : prev
                            )
                          }
                          title="Snap to crisp jet-black print ink (#000000)"
                        >
                          Crisp Black
                        </button>
                      </div>
                    </div>
                    <div className="color-input-row">
                      <input
                        type="color"
                        className="color-swatch"
                        value={selectedEdit.colorHex}
                        onChange={(e) =>
                          onUpdateEdit(selectedEdit.id, (prev) =>
                            prev.kind === 'replace-text' || prev.kind === 'add-text'
                              ? { ...prev, colorHex: e.target.value }
                              : prev
                          )
                        }
                      />
                      <input
                        id="inspector-ink-hex"
                        className="input"
                        style={{ fontFamily: 'var(--font-mono)' }}
                        value={selectedEdit.colorHex}
                        onChange={(e) =>
                          onUpdateEdit(selectedEdit.id, (prev) =>
                            prev.kind === 'replace-text' || prev.kind === 'add-text'
                              ? { ...prev, colorHex: e.target.value }
                              : prev
                          )
                        }
                      />
                    </div>
                    <div className="ink-swatch-row">
                      {CRISP_INK_SWATCHES.map((swatch) => (
                        <button
                          key={swatch.hex}
                          type="button"
                          className={`ink-dot ${selectedEdit.colorHex.toLowerCase() === swatch.hex ? 'active' : ''}`}
                          style={{ background: swatch.hex }}
                          title={`${swatch.label} (${swatch.hex})`}
                          aria-label={swatch.label}
                          onClick={() =>
                            onUpdateEdit(selectedEdit.id, (prev) =>
                              prev.kind === 'replace-text' || prev.kind === 'add-text'
                                ? { ...prev, colorHex: swatch.hex }
                                : prev
                            )
                          }
                        />
                      ))}
                    </div>
                  </div>

                  {selectedEdit.kind === 'replace-text' && (
                    <>
                      <label className="checkbox-row">
                        <input
                          type="checkbox"
                          checked={selectedEdit.coverOriginal}
                          onChange={(e) =>
                            onUpdateEdit(selectedEdit.id, (prev) =>
                              prev.kind === 'replace-text'
                                ? { ...prev, coverOriginal: e.target.checked }
                                : prev
                            )
                          }
                        />
                        <span>Cover original text behind edit</span>
                      </label>

                      {selectedEdit.coverOriginal && (
                        <>
                          <div className="field-row">
                            <div className="field-group">
                              <label className="field-label" htmlFor="inspector-bg-mode">
                                Cover Blend
                              </label>
                              <select
                                id="inspector-bg-mode"
                                className="select"
                                value={selectedEdit.bgPatchMode ?? 'solid'}
                                onChange={(e) =>
                                  onUpdateEdit(selectedEdit.id, (prev) =>
                                    prev.kind === 'replace-text'
                                      ? { ...prev, bgPatchMode: e.target.value as BackgroundPatchMode }
                                      : prev
                                  )
                                }
                              >
                                <option value="solid">Solid Fill</option>
                                <option value="gradient">Auto Gradient</option>
                                <option value="smart-blend">Smart Paper Blend</option>
                              </select>
                            </div>
                            <div className="field-group">
                              <label className="field-label" htmlFor="inspector-softness">
                                Vintage Softness
                              </label>
                              <input
                                id="inspector-softness"
                                type="range"
                                min={0}
                                max={0.9}
                                step={0.05}
                                value={selectedEdit.naturalSoftnessPx ?? 0}
                                onChange={(e) =>
                                  onUpdateEdit(selectedEdit.id, (prev) =>
                                    prev.kind === 'replace-text'
                                      ? { ...prev, naturalSoftnessPx: Number(e.target.value) }
                                      : prev
                                  )
                                }
                              />
                            </div>
                          </div>

                          <div className="field-row">
                            <div className="field-group">
                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                                <span className="field-label">Cover Color</span>
                                <button
                                  type="button"
                                  className="mini-btn"
                                  onClick={() =>
                                    onUpdateEdit(selectedEdit.id, (prev) =>
                                      prev.kind === 'replace-text'
                                        ? { ...prev, backgroundHex: '#ffffff', bgTopHex: '#ffffff', bgBottomHex: '#ffffff' }
                                        : prev
                                    )
                                  }
                                  title="Set cover fill to pure white (#ffffff)"
                                >
                                  White
                                </button>
                              </div>
                              <div className="color-input-row">
                                <input
                                  type="color"
                                  className="color-swatch"
                                  value={selectedEdit.backgroundHex}
                                  onChange={(e) =>
                                    onUpdateEdit(selectedEdit.id, (prev) =>
                                      prev.kind === 'replace-text'
                                        ? { ...prev, backgroundHex: e.target.value }
                                        : prev
                                    )
                                  }
                                />
                                <input
                                  className="input"
                                  style={{ fontFamily: 'var(--font-mono)' }}
                                  value={selectedEdit.backgroundHex}
                                  onChange={(e) =>
                                    onUpdateEdit(selectedEdit.id, (prev) =>
                                      prev.kind === 'replace-text'
                                        ? { ...prev, backgroundHex: e.target.value }
                                        : prev
                                    )
                                  }
                                />
                              </div>
                            </div>

                            <div className="field-group">
                              <label className="field-label" htmlFor="inspector-pad">
                                Patch Pad (pt)
                              </label>
                              <input
                                id="inspector-pad"
                                type="number"
                                className="input"
                                min={0}
                                max={12}
                                step={0.5}
                                value={selectedEdit.paddingPt}
                                onChange={(e) =>
                                  onUpdateEdit(selectedEdit.id, (prev) =>
                                    prev.kind === 'replace-text'
                                      ? { ...prev, paddingPt: Math.max(0, Number(e.target.value) || 0) }
                                      : prev
                                  )
                                }
                              />
                            </div>
                          </div>
                        </>
                      )}
                    </>
                  )}
                </>
              )}

              {selectedEdit.kind === 'image' && (
                <>
                  <div className="detected-badge">{selectedEdit.name}</div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className="btn"
                      style={{ flex: 1 }}
                      onClick={() => onReplaceImageFile(selectedEdit.id)}
                    >
                      <Upload size={13} />
                      <span>Swap File</span>
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => onSwapWithDemoLogo(selectedEdit.id)}
                      title="Swap with built-in minimalist studio emblem PNG"
                    >
                      <span>Demo Mark</span>
                    </button>
                  </div>

                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={selectedEdit.coverUnderlying}
                      onChange={(e) =>
                        onUpdateEdit(selectedEdit.id, (prev) =>
                          prev.kind === 'image'
                            ? { ...prev, coverUnderlying: e.target.checked }
                            : prev
                        )
                      }
                    />
                    <span>Cover underlying logo with opaque fill</span>
                  </label>

                  {selectedEdit.coverUnderlying && (
                    <div className="field-group">
                      <span className="field-label">Backing Color</span>
                      <div className="color-input-row">
                        <input
                          type="color"
                          className="color-swatch"
                          value={selectedEdit.coverColorHex}
                          onChange={(e) =>
                            onUpdateEdit(selectedEdit.id, (prev) =>
                              prev.kind === 'image'
                                ? { ...prev, coverColorHex: e.target.value }
                                : prev
                            )
                          }
                        />
                        <input
                          className="input"
                          style={{ fontFamily: 'var(--font-mono)' }}
                          value={selectedEdit.coverColorHex}
                          onChange={(e) =>
                            onUpdateEdit(selectedEdit.id, (prev) =>
                              prev.kind === 'image'
                                ? { ...prev, coverColorHex: e.target.value }
                                : prev
                            )
                          }
                        />
                      </div>
                    </div>
                  )}

                  <div className="field-row">
                    <div className="field-group">
                      <label className="field-label" htmlFor="img-w">
                        Width (pt)
                      </label>
                      <input
                        id="img-w"
                        type="number"
                        className="input"
                        min={16}
                        max={600}
                        value={Math.round(selectedEdit.pdfWidth)}
                        onChange={(e) => {
                          const w = Math.max(16, Number(e.target.value) || 40);
                          onUpdateEdit(selectedEdit.id, (prev) =>
                            prev.kind === 'image'
                              ? {
                                  ...prev,
                                  pdfWidth: w,
                                  pdfHeight: prev.lockAspectRatio
                                    ? Number((w / Math.max(0.1, prev.aspectRatio)).toFixed(1))
                                    : prev.pdfHeight
                                }
                              : prev
                          );
                        }}
                      />
                    </div>
                    <div className="field-group">
                      <label className="field-label" htmlFor="img-h">
                        Height (pt)
                      </label>
                      <input
                        id="img-h"
                        type="number"
                        className="input"
                        min={16}
                        max={600}
                        value={Math.round(selectedEdit.pdfHeight)}
                        onChange={(e) => {
                          const h = Math.max(16, Number(e.target.value) || 40);
                          onUpdateEdit(selectedEdit.id, (prev) =>
                            prev.kind === 'image'
                              ? {
                                  ...prev,
                                  pdfHeight: h,
                                  pdfWidth: prev.lockAspectRatio
                                    ? Number((h * Math.max(0.1, prev.aspectRatio)).toFixed(1))
                                    : prev.pdfWidth
                                }
                              : prev
                          );
                        }}
                      />
                    </div>
                  </div>

                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={selectedEdit.lockAspectRatio}
                      onChange={(e) =>
                        onUpdateEdit(selectedEdit.id, (prev) =>
                          prev.kind === 'image'
                            ? { ...prev, lockAspectRatio: e.target.checked }
                            : prev
                        )
                      }
                    />
                    <span>Lock aspect ratio</span>
                  </label>
                </>
              )}

              {selectedEdit.kind === 'shape' && (
                <>
                  <div className="field-group">
                    <label className="field-label" htmlFor="shape-mode">
                      Shape Kind
                    </label>
                    <select
                      id="shape-mode"
                      className="select"
                      value={selectedEdit.shapeType}
                      onChange={(e) =>
                        onUpdateEdit(selectedEdit.id, (prev) =>
                          prev.kind === 'shape'
                            ? {
                                ...prev,
                                shapeType: e.target.value as 'whiteout' | 'rect' | 'line'
                              }
                            : prev
                        )
                      }
                    >
                      <option value="whiteout">Whiteout Cover Box</option>
                      <option value="rect">Bordered Rectangle</option>
                      <option value="line">Horizontal Rule / Line</option>
                    </select>
                  </div>

                  {selectedEdit.shapeType !== 'line' && (
                    <div className="field-group">
                      <span className="field-label">Fill Color</span>
                      <div className="color-input-row">
                        <input
                          type="color"
                          className="color-swatch"
                          value={selectedEdit.fillHex}
                          onChange={(e) =>
                            onUpdateEdit(selectedEdit.id, (prev) =>
                              prev.kind === 'shape' ? { ...prev, fillHex: e.target.value } : prev
                            )
                          }
                        />
                        <input
                          className="input"
                          style={{ fontFamily: 'var(--font-mono)' }}
                          value={selectedEdit.fillHex}
                          onChange={(e) =>
                            onUpdateEdit(selectedEdit.id, (prev) =>
                              prev.kind === 'shape' ? { ...prev, fillHex: e.target.value } : prev
                            )
                          }
                        />
                      </div>
                    </div>
                  )}

                  {selectedEdit.shapeType !== 'whiteout' && (
                    <div className="field-row">
                      <div className="field-group">
                        <span className="field-label">Stroke Color</span>
                        <input
                          type="color"
                          className="color-swatch"
                          value={selectedEdit.strokeHex}
                          onChange={(e) =>
                            onUpdateEdit(selectedEdit.id, (prev) =>
                              prev.kind === 'shape' ? { ...prev, strokeHex: e.target.value } : prev
                            )
                          }
                        />
                      </div>
                      <div className="field-group">
                        <label className="field-label" htmlFor="stroke-w">
                          Stroke (pt)
                        </label>
                        <input
                          id="stroke-w"
                          type="number"
                          className="input"
                          min={0.5}
                          max={10}
                          step={0.5}
                          value={selectedEdit.strokeWidthPt}
                          onChange={(e) =>
                            onUpdateEdit(selectedEdit.id, (prev) =>
                              prev.kind === 'shape'
                                ? { ...prev, strokeWidthPt: Math.max(0.5, Number(e.target.value) || 1) }
                                : prev
                            )
                          }
                        />
                      </div>
                    </div>
                  )}
                </>
              )}

              {selectedEdit.kind === 'stamp' && (
                <>
                  <button
                    type="button"
                    className="btn"
                    style={{ width: '100%' }}
                    onClick={() => onEditStamp(selectedEdit.id)}
                  >
                    <Stamp size={13} />
                    <span>Edit / Swap Stamp</span>
                  </button>

                  {selectedEdit.mode === 'preset' && (
                    <>
                      <div className="field-group">
                        <span className="field-label">Quick Swap Preset</span>
                        <div className="inspector-chip-wrap">
                          {STAMP_PRESETS.slice(0, 6).map((preset) => (
                            <button
                              key={preset.label}
                              type="button"
                              className="preset-action-btn"
                              style={{ color: preset.colorHex, fontWeight: 600, fontSize: 10.5 }}
                              onClick={() =>
                                onUpdateEdit(selectedEdit.id, (prev) =>
                                  prev.kind === 'stamp'
                                    ? {
                                        ...prev,
                                        mode: 'preset',
                                        text: preset.label,
                                        colorHex: preset.colorHex,
                                        style: preset.style
                                      }
                                    : prev
                                )
                              }
                            >
                              {preset.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="field-group">
                        <label className="field-label" htmlFor="insp-stamp-text">
                          Stamp Text
                        </label>
                        <input
                          id="insp-stamp-text"
                          className="input"
                          value={selectedEdit.text}
                          onChange={(e) =>
                            onUpdateEdit(selectedEdit.id, (prev) =>
                              prev.kind === 'stamp'
                                ? { ...prev, text: e.target.value.toUpperCase() }
                                : prev
                            )
                          }
                        />
                      </div>

                      <div className="field-group">
                        <label className="field-label" htmlFor="insp-stamp-sub">
                          Date / Subtitle
                        </label>
                        <input
                          id="insp-stamp-sub"
                          className="input"
                          value={selectedEdit.subtitle ?? ''}
                          placeholder="Optional date or note"
                          onChange={(e) =>
                            onUpdateEdit(selectedEdit.id, (prev) =>
                              prev.kind === 'stamp'
                                ? { ...prev, subtitle: e.target.value || undefined }
                                : prev
                            )
                          }
                        />
                      </div>

                      <div className="field-group">
                        <label className="field-label" htmlFor="insp-stamp-style">
                          Frame Style
                        </label>
                        <select
                          id="insp-stamp-style"
                          className="select"
                          value={selectedEdit.style}
                          onChange={(e) =>
                            onUpdateEdit(selectedEdit.id, (prev) =>
                              prev.kind === 'stamp'
                                ? { ...prev, style: e.target.value as StampStyle }
                                : prev
                            )
                          }
                        >
                          <option value="double">Double Rubber Frame</option>
                          <option value="solid">Bold Solid Frame</option>
                          <option value="rounded">Official Seal Rules</option>
                          <option value="filled">Filled Badge</option>
                        </select>
                      </div>

                      <div className="field-group">
                        <span className="field-label">Stamp Color</span>
                        <div className="color-input-row">
                          <input
                            type="color"
                            className="color-swatch"
                            value={selectedEdit.colorHex}
                            onChange={(e) =>
                              onUpdateEdit(selectedEdit.id, (prev) =>
                                prev.kind === 'stamp' ? { ...prev, colorHex: e.target.value } : prev
                              )
                            }
                          />
                          <input
                            className="input"
                            style={{ fontFamily: 'var(--font-mono)' }}
                            value={selectedEdit.colorHex}
                            onChange={(e) =>
                              onUpdateEdit(selectedEdit.id, (prev) =>
                                prev.kind === 'stamp' ? { ...prev, colorHex: e.target.value } : prev
                              )
                            }
                          />
                        </div>
                      </div>
                    </>
                  )}

                  <div className="field-group">
                    <label className="field-label" htmlFor="insp-stamp-rot">
                      <span>Tilt Angle</span>
                      <span style={{ fontFamily: 'var(--font-mono)' }}>
                        {selectedEdit.rotationDeg}°
                      </span>
                    </label>
                    <input
                      id="insp-stamp-rot"
                      type="range"
                      min={-45}
                      max={45}
                      step={1}
                      value={selectedEdit.rotationDeg}
                      onChange={(e) =>
                        onUpdateEdit(selectedEdit.id, (prev) =>
                          prev.kind === 'stamp'
                            ? { ...prev, rotationDeg: Number(e.target.value) }
                            : prev
                        )
                      }
                    />
                  </div>

                  <div className="field-group">
                    <label className="field-label" htmlFor="insp-stamp-op">
                      <span>Opacity</span>
                      <span style={{ fontFamily: 'var(--font-mono)' }}>
                        {Math.round(selectedEdit.opacity * 100)}%
                      </span>
                    </label>
                    <input
                      id="insp-stamp-op"
                      type="range"
                      min={0.25}
                      max={1}
                      step={0.05}
                      value={selectedEdit.opacity}
                      onChange={(e) =>
                        onUpdateEdit(selectedEdit.id, (prev) =>
                          prev.kind === 'stamp'
                            ? { ...prev, opacity: Number(e.target.value) }
                            : prev
                        )
                      }
                    />
                  </div>

                  <div className="field-row">
                    <div className="field-group">
                      <label className="field-label" htmlFor="stamp-w">
                        Width (pt)
                      </label>
                      <input
                        id="stamp-w"
                        type="number"
                        className="input"
                        min={40}
                        max={480}
                        value={Math.round(selectedEdit.pdfWidth)}
                        onChange={(e) => {
                          const w = Math.max(40, Number(e.target.value) || 140);
                          onUpdateEdit(selectedEdit.id, (prev) =>
                            prev.kind === 'stamp' ? { ...prev, pdfWidth: w } : prev
                          );
                        }}
                      />
                    </div>
                    <div className="field-group">
                      <label className="field-label" htmlFor="stamp-h">
                        Height (pt)
                      </label>
                      <input
                        id="stamp-h"
                        type="number"
                        className="input"
                        min={24}
                        max={260}
                        value={Math.round(selectedEdit.pdfHeight)}
                        onChange={(e) => {
                          const h = Math.max(24, Number(e.target.value) || 54);
                          onUpdateEdit(selectedEdit.id, (prev) =>
                            prev.kind === 'stamp' ? { ...prev, pdfHeight: h } : prev
                          );
                        }}
                      />
                    </div>
                  </div>

                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={selectedEdit.coverUnderlying}
                      onChange={(e) =>
                        onUpdateEdit(selectedEdit.id, (prev) =>
                          prev.kind === 'stamp'
                            ? { ...prev, coverUnderlying: e.target.checked }
                            : prev
                        )
                      }
                    />
                    <span>Cover old stamp underneath</span>
                  </label>

                  {selectedEdit.coverUnderlying && (
                    <div className="field-group">
                      <span className="field-label">Backing Color</span>
                      <div className="color-input-row">
                        <input
                          type="color"
                          className="color-swatch"
                          value={selectedEdit.coverColorHex}
                          onChange={(e) =>
                            onUpdateEdit(selectedEdit.id, (prev) =>
                              prev.kind === 'stamp'
                                ? { ...prev, coverColorHex: e.target.value }
                                : prev
                            )
                          }
                        />
                        <input
                          className="input"
                          style={{ fontFamily: 'var(--font-mono)' }}
                          value={selectedEdit.coverColorHex}
                          onChange={(e) =>
                            onUpdateEdit(selectedEdit.id, (prev) =>
                              prev.kind === 'stamp'
                                ? { ...prev, coverColorHex: e.target.value }
                                : prev
                            )
                          }
                        />
                      </div>
                    </div>
                  )}
                </>
              )}

              {selectedEdit.kind === 'signature' && (
                <>
                  <button
                    type="button"
                    className="btn"
                    style={{ width: '100%' }}
                    onClick={() => onEditSignature(selectedEdit.id)}
                  >
                    {selectedEdit.mode === 'drawn' ? <PenTool size={13} /> : <RefreshCw size={13} />}
                    <span>Edit / Replace Signature</span>
                  </button>

                  {selectedEdit.mode === 'typed' && (
                    <>
                      <div className="field-group">
                        <label className="field-label" htmlFor="sig-text">
                          Signature Text
                        </label>
                        <input
                          id="sig-text"
                          className="input"
                          value={selectedEdit.typedText ?? ''}
                          onChange={(e) =>
                            onUpdateEdit(selectedEdit.id, (prev) =>
                              prev.kind === 'signature' ? { ...prev, typedText: e.target.value } : prev
                            )
                          }
                        />
                      </div>

                      <div className="field-row">
                        <div className="field-group">
                          <label className="field-label" htmlFor="sig-font-fam">
                            Style
                          </label>
                          <select
                            id="sig-font-fam"
                            className="select"
                            value={selectedEdit.fontFamily}
                            onChange={(e) =>
                              onUpdateEdit(selectedEdit.id, (prev) =>
                                prev.kind === 'signature'
                                  ? { ...prev, fontFamily: e.target.value as StandardFontFamily }
                                  : prev
                              )
                            }
                          >
                            <option value="times">Serif Italic</option>
                            <option value="helvetica">Clean Italic</option>
                          </select>
                        </div>

                        <div className="field-group">
                          <label className="field-label" htmlFor="sig-font-size">
                            Size (pt)
                          </label>
                          <input
                            id="sig-font-size"
                            type="number"
                            className="input"
                            min={10}
                            max={60}
                            value={selectedEdit.fontSizePt}
                            onChange={(e) =>
                              onUpdateEdit(selectedEdit.id, (prev) =>
                                prev.kind === 'signature'
                                  ? { ...prev, fontSizePt: Math.max(10, Number(e.target.value) || 22) }
                                  : prev
                              )
                            }
                          />
                        </div>
                      </div>

                      <div className="field-group">
                        <span className="field-label">Ink Color</span>
                        <div className="color-input-row">
                          <input
                            type="color"
                            className="color-swatch"
                            value={selectedEdit.inkHex}
                            onChange={(e) =>
                              onUpdateEdit(selectedEdit.id, (prev) =>
                                prev.kind === 'signature' ? { ...prev, inkHex: e.target.value } : prev
                              )
                            }
                          />
                          <input
                            className="input"
                            style={{ fontFamily: 'var(--font-mono)' }}
                            value={selectedEdit.inkHex}
                            onChange={(e) =>
                              onUpdateEdit(selectedEdit.id, (prev) =>
                                prev.kind === 'signature' ? { ...prev, inkHex: e.target.value } : prev
                              )
                            }
                          />
                        </div>
                      </div>
                    </>
                  )}

                  <div className="field-group">
                    <label className="field-label" htmlFor="sig-op">
                      <span>Opacity</span>
                      <span style={{ fontFamily: 'var(--font-mono)' }}>
                        {Math.round((selectedEdit.opacity ?? 1) * 100)}%
                      </span>
                    </label>
                    <input
                      id="sig-op"
                      type="range"
                      min={0.3}
                      max={1}
                      step={0.05}
                      value={selectedEdit.opacity ?? 1}
                      onChange={(e) =>
                        onUpdateEdit(selectedEdit.id, (prev) =>
                          prev.kind === 'signature'
                            ? { ...prev, opacity: Number(e.target.value) }
                            : prev
                        )
                      }
                    />
                  </div>

                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={selectedEdit.showBaseline}
                      onChange={(e) =>
                        onUpdateEdit(selectedEdit.id, (prev) =>
                          prev.kind === 'signature'
                            ? { ...prev, showBaseline: e.target.checked }
                            : prev
                        )
                      }
                    />
                    <span>Show signature baseline</span>
                  </label>

                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={Boolean(selectedEdit.coverUnderlying)}
                      onChange={(e) =>
                        onUpdateEdit(selectedEdit.id, (prev) =>
                          prev.kind === 'signature'
                            ? {
                                ...prev,
                                coverUnderlying: e.target.checked,
                                coverColorHex: prev.coverColorHex || '#ffffff'
                              }
                            : prev
                        )
                      }
                    />
                    <span>Cover old signature underneath</span>
                  </label>

                  {selectedEdit.coverUnderlying && (
                    <div className="field-group">
                      <span className="field-label">Backing Color</span>
                      <div className="color-input-row">
                        <input
                          type="color"
                          className="color-swatch"
                          value={selectedEdit.coverColorHex || '#ffffff'}
                          onChange={(e) =>
                            onUpdateEdit(selectedEdit.id, (prev) =>
                              prev.kind === 'signature'
                                ? { ...prev, coverColorHex: e.target.value }
                                : prev
                            )
                          }
                        />
                        <input
                          className="input"
                          style={{ fontFamily: 'var(--font-mono)' }}
                          value={selectedEdit.coverColorHex || '#ffffff'}
                          onChange={(e) =>
                            onUpdateEdit(selectedEdit.id, (prev) =>
                              prev.kind === 'signature'
                                ? { ...prev, coverColorHex: e.target.value }
                                : prev
                            )
                          }
                        />
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          ) : (
            <>
              <div className="section-card">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <p className="section-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <Sparkles size={13} />
                    <span>Page Graphics &amp; HD Enhance</span>
                  </p>
                  {enhancedActive && (
                    <button
                      type="button"
                      className="mini-text-btn"
                      onClick={() => onUpdatePageEnhance({ ...ENHANCE_PRESETS.original.settings })}
                      title="Reset page graphics to original"
                    >
                      <RotateCcw size={10} />
                      <span>Reset</span>
                    </button>
                  )}
                </div>

                <div className="enhance-preset-grid">
                  {(['original', 'crisp-document', 'ultra-print', 'vivid-color'] as EnhancePreset[]).map(
                    (presetKey) => {
                      const preset = ENHANCE_PRESETS[presetKey];
                      const active = activePageEnhance.preset === presetKey;
                      return (
                        <button
                          key={presetKey}
                          type="button"
                          className={`enhance-chip ${active ? 'active' : ''}`}
                          onClick={() => onUpdatePageEnhance({ ...preset.settings })}
                          title={preset.description}
                        >
                          {preset.shortLabel}
                        </button>
                      );
                    }
                  )}
                </div>

                <p className="preset-desc">
                  {ENHANCE_PRESETS[activePageEnhance.preset]?.description}
                </p>

                {enhancedActive && (
                  <>
                    <div className="field-group">
                      <label className="field-label" htmlFor="enh-sharp">
                        <span>Text &amp; Edge Sharpness</span>
                        <span style={{ fontFamily: 'var(--font-mono)' }}>{activePageEnhance.sharpness}%</span>
                      </label>
                      <input
                        id="enh-sharp"
                        type="range"
                        min={0}
                        max={100}
                        value={activePageEnhance.sharpness}
                        onChange={(e) =>
                          onUpdatePageEnhance({
                            ...activePageEnhance,
                            sharpness: Number(e.target.value)
                          })
                        }
                      />
                    </div>

                    <div className="field-group">
                      <label className="field-label" htmlFor="enh-ink">
                        <span>Deep Ink &amp; Contrast</span>
                        <span style={{ fontFamily: 'var(--font-mono)' }}>{activePageEnhance.inkDepth}%</span>
                      </label>
                      <input
                        id="enh-ink"
                        type="range"
                        min={0}
                        max={100}
                        value={activePageEnhance.inkDepth}
                        onChange={(e) =>
                          onUpdatePageEnhance({
                            ...activePageEnhance,
                            inkDepth: Number(e.target.value)
                          })
                        }
                      />
                    </div>

                    <div className="field-group">
                      <label className="field-label" htmlFor="enh-paper">
                        <span>Clean White Paper</span>
                        <span style={{ fontFamily: 'var(--font-mono)' }}>{activePageEnhance.paperClean}%</span>
                      </label>
                      <input
                        id="enh-paper"
                        type="range"
                        min={0}
                        max={100}
                        value={activePageEnhance.paperClean}
                        onChange={(e) =>
                          onUpdatePageEnhance({
                            ...activePageEnhance,
                            paperClean: Number(e.target.value)
                          })
                        }
                      />
                    </div>

                    <div className="field-group">
                      <label className="field-label" htmlFor="enh-vib">
                        <span>Logo &amp; Color Richness</span>
                        <span style={{ fontFamily: 'var(--font-mono)' }}>{activePageEnhance.vibrance}%</span>
                      </label>
                      <input
                        id="enh-vib"
                        type="range"
                        min={0}
                        max={100}
                        value={activePageEnhance.vibrance}
                        onChange={(e) =>
                          onUpdatePageEnhance({
                            ...activePageEnhance,
                            vibrance: Number(e.target.value)
                          })
                        }
                      />
                    </div>

                    <label className="checkbox-row">
                      <input
                        type="checkbox"
                        checked={activePageEnhance.upscale2x}
                        onChange={(e) =>
                          onUpdatePageEnhance({
                            ...activePageEnhance,
                            upscale2x: e.target.checked
                          })
                        }
                      />
                      <span>Export at Print-Grade 2x HD PNG</span>
                    </label>

                    {totalPages > 1 && (
                      <button
                        type="button"
                        className="btn"
                        style={{ width: '100%' }}
                        onClick={onApplyEnhanceToAllPages}
                      >
                        <Layers size={13} />
                        <span>Apply HD Settings to All {totalPages} Pages</span>
                      </button>
                    )}
                  </>
                )}
              </div>

              <div className="section-card">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <p className="section-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <ScanText size={13} />
                    <span>Scanned / Image Text Editing</span>
                  </p>
                  <span className="preset-cat">
                    {detectedTextCount > 0
                      ? `${detectedTextCount} ${detectedTextSource === 'ocr' ? 'OCR' : 'PDF'}`
                      : 'Image'}
                  </span>
                </div>

                <p className="preset-desc">
                  {detectedTextCount > 0
                    ? 'Click any highlighted text box on the page to edit with matched font & deep crisp ink, or drag in Edit Text mode over any custom area.'
                    : 'This page is an image or scan (0 native text blocks). Run Local OCR to make every word clickable, or drag a box in Edit Text mode over any field.'}
                </p>

                <button
                  type="button"
                  className={`btn ${detectedTextCount === 0 ? 'btn-primary' : ''}`}
                  style={{ width: '100%' }}
                  disabled={isOcrRunning}
                  onClick={onRunOcr}
                >
                  <ScanText size={13} />
                  <span>
                    {isOcrRunning
                      ? `${ocrStatus} (${Math.round(ocrProgress * 100)}%)`
                      : detectedTextSource === 'ocr'
                        ? 'Re-Scan Page Text (Local OCR)'
                        : 'Scan Text on Page (Local OCR)'}
                  </span>
                </button>

                {isOcrRunning && (
                  <div className="ocr-progress-track">
                    <div
                      className="ocr-progress-fill"
                      style={{ width: `${Math.max(8, Math.round(ocrProgress * 100))}%` }}
                    />
                  </div>
                )}
              </div>
            </>
          )}

          {hasDocument && (
            <div className="field-group">
              <div className="field-label">
                <span>Edits on This Page</span>
                <span style={{ fontFamily: 'var(--font-mono)' }}>{pageEdits.length}</span>
              </div>

              {pageEdits.length === 0 ? (
                <p className="preset-desc">No edits on this page yet.</p>
              ) : (
                <div className="layer-list">
                  {pageEdits.map((edit) => {
                    const summary = summarizeEdit(edit);
                    return (
                      <div
                        key={edit.id}
                        className={`layer-item ${selectedEdit?.id === edit.id ? 'active' : ''}`}
                        onClick={() => onSelectEdit(edit.id)}
                      >
                        <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
                          <span className="layer-item-text">{summary.label}</span>
                          <span className="layer-item-kind">{summary.kindTag}</span>
                        </div>
                        <button
                          type="button"
                          className="mini-btn danger"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteEdit(edit.id);
                          }}
                          title="Remove edit"
                          aria-label={`Remove ${summary.label}`}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="inspector-scroll">
          {BUNDLED_PLUGINS.map((plugin) => (
            <div key={plugin.id} className="preset-card">
              <div className="preset-header">
                <span className="preset-name">{plugin.name}</span>
                <span className="preset-cat">{plugin.category}</span>
              </div>
              <p className="preset-desc">{plugin.description}</p>
              <div className="preset-actions">
                <button
                  type="button"
                  className="preset-action-btn"
                  onClick={() => onApplyPluginDefaults(plugin)}
                >
                  Apply Defaults ({plugin.defaults.fontFamily} {plugin.defaults.fontSizePt}pt)
                </button>
                {plugin.presets.map((action) => (
                  <button
                    key={action.id}
                    type="button"
                    className="preset-action-btn"
                    disabled={!hasDocument && action.kind !== 'merge-plan'}
                    onClick={() => onTriggerPresetAction(plugin, action)}
                    title={action.notes || action.label}
                  >
                    + {action.label}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </aside>
  );
}
