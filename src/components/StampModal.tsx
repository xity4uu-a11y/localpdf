import { useEffect, useRef, useState } from 'react';
import { Calendar, Upload, X } from 'lucide-react';
import { normalizeBrowserImageFile } from '../lib/imageToPdf';
import type { StampEdit, StampStyle } from '../lib/types';

export interface StampResult {
  mode: 'preset' | 'image';
  text: string;
  subtitle?: string;
  style: StampStyle;
  colorHex: string;
  rotationDeg: number;
  opacity: number;
  coverUnderlying: boolean;
  coverColorHex: string;
  imageName?: string;
  bytes?: Uint8Array;
  mimeType?: 'image/png' | 'image/jpeg';
  previewDataUrl?: string;
  aspectRatio?: number;
}

export interface StampPresetItem {
  label: string;
  colorHex: string;
  style: StampStyle;
}

export const STAMP_PRESETS: StampPresetItem[] = [
  { label: 'APPROVED', colorHex: '#15803d', style: 'double' },
  { label: 'PAID', colorHex: '#0f766e', style: 'double' },
  { label: 'CONFIDENTIAL', colorHex: '#b91c1c', style: 'solid' },
  { label: 'DRAFT', colorHex: '#475569', style: 'solid' },
  { label: 'VOID', colorHex: '#991b1b', style: 'double' },
  { label: 'URGENT', colorHex: '#c2410c', style: 'filled' },
  { label: 'VERIFIED', colorHex: '#1d4ed8', style: 'rounded' },
  { label: 'FINAL', colorHex: '#4338ca', style: 'double' },
  { label: 'RECEIVED', colorHex: '#0369a1', style: 'rounded' },
  { label: 'COPY', colorHex: '#6d28d9', style: 'solid' }
];

const STAMP_SWATCHES = [
  '#15803d',
  '#b91c1c',
  '#1d4ed8',
  '#0f766e',
  '#c2410c',
  '#475569',
  '#6d28d9',
  '#18181b'
];

interface StampModalProps {
  isOpen: boolean;
  initialEdit?: StampEdit | null;
  onClose: () => void;
  onApply: (stamp: StampResult) => void;
}

function todayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function StampModal({ isOpen, initialEdit, onClose, onApply }: StampModalProps) {
  const [mode, setMode] = useState<'preset' | 'image'>('preset');
  const [text, setText] = useState('APPROVED');
  const [subtitle, setSubtitle] = useState('');
  const [style, setStyle] = useState<StampStyle>('double');
  const [colorHex, setColorHex] = useState('#15803d');
  const [rotationDeg, setRotationDeg] = useState(-12);
  const [opacity, setOpacity] = useState(0.9);
  const [coverUnderlying, setCoverUnderlying] = useState(false);
  const [coverColorHex, setCoverColorHex] = useState('#ffffff');

  const [imageName, setImageName] = useState<string | undefined>(undefined);
  const [imageBytes, setImageBytes] = useState<Uint8Array | undefined>(undefined);
  const [imageMime, setImageMime] = useState<'image/png' | 'image/jpeg'>('image/png');
  const [imagePreview, setImagePreview] = useState<string | undefined>(undefined);
  const [imageAspect, setImageAspect] = useState<number>(2.4);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setUploadError(null);
    if (initialEdit) {
      setMode(initialEdit.mode);
      setText(initialEdit.text || 'APPROVED');
      setSubtitle(initialEdit.subtitle || '');
      setStyle(initialEdit.style);
      setColorHex(initialEdit.colorHex || '#15803d');
      setRotationDeg(initialEdit.rotationDeg ?? -12);
      setOpacity(initialEdit.opacity ?? 0.9);
      setCoverUnderlying(Boolean(initialEdit.coverUnderlying));
      setCoverColorHex(initialEdit.coverColorHex || '#ffffff');
      setImageName(initialEdit.imageName);
      setImageBytes(initialEdit.bytes);
      setImageMime(initialEdit.mimeType ?? 'image/png');
      setImagePreview(initialEdit.previewDataUrl);
      setImageAspect(initialEdit.pdfWidth / Math.max(1, initialEdit.pdfHeight));
    } else {
      setMode('preset');
      setText('APPROVED');
      setSubtitle('');
      setStyle('double');
      setColorHex('#15803d');
      setRotationDeg(-12);
      setOpacity(0.9);
      setCoverUnderlying(false);
      setCoverColorHex('#ffffff');
      setImageName(undefined);
      setImageBytes(undefined);
      setImagePreview(undefined);
      setImageAspect(2.4);
    }
  }, [isOpen, initialEdit]);

  if (!isOpen) return null;

  async function handleStampFileChange(file: File) {
    setUploadError(null);
    try {
      const normalized = await normalizeBrowserImageFile(file);
      setImageName(file.name);
      setImageBytes(normalized.bytes);
      setImageMime(normalized.mimeType);
      setImagePreview(normalized.previewDataUrl);
      setImageAspect(normalized.widthPx / Math.max(1, normalized.heightPx));
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Could not load stamp image.');
    }
  }

  function handleConfirm() {
    if (mode === 'image') {
      if (!imageBytes || !imagePreview) return;
      onApply({
        mode: 'image',
        text: imageName || 'Custom Stamp',
        style,
        colorHex,
        rotationDeg,
        opacity,
        coverUnderlying,
        coverColorHex,
        imageName,
        bytes: imageBytes,
        mimeType: imageMime,
        previewDataUrl: imagePreview,
        aspectRatio: imageAspect
      });
      onClose();
      return;
    }

    const trimmed = text.trim();
    if (!trimmed) return;
    onApply({
      mode: 'preset',
      text: trimmed.toUpperCase(),
      subtitle: subtitle.trim() || undefined,
      style,
      colorHex,
      rotationDeg,
      opacity,
      coverUnderlying,
      coverColorHex
    });
    onClose();
  }

  const canSubmit = mode === 'image' ? Boolean(imageBytes && imagePreview) : text.trim().length > 0;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={initialEdit ? 'Edit or replace stamp' : 'Add stamp'}
    >
      <div className="modal-card modal-card-stamp">
        <div className="modal-header">
          <h2 className="modal-title">{initialEdit ? 'Edit / Replace Stamp' : 'Add Stamp'}</h2>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={onClose}
            aria-label="Close stamp dialog"
          >
            <X size={15} />
          </button>
        </div>

        <div className="modal-body modal-body-scroll">
          <div className="segmented" style={{ alignSelf: 'flex-start' }}>
            <button
              type="button"
              className={`segmented-btn ${mode === 'preset' ? 'active' : ''}`}
              onClick={() => setMode('preset')}
            >
              Preset &amp; Custom Text
            </button>
            <button
              type="button"
              className={`segmented-btn ${mode === 'image' ? 'active' : ''}`}
              onClick={() => setMode('image')}
            >
              Upload Stamp Image
            </button>
          </div>

          {mode === 'preset' ? (
            <>
              <div className="stamp-preset-chips">
                {STAMP_PRESETS.map((preset) => {
                  const active = text.trim().toUpperCase() === preset.label;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      className={`stamp-chip ${active ? 'active' : ''}`}
                      style={{
                        color: preset.colorHex,
                        borderColor: active ? preset.colorHex : undefined
                      }}
                      onClick={() => {
                        setText(preset.label);
                        setColorHex(preset.colorHex);
                        setStyle(preset.style);
                      }}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>

              <div className="stamp-preview-stage">
                <div
                  className={`stamp-visual stamp-style-${style}`}
                  style={{
                    color: style === 'filled' ? '#ffffff' : colorHex,
                    borderColor: colorHex,
                    background: style === 'filled' ? colorHex : 'transparent',
                    opacity,
                    transform: `rotate(${rotationDeg}deg)`
                  }}
                >
                  {style === 'double' && (
                    <div className="stamp-double-inner" style={{ borderColor: colorHex }} />
                  )}
                  {style === 'rounded' && (
                    <div className="stamp-seal-rule top" style={{ background: colorHex }} />
                  )}
                  <span className="stamp-visual-main">{(text || 'STAMP').toUpperCase()}</span>
                  {subtitle.trim() && <span className="stamp-visual-sub">{subtitle.trim()}</span>}
                  {style === 'rounded' && (
                    <div className="stamp-seal-rule bottom" style={{ background: colorHex }} />
                  )}
                </div>
              </div>

              <div className="field-row">
                <div className="field-group">
                  <label className="field-label" htmlFor="stamp-text-input">
                    Stamp Text
                  </label>
                  <input
                    id="stamp-text-input"
                    className="input"
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    placeholder="APPROVED, PAID, CUSTOM..."
                  />
                </div>
                <div className="field-group">
                  <div className="field-label">
                    <label htmlFor="stamp-sub-input">Date / Subtitle (optional)</label>
                    <button
                      type="button"
                      className="mini-text-btn"
                      onClick={() => setSubtitle(subtitle ? '' : todayIsoDate())}
                      title="Insert or clear today's date"
                    >
                      <Calendar size={11} />
                      <span>{subtitle ? 'Clear' : 'Today'}</span>
                    </button>
                  </div>
                  <input
                    id="stamp-sub-input"
                    className="input"
                    value={subtitle}
                    onChange={(e) => setSubtitle(e.target.value)}
                    placeholder="e.g. 2026-12-18 or BY QA"
                  />
                </div>
              </div>

              <div className="field-row">
                <div className="field-group">
                  <label className="field-label" htmlFor="stamp-style-select">
                    Frame Style
                  </label>
                  <select
                    id="stamp-style-select"
                    className="select"
                    value={style}
                    onChange={(e) => setStyle(e.target.value as StampStyle)}
                  >
                    <option value="double">Double Rubber Frame</option>
                    <option value="solid">Bold Solid Frame</option>
                    <option value="rounded">Official Seal Rules</option>
                    <option value="filled">Filled Badge</option>
                  </select>
                </div>

                <div className="field-group">
                  <span className="field-label">Stamp Color</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    {STAMP_SWATCHES.map((swatch) => (
                      <button
                        key={swatch}
                        type="button"
                        onClick={() => setColorHex(swatch)}
                        aria-label={`Stamp color ${swatch}`}
                        style={{
                          width: 20,
                          height: 20,
                          borderRadius: 999,
                          background: swatch,
                          border:
                            colorHex.toLowerCase() === swatch
                              ? '2px solid var(--accent)'
                              : '1px solid var(--border-strong)'
                        }}
                      />
                    ))}
                    <input
                      type="color"
                      className="color-swatch"
                      style={{ width: 24, height: 24 }}
                      value={colorHex}
                      onChange={(e) => setColorHex(e.target.value)}
                      title="Custom stamp color"
                    />
                  </div>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="stamp-preview-stage">
                {imagePreview ? (
                  <img
                    src={imagePreview}
                    alt={imageName || 'Stamp preview'}
                    style={{
                      maxWidth: '75%',
                      maxHeight: 112,
                      objectFit: 'contain',
                      opacity,
                      transform: `rotate(${rotationDeg}deg)`
                    }}
                  />
                ) : (
                  <div style={{ textAlign: 'center', color: 'var(--text-muted)', fontSize: 12 }}>
                    Upload a transparent PNG, JPG, or WebP rubber stamp or company seal
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span className="detected-badge" style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {imageName || 'No stamp image chosen'}
                </span>
                <button
                  type="button"
                  className="btn"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload size={13} />
                  <span>{imagePreview ? 'Choose Different Image' : 'Upload Image'}</span>
                </button>
              </div>
              {uploadError && <div className="modal-error-banner">{uploadError}</div>}
            </>
          )}

          <div className="field-row">
            <div className="field-group">
              <label className="field-label" htmlFor="stamp-rot-range">
                <span>Tilt Angle</span>
                <span style={{ fontFamily: 'var(--font-mono)' }}>{rotationDeg}°</span>
              </label>
              <input
                id="stamp-rot-range"
                type="range"
                min={-35}
                max={35}
                step={1}
                value={rotationDeg}
                onChange={(e) => setRotationDeg(Number(e.target.value))}
              />
            </div>

            <div className="field-group">
              <label className="field-label" htmlFor="stamp-opacity-range">
                <span>Opacity</span>
                <span style={{ fontFamily: 'var(--font-mono)' }}>{Math.round(opacity * 100)}%</span>
              </label>
              <input
                id="stamp-opacity-range"
                type="range"
                min={0.3}
                max={1}
                step={0.05}
                value={opacity}
                onChange={(e) => setOpacity(Number(e.target.value))}
              />
            </div>
          </div>

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={coverUnderlying}
              onChange={(e) => setCoverUnderlying(e.target.checked)}
            />
            <span>Cover old stamp underneath with solid white backing</span>
          </label>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleConfirm}
            disabled={!canSubmit}
          >
            {initialEdit ? 'Update Stamp' : 'Place Stamp'}
          </button>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
          style={{ display: 'none' }}
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) await handleStampFileChange(file);
          }}
        />
      </div>
    </div>
  );
}
